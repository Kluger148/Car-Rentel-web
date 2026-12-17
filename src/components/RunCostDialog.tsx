import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { api, type RunEstimate } from '../lib/api';
import { clockLabel } from '../lib/format';
import { AlertIcon } from './icons';

/** Dollars with cents; sub-cent amounts keep enough digits to not read as $0.00. */
function usd(value: number): string {
  if (value > 0 && value < 0.01) return `$${value.toFixed(4).replace(/0+$/, '')}`;
  return `$${value.toFixed(2)}`;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "45 min", "about 2 h 10 min". */
function durationLabel(minutes: number): string {
  if (minutes < 90) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = Math.round((minutes % 60) / 5) * 5;
  return m > 0 && m < 60 ? `${h} h ${m} min` : `${m === 60 ? h + 1 : h} h`;
}

/** A scan this long gets a warning before it starts. */
const BIG_SCAN_MINUTES = 60;
/** Priceline searches (RapidAPI calls) worth pointing out against the plan's monthly calls. */
const MANY_PRICELINE_CALLS = 1000;

function basisText(e: RunEstimate): string {
  if (e.basis === 'history') {
    return e.pastRuns
      ? `The average of this search's last ${plural(e.historyRuns, 'scan')}.`
      : `This search has not run yet: based on the average of ${plural(e.historyRuns, 'scan')} of other searches.`;
  }
  if (e.basis === 'price-list') {
    return e.maxResultsPerPlace === 1
      ? 'Based on the Apify price list: each search is billed as one row.'
      : `Based on the Apify price list, if every place returns all ${e.maxResultsPerPlace} offers. Usually a little less.`;
  }
  return 'No past scans or Apify price list to estimate from yet.';
}

const SOURCE_NAME = { kayak: 'KAYAK', priceline: 'Priceline', expedia: 'Expedia', enterprise: 'Enterprise.com', avis: 'Avis.com' } as const;
const SOURCE_BILLING = {
  kayak: 'KAYAK is a paid search on Apify, charged per offer it returns',
  priceline: 'Priceline is a RapidAPI call, paid on the monthly plan',
  expedia: 'Expedia is a RapidAPI call (one per car type), paid on its own monthly plan',
  enterprise: 'Enterprise.com is searched slowly in a hosted browser, billed per half-minute it is open',
  avis: 'Avis.com is searched slowly in a hosted browser, billed per half-minute it is open',
} as const;

const resetDay = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

interface Props {
  searchId: number;
  open: boolean;
  onClose: () => void;
  onConfirm: () => void;
}

/** Asks before "Run now" spends money: shows the expected Apify cost and the spend limit. */
export function RunCostDialog({ searchId, open, onClose, onConfirm }: Props) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  const estimate = useQuery({
    queryKey: ['estimate', searchId],
    queryFn: () => api.estimateRun(searchId),
    enabled: open,
    // Always re-price when the dialog opens: places and history change between runs.
    staleTime: 0,
    gcTime: 0,
  });
  const e = estimate.data;
  const busy = e?.scanRunning ?? false;
  const past = e?.pastRuns ?? null;
  const account = e?.apifyAccount ?? null;
  // With an offer cap the run has a real ceiling; without one only the safety caps bound it.
  const hasCeiling = e !== undefined && e.maxUsd !== undefined && e.maxUsd < e.limitUsd;
  // Older backends know only Skyscanner.
  const useSky = e?.skyscanner ?? true;
  const others = e?.otherSources ?? [];
  const totalUsd = e ? (e.totalUsd !== undefined ? e.totalUsd : e.expectedUsd) : null;
  // The Apify account pays only for Skyscanner and KAYAK; Priceline is on its RapidAPI plan.
  const pricelineUsd = others.find((o) => o.source === 'priceline')?.maxUsd ?? 0;
  const apifyUsd = totalUsd == null ? null : Math.max(0, totalUsd - pricelineUsd);
  const pricelinePlan = others.find((o) => o.source === 'priceline' && !o.overnight && (o.planCallsPerMonth ?? 0) > 0);
  const subtitle = [
    useSky ? 'Each place is a paid Skyscanner search on Apify, once per pickup date' : null,
    ...others.map((o) => SOURCE_BILLING[o.source]),
  ]
    .filter(Boolean)
    .join('. ');

  return (
    <dialog
      ref={ref}
      className="dialog"
      aria-labelledby="run-cost-title"
      onClose={onClose}
      // A click on the backdrop lands on the <dialog> itself.
      onClick={(ev) => ev.target === ev.currentTarget && onClose()}
    >
      <div className="dialog__body">
        <h2 id="run-cost-title" className="dialog__title">
          Run this scan now?
        </h2>
        <p className="dialog__sub">{e ? `${subtitle}.` : 'Each place is searched once per pickup date.'}</p>

        {estimate.isPending && (
          <div className="cost-estimate" aria-busy="true">
            <div className="skeleton cost-estimate__skeleton" />
            <p className="muted">Working out the cost…</p>
          </div>
        )}

        {estimate.isError && (
          <p className="form-error" role="alert">
            Could not work out the cost: {estimate.error.message}
          </p>
        )}

        {e && (
          <div className="cost-estimate">
            <div className="cost-estimate__total">
              <span className="cost-estimate__label">Estimated cost</span>
              <span className="cost-estimate__value">{totalUsd == null ? 'Unknown' : `≈ ${usd(totalUsd)}`}</span>
              <span className="cost-estimate__basis">
                {useSky ? basisText(e) : "From each site's price per search."}
                {others.some((o) => o.source === 'kayak') && ' KAYAK is counted at its most (every search returning all offers).'}
              </span>
            </div>

            <dl className="cost-estimate__rows">
              {useSky && (
                <div>
                  <dt>{others.length > 0 ? 'Skyscanner searches' : (e.pickupDates ?? 1) > 1 ? 'Searches' : 'Places to search'}</dt>
                  <dd>
                    {(e.pickupDates ?? 1) > 1 && (
                      <span className="muted">
                        {e.placesSearched} places × {e.pickupDates} pickup dates ={' '}
                      </span>
                    )}
                    {e.searchesTotal ?? e.places}
                    {e.perPlaceUsd !== null && <span className="muted"> × ~{usd(e.perPlaceUsd)}</span>}
                  </dd>
                </div>
              )}
              {others.map((o) =>
                o.overnight ? (
                  <div key={o.source}>
                    <dt>{SOURCE_NAME[o.source]}, every branch</dt>
                    <dd>
                      {o.overnight.branchesKnown !== null ? `${o.overnight.branchesKnown} branches` : 'Every branch in the area'}
                      <span className="muted">
                        {' '}
                        {o.overnight.schedule === 'paced' ? (
                          <>
                            · starts with the scan, slowly with breaks, up to {o.overnight.maxBranchesPerNight} a day
                            {o.overnight.hours != null && ` · about ${o.overnight.hours} ${o.overnight.hours === 1 ? 'hour' : 'hours'}`}
                          </>
                        ) : (
                          <>
                            · {clockLabel(o.overnight.window.start)}-{clockLabel(o.overnight.window.end)} ET, up to{' '}
                            {o.overnight.maxBranchesPerNight} a night
                            {o.overnight.nights !== null && ` · about ${o.overnight.nights} ${o.overnight.nights === 1 ? 'night' : 'nights'}`}
                          </>
                        )}
                        {o.overnight.directoryToBuild.length > 0 && ` · first lists the branches of ${o.overnight.directoryToBuild.join(', ')}`}
                        {' '}· free (hosted browser time)
                      </span>
                    </dd>
                  </div>
                ) : (
                <div key={o.source}>
                  <dt>{SOURCE_NAME[o.source]} searches</dt>
                  <dd>
                    {((o.pickupDates ?? e.pickupDates ?? 1) > 1 || (o.rentalLengths ?? 1) > 1) && (
                      <span className="muted">
                        {o.places ?? e.placesSearched} places × {o.pickupDates ?? e.pickupDates} pickup dates
                        {(o.rentalLengths ?? 1) > 1 && ` × ${o.rentalLengths} rental lengths`} ={' '}
                      </span>
                    )}
                    {o.searches}
                    <span className="muted">
                      {o.perSearchUsd > 0 ? ` × up to ${usd(o.perSearchUsd)} = up to ${usd(o.maxUsd)}` : ' · free'}
                    </span>
                  </dd>
                </div>
                ),
              )}
              {useSky && e.nameChecks > 0 && (
                <div>
                  <dt>
                    New places to name-check
                    {(e.coveredByNameChecks ?? 0) > 0 && (
                      <span className="muted"> (each is also that place's first search)</span>
                    )}
                  </dt>
                  <dd>
                    {e.nameChecks}
                    {e.perNameCheckUsd !== null && <span className="muted"> × {usd(e.perNameCheckUsd)}</span>}
                  </dd>
                </div>
              )}
              {e.estimatedMinutes !== undefined && (
                <div>
                  <dt>Time</dt>
                  <dd>about {durationLabel(e.estimatedMinutes)}</dd>
                </div>
              )}
              {useSky && past && (
                <div>
                  <dt>Past scans of this search (Apify)</dt>
                  <dd>
                    {past.minUsd === past.maxUsd ? usd(past.minUsd) : `${usd(past.minUsd)} – ${usd(past.maxUsd)}`}
                    {past.count > 1 && <span className="muted"> · last {usd(past.lastUsd)}</span>}
                  </dd>
                </div>
              )}
              {useSky && hasCeiling && e.maxUsd !== undefined && (
                <div>
                  <dt>Most it can cost</dt>
                  <dd>{usd(e.maxUsd)}</dd>
                </div>
              )}
            </dl>

            {useSky && (
              <p className="cost-estimate__note">
                {e.maxResultsPerPlace === 1
                  ? 'Every offer is kept, but each search is billed as one row, so the cost barely varies. '
                  : hasCeiling
                    ? `A place costs less when it returns fewer than ${e.maxResultsPerPlace} offers, so scans vary a little. `
                    : 'The cost depends on how many offers each place returns. '}
                {e.nameChecks > 0 && 'Places Skyscanner does not recognise are skipped, which lowers the cost. '}
                Safety cap: {e.runCapUsd > 0 ? `a run stops starting new places at ${usd(e.runCapUsd)}, and ` : ''}
                one place can never charge more than {usd(e.perSearchCapUsd)}.
              </p>
            )}

            {pricelinePlan && (
              <p className="cost-estimate__note">
                Priceline: {(pricelinePlan.planCallsPerMonth ?? 0).toLocaleString('en-US')} calls a month come with the
                RapidAPI plan; only calls past them cost {usd(pricelinePlan.perSearchUsd)} each, so the Priceline figure is
                the most this scan can add.
                {pricelinePlan.planCallsLeft !== undefined &&
                  (pricelinePlan.planCallsLeft > 0 ? (
                    <> About {pricelinePlan.planCallsLeft.toLocaleString('en-US')} are left this month.</>
                  ) : (
                    <>
                      {' '}This month's plan calls are used up
                      {pricelinePlan.planCallsLeft < 0 &&
                        ` (${(-pricelinePlan.planCallsLeft).toLocaleString('en-US')} calls past it so far)`}
                      , so every call is billed.
                    </>
                  ))}
              </p>
            )}
            {pricelinePlan?.planCallsLeft !== undefined &&
              (pricelinePlan.calls ?? pricelinePlan.searches) > pricelinePlan.planCallsLeft && (
              <p className="cost-estimate__warn" role="alert">
                <AlertIcon size={14} /> This scan makes about{' '}
                {(pricelinePlan.calls ?? pricelinePlan.searches).toLocaleString('en-US')} Priceline calls
                {pricelinePlan.planCallsLeft > 0
                  ? ` but only ${pricelinePlan.planCallsLeft.toLocaleString('en-US')} are left on the plan this month; the rest are`
                  : ' and the plan has none left this month; they are all'}{' '}
                billed {usd(pricelinePlan.perSearchUsd)} each
                {pricelinePlan.extraUsd !== undefined ? (
                  <>
                    : about <b>{usd(pricelinePlan.extraUsd)}</b> extra on the RapidAPI bill.
                  </>
                ) : (
                  '.'
                )}
              </p>
            )}

            {account?.limitReached && (
              <p className="cost-estimate__warn cost-estimate__warn--block" role="alert">
                <AlertIcon size={14} /> Apify has paused this account: its monthly usage limit of {usd(account.limitUsd)}{' '}
                is used up ({usd(account.usedUsd)}). This scan will fail until the limit is raised in Apify
                {account.resetsAt ? ` or the new billing period starts after ${resetDay.format(new Date(account.resetsAt))}` : ''}.
              </p>
            )}
            {account && !account.limitReached && apifyUsd != null && account.usedUsd + apifyUsd > account.limitUsd && (
              <p className="cost-estimate__warn">
                <AlertIcon size={14} /> Only {usd(Math.max(0, account.limitUsd - account.usedUsd))} is left of the Apify
                account's {usd(account.limitUsd)} monthly limit, so this scan may stop part-way.
              </p>
            )}

            {e.estimatedMinutes !== undefined && e.estimatedMinutes >= BIG_SCAN_MINUTES && (
              <p className="cost-estimate__warn">
                <AlertIcon size={14} /> Big scan: about {durationLabel(e.estimatedMinutes)}. Other scans, including the
                daily schedule, wait until it ends. You can stop it at any time and keep what it found so far; if the
                server restarts, it picks up where it was. Fewer states, a smaller radius or fewer pickup dates make it
                quicker.
              </p>
            )}
            {others
              .filter((o) => o.source === 'priceline' && !o.overnight && o.searches >= MANY_PRICELINE_CALLS)
              .map((o) => (
                <p key="priceline-calls" className="cost-estimate__warn">
                  <AlertIcon size={14} /> Priceline: {o.searches.toLocaleString('en-US')} searches use about as many
                  calls of the RapidAPI plan's monthly allowance (airports add a few more).
                </p>
              ))}

            {e.priceError && (
              <p className="cost-estimate__warn">
                <AlertIcon size={14} /> Apify price list unavailable ({e.priceError}).
              </p>
            )}
            {busy && (
              <p className="cost-estimate__warn">
                <AlertIcon size={14} /> Another scan is running. Try again when it finishes.
              </p>
            )}
          </div>
        )}
      </div>

      <div className="dialog__actions">
        <button type="button" className="btn btn--ghost" onClick={onClose}>
          Cancel
        </button>
        <button
          type="button"
          className="btn btn--primary"
          disabled={estimate.isPending || busy}
          onClick={onConfirm}
          autoFocus
        >
          {totalUsd != null ? `Run scan · ≈ ${usd(totalUsd)}` : 'Run scan'}
        </button>
      </div>
    </dialog>
  );
}
