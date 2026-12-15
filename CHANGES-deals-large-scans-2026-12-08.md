# VanScan: deals page fixes for very large scans (8 Dec 2026)

A summary of what changed, why, and how to review it. Written for a second reviewer
(person or AI) to check the work.

## Repos and commits

| Repo | Path | Commit | Summary |
|---|---|---|---|
| API (NestJS, Railway) | `D:\Projects\ever-tech\car-rental\car-rentel-API` | `ce9be06` | Deal list built in the background; the request no longer hangs |
| API | same | `13c8dbb` | Offers grouped in the database (SQL) so 11.5M-offer scans load |
| Web (React/Vite, Vercel) | `D:\Projects\ever-tech\car-rental\Car-Rentel-web` | `b4b2fdf` | Sign-out goes to `/login`; "Preparing deals…" state with polling |
| Web | same | `50095fd` | Cards show full deal/location counts; the 10 cheapest offers are listed |

All four are on `main`, pushed, and deployed (Railway + Vercel). Review them with:

```powershell
git -C D:\Projects\ever-tech\car-rental\car-rentel-API show ce9be06 13c8dbb
```

```powershell
git -C D:\Projects\ever-tech\car-rental\Car-Rentel-web show b4b2fdf 50095fd
```

## The problem

`https://car-rentel-web-seven.vercel.app/search/39` stayed on "Loading deals…" forever.

- The search's latest scan (run #71) has **11,506,313 offers** (58,000 places, status `interrupted`).
- `GET /api/searches/:id/deals` read **every offer** of the run into Node memory and grouped them
  (`QuotesRepository.findByRun` → `buildDealList`). For 11.5M rows that never finished; the request
  hung until the gateway timed out.
- The `limit=2000` on the request did not help: it only caps the output. The grouping over all
  offers had to finish first.
- Underlying shape: only a few hundred to a few thousand **cars** (fingerprint =
  sha1(search | supplier | vehicle | duration), no place or date), each offered from **hundreds to
  thousands of branches**. So the response was also enormous: every offer of every car.

A second, unrelated bug: signing out on `/search/39` showed the sign-in form but the URL stayed `/search/39`.

## Fix 1: background build + polling (API `ce9be06`, web `b4b2fdf`)

API, `src/deals/deal-list.service.ts`:
- New `getReady(run, pickupDate)` never waits for a build. It returns `{ ready: true, list }` if the
  list is built, otherwise starts a build (if none is running) and returns `{ ready: false, error }`.
- A ready list whose run gained/lost offers is served at once and rebuilt in the background
  (stale-while-revalidate). A failed build is retried on the next request.
- Kept lists: at most `MAX_DEAL_LISTS = 4`, dropped after 6 h idle (unchanged).

API, `src/api/deals.controller.ts` (`latest()`):
- When the list isn't ready, it returns `{ building: true, buildError, runId, runStatus, ..., deals: [] }` straight away.

API, `src/chat/chat.service.ts`:
- Guarded `res.facets` (absent while building).

Web:
- `src/lib/api.ts`: `DealsResponse.building?`, `buildError?`.
- `src/routes/DealsPage.tsx`: polls every 2 s while `building`; shows a "Preparing deals…" card
  (or the build error).
- `src/router.tsx`: new `/login` route (`?redirect=`).
- `src/components/Layout.tsx`: signed out → `navigate('/login?redirect=<current>')`; signed in on
  `/login` → back to the redirect (only internal paths trusted: must start with `/`, not `//`, not `/login`).

Live result after fix 1: no more hang, and `/login` worked. But run #71's build itself still never
finished (in-memory grouping of 11.5M rows), which led to fix 2.

## Fix 2: grouping in SQL (API `13c8dbb`, web `50095fd`)

### API

`src/storage/repositories/quotes.repository.ts`: new `dealListData(runId, opts)`, one
`REPEATABLE READ` transaction with `set local work_mem = '64MB'`. Four queries:

1. **best**: the best offer per car. A `distinct on (fingerprint)` subquery selects only ids, then
   joins back for the full rows. Eligibility: `duration_days <= rentalDays and (duration_days >= minRentalDays or = any(ladder))`.
   Order: `monthly_rate, distance_miles nulls last, coalesce(booking_provider,'') collate "C", id`.
   This matches `selectBestPerFingerprint` (cheapest 30-day average → nearer → provider string → first seen).
2. **stats**: dedupe offers per `(fingerprint, source, booking_provider, place)`, keeping the
   cheapest `monthly_rate` (tie: id), where `place = coalesce(pickup_location_name, locations.name)`
   and `source` is a SQL `CASE` built from `SOURCE_BY_PROVIDER`. This matches the old in-memory
   dedupe. Per car it returns `offer_count`, `place_count`, `array_agg(distinct src)`, the ids of the
   10 cheapest offers by `total_price, monthly_rate, id`, and the first 10 places in that order.
3. **topOffers**: the rows for those ids, fetched in chunks of 5,000 with one `int[]` parameter.
4. **pickupDates**: per pickup date, `count(distinct fingerprint)` and `min(monthly_rate)`, over the
   whole run (as before).

Rows carry a **slim `raw`**: a `jsonb_build_object` of only the fields `imageUrl()` and
`storedBranchPoint()` read. The position fields are read only when `pickup_lat is null`. The full
provider payload is never loaded.

`src/deals/deal-list.ts`:
- `DEAL_OFFERS_SHOWN = 10`, `DEAL_PLACES_SHOWN = 10`, `SOURCE_BY_PROVIDER`, `OTHER_SOURCE`.
- `DealList` gains `statsByDeal: Map<fp, { offerCount, placeCount, sources, places }>`; `offersByDeal` is now capped at 10.
- `assembleDealList(parts)`: shared assembly (`toDealQuote`, image from the best row, offers,
  stats, facets). `driveRows` now covers only the places shown (best rows + listed offers), not
  every branch in the scan, so there are fewer geocoding/drive-time lookups.
- `groupDealListInMemory(...)`: the same grouping in JS, the **reference** the SQL is tested
  against. `buildDealList` = `assembleDealList(groupDealListInMemory(...))`.
- Removed `findByRunForList` (added in `ce9be06`, now unused).

`src/deals/deal-list.service.ts`: `build()` calls `dealListData` → `assembleDealList`.

`src/api/deals.controller.ts`:
- The `source` filter uses `statsByDeal.sources` (all of the car's offers, not just the 10 listed).
- Each deal in the response adds `offerCount`, `sources`, `placeCount`; `places` is now the first 10 only.

### Web

- `src/lib/api.ts`: `Deal.offerCount?`, `Deal.sources?`, `Deal.placeCount?` (optional, so older backends still work).
- `src/lib/filters.ts`: `dealSources(d)` prefers `d.sources`.
- `src/components/DealCard.tsx`:
  - "N deals from $X · M locations" uses the full counts (formatted 1,284).
  - "Same car also at A · B · … · and N more".
  - The expanded list ends with "The 10 cheapest of N deals for this car. Price history lists more of its offers."
- `src/styles.css`: `.dc-offer--more`.

## Tests and verification

- API: `tsc --noEmit` clean; `oxlint` no new warnings; **341 tests pass**; `nest build` OK.
- Web: `tsc -b && vite build` OK; `oxlint` only warnings that were already there.
- **New real-Postgres test** `src/storage/repositories/quotes.deal-list.spec.ts`: skipped unless
  `TEST_DATABASE_URL` names a database containing "test". It applies `./drizzle` migrations,
  truncates, inserts 6,000 adversarial offers (price/distance ties, null distances and booking
  providers, `''` vs null provider, the same branch from two towns and on 3 dates, eligible and
  ineligible lengths, several Skyscanner-type providers, with and without saved positions). It then
  checks that `dealListData` **exactly equals** `groupDealListInMemory` (best ids, stats, listed
  ids, pickup dates, image, branch point, full row fields, assembled list), for "any date" and one
  date.
  - Mutation check: removing the distance tie-break from the SQL makes it fail.
  - Run it against a throwaway local database (never `car_rental`):

    ```powershell
    $env:TEST_DATABASE_URL="postgres://postgres:<pw>@localhost:5432/vanscan_dealtest"; npx vitest run src/storage/repositories/quotes.deal-list.spec.ts
    ```

  - `DEAL_LIST_PERF_ROWS=2000000` also times it. Locally: 2M offers → 3,000 cars in **~22 s**,
    ~165 MB heap; one date ~14 s. The dedupe sort is the main cost.
- **Live (8 Dec, after deploy):** `/search/39` showed "Preparing deals…", then **477 deals**.
  Later loads came back in ~1.4 s. The cards show e.g. "62 deals from $5,618 · 62 locations",
  10 listed offers + the "cheapest of 62" note, and "and 52 more" places.
- **Filters (live, search 34):** all run in the browser on the loaded deals. 515 → Large SUV 69 →
  under $1,100: 6 → CA: 1, with **no** new API request. Only the pickup date filter asks the server.

## Points worth a reviewer's attention

- **Equivalence edge cases:** the `"C"` collation vs JS `<` for booking-provider ties (same for
  ASCII). Null `booking_provider` is distinct from `''` in the dedupe key, but equal in the best-offer tie-break (as before).
- **Image:** now taken from the best row's raw. The old code took the first non-null image in
  monthly order among rows that still had raw, which in `ce9be06` was only the cheapest row. There
  may be a minor difference when the best row has no photo.
- **Database load:** each new (run, pickupDate) build sorts all of the run's offers in Postgres,
  with temp files likely for 11.5M rows. It runs in the background, one transaction per build, and
  the result is kept in memory for 6 h.
- **Response cap:** the web requests `limit=2000`. A scan with more than 2,000 cars would give the
  browser only the cheapest 2,000 to filter. Not hit today (477 / 515).

## Known follow-ups (not done)

1. **The scan's deal step still loads every offer** (`src/scan/scan.service.ts`, `findByRun` around
   lines 183 and 780). This is the likely reason run #71 ended `interrupted` (out of memory), and
   it will repeat on scans this size.
2. `src/report/report.service.ts` and `src/chat/chat.service.ts` (~line 172, branch points) also call `findByRun` for a whole run.
3. The sidebar facet counts don't change when other filters are applied (they count all deals).
4. "1 deals" should read "1 deal".
5. Opening a search owned by another account shows "Loading deals…" forever (API 404) instead of a "not found" message.
6. Extra rental lengths (`rentalDurations`) are still left out of the deals page list (unchanged from before).
