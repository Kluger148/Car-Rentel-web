import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, getRouteApi, useNavigate } from '@tanstack/react-router';
import { useEffect, useState, type FormEvent } from 'react';
import { AddressInput } from '../components/AddressInput';
import { SchedulerBar } from '../components/SchedulerBar';
import { SearchHelpDialog } from '../components/SearchHelpDialog';
import { DeleteSearchDialog } from '../components/DeleteSearchDialog';
import { RunLaterDialog } from '../components/RunLaterDialog';
import { ClockIcon, InfoIcon, PencilIcon, TagIcon, TrashIcon } from '../components/icons';
import { StatePicker, TagPicker } from '../components/TagPicker';
import { ErrorState } from '../components/States';
import {
  INTERVAL_OPTIONS,
  PICKUP_FLEX_OPTIONS,
  RENTAL_LADDER_DAYS,
  api,
  DIRECT_LABEL,
  DIRECT_SOURCES,
  directLabel,
  intervalLabel,
  isDirectSource,
  pickupFlexLabel,
  placesOptions,
  rentalDurationsLabel,
  scanEstimate,
  type CustomerAddress,
  type DirectSource,
  type SavedSearch,
  type SearchBy,
  type SearchInput,
  type SearchPreview,
  type SearchSource,
} from '../lib/api';
import { CAR_TYPES } from '../lib/carType';
import { STATUS_LABEL, clockLabel, fullDate, nextNightRun, relativeTime, runAtLabel, toLocalInput } from '../lib/format';
import { OvernightStatus } from '../components/OvernightStatus';

const CAR_TYPE_OPTIONS = CAR_TYPES.filter((t) => t !== 'Other').map((t) => ({ value: t, label: t }));
/** A typed car type matches the list whatever its case. */
const carTypeName = (typed: string) => CAR_TYPES.find((t) => t.toLowerCase() === typed.trim().toLowerCase()) ?? typed.trim();

/** The sites a search can look for prices on, in the order the form lists them. */
const SOURCE_ORDER: SearchSource[] = ['skyscanner', 'priceline', 'expedia', 'kayak', 'enterprise', 'avis'];

/** The rental companies' own websites: Enterprise.com and Avis.com, the others still being built (id null). */
const COMPANY_SITES: ReadonlyArray<{ id: DirectSource | null; name: string }> = [
  { id: 'enterprise', name: 'Enterprise.com' },
  { id: 'avis', name: 'Avis.com' },
  { id: null, name: 'Hertz.com' },
  { id: null, name: 'Sixt.com' },
];
/** "Enterprise and Avis" */
const companyWord = (companies: readonly DirectSource[]) => companies.map((c) => (c === 'avis' ? 'Avis' : 'Enterprise')).join(' and ');

/** Night window choices for the overnight company-website scan (US Eastern, on the hour). */
const NIGHT_STARTS = ['20:00', '21:00', '22:00', '23:00', '00:00', '01:00', '02:00'];
const NIGHT_ENDS = ['04:00', '05:00', '06:00', '07:00', '08:00'];
const sortSources = (sources: Iterable<SearchSource>): SearchSource[] => {
  const set = new Set(sources);
  return SOURCE_ORDER.filter((s) => set.has(s));
};

function tomorrowIso(): string {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const RADIUS_OPTIONS = [50, 100, 200, 300, 500, 1000, 2000];

/** What the Scheduled switch means for this search, shown when it is hovered or focused. */
function switchTip(s: SavedSearch): string {
  if (s.active) return `Repeats ${intervalLabel(s.intervalDays).toLowerCase()}. Switch off to stop the automatic scans.`;
  const when = s.runAt
    ? `once at its booked time (${runAtLabel(s.runAt)}) or when you press Run now`
    : 'only when you press Run now or book a scan';
  return `Doesn't repeat. Runs ${when}. Switch on to repeat it ${intervalLabel(s.intervalDays).toLowerCase()}.`;
}

// Typed access to ?edit=<id>, without importing the router (avoids a cycle).
const route = getRouteApi('/');

/**
 * Creates a search, or edits one when `editing` is given. The area (ZIP, distance, states) is
 * fixed once saved: changing it would mix two areas' prices in one search's history.
 */
export function SearchForm({
  editing,
  onSaved,
  onCancel,
}: {
  editing?: SavedSearch;
  /** `watch`: a one-time scan was started now; open its deals page to follow it. */
  onSaved: (id: number, opts?: { watch?: boolean }) => void;
  onCancel?: () => void;
}) {
  const isEdit = editing !== undefined;
  const [helpOpen, setHelpOpen] = useState(false);
  // ZIP code (ZIP + distance + states) or a customer address (distance from the customer, drive times).
  const [searchBy, setSearchBy] = useState<SearchBy>(editing?.searchBy ?? 'zip');
  const byAddress = searchBy === 'address';
  const [address, setAddress] = useState<CustomerAddress | null>(null);
  const [zip, setZip] = useState(editing?.zip ?? '');
  const [radius, setRadius] = useState(String(editing?.radiusMiles ?? 50));
  const [customRadius, setCustomRadius] = useState(
    editing?.radiusMiles != null && !RADIUS_OPTIONS.includes(editing.radiusMiles),
  );
  const [states, setStates] = useState<string[]>(editing?.states ?? []);
  const [suppliers, setSuppliers] = useState<string[]>(editing?.suppliers ?? []);
  const [carTypes, setCarTypes] = useState<string[]>(editing?.carTypes ?? []);
  const [dailyPickup, setDailyPickup] = useState(editing?.dailyPickupDates ?? false);
  // The duration ladder: shorter rental lengths Priceline also prices, each its own deal.
  const [rentalDurations, setRentalDurations] = useState<number[]>(editing?.rentalDurations ?? []);
  const toggleDuration = (days: number) => {
    setRentalDurations((cur) => (cur.includes(days) ? cur.filter((d) => d !== days) : [...cur, days].sort((a, b) => a - b)));
    changed();
  };
  const companiesQuery = useQuery({ queryKey: ['companies'], queryFn: () => api.companies(), staleTime: 300_000 });
  const companyOptions = (companiesQuery.data ?? []).map((c) => ({
    value: c.name,
    label: c.name,
    hint: `${c.count.toLocaleString('en-US')} offers`,
  }));
  const [pickup, setPickup] = useState(editing?.pickupDate ?? tomorrowIso());
  const [intervalDays, setIntervalDays] = useState(editing?.intervalDays ?? 1);
  // One-time: scanned once (a new search: now or at a booked time), never by the daily schedule.
  // A saved search is one-time while its Scheduled switch is off.
  const [oneTime, setOneTime] = useState(editing ? !editing.active : false);
  const [startLater, setStartLater] = useState(false);
  const [startAt, setStartAt] = useState(() => toLocalInput(nextNightRun()));
  // The datetime-local value is the user's own time; null while it is empty or unfinished.
  const startDate = startAt && !Number.isNaN(new Date(startAt).getTime()) ? new Date(startAt) : null;
  const [pickupFlexDays, setPickupFlexDays] = useState(editing?.pickupFlexDays ?? 0);
  const configQuery = useQuery({ queryKey: ['config'], queryFn: () => api.config(), staleTime: 300_000 });
  const serverMaxPlaces = configQuery.data?.search.maxLocationsPerSearch;
  // Null = every place in the area: how many is known once "Preview places" has counted them.
  const [maxPlaces, setMaxPlaces] = useState<number | null>(editing?.maxPlaces ?? null);
  const [preview, setPreview] = useState<SearchPreview | null>(null);
  const areaPlaces = preview ? Math.min(preview.placesInRange, serverMaxPlaces ?? preview.placesInRange) : null;
  const places: number | null =
    maxPlaces === null ? areaPlaces : areaPlaces !== null ? Math.min(maxPlaces, areaPlaces) : maxPlaces;
  const sourcesCfg = configQuery.data?.sources;
  const googleReady = configQuery.data?.googleMaps?.available === true;
  // KAYAK blocks bursts of searches and is charged per offer: it searches only the biggest places.
  const kayakRapid = sourcesCfg?.kayak?.backend === 'rapidapi';
  const kayakMaxPlaces = sourcesCfg?.kayak?.maxPlaces ?? 15;
  const ready = (s: SearchSource) => s === 'skyscanner' || sourcesCfg?.[s]?.available === true;
  // Not chosen yet: an edited search keeps its own; a new one uses the RapidAPI sites that are set up
  // (Priceline, Expedia, and KAYAK when it runs on RapidAPI), else Skyscanner.
  const [sourcePick, setSourcePick] = useState<SearchSource[] | null>(
    editing ? sortSources(editing.sources ?? ['skyscanner']) : null,
  );
  const rapidDefault = (['priceline', 'expedia', ...(kayakRapid ? (['kayak'] as const) : [])] as SearchSource[]).filter((s) => ready(s));
  const chosen: SearchSource[] = sourcePick ?? (rapidDefault.length > 0 ? rapidDefault : ['skyscanner']);
  const useSky = chosen.includes('skyscanner');
  const usePriceline = chosen.includes('priceline');
  const useKayak = chosen.includes('kayak');
  const useExpedia = chosen.includes('expedia');
  // The company websites picked (Enterprise.com, Avis.com): one card, one set of settings for all of them.
  const companies = chosen.filter(isDirectSource);
  const useEnterprise = companies.length > 0;
  const siteLabel = directLabel(companies);
  const companyNames = companyWord(companies);
  const directReady = DIRECT_SOURCES.filter((c) => ready(c));
  // Longest rental each company prices, capped at the search's own 330 days.
  const directDays = companies
    .map((c) => `${companies.length > 1 ? `${DIRECT_LABEL[c]} ` : ''}${Math.min(sourcesCfg?.[c]?.maxRentalDays ?? (c === 'avis' ? 330 : 300), 330)}-day`)
    .join(', ');
  // Company-website settings: the search's own, else the server's defaults.
  const [branchesPerPlace, setBranchesPerPlace] = useState<number | null>(editing?.directOptions?.branchesPerPlace ?? null);
  const [includeAirports, setIncludeAirports] = useState<boolean | null>(editing?.directOptions?.includeAirports ?? null);
  const [enterpriseMode, setEnterpriseMode] = useState<'nearby' | 'area'>(editing?.directOptions?.mode ?? 'nearby');
  // New searches start their branches with the scan (paced); a saved search without the choice is night-only.
  const [enterpriseSchedule, setEnterpriseSchedule] = useState<'paced' | 'night'>(
    editing ? (editing.directOptions?.schedule ?? 'night') : 'paced',
  );
  const night = sourcesCfg?.enterprise?.night;
  const [nightStart, setNightStart] = useState<string | null>(editing?.directOptions?.nightStart ?? null);
  const [nightEnd, setNightEnd] = useState<string | null>(editing?.directOptions?.nightEnd ?? null);
  const nightStartShown = nightStart ?? night?.windowStart ?? '23:00';
  const nightEndShown = nightEnd ?? night?.windowEnd ?? '06:00';
  const branchesShown = branchesPerPlace ?? sourcesCfg?.enterprise?.branchesPerPlace ?? 3;
  const airportsShown = includeAirports ?? sourcesCfg?.enterprise?.includeAirports ?? false;
  const directOptions = {
    ...(enterpriseMode === 'area' ? { mode: 'area' as const, schedule: enterpriseSchedule } : {}),
    ...(enterpriseMode === 'nearby' && branchesPerPlace !== null ? { branchesPerPlace } : {}),
    ...(includeAirports !== null ? { includeAirports } : {}),
    ...(enterpriseMode === 'area' && enterpriseSchedule === 'night' && nightStart !== null ? { nightStart } : {}),
    ...(enterpriseMode === 'area' && enterpriseSchedule === 'night' && nightEnd !== null ? { nightEnd } : {}),
  };
  const pickupDates = 1 + pickupFlexDays / 7;
  const live = scanEstimate({
    places: places ?? 0,
    pickupDates,
    perSearchUsd: configQuery.data?.estimate?.perSearchUsd,
    concurrency: configQuery.data?.providers.maxConcurrency,
    secondsPerSearch: configQuery.data?.estimate?.secondsPerSearch,
  });
  // Each other site searches the same places beside Skyscanner, so the slowest one sets the time.
  // KAYAK is charged per offer (the estimate assumes every search returns the full number); Priceline per call.
  // Priceline can price every day of the pickup window (one search per place and day).
  // "Every branch in the area": company websites are priced on their own, slowly, not as part of the scan's searches.
  const enterpriseInline = useEnterprise && enterpriseMode === 'nearby';
  const pricelineDaily = usePriceline && pickupFlexDays > 0 && dailyPickup;
  const pricelineDates = pricelineDaily ? pickupFlexDays + 1 : pickupDates;
  // Priceline also prices each extra rental length of the ladder (one search per place, date and length).
  const ladderDays = sourcesCfg?.priceline?.ladderDays ?? RENTAL_LADDER_DAYS;
  const pricelineLadder = usePriceline ? rentalDurations : [];
  const pricelineLengths = 1 + pricelineLadder.length;
  // Expedia and KAYAK on RapidAPI search fewer places than this upper bound (nearby places and
  // shared airports are searched once); "Run now" shows the exact estimate.
  const searchesOn = (s: 'priceline' | 'kayak' | 'expedia' | DirectSource) =>
    s === 'priceline'
      ? (places ?? 0) * pricelineDates * pricelineLengths
      : s === 'enterprise' || s === 'avis' || s === 'expedia' || (s === 'kayak' && kayakRapid)
        ? (places ?? 0) * pickupDates
        : Math.min(places ?? 0, kayakMaxPlaces) * pickupDates;
  const extraMinutes = (s: 'priceline' | 'kayak' | 'expedia' | DirectSource) => {
    const c = sourcesCfg?.[s];
    return Math.max(1, Math.round((Math.ceil(searchesOn(s) / Math.max(1, c?.concurrency ?? 1)) * (c?.secondsPerSearch ?? 30)) / 60));
  };
  const extraUsd = (s: 'priceline' | 'kayak') => {
    const perSearch = sourcesCfg?.[s]?.perSearchUsd;
    return perSearch !== undefined ? searchesOn(s) * perSearch : null;
  };
  const kayakUsd = extraUsd('kayak');
  const pricelineUsd = extraUsd('priceline');
  // Calls a month that come with the RapidAPI plan: only calls past them cost the price per call.
  const pricelinePlanCalls = sourcesCfg?.priceline?.planCallsPerMonth ?? 0;
  const directMaxDays = sourcesCfg?.priceline?.maxRentalDays ?? 300;
  const scanSearches =
    (useSky ? live.searches : 0) +
    (useKayak ? searchesOn('kayak') : 0) +
    (usePriceline ? searchesOn('priceline') : 0) +
    (useExpedia ? searchesOn('expedia') : 0) +
    (enterpriseInline ? companies.reduce((a, c) => a + searchesOn(c), 0) : 0);
  // A big area re-scanned every day adds up on Apify: suggest a weekly repeat.
  const bigArea = !oneTime && places !== null && places > 300 && intervalDays === 1 && (useSky || useKayak);
  const scanMinutes = Math.max(
    useSky ? live.minutes : 0,
    usePriceline ? extraMinutes('priceline') : 0,
    useKayak ? extraMinutes('kayak') : 0,
    useExpedia ? extraMinutes('expedia') : 0,
    // Each company website runs beside the others, at its own pace.
    ...(enterpriseInline ? companies.map((c) => extraMinutes(c)) : [0]),
  );
  const money2 = (usd: number) => `$${usd < 0.01 ? usd.toFixed(3) : usd.toFixed(2)}`;
  const [name, setName] = useState(editing?.name ?? '');
  const [notes, setNotes] = useState(editing?.notes ?? '');
  const [error, setError] = useState<string | null>(null);

  // ZIP is optional: without one the search covers every town in the chosen states, and has no distance.
  const hasZip = zip.trim() !== '';
  // A distance applies around a ZIP, or around the customer address.
  const hasCentre = byAddress || hasZip;
  const input = (): SearchInput => ({
    // Only an address search sends these, so a ZIP search looks exactly as before to the API.
    ...(byAddress ? { searchBy: 'address' as const, address } : {}),
    zip: byAddress || !hasZip ? null : zip.trim(),
    radiusMiles: hasCentre ? Number.parseInt(radius, 10) : null,
    states: byAddress ? [] : states,
    suppliers,
    sources: chosen,
    carTypes,
    dailyPickupDates: pricelineDaily,
    // Only sent when set, so an older backend without the duration ladder keeps working.
    ...(pricelineLadder.length > 0 ? { rentalDurations: pricelineLadder } : {}),
    // Only sent with a company website chosen and a setting picked, so other searches look as before.
    ...(useEnterprise && Object.keys(directOptions).length > 0 ? { directOptions } : {}),
    pickupDate: pickup,
    intervalDays,
    pickupFlexDays,
    maxPlaces,
    // Only a one-time search sends these, so a repeating one looks exactly as before to the API.
    ...(oneTime ? { active: false, runAt: startLater ? (startDate?.toISOString() ?? null) : ('now' as const) } : {}),
    name: name.trim() || undefined,
    notes: notes.trim() || undefined,
  });

  const previewMutation = useMutation({
    mutationFn: () => api.previewSearch(input()),
    onSuccess: (p) => {
      setPreview(p);
      setError(null);
    },
    onError: (e) => {
      setPreview(null);
      setError(e.message);
    },
  });
  const addressMissing = 'Pick the customer address from the suggestions.';
  const saveMutation = useMutation({
    mutationFn: () => {
      if (!editing && byAddress && !address) return Promise.reject(new Error(addressMissing));
      if (!editing && oneTime && startLater) {
        if (!startDate) return Promise.reject(new Error('Pick when the scan should start.'));
        if (startDate.getTime() <= Date.now()) return Promise.reject(new Error('Pick a start time in the future, or start the scan now.'));
      }
      if (!editing) return api.createSearch(input());
      const patch: Partial<SearchInput> = {
        suppliers,
        intervalDays,
        // Repeat and the Scheduled switch are one setting; only sent when changed.
        ...(oneTime === editing.active ? { active: !oneTime } : {}),
        // Only sent when changed, so an older backend without car types keeps working.
        ...(carTypes.join() !== (editing.carTypes ?? []).join() ? { carTypes } : {}),
        // Only sent when changed, so an older backend without daily pickup dates keeps working.
        ...(pricelineDaily !== (editing.dailyPickupDates ?? false) ? { dailyPickupDates: pricelineDaily } : {}),
        // Only sent when changed, so an older backend without the duration ladder keeps working.
        ...(pricelineLadder.join() !== (editing.rentalDurations ?? []).join() ? { rentalDurations: pricelineLadder } : {}),
        // Only sent when changed, so an older backend without company websites keeps working.
        ...(JSON.stringify(directOptions) !== JSON.stringify(editing.directOptions ?? {}) ? { directOptions } : {}),
        // Only sent when changed, so an older backend without sources keeps working.
        ...(sourcePick !== null && sourcePick.join() !== sortSources(editing.sources ?? ['skyscanner']).join() ? { sources: sourcePick } : {}),
        pickupFlexDays,
        maxPlaces,
        notes: notes.trim(),
      };
      if (name.trim()) patch.name = name.trim();
      // Only a changed date is sent: an unchanged one may already be in the past and still valid.
      if (pickup !== editing.pickupDate) patch.pickupDate = pickup;
      return api.updateSearch(editing.id, patch);
    },
    onSuccess: (d) => onSaved(d.search.id, { watch: !isEdit && oneTime && !startLater }),
    onError: (e) => setError(e.message),
  });
  const lockedHint = isEdit ? 'Fixed once saved. Create a new search for a different area.' : undefined;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!isEdit && byAddress && !address) {
      setPreview(null);
      setError(addressMissing);
      return;
    }
    if (!isEdit && !byAddress && !hasZip && states.length === 0) {
      setPreview(null);
      setError('Enter a ZIP code, or pick at least one state to search every town in it.');
      return;
    }
    if (isEdit) saveMutation.mutate();
    else previewMutation.mutate();
  };
  // Any edit makes the last preview and its message out of date.
  const changed = () => {
    setPreview(null);
    setError(null);
  };

  return (
    <form className="card section search-form" onSubmit={submit}>
      <div className="search-form__head">
        <h2>{isEdit ? `Edit search: ${editing.name}` : 'New search'}</h2>
        <button
          type="button"
          className="icon-btn"
          aria-label="How the search fields work"
          title="How the search fields work"
          onClick={() => setHelpOpen(true)}
        >
          <InfoIcon size={18} />
        </button>
      </div>
      <SearchHelpDialog open={helpOpen} onClose={() => setHelpOpen(false)} />
      <p className="muted">
        {isEdit
          ? `Changes apply from the next scan. The area (${editing.searchBy === 'address' ? 'customer address and distance' : 'ZIP, distance and states'}) cannot be changed.`
          : "Enter the customer's requirements. The return date is set to 330 days after pickup, at the same location."}
      </p>
      <fieldset className="src-choice">
        <legend className="src-choice__legend">
          Search prices on <span className="pill pill--new">New</span>
        </legend>
        <p className="src-choice__hint">Pick one or more. The same car shows every site's price, cheapest first.</p>
        <div className="src-choice__grid">
          {(
            [
              {
                id: 'skyscanner',
                title: 'Skyscanner',
                sub: 'Broker sites (eDreams, Trip.com, QEEQ…) plus Hertz and Sixt direct.',
                meta: 'Charged per place on Apify',
                badge: null,
              },
              {
                id: 'priceline',
                title: 'Priceline',
                sub: "Priceline's own rates: Enterprise, Avis, Hertz, Budget and more.",
                meta: `${directMaxDays}-day rentals`,
                badge: 'Direct',
              },
              {
                id: 'expedia',
                title: 'Expedia',
                sub: 'Town branches and airports: Hertz, Enterprise, Alamo, National, Dollar, Thrifty, Payless.',
                meta: `Up to ${sourcesCfg?.expedia?.maxRentalDays ?? 330}-day rentals · ${sourcesCfg?.expedia?.radiusMiles ?? 25} mi around each place`,
                badge: 'New',
              },
              {
                id: 'kayak',
                title: 'KAYAK',
                sub: kayakRapid
                  ? 'Avis, Budget and Sixt at the airports near the area.'
                  : "The rental companies' own rates and sites like Priceline: Avis, Budget, Sixt and more.",
                meta: kayakRapid ? 'Airports only · each airport once per scan' : `Biggest ${kayakMaxPlaces} places only · charged per offer`,
                badge: 'Direct',
              },
              {
                id: 'enterprise',
                title: 'Company websites',
                sub: "Prices straight from the rental company's own site, the way a customer sees them.",
                meta: 'Searched slowly, about 1 min per place',
                badge: 'New',
              },
            ] as { id: SearchSource; title: string; sub: string; meta: string; badge: string | null }[]
          ).map((o) => {
            // The "Company websites" card stands for all of them: ticking it picks the first one set up.
            const group = o.id === 'enterprise';
            const disabled = group ? directReady.length === 0 : !ready(o.id);
            const checked = group ? useEnterprise : chosen.includes(o.id);
            return (
              <label key={o.id} className={`src-opt${disabled ? ' is-disabled' : ''}`}>
                <input
                  type="checkbox"
                  name="search-sources"
                  value={o.id}
                  checked={checked}
                  disabled={disabled}
                  onChange={() => {
                    const next = group
                      ? checked
                        ? chosen.filter((s) => !isDirectSource(s))
                        : sortSources([...chosen, directReady[0]])
                      : checked
                        ? chosen.filter((s) => s !== o.id)
                        : sortSources([...chosen, o.id]);
                    // At least one site: unticking the last one does nothing.
                    if (next.length === 0) return;
                    setSourcePick(next);
                    changed();
                  }}
                />
                <span className="src-opt__body">
                  <span className="src-opt__head">
                    <span className="src-opt__title">{o.title}</span>
                    {o.badge && <span className="pill pill--new">{o.badge}</span>}
                  </span>
                  <span className="src-opt__sub">{o.sub}</span>
                  <span className="src-opt__meta">{disabled ? 'Not set up on the server' : o.meta}</span>
                </span>
              </label>
            );
          })}
        </div>
        {useEnterprise && (
          <div className="direct-box">
            <div className="direct-box__head">
              <span className="direct-box__title">Company websites to search</span>
              <span className="muted">One price list per branch, totals incl. taxes</span>
            </div>
            <div className="direct-box__sites" role="group" aria-label="Company websites">
              {COMPANY_SITES.map((c) => {
                const id = c.id;
                if (id === null || !ready(id)) {
                  return (
                    <span key={c.name} className="direct-site is-soon" aria-disabled="true">
                      {c.name}
                      <span className="direct-site__state">{id === null ? 'Coming soon' : 'Not set up'}</span>
                    </span>
                  );
                }
                const on = companies.includes(id);
                return (
                  <button
                    key={c.name}
                    type="button"
                    className={`direct-site${on ? ' is-on' : ''}`}
                    aria-pressed={on}
                    title={on ? `Stop searching ${c.name}` : `Search ${c.name} too`}
                    onClick={() => {
                      // At least one company while the card is ticked: untick the card to drop them all.
                      if (on && companies.length === 1) return;
                      setSourcePick(on ? chosen.filter((s) => s !== id) : sortSources([...chosen, id]));
                      changed();
                    }}
                  >
                    {c.name}
                    <span className="direct-site__state">{on ? 'On' : 'Add'}</span>
                  </button>
                );
              })}
            </div>
            <div className="direct-mode" role="radiogroup" aria-label="Which branches">
              {(
                [
                  {
                    id: 'nearby',
                    title: 'Nearest branches per town',
                    sub: 'Priced with the scan, in minutes. Can miss branches between towns.',
                  },
                  {
                    id: 'area',
                    title: 'Every branch in the area',
                    sub: `Finds all ${companyNames} branches in the area, then prices each one slowly with breaks, like a person.`,
                  },
                ] as const
              ).map((m) => (
                <label key={m.id} className={`direct-mode__opt${enterpriseMode === m.id ? ' is-on' : ''}`}>
                  <input
                    type="radio"
                    name="ns-enterprise-mode"
                    value={m.id}
                    checked={enterpriseMode === m.id}
                    onChange={() => {
                      setEnterpriseMode(m.id);
                      changed();
                    }}
                  />
                  <span>
                    <span className="direct-mode__title">{m.title}</span>
                    <span className="direct-mode__sub">{m.sub}</span>
                  </span>
                </label>
              ))}
            </div>
            <div className="direct-box__opts">
              {enterpriseMode === 'area' ? (
                <>
                  <label className="field">
                    <span className="field__label">When</span>
                    <select
                      id="ns-enterprise-when"
                      value={enterpriseSchedule}
                      onChange={(e) => {
                        setEnterpriseSchedule(e.target.value as 'paced' | 'night');
                        changed();
                      }}
                    >
                      <option value="paced">With each scan, slowly</option>
                      <option value="night">Only at night</option>
                    </select>
                  </label>
                  {enterpriseSchedule === 'night' && (
                  <>
                  <label className="field">
                    <span className="field__label">Night starts (US Eastern)</span>
                    <select
                      id="ns-night-start"
                      value={nightStartShown}
                      onChange={(e) => {
                        setNightStart(e.target.value);
                        changed();
                      }}
                    >
                      {NIGHT_STARTS.map((t) => (
                        <option key={t} value={t}>
                          {clockLabel(t)}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="field">
                    <span className="field__label">Night ends (US Eastern)</span>
                    <select
                      id="ns-night-end"
                      value={nightEndShown}
                      onChange={(e) => {
                        setNightEnd(e.target.value);
                        changed();
                      }}
                    >
                      {NIGHT_ENDS.map((t) => (
                        <option key={t} value={t}>
                          {clockLabel(t)}
                        </option>
                      ))}
                    </select>
                  </label>
                  </>
                  )}
                </>
              ) : (
              <label className="field">
                <span className="field__label">Branches per place</span>
                <select
                  id="ns-branches"
                  value={branchesShown}
                  onChange={(e) => {
                    setBranchesPerPlace(Number(e.target.value));
                    changed();
                  }}
                >
                  {[1, 2, 3, 4, 5].map((n) => (
                    <option key={n} value={n}>
                      Nearest {n} {n === 1 ? 'branch' : 'branches'}
                    </option>
                  ))}
                </select>
              </label>
              )}
              <label className="direct-box__check">
                <input
                  type="checkbox"
                  checked={airportsShown}
                  onChange={(e) => {
                    setIncludeAirports(e.target.checked);
                    changed();
                  }}
                />
                <span>
                  Include airport counters
                  <span className="muted"> · dearer: airport taxes add about 47%</span>
                </span>
              </label>
            </div>
            {enterpriseMode === 'area' ? (
              <p className="muted direct-box__note">
                Every {companyNames} branch in the area{airportsShown ? ', airports included' : ''}, {directDays}
                rentals. The other sites are searched straight away;{' '}
                {enterpriseSchedule === 'paced' ? (
                  <>{siteLabel} {companies.length > 1 ? 'start' : 'starts'} with each scan (daily, weekly or Run now) but never all at once,</>
                ) : (
                  <>
                    {siteLabel} {companies.length > 1 ? 'run' : 'runs'} only between {clockLabel(nightStartShown)} and {clockLabel(nightEndShown)} US Eastern,
                  </>
                )}{' '}
                like a person browsing: {night?.gapSecs[0] ?? 60}-{night?.gapSecs[1] ?? 120} s between branches, a break of{' '}
                {night?.breakMins[0] ?? 5}-{night?.breakMins[1] ?? 15} min every {night?.sittingBranches[0] ?? 6}-
                {night?.sittingBranches[1] ?? 10} branches with a fresh browser after it, branches in random order, at most{' '}
                {night?.maxBranchesPerNight ?? 250} a {enterpriseSchedule === 'paced' ? 'day' : 'night'}
                {companies.length > 1 ? ' per company (they take turns: one rests while the other works)' : ''}. If a site pushes back it waits,
                and anything left continues {enterpriseSchedule === 'paced' ? 'later' : 'the next night'}. The first scan of a state first lists
                its branches (kept for a month).
              </p>
            ) : (
              <p className="muted direct-box__note">
                Each place: the nearest {branchesShown} {companyNames} {branchesShown === 1 ? 'branch' : 'branches'}
                {companies.length > 1 ? ' of each' : ''}
                {airportsShown ? ' incl. airports' : ''}, {directDays} rentals. Neighbouring
                towns share branches, so each branch is priced once per scan. Searches run one at a time per site, slowly; a refusal
                pauses that site until the next scan.
              </p>
            )}
          </div>
        )}
      </fieldset>
      <div className="search-by">
        <span className="field__label" id="ns-search-by">
          Search by
        </span>
        <div className="seg" role="radiogroup" aria-labelledby="ns-search-by">
          {(
            [
              { id: 'zip', label: 'ZIP / State' },
              { id: 'address', label: 'Customer address' },
            ] as { id: SearchBy; label: string }[]
          ).map((o) => {
            const off = o.id === 'address' && !googleReady && searchBy !== 'address';
            return (
              <button
                key={o.id}
                type="button"
                role="radio"
                aria-checked={searchBy === o.id}
                className={`seg__btn${searchBy === o.id ? ' is-on' : ''}`}
                disabled={isEdit || off}
                title={
                  isEdit
                    ? lockedHint
                    : off
                      ? configQuery.isPending
                        ? 'Checking the server…'
                        : 'Not set up on the server yet (maps key)'
                      : undefined
                }
                onClick={() => {
                  setSearchBy(o.id);
                  changed();
                }}
              >
                {o.label}
              </button>
            );
          })}
        </div>
        <p className="search-by__hint">
          {byAddress
            ? 'Type the address and pick one of the suggestions; its ZIP and state are filled in. The distance is miles from the customer, and every deal shows the drive distance and time.'
            : 'A ZIP with a distance, or whole states (or both). No drive times yet: add a customer address on the deals page after the search.'}
        </p>
      </div>
      <div className="form-grid">
        {byAddress ? (
          isEdit ? (
            <label className="field field--wide">
              <span className="field__label">Customer address</span>
              <input id="ns-address" disabled title={lockedHint} value={editing.customerAddress ?? `ZIP ${editing.zip ?? ''}`} />
            </label>
          ) : (
            <div className="field--wide">
              <AddressInput
                id="ns-address"
                label="Customer address"
                value={address}
                onChange={(a) => {
                  setAddress(a);
                  changed();
                }}
              />
            </div>
          )
        ) : (
        <label className="field">
          <span className="field__label">ZIP code (optional)</span>
          <input id="ns-zip" inputMode="numeric" disabled={isEdit} title={lockedHint} value={zip} onChange={(e) => { setZip(e.target.value); changed(); }} placeholder={isEdit ? 'No ZIP: whole states' : 'e.g. 30303, or leave empty'} />
        </label>
        )}
        <label className="field">
          <span className="field__label">{byAddress ? 'Max distance (miles from customer)' : 'Max distance (miles)'}</span>
          <select
            id="ns-radius"
            disabled={isEdit || !hasCentre}
            title={lockedHint ?? (hasCentre ? undefined : 'Enter a ZIP code to limit the distance')}
            value={customRadius ? 'custom' : radius}
            onChange={(e) => {
              if (e.target.value === 'custom') {
                setCustomRadius(true);
              } else {
                setCustomRadius(false);
                setRadius(e.target.value);
              }
              changed();
            }}
          >
            {RADIUS_OPTIONS.map((mi) => (
              <option key={mi} value={String(mi)}>
                ≤ {mi.toLocaleString('en-US')} miles
              </option>
            ))}
            <option value="custom">Custom…</option>
          </select>
          {customRadius && (
            <input
              id="ns-radius-custom"
              type="number"
              min={1}
              required
              disabled={isEdit || !hasCentre}
              value={radius}
              onChange={(e) => { setRadius(e.target.value); changed(); }}
              placeholder="Miles, e.g. 750"
              aria-label="Custom max distance in miles"
            />
          )}
        </label>
        {byAddress ? null : isEdit ? (
          <label className="field">
            <span className="field__label">States</span>
            <input id="ns-states" disabled title={lockedHint} value={states.length > 0 ? states.join(', ') : 'Any state'} />
          </label>
        ) : (
          <StatePicker
            label={hasZip ? 'States (optional)' : 'States (required without a ZIP)'}
            value={states}
            onChange={(next) => {
              setStates(next);
              changed();
            }}
          />
        )}
        <TagPicker
          label="Rental companies (optional)"
          value={suppliers}
          options={companyOptions}
          emptyText="All companies — type to add"
          onChange={setSuppliers}
        />
        <TagPicker
          label="Car types (optional)"
          value={carTypes}
          options={CAR_TYPE_OPTIONS}
          emptyText="All car types — type to add"
          normalize={carTypeName}
          onChange={setCarTypes}
        />
        <label className="field">
          <span className="field__label">Pickup date</span>
          <input id="ns-pickup" type="date" required min={isEdit && pickup === editing.pickupDate ? undefined : tomorrowIso()} value={pickup} onChange={(e) => { setPickup(e.target.value); changed(); }} />
        </label>
        <label className="field">
          <span className="field__label">Flexible pickup</span>
          <select
            id="ns-flex"
            value={pickupFlexDays}
            onChange={(e) => {
              setPickupFlexDays(Number(e.target.value));
              changed();
            }}
          >
            {PICKUP_FLEX_OPTIONS.map((o) => (
              <option key={o.days} value={o.days}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
        {usePriceline && pickupFlexDays > 0 && (
          <label className="field" title="Priceline can try every pickup day in the window to find the cheapest one. Skyscanner and KAYAK stay one day a week.">
            <span className="field__label">Priceline pickup dates</span>
            <select
              id="ns-daily"
              value={dailyPickup ? 'day' : 'week'}
              onChange={(e) => {
                setDailyPickup(e.target.value === 'day');
                changed();
              }}
            >
              <option value="week">One day a week ({pickupDates} dates)</option>
              <option value="day">Every day ({pickupFlexDays + 1} dates) · finds the cheapest day</option>
            </select>
          </label>
        )}
        {usePriceline && (
          <div
            className="field"
            title="A company's price per 30 days changes with the rental length: a 30-day rental is often cheaper per month than a 28-day one, and whole months cheapest of all. Each length is shown as its own deal. Skyscanner and KAYAK keep the full length."
          >
            <span className="field__label">Also price shorter rentals (Priceline)</span>
            <div className="chips" style={{ marginTop: 0, gap: 6 }} role="group" aria-label="Rental lengths Priceline also prices">
              {ladderDays.map((days) => {
                const on = rentalDurations.includes(days);
                return (
                  <button
                    key={days}
                    type="button"
                    className="btn btn--ghost btn--sm"
                    aria-pressed={on}
                    style={on ? { borderColor: 'var(--accent)', color: 'var(--accent)' } : undefined}
                    onClick={() => toggleDuration(days)}
                  >
                    {days} days
                  </button>
                );
              })}
            </div>
          </div>
        )}
        <label className="field">
          <span className="field__label">Places to search</span>
          <select
            id="ns-places"
            value={maxPlaces === null ? 'all' : String(maxPlaces)}
            onChange={(e) => {
              setMaxPlaces(e.target.value === 'all' ? null : Number(e.target.value));
              changed();
            }}
          >
            <option value="all">All places in the area</option>
            {placesOptions(serverMaxPlaces, maxPlaces).map((n) => (
              <option key={n} value={n}>
                Up to {n} places
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span className="field__label">Repeat</span>
          <select
            id="ns-interval"
            value={oneTime ? 'once' : intervalDays}
            onChange={(e) => {
              const once = e.target.value === 'once';
              setOneTime(once);
              if (!once) setIntervalDays(Number(e.target.value));
            }}
          >
            {INTERVAL_OPTIONS.map((o) => (
              <option key={o.days} value={o.days}>
                {o.label}
              </option>
            ))}
            <option value="once">One time only (no repeat)</option>
          </select>
        </label>
        {/* A saved search books its one scan with the clock button in the list instead. */}
        {oneTime && !isEdit && (
          <label className="field">
            <span className="field__label">Start the scan</span>
            <select id="ns-start" value={startLater ? 'later' : 'now'} onChange={(e) => setStartLater(e.target.value === 'later')}>
              <option value="now">Now</option>
              <option value="later">Later, at a time I choose</option>
            </select>
            {startLater && (
              <input
                id="ns-start-at"
                type="datetime-local"
                required
                value={startAt}
                min={toLocalInput(new Date())}
                onChange={(e) => setStartAt(e.target.value)}
                aria-label="When the scan starts"
              />
            )}
          </label>
        )}
        <label className="field">
          <span className="field__label">Name (optional)</span>
          <input id="ns-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Customer or request" />
        </label>
        <label className="field">
          <span className="field__label">Notes (optional)</span>
          <input id="ns-notes" value={notes} onChange={(e) => setNotes(e.target.value)} />
        </label>
      </div>

      {places === null ? (
        <p className="scan-estimate" aria-live="polite">
          All places in the area: press <em>Preview places</em> to count them and see each scan&apos;s searches, time and
          cost.{useKayak && ` KAYAK searches only the ${kayakMaxPlaces} biggest places.`}
        </p>
      ) : chosen.length === 1 && useSky ? (
        <p className="scan-estimate" aria-live="polite">
          Each scan: up to {places} places × {1 + pickupFlexDays / 7}{' '}
          {pickupFlexDays > 0 ? 'pickup dates' : 'pickup date'} = <strong>{live.searches} searches</strong> · about{' '}
          <strong>{live.minutes} min</strong>
          {live.usd !== null && (
            <>
              {' '}
              · about <strong>${live.usd < 0.01 ? live.usd.toFixed(3) : live.usd.toFixed(2)}</strong>
            </>
          )}
          . The first scan also checks each new place once; each check also counts as that place's first search.
          {bigArea && ' Large area: a weekly repeat keeps the Apify bill down.'}
        </p>
      ) : (
        <p className="scan-estimate" aria-live="polite">
          Each scan: up to {places} places × {pickupDates} {pickupDates > 1 ? 'pickup dates' : 'pickup date'} ×{' '}
          {chosen.length - (useEnterprise && !enterpriseInline ? companies.length : 0)}{' '}
          {chosen.length - (useEnterprise && !enterpriseInline ? companies.length : 0) > 1 ? 'sites' : 'site'}
          {pricelineDaily && ` (Priceline: every day, ${pricelineDates} dates)`}
          {pricelineLadder.length > 0 && ` (Priceline: ${pricelineLengths} rental lengths)`} = <strong>{scanSearches} searches</strong> · about{' '}
          <strong>{scanMinutes} min</strong>
          {useSky && live.usd !== null && (
            <>
              {' '}
              · Skyscanner about <strong>{money2(live.usd)}</strong>
            </>
          )}
          {useKayak && kayakUsd !== null && (
            <>
              {' '}
              · KAYAK up to <strong>{money2(kayakUsd)}</strong>
            </>
          )}
          {usePriceline && (
            <>
              {' '}
              · Priceline{' '}
              <strong>{pricelineUsd ? `up to ${money2(pricelineUsd)}` : `${searchesOn('priceline').toLocaleString('en-US')} calls`}</strong>
            </>
          )}
          {enterpriseInline &&
            companies.map((c) => (
              <span key={c}>
                {' '}
                · {DIRECT_LABEL[c]} about <strong>{extraMinutes(c)} min</strong>
              </span>
            ))}
          {useEnterprise && !enterpriseInline && (
            <>
              {' '}
              · {siteLabel} <strong>every branch, separately and slowly</strong>
            </>
          )}
          .{useKayak && ` KAYAK searches only the ${kayakMaxPlaces} biggest places and is charged per offer it returns.`}
          {enterpriseInline &&
            ` ${siteLabel} ${companies.length > 1 ? 'are' : 'is'} searched one place at a time in a hosted browser: no fee per search, a few browser units per scan.`}
          {useEnterprise &&
            !enterpriseInline &&
            ` ${siteLabel} ${companies.length > 1 ? 'price' : 'prices'} every branch in the area on ${companies.length > 1 ? 'their' : 'its'} own, ${
              enterpriseSchedule === 'paced' ? 'starting with the scan' : 'at night'
            }, 1-2 minutes apart with breaks: a few hours per state, no fee per search, a few browser units per branch.`}
          {bigArea && ' Large area: a weekly repeat keeps the Apify bill down.'}
          {usePriceline &&
            pricelinePlanCalls > 0 &&
            ` Priceline: about ${searchesOn('priceline').toLocaleString('en-US')} calls of the ${pricelinePlanCalls.toLocaleString('en-US')} a month that come with the RapidAPI plan; only calls past them are charged${
              sourcesCfg?.priceline?.perSearchUsd ? ` (${money2(sourcesCfg.priceline.perSearchUsd)} each)` : ''
            }.`}
          {usePriceline &&
            ` Priceline offers are for ${directMaxDays}-day rentals (Priceline prices at most 310 days; whole months are cheapest) and are compared per 30 days.`}
          {pricelineLadder.length > 0 && ` Priceline also prices ${rentalDurationsLabel(pricelineLadder)} rentals, each shown as its own deal.`}
        </p>
      )}

      {oneTime && !isEdit && (
        <p className="scan-estimate">
          {startLater
            ? `One scan starts on its own at ${startDate ? runAtLabel(startDate.toISOString()) : 'the chosen time'} (your time). `
            : 'One scan starts as soon as the search is saved. '}
          The search is not re-run after that; switch Scheduled on in the list to repeat it, or book another scan with the clock button.
          {' '}If another scan is running at that time, this one starts when it ends.
        </p>
      )}

      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}

      {preview && (
        <div className="preview">
          <p>
            <strong>
              {preview.address
                ? preview.address.text
                : preview.zip
                  ? `${preview.zip.city}, ${preview.zip.state} ${preview.zip.zip}`
                  : `Every town in ${preview.states.join(', ')}`}
            </strong>{' '}
            · pickup {fullDate(preview.pickupDate)} → return {fullDate(preview.returnDate)} ({preview.rentalDays} days)
          </p>
          {preview.pickupDates && preview.pickupDates.length > 1 && (
            <p className="muted">
              Prices {preview.pickupDates.length} pickup dates: {preview.pickupDates.map((d) => fullDate(d)).join(' · ')}
            </p>
          )}
          <p className="muted">
            Up to {Math.min(preview.maxPlaces ?? preview.maxLocationsPerSearch, preview.searched.length)} of {preview.placesInRange} places
            {preview.address
              ? ` within ${preview.radiusMiles} miles of the customer`
              : preview.zip
                ? ` within ${preview.radiusMiles} miles`
                : ` in ${preview.states.join(', ')}`}{' '}
            will be searched, {preview.address ? 'nearest to the customer first' : 'largest first'}.
            Places Skyscanner does not recognise are skipped.
          </p>
          <p className="preview__places">
            {preview.searched
              .slice(0, 40)
              .map((s) => (s.distanceMiles === null ? s.location.query : `${s.location.query} (${Math.round(s.distanceMiles)} mi)`))
              .join(' · ')}
            {preview.searched.length > 40 && ` · and ${preview.searched.length - 40} more`}
          </p>
        </div>
      )}

      <div className="form-actions">
        {isEdit ? (
          onCancel && (
            <button type="button" className="btn btn--ghost" onClick={onCancel}>
              Cancel
            </button>
          )
        ) : (
          <button type="submit" className="btn btn--ghost" disabled={previewMutation.isPending}>
            {previewMutation.isPending ? 'Checking…' : 'Preview places'}
          </button>
        )}
        <button
          type="button"
          className="btn btn--primary"
          disabled={saveMutation.isPending}
          onClick={() => saveMutation.mutate()}
        >
          {saveMutation.isPending
            ? 'Saving…'
            : isEdit
              ? 'Save changes'
              : oneTime
                ? startLater
                  ? 'Save & book scan'
                  : 'Save & scan now'
                : 'Save search'}
        </button>
      </div>
    </form>
  );
}

export function SearchesPage() {
  const queryClient = useQueryClient();
  const [showForm, setShowForm] = useState(false);
  const { edit: editParam } = route.useSearch();
  // "Edit search" on a deals page links here with ?edit=<id>, which opens that search's form.
  const [editingId, setEditingId] = useState<number | null>(() => editParam ?? null);
  const navigate = route.useNavigate();
  const goTo = useNavigate();
  const searchesQuery = useQuery({ queryKey: ['searches'], queryFn: () => api.searches(), staleTime: 30_000 });
  // The API lists switched-on searches first. Newest first keeps each row in place when its switch changes.
  const searches = [...(searchesQuery.data ?? [])].sort((a, b) => b.id - a.id);
  const editing = searches.find((s) => s.id === editingId);
  // Drop ?edit from the address once the form is open, so a reload does not reopen it.
  useEffect(() => {
    if (editParam !== undefined) void navigate({ search: {}, replace: true });
  }, [editParam, navigate]);
  const startEdit = (id: number) => {
    setShowForm(false);
    setEditingId(id);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };
  const refresh = (id: number) => {
    void queryClient.invalidateQueries({ queryKey: ['searches'] });
    void queryClient.invalidateQueries({ queryKey: ['search', id] });
    // Switching a search or changing how often it repeats changes the scheduler's expected cost.
    void queryClient.invalidateQueries({ queryKey: ['scheduler'] });
  };
  // Stops a search's "every branch" company-website work: what was priced is kept.
  const stopOvernight = useMutation({
    mutationFn: (id: number) => api.stopScan(id),
    onSettled: (_d, _e, id) => refresh(id),
  });
  const toggleActive = useMutation({
    mutationFn: ({ id, active }: { id: number; active: boolean }) => api.setSearchActive(id, active),
    onSuccess: (_d, { id, active }) => {
      // Show the new state straight away; the refetch below confirms it.
      queryClient.setQueryData<SavedSearch[]>(['searches'], (rows) =>
        rows?.map((s) => (s.id === id ? { ...s, active } : s)),
      );
      refresh(id);
    },
  });
  // Repeat and the Scheduled switch are one setting: "One time" switches the search off, a
  // repeat switches it on.
  const changeInterval = useMutation({
    mutationFn: ({ id, days }: { id: number; days: number | 'once' }) => api.setSearchRepeat(id, days),
    onSuccess: (d, { id }) => {
      queryClient.setQueryData<SavedSearch[]>(['searches'], (rows) =>
        rows?.map((s) => (s.id === id ? { ...s, active: d.search.active, intervalDays: d.search.intervalDays } : s)),
      );
      refresh(id);
    },
  });
  // Deleting asks first (DeleteSearchDialog): it takes every scan, price and favourite with it.
  const [deleteTarget, setDeleteTarget] = useState<SavedSearch | null>(null);
  const deleteSearch = useMutation({
    mutationFn: (id: number) => api.deleteSearch(id),
    onSuccess: (_d, id) => {
      queryClient.setQueryData<SavedSearch[]>(['searches'], (rows) => rows?.filter((s) => s.id !== id));
      queryClient.removeQueries({ queryKey: ['search', id] });
      if (editingId === id) setEditingId(null);
      setDeleteTarget(null);
      void queryClient.invalidateQueries({ queryKey: ['searches'] });
      void queryClient.invalidateQueries({ queryKey: ['scheduler'] });
      void queryClient.invalidateQueries({ queryKey: ['favourites'] });
    },
  });
  const askDelete = (s: SavedSearch) => {
    deleteSearch.reset();
    setDeleteTarget(s);
  };
  // One scan booked for a time (RunLaterDialog), apart from the daily schedule.
  const [bookTarget, setBookTarget] = useState<SavedSearch | null>(null);
  const setRunAt = useMutation({
    mutationFn: ({ id, runAt }: { id: number; runAt: string | null }) => api.setSearchRunAt(id, runAt),
    onSuccess: (d, { id }) => {
      queryClient.setQueryData<SavedSearch[]>(['searches'], (rows) =>
        rows?.map((s) => (s.id === id ? { ...s, runAt: d.search.runAt ?? null } : s)),
      );
      setBookTarget(null);
      refresh(id);
    },
  });
  const askBook = (s: SavedSearch) => {
    setRunAt.reset();
    setBookTarget(s);
  };

  return (
    <div className="container">
      <div className="page-head page-head--row">
        <div>
          <h1>Saved searches</h1>
          <p>Each search looks for long rentals on the sites you pick (Priceline, Enterprise.com and more) and re-runs on its own schedule.</p>
        </div>
        <button
          type="button"
          className="btn btn--primary"
          onClick={() => {
            setEditingId(null);
            setShowForm((v) => !v);
          }}
        >
          {showForm ? 'Close' : 'New search'}
        </button>
      </div>

      {editing && (
        <SearchForm
          key={editing.id}
          editing={editing}
          onCancel={() => setEditingId(null)}
          onSaved={(id) => {
            setEditingId(null);
            refresh(id);
          }}
        />
      )}

      {!editing && (showForm || (searchesQuery.isSuccess && searches.length === 0)) && (
        <SearchForm
          onSaved={(id, opts) => {
            setShowForm(false);
            void queryClient.invalidateQueries({ queryKey: ['searches'] });
            void queryClient.invalidateQueries({ queryKey: ['scheduler'] });
            // A one-time scan started now: follow it on the deals page.
            if (opts?.watch) void goTo({ to: '/search/$id', params: { id: String(id) } });
          }}
        />
      )}

      {searches.length > 0 && <SchedulerBar />}

      {searchesQuery.isError && <ErrorState error={searchesQuery.error} onRetry={() => void searchesQuery.refetch()} />}
      {toggleActive.isError && (
        <p className="form-error" role="alert">
          {toggleActive.error.message}
        </p>
      )}
      {changeInterval.isError && (
        <p className="form-error" role="alert">
          {changeInterval.error.message}
        </p>
      )}

      {searches.length > 0 && (
        <div className="card table-wrap">
          {/* data-label: each cell's heading when rows stack as cards on small screens. */}
          <table className="data data--stack">
            <thead>
              <tr>
                <th>Search</th>
                <th>Area</th>
                <th>Pickup → return</th>
                <th>Last scan</th>
                <th>Scheduled</th>
                <th>Repeat</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {searches.map((s) => (
                // A one-time search with a booked scan is waiting to run, so it is not dimmed like a search that is off.
                <tr key={s.id} className={s.active || s.runAt ? undefined : 'is-off'}>
                  <td className="cell-wrap cell-title">
                    <div className="cell-title__row">
                      <strong>{s.name}</strong>
                      {/* Cards only (phones, tablets): edit beside the name, in place of the Edit button. */}
                      <button
                        type="button"
                        className="icon-btn cell-title__edit"
                        aria-label={`Edit ${s.name}`}
                        title="Edit search"
                        onClick={() => startEdit(s.id)}
                      >
                        <PencilIcon size={16} />
                      </button>
                    </div>
                    {s.notes && <div className="muted">{s.notes}</div>}
                  </td>
                  <td className="cell-wrap" data-label="Area">
                    {s.searchBy === 'address' ? (
                      <>
                        {s.customerAddress ?? `ZIP ${s.zip}`} · {s.radiusMiles} mi
                      </>
                    ) : s.zip ? (
                      <>
                        ZIP {s.zip} · {s.radiusMiles} mi{s.states.length > 0 && ` · ${s.states.join(', ')}`}
                      </>
                    ) : (
                      <>Every town in {s.states.join(', ')}</>
                    )}
                    <span className="muted"> · {s.maxPlaces != null ? `up to ${s.maxPlaces} places` : 'all places'}</span>
                    {s.suppliers && s.suppliers.length > 0 && (
                      <div className="muted">Only {s.suppliers.join(', ')}</div>
                    )}
                    {/* Skyscanner-only searches look as before; a search using another site shows its sites. */}
                    {s.sources?.some((src) => src !== 'skyscanner') && (
                      <div className="src-tags">
                        {s.sources.includes('skyscanner') && <span className="src-tag src-tag--skyscanner">Skyscanner</span>}
                        {s.sources.includes('kayak') && <span className="src-tag src-tag--kayak">KAYAK</span>}
                        {s.sources.includes('priceline') && <span className="src-tag src-tag--priceline">Priceline</span>}
                        {s.sources.includes('enterprise') && <span className="src-tag src-tag--enterprise-com">Enterprise.com</span>}
                        {s.sources.includes('avis') && <span className="src-tag src-tag--avis-com">Avis.com</span>}
                      </div>
                    )}
                  </td>
                  <td data-label="Pickup → return">
                    {fullDate(s.pickupDate)} → {fullDate(s.returnDate)}
                    {(s.pickupFlexDays ?? 0) > 0 && (
                      <div className="muted">
                        {pickupFlexLabel(s.pickupFlexDays)}
                        {s.dailyPickupDates && s.sources?.includes('priceline') ? ' · every day on Priceline' : ''}
                      </div>
                    )}
                    {(s.rentalDurations ?? []).length > 0 && s.sources?.includes('priceline') && (
                      <div className="muted">Also {rentalDurationsLabel(s.rentalDurations)} on Priceline</div>
                    )}
                  </td>
                  <td className="cell-wrap cell-scan" data-label="Last scan">
                    {s.lastRun ? (
                      <>
                        {STATUS_LABEL[s.lastRun.status]} · {relativeTime(s.lastRun.startedAt)}
                        <div className="muted">{s.lastRun.quotesCount.toLocaleString('en-US')} offers</div>
                        <OvernightStatus
                          meta={s.lastRun.meta}
                          stopping={stopOvernight.isPending && stopOvernight.variables === s.id}
                          onStop={() => stopOvernight.mutate(s.id)}
                        />
                      </>
                    ) : (
                      <span className="muted">Not scanned yet</span>
                    )}
                  </td>
                  <td className="cell-switch" data-label="Scheduled">
                    <button
                      type="button"
                      role="switch"
                      className="switch"
                      aria-checked={s.active}
                      aria-label={`Scheduled scan for ${s.name}`}
                      aria-describedby={`switch-tip-${s.id}`}
                      data-tip={switchTip(s)}
                      disabled={toggleActive.isPending && toggleActive.variables?.id === s.id}
                      onClick={() => toggleActive.mutate({ id: s.id, active: !s.active })}
                    >
                      <span className="switch__track" />
                      {s.active ? 'On' : s.runAt ? 'One time' : 'Off'}
                    </button>
                    <span id={`switch-tip-${s.id}`} className="sr-only">
                      {switchTip(s)}
                    </span>
                    {s.runAt && (
                      <button type="button" className="run-at-tag" title="Change or remove the booked scan" onClick={() => askBook(s)}>
                        <ClockIcon size={13} /> Once: {runAtLabel(s.runAt)}
                      </button>
                    )}
                  </td>
                  <td className="cell-switch" data-label="Repeat">
                    <select
                      className="select select--sm"
                      aria-label={`How often ${s.name} repeats`}
                      title={s.active ? intervalLabel(s.intervalDays) : 'One time only: not re-run on its own'}
                      value={s.active ? (s.intervalDays ?? 1) : 'once'}
                      disabled={changeInterval.isPending && changeInterval.variables?.id === s.id}
                      onChange={(e) =>
                        changeInterval.mutate({ id: s.id, days: e.target.value === 'once' ? 'once' : Number(e.target.value) })
                      }
                    >
                      {INTERVAL_OPTIONS.map((o) => (
                        <option key={o.days} value={o.days}>
                          {o.label}
                        </option>
                      ))}
                      {!INTERVAL_OPTIONS.some((o) => o.days === (s.intervalDays ?? 1)) && (
                        <option value={s.intervalDays}>{intervalLabel(s.intervalDays)}</option>
                      )}
                      <option value="once">One time</option>
                    </select>
                  </td>
                  <td className="row-actions">
                    {/* Icons with a tooltip; the label is read by screen readers and shown on cards. */}
                    <div className="row-actions__group">
                      <Link
                        to="/search/$id"
                        params={{ id: String(s.id) }}
                        className="row-action"
                        data-tip="Open deals"
                        aria-label={`Open deals for ${s.name}`}
                      >
                        <TagIcon size={18} />
                        <span className="row-action__label">Open deals</span>
                      </Link>
                      <button
                        type="button"
                        className="row-action"
                        data-tip={s.runAt ? `Scan booked: ${runAtLabel(s.runAt)}` : 'Book a scan for later'}
                        aria-label={`Book a scan of ${s.name} for later`}
                        onClick={() => askBook(s)}
                      >
                        <ClockIcon size={18} />
                        <span className="row-action__label">Run later</span>
                      </button>
                      <button
                        type="button"
                        className="row-action row-action--edit"
                        data-tip="Edit search"
                        aria-label={`Edit ${s.name}`}
                        onClick={() => startEdit(s.id)}
                      >
                        <PencilIcon size={18} />
                        <span className="row-action__label">Edit</span>
                      </button>
                      <button
                        type="button"
                        className="row-action row-action--danger"
                        data-tip="Delete search"
                        aria-label={`Delete ${s.name}`}
                        onClick={() => askDelete(s)}
                      >
                        <TrashIcon size={18} />
                        <span className="row-action__label">Delete</span>
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <RunLaterDialog
        search={bookTarget}
        saving={setRunAt.isPending}
        error={setRunAt.isError ? setRunAt.error.message : null}
        onClose={() => setBookTarget(null)}
        onSave={(runAt) => bookTarget && setRunAt.mutate({ id: bookTarget.id, runAt })}
        onRemove={() => bookTarget && setRunAt.mutate({ id: bookTarget.id, runAt: null })}
      />

      <DeleteSearchDialog
        search={deleteTarget}
        deleting={deleteSearch.isPending}
        error={deleteSearch.isError ? deleteSearch.error.message : null}
        onClose={() => setDeleteTarget(null)}
        onConfirm={() => deleteTarget && deleteSearch.mutate(deleteTarget.id)}
      />
    </div>
  );
}
