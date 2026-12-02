import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { api, type DataCleanupPreview, type DataCleanupStatus, type StoredData } from '../lib/api';
import { dateTime } from '../lib/format';
import { ErrorState } from './States';
import { AlertIcon } from './icons';

const count = (n: number) => n.toLocaleString('en-US');

/** "740 MB", "2.6 GB". */
function sizeLabel(bytes: number): string {
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(1)} GB`;
  if (bytes >= 1e6) return `${Math.round(bytes / 1e6)} MB`;
  return `${Math.max(1, Math.round(bytes / 1e3))} KB`;
}

const day = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
const dayLabel = (iso: string) => day.format(new Date(iso));
const weeksLabel = (w: number) => `${w} ${w === 1 ? 'week' : 'weeks'}`;

function DeleteOldData({ data }: { data: StoredData }) {
  const queryClient = useQueryClient();
  const [weeks, setWeeks] = useState(data.weekChoices.includes(4) ? 4 : data.weekChoices[0]);
  const [preview, setPreview] = useState<DataCleanupPreview | null>(null);

  const check = useMutation({
    mutationFn: () => api.previewDataCleanup(weeks),
    onSuccess: setPreview,
  });
  const start = useMutation({
    mutationFn: () => api.deleteOldData(weeks),
    onSuccess: (s) => {
      queryClient.setQueryData(['data-cleanup-status'], s);
      setPreview(null);
    },
  });
  // Polled only while a delete runs; the totals above are re-read once it ends.
  const status = useQuery({
    queryKey: ['data-cleanup-status'],
    queryFn: async () => {
      const s = await api.dataCleanupStatus();
      if (s.state !== 'running') void queryClient.invalidateQueries({ queryKey: ['stored-data'] });
      return s;
    },
    initialData: data.job,
    staleTime: Number.POSITIVE_INFINITY,
    refetchInterval: (q) => (q.state.data?.state === 'running' ? 3000 : false),
  });
  const job: DataCleanupStatus = status.data;
  const running = job.state === 'running';

  const submit = (e: FormEvent) => {
    e.preventDefault();
    check.mutate();
  };
  const pct = job.planned > 0 ? Math.min(100, (job.deleted / job.planned) * 100) : 0;

  return (
    <form className="stored-data__block" onSubmit={submit}>
      <h3>Delete old data</h3>
      <p className="muted">
        Deletes the offers of your scans that ended more than the chosen time ago. Check first: nothing is deleted
        until you confirm.
      </p>
      <div className="form-grid">
        <label className="field">
          <span className="field__label">Delete data older than</span>
          <select
            value={weeks}
            disabled={running}
            onChange={(e) => {
              setWeeks(Number(e.target.value));
              setPreview(null);
            }}
          >
            {data.weekChoices.map((w) => (
              <option key={w} value={w}>
                {weeksLabel(w)}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="form-actions">
        <button type="submit" className="btn btn--ghost" disabled={check.isPending || running}>
          {check.isPending ? 'Checking…' : 'Check what would be deleted'}
        </button>
      </div>
      {check.isError && (
        <p className="form-error" role="alert">
          {check.error.message}
        </p>
      )}

      {preview && !running && (
        <div className="budget" role="status">
          {preview.offers === 0 ? (
            <p className="budget__note">Nothing to delete: none of your scans older than {weeksLabel(weeks)} has offers left.</p>
          ) : (
            <>
              <div className="budget__figures">
                <span>
                  <strong>{count(preview.offers)}</strong> offers to delete
                </span>
                <span>about {sizeLabel(preview.approxBytes)}</span>
              </div>
              <p className="budget__note">
                From {count(preview.scans)} {preview.scans === 1 ? 'scan' : 'scans'} in {count(preview.searches)}{' '}
                {preview.searches === 1 ? 'search' : 'searches'} that ended before {dayLabel(preview.cutoff)}
                {preview.oldestScan && ` (oldest ${dayLabel(preview.oldestScan)})`}.
              </p>
              <p className="budget__note">
                Always kept: the latest scan of each search
                {preview.keptLatestScans > 0 && ` (${count(preview.keptLatestScans)} older than ${weeksLabel(weeks)})`}, the
                offers your favourites show
                {preview.keptFavouriteOffers > 0 && ` (${count(preview.keptFavouriteOffers)})`}, price history and the scan
                history. Old scans stay listed, without their offers.
              </p>
            </>
          )}
        </div>
      )}
      {preview && preview.offers > 0 && !running && (
        <div className="form-actions">
          <button type="button" className="btn btn--danger" disabled={start.isPending || data.busy} onClick={() => start.mutate()}>
            {start.isPending ? 'Starting…' : `Delete ${count(preview.offers)} offers`}
          </button>
          <span className="muted">This cannot be undone.</span>
        </div>
      )}
      {data.busy && !running && (
        <p className="cost-estimate__warn">
          <AlertIcon size={14} /> Another user's clean-up is running. Try again in a few minutes.
        </p>
      )}
      {start.isError && (
        <p className="form-error" role="alert">
          {start.error.message}
        </p>
      )}

      {running && (
        <div className="budget" role="status">
          <div className="budget__figures">
            <span>
              Deleting… <strong>{count(job.deleted)}</strong> of {count(job.planned)} offers
            </span>
            <span>
              scan {Math.min(job.scansDone + 1, job.scans)} of {job.scans}
            </span>
          </div>
          <div className="budget__bar" role="progressbar" aria-label="Deleted" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)}>
            <span style={{ width: `${pct}%` }} />
          </div>
          <p className="budget__note">It runs on the server: you can leave this page.</p>
        </div>
      )}
      {!running && !preview && job.state === 'done' && job.finishedAt && (
        <p className="form-ok">
          Deleted {count(job.deleted)} offers ({dateTime(job.finishedAt)}).
        </p>
      )}
      {!running && job.state === 'failed' && (
        <p className="form-error" role="alert">
          The clean-up stopped after {count(job.deleted)} offers: {job.error}
        </p>
      )}
    </form>
  );
}

function AutoCleanup({ data }: { data: StoredData }) {
  const queryClient = useQueryClient();
  const [weeks, setWeeks] = useState<number | null>(data.autoWeeks);
  const save = useMutation({
    mutationFn: () => api.setAutoCleanup(weeks),
    onSuccess: (r) => queryClient.setQueryData<StoredData>(['stored-data'], (d) => (d ? { ...d, autoWeeks: r.autoWeeks } : d)),
  });
  const dirty = weeks !== data.autoWeeks;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate();
  };

  return (
    <form className="stored-data__block" onSubmit={submit}>
      <h3>Automatic clean-up</h3>
      <p className="muted">
        Every Sunday at 3 AM (US Eastern) your data older than the chosen time is deleted, keeping the same things as
        above. It waits while a scan runs.
      </p>
      <div className="form-grid">
        <label className="field">
          <span className="field__label">Automatically delete data older than</span>
          <select value={weeks ?? ''} onChange={(e) => setWeeks(e.target.value ? Number(e.target.value) : null)}>
            <option value="">Off</option>
            {data.weekChoices.map((w) => (
              <option key={w} value={w}>
                {weeksLabel(w)}
              </option>
            ))}
          </select>
        </label>
      </div>
      {save.isError && (
        <p className="form-error" role="alert">
          {save.error.message}
        </p>
      )}
      <div className="form-actions">
        <button type="submit" className="btn btn--primary" disabled={!dirty || save.isPending}>
          {save.isPending ? 'Saving…' : 'Save'}
        </button>
        {save.isSuccess && !dirty && <span className="form-ok">Saved</span>}
        {data.lastCleanup && (
          <span className="muted">
            Last clean-up {dateTime(data.lastCleanup.at)}: {count(data.lastCleanup.offers)} offers deleted
          </span>
        )}
      </div>
    </form>
  );
}

/** Account settings: what the user's searches store, deleting old data, and the weekly automatic clean-up. */
export function StoredDataSection() {
  const data = useQuery({ queryKey: ['stored-data'], queryFn: () => api.storedData() });

  if (data.isError) return <ErrorState error={data.error} onRetry={() => void data.refetch()} />;
  const d = data.data;
  return (
    <section className="card section search-form" aria-busy={data.isPending}>
      <h2>Stored data</h2>
      <p className="muted">
        Every scan saves the offers it finds. Deleting old ones keeps the database small. Only your own searches are
        affected.
      </p>
      {!d ? (
        <div className="skeleton cost-estimate__skeleton" />
      ) : (
        <>
          <div className="budget">
            <div className="budget__figures">
              <span>
                <strong>{count(d.stored.offers)}</strong> offers stored
              </span>
              <span>about {sizeLabel(d.stored.approxBytes)}</span>
            </div>
            <p className="budget__note">
              From {count(d.stored.scans)} {d.stored.scans === 1 ? 'scan' : 'scans'} in {count(d.stored.searches)}{' '}
              {d.stored.searches === 1 ? 'search' : 'searches'}
              {d.stored.oldestScan && `, the oldest from ${dayLabel(d.stored.oldestScan)}`}.
            </p>
          </div>
          <DeleteOldData data={d} />
          {/* Keyed on the saved setting so the choice resets to it after a save. */}
          <AutoCleanup key={String(d.autoWeeks)} data={d} />
        </>
      )}
    </section>
  );
}
