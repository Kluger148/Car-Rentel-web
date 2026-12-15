import { useCallback, useMemo, useRef, useState } from 'react';
import type { DealFilters } from '../lib/filters';
import { countActiveFilters, type Facets } from '../lib/filters';
import { CAR_TYPE_GROUPS, type CarType } from '../lib/carType';
import { CLASS_LABEL, minutesLabel, money, shortDate } from '../lib/format';
import { CloseIcon } from './icons';
import { useMobileSheet } from './useMobileSheet';

interface FilterSidebarProps {
  filters: DealFilters;
  facets: Facets;
  onChange: (patch: Partial<DealFilters>) => void;
  onReset: () => void;
  /**
   * Folded by default below the desktop layout so the deals are not pushed below a screen of
   * filters: an inline panel on tablets, a bottom sheet on phones (opened from the search bar too).
   */
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Id of the filter list, for the buttons that open it. */
  panelId: string;
  /** Deals matching the current filters, for the phone sheet's "Show N deals" button. */
  resultCount: number;
  /** Pickup dates the scan priced, with each date's cheapest 30-day average (from the API). */
  pickupDates?: Array<{ date: string; deals: number; cheapestMonthly: string }>;
  /** Where drive times are measured from, for the drive filter's hint. */
  customerAddress?: string | null;
}

/** Longest drive from the customer address, in minutes. */
const DRIVE_OPTIONS: Array<number | null> = [null, 15, 30, 45, 60, 90, 120];

/** Car models listed before "Show all". */
const MODELS_SHOWN = 10;

const SEAT_OPTIONS = [
  { value: null, label: 'Any' },
  { value: 7, label: '7+' },
  { value: 8, label: '8+' },
  { value: 12, label: '12+' },
];

export function FilterSidebar({
  filters,
  facets,
  onChange,
  onReset,
  open,
  onOpenChange,
  panelId,
  resultCount,
  pickupDates = [],
  customerAddress = null,
}: FilterSidebarProps) {
  const close = useCallback(() => onOpenChange(false), [onOpenChange]);
  const closeRef = useRef<HTMLButtonElement>(null);
  useMobileSheet(open, close, closeRef);
  const active = countActiveFilters(filters);
  const range = facets.monthlyRange;
  const sliderMax = range ? Math.max(range.max, 100) : 3000;
  const sliderValue = filters.maxMonthly ?? sliderMax;
  const miles = facets.distanceRange;
  const milesMax = miles ? Math.max(miles.max, miles.min + 5) : 0;

  const toggleCarType = (t: CarType) => {
    const next = filters.carTypes.includes(t) ? filters.carTypes.filter((x) => x !== t) : [...filters.carTypes, t];
    onChange({ carTypes: next });
  };

  // A group's box (Car, SUV, Van) picks all its types, or clears them when all are picked.
  const toggleCarTypeGroup = (types: CarType[]) => {
    const all = types.every((t) => filters.carTypes.includes(t));
    const rest = filters.carTypes.filter((t) => !types.includes(t));
    onChange({ carTypes: all ? rest : [...rest, ...types] });
  };

  // Groups opened with their arrow (a group with some of its types picked stays open anyway).
  const [openGroups, setOpenGroups] = useState<string[]>([]);
  const toggleOpenGroup = (name: string) =>
    setOpenGroups((open) => (open.includes(name) ? open.filter((g) => g !== name) : [...open, name]));

  const toggleModel = (key: string) => {
    const next = filters.models.includes(key) ? filters.models.filter((m) => m !== key) : [...filters.models, key];
    onChange({ models: next });
  };

  // The model list: the most common first; a search box finds any; picked models always show.
  const [modelQuery, setModelQuery] = useState('');
  const [allModels, setAllModels] = useState(false);
  const shownModels = useMemo(() => {
    const q = modelQuery.trim().toLowerCase();
    if (q) return facets.models.filter((m) => m.value.includes(q));
    if (allModels) return facets.models;
    const top = facets.models.slice(0, MODELS_SHOWN);
    const picked = facets.models.filter((m) => filters.models.includes(m.value) && !top.includes(m));
    return [...top, ...picked];
  }, [facets.models, filters.models, modelQuery, allModels]);

  const toggleState = (state: string) => {
    const next = filters.states.includes(state)
      ? filters.states.filter((s) => s !== state)
      : [...filters.states, state];
    onChange({ states: next });
  };

  const toggleSupplier = (supplier: string) => {
    const next = filters.suppliers.includes(supplier)
      ? filters.suppliers.filter((s) => s !== supplier)
      : [...filters.suppliers, supplier];
    onChange({ suppliers: next });
  };

  const toggleSource = (source: string) => {
    const next = filters.sources.includes(source)
      ? filters.sources.filter((s) => s !== source)
      : [...filters.sources, source];
    onChange({ sources: next });
  };

  return (
    <>
      {/* Phones only (CSS): dims the page behind the filter sheet; a tap closes it. */}
      {open && <div className="sheet-backdrop" aria-hidden="true" onClick={close} />}
      <aside className={`card sidebar${open ? ' is-open' : ''}`} aria-label="Filters">
        <div className="sidebar__head">
          <h2>Filters</h2>
          <div className="sidebar__actions">
            {active > 0 && (
              <button type="button" className="btn btn--ghost btn--sm" onClick={onReset}>
                Reset ({active})
              </button>
            )}
            {/* Shown below the desktop layout only, where the filters sit above the deals. */}
            <button
              type="button"
              className="btn btn--ghost btn--sm sidebar__toggle"
              aria-expanded={open}
              aria-controls={panelId}
              onClick={() => onOpenChange(!open)}
            >
              {open ? 'Hide' : 'Show'}
              <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
                <path d="M2.5 4.5 6 8l3.5-3.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </button>
            {/* Phones only: closes the bottom sheet. */}
            <button ref={closeRef} type="button" className="icon-btn sheet-close" aria-label="Close filters" onClick={close}>
              <CloseIcon size={18} />
            </button>
          </div>
        </div>

        <div className="sidebar__body" id={panelId}>
          {range && (
            <div className="filter-group">
              <div className="filter-group__title">Max per 30 days</div>
              <div className="range-value">
                <span>{money(range.min)}</span>
                <strong>{filters.maxMonthly === null ? 'Any' : money(filters.maxMonthly)}</strong>
              </div>
              <input
                type="range"
                min={range.min}
                max={sliderMax}
                step={25}
                value={sliderValue}
                aria-label="Maximum average per 30 days"
                onChange={(e) => {
                  const v = Number(e.target.value);
                  onChange({ maxMonthly: v >= sliderMax ? null : v });
                }}
              />
            </div>
          )}

          {miles && miles.max > miles.min && (
            <div className="filter-group">
              <div className="filter-group__title">Max distance</div>
              <div className="range-value">
                <span>{miles.min} mi</span>
                <strong>{filters.maxDistance === null ? 'Any' : `${filters.maxDistance} mi`}</strong>
              </div>
              <input
                type="range"
                min={miles.min}
                max={milesMax}
                step={5}
                value={filters.maxDistance ?? milesMax}
                aria-label="Maximum distance in miles"
                onChange={(e) => {
                  const v = Number(e.target.value);
                  onChange({ maxDistance: v >= milesMax ? null : v });
                }}
              />
            </div>
          )}

          {/* Only once the deals have drive times (a customer address is set). */}
          {facets.driveRange && (
            <div className="filter-group">
              <div className="filter-group__title">Max drive time</div>
              {customerAddress && <p className="filter-group__hint">From {customerAddress}</p>}
              <div className="chips" style={{ marginTop: 0, gap: 6 }}>
                {DRIVE_OPTIONS.filter((m) => m === null || m < (facets.driveRange?.max ?? 0) + 15).map((m) => (
                  <button
                    key={m ?? 'any'}
                    type="button"
                    className="btn btn--ghost btn--sm"
                    aria-pressed={filters.maxDriveMinutes === m}
                    style={filters.maxDriveMinutes === m ? { borderColor: 'var(--accent)', color: 'var(--accent)' } : undefined}
                    onClick={() => onChange({ maxDriveMinutes: m })}
                  >
                    {m === null ? 'Any' : minutesLabel(m)}
                  </button>
                ))}
              </div>
            </div>
          )}

          {facets.classes.length > 0 && (
            <div className="filter-group">
              <div className="filter-group__title">Vehicle class</div>
              <label className="check">
                <input
                  type="radio"
                  name="vehicleClass"
                  checked={filters.vehicleClass === 'ALL'}
                  onChange={() => onChange({ vehicleClass: 'ALL' })}
                />
                All classes
              </label>
              {facets.classes.map((c) => (
                <label className="check" key={c.value}>
                  <input
                    type="radio"
                    name="vehicleClass"
                    checked={filters.vehicleClass === c.value}
                    onChange={() => onChange({ vehicleClass: c.value })}
                  />
                  {CLASS_LABEL[c.value]}
                  <span className="check__count">{c.count}</span>
                </label>
              ))}
            </div>
          )}

          {facets.carTypes.length > 1 && (
            <div className="filter-group">
              <div className="filter-group__title">Car type</div>
              {CAR_TYPE_GROUPS.map((group) => {
                const rows = facets.carTypes.filter((t) => group.types.includes(t.value));
                if (rows.length === 0) return null;
                const picked = rows.filter((t) => filters.carTypes.includes(t.value)).length;
                const isOpen = openGroups.includes(group.name) || (picked > 0 && picked < rows.length);
                const cheapest = Math.min(...rows.map((t) => t.cheapestMonthly));
                const count = rows.reduce((n, t) => n + t.count, 0);
                return (
                  <div className="type-group" key={group.name}>
                    <div className="type-group__head">
                      <label className="check">
                        <input
                          type="checkbox"
                          checked={picked === rows.length}
                          ref={(el) => {
                            if (el) el.indeterminate = picked > 0 && picked < rows.length;
                          }}
                          onChange={() => toggleCarTypeGroup(rows.map((t) => t.value))}
                        />
                        <span className="type-group__name">{group.name}</span>
                        <span className="check__count" title={`${count} ${count === 1 ? 'deal' : 'deals'}`}>
                          {Number.isFinite(cheapest) ? `from ${money(cheapest.toFixed(2))}` : count}
                        </span>
                      </label>
                      <button
                        type="button"
                        className="type-group__toggle"
                        aria-expanded={isOpen}
                        aria-label={`${isOpen ? 'Hide' : 'Show'} ${group.name} types`}
                        onClick={() => toggleOpenGroup(group.name)}
                      >
                        <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
                          <path d="M2.5 4.5 6 8l3.5-3.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                        </svg>
                      </button>
                    </div>
                    {isOpen &&
                      rows.map((t) => (
                        <label className="check check--sub" key={t.value}>
                          <input type="checkbox" checked={filters.carTypes.includes(t.value)} onChange={() => toggleCarType(t.value)} />
                          <span className="check__text">
                            {t.value}
                            {t.maxSeats !== null && <span className="check__sub">Up to {t.maxSeats} people</span>}
                          </span>
                          <span className="check__count" title={`${t.count} ${t.count === 1 ? 'deal' : 'deals'}`}>
                            {Number.isFinite(t.cheapestMonthly) ? `from ${money(t.cheapestMonthly.toFixed(2))}` : t.count}
                          </span>
                        </label>
                      ))}
                  </div>
                );
              })}
            </div>
          )}

          {/* The models the deals name ("Toyota RAV4"), with how many deals and the cheapest of each. */}
          {facets.models.length > 1 && (
            <div className="filter-group">
              <div className="filter-group__title">Car model</div>
              {facets.models.length > MODELS_SHOWN && (
                <input
                  type="search"
                  className="model-search"
                  placeholder="Find a model, e.g. RAV4"
                  aria-label="Find a car model"
                  value={modelQuery}
                  onChange={(e) => setModelQuery(e.target.value)}
                />
              )}
              {shownModels.map((m) => (
                <label className="check" key={m.value}>
                  <input type="checkbox" checked={filters.models.includes(m.value)} onChange={() => toggleModel(m.value)} />
                  <span className="check__text">
                    {m.label}
                    <span className="check__sub">
                      {m.count} {m.count === 1 ? 'deal' : 'deals'}
                    </span>
                  </span>
                  <span className="check__count">
                    {Number.isFinite(m.cheapestMonthly) ? `from ${money(m.cheapestMonthly.toFixed(2))}` : ''}
                  </span>
                </label>
              ))}
              {shownModels.length === 0 && <p className="filter-group__hint">No model matches “{modelQuery.trim()}”.</p>}
              {!modelQuery.trim() && facets.models.length > MODELS_SHOWN && (
                <button type="button" className="btn btn--ghost btn--sm" onClick={() => setAllModels((v) => !v)}>
                  {allModels ? 'Show fewer' : `Show all ${facets.models.length} models`}
                </button>
              )}
            </div>
          )}

          {/* Only when the search priced more than one rental length (a duration ladder on Priceline). */}
          {facets.durations.length > 1 && (
            <div className="filter-group">
              <div className="filter-group__title">Rental length</div>
              <label className="check">
                <input
                  type="radio"
                  name="durationDays"
                  checked={filters.durationDays === null}
                  onChange={() => onChange({ durationDays: null })}
                />
                Every length
              </label>
              {facets.durations.map((d) => (
                <label className="check" key={d.value}>
                  <input
                    type="radio"
                    name="durationDays"
                    checked={filters.durationDays === d.value}
                    onChange={() => onChange({ durationDays: d.value })}
                  />
                  {d.value} days
                  <span className="check__count" title={`${d.count} deals at this length`}>
                    {Number.isFinite(d.cheapestMonthly) ? `from ${money(d.cheapestMonthly.toFixed(2))}` : d.count}
                  </span>
                </label>
              ))}
            </div>
          )}

          {/* Only when the search priced more than one pickup date (a flexible pickup). */}
          {pickupDates.length > 1 && (
            <div className="filter-group">
              <div className="filter-group__title">Pickup date</div>
              <label className="check">
                <input
                  type="radio"
                  name="pickupDate"
                  checked={filters.pickupDate === null}
                  onChange={() => onChange({ pickupDate: null })}
                />
                Cheapest date for each car
              </label>
              {pickupDates.map((d) => (
                <label className="check" key={d.date}>
                  <input
                    type="radio"
                    name="pickupDate"
                    checked={filters.pickupDate === d.date}
                    onChange={() => onChange({ pickupDate: d.date })}
                  />
                  {shortDate(d.date)}
                  <span className="check__count" title={`${d.deals} cars priced for this date`}>
                    from {money(d.cheapestMonthly)}
                  </span>
                </label>
              ))}
            </div>
          )}

          <div className="filter-group">
            <div className="filter-group__title">Minimum seats</div>
            <div className="chips" style={{ marginTop: 0, gap: 6 }}>
              {SEAT_OPTIONS.map((opt) => (
                <button
                  key={opt.label}
                  type="button"
                  className="btn btn--ghost btn--sm"
                  aria-pressed={filters.minSeats === opt.value}
                  style={
                    filters.minSeats === opt.value
                      ? { borderColor: 'var(--accent)', color: 'var(--accent)' }
                      : undefined
                  }
                  onClick={() => onChange({ minSeats: opt.value })}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {facets.states.length > 1 && (
            <div className="filter-group">
              <div className="filter-group__title">State</div>
              {facets.states.map((s) => (
                <label className="check" key={s.value}>
                  <input
                    type="checkbox"
                    checked={filters.states.includes(s.value)}
                    onChange={() => toggleState(s.value)}
                  />
                  {s.value}
                  <span className="check__count">{s.count}</span>
                </label>
              ))}
            </div>
          )}

          {facets.suppliers.length > 0 && (
            <div className="filter-group">
              <div className="filter-group__title">Rental company</div>
              {facets.suppliers.slice(0, 12).map((s) => (
                <label className="check" key={s.value}>
                  <input
                    type="checkbox"
                    checked={filters.suppliers.includes(s.value)}
                    onChange={() => toggleSupplier(s.value)}
                  />
                  {s.value === 'Unknown' || s.value.trim() === '' ? 'Company not stated' : s.value}
                  <span className="check__count">{s.count}</span>
                </label>
              ))}
            </div>
          )}

          {/* Only when the deals come from more than one site: Skyscanner-only searches look as before. */}
          {facets.sources.length > 1 && (
            <div className="filter-group">
              <div className="filter-group__title">Found on</div>
              {facets.sources.map((s) => (
                <label className="check" key={s.value}>
                  <input
                    type="checkbox"
                    checked={filters.sources.includes(s.value)}
                    onChange={() => toggleSource(s.value)}
                  />
                  {s.value}
                  <span className="check__count">{s.count}</span>
                </label>
              ))}
            </div>
          )}

          <div className="filter-group">
            <div className="filter-group__title">Policies</div>
            <label className="check">
              <input
                type="checkbox"
                checked={filters.unlimitedMileageOnly}
                onChange={(e) => onChange({ unlimitedMileageOnly: e.target.checked })}
              />
              Unlimited mileage only
            </label>
          </div>
        </div>

        {/* Phones only: applies nothing new (filters apply as you change them), just closes the sheet. */}
        <div className="sheet-foot">
          <button type="button" className="btn btn--primary sheet-foot__btn" onClick={close}>
            Show {resultCount} {resultCount === 1 ? 'deal' : 'deals'}
          </button>
        </div>
      </aside>
    </>
  );
}
