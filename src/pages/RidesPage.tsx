import { useState } from 'react';
import { ListPage } from '../components/ListPage';
import { StatusBadge, statusLabel } from '../components/ui';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { RideChatLog } from '../components/RideChatLog';
import { adminFetch, AdminApiError } from '../lib/adminFetch';
import { useAdminQuery } from '../lib/useAdminQuery';
import { useStickyState } from '../lib/useStickyState';
import { formatDateTime, formatInr } from '../lib/format';

type RideRow = {
  id: string;
  status: string;
  serviceType: string;
  fareTotalPaise?: number;
  shakti?: boolean;
  pickup?: { name?: string; address?: string };
  drop?: { name?: string; address?: string };
  paymentMethod?: string;
  shakthiRequested?: boolean;
  rider?: { id: string; name: string | null; phone: string | null } | null;
  pilot?: {
    id: string;
    name: string | null;
    phone: string | null;
    vehicleType: string | null;
    vehicleNumber: string | null;
  } | null;
  createdAt?: string;
  updatedAt?: string;
  timeline?: Array<{ at: string; from?: string; to: string; actor?: string }>;
  startOtp?: string;
  riderId?: string;
  pilotId?: string | null;
  paymentStatus?: string;
  payAt?: 'pickup' | 'drop' | null;
  paymentIssue?: {
    code: string;
    at: string;
    resolvedAt?: string | null;
    resolvedBy?: string | null;
    resolutionNote?: string | null;
  } | null;
  pilotCancelCount?: number;
};

/** Statuses after which nothing more happens. Anything else is a live ride. */
const TERMINAL = ['completed', 'paid', 'cancelled_by_rider', 'cancelled_by_pilot', 'cancelled_by_system', 'no_pilot_found'];
/** A live ride with no update (status change or pilot GPS) for this long looks stuck. */
const STUCK_AFTER_MS = 30 * 60_000;
const CANCEL_REASONS = ['Ops cancel', 'Pilot unreachable', 'Customer unreachable', 'Stuck / inactive ride', 'Duplicate ride'];

function isStuck(r: Pick<RideRow, 'status' | 'updatedAt'>): boolean {
  if (TERMINAL.includes(r.status) || !r.updatedAt) return false;
  return Date.now() - new Date(r.updatedAt).getTime() > STUCK_AFTER_MS;
}

function StuckBadge({ updatedAt }: { updatedAt?: string }) {
  return (
    <span className="badge badge-warn ml-2" title={updatedAt ? `No update since ${formatDateTime(updatedAt)}` : undefined}>
      Stuck
    </span>
  );
}

const SERVICE_LABEL: Record<string, string> = { bike: 'Bike', auto: 'Auto', parcel: 'Parcel', logistics: 'Logistics' };
const PAYMENT_LABEL: Record<string, string> = { cash: 'Cash', upi: 'UPI' };
const cap = (v: string) => v.charAt(0).toUpperCase() + v.slice(1);

/** Small muted id; click copies it for support lookups. */
function CopyId({ id }: { id: string }) {
  return (
    <button
      type="button"
      className="mt-0.5 block break-all text-left text-[11px] text-slate-400 hover:text-slate-600"
      title="Click to copy ID"
      onClick={() => void navigator.clipboard?.writeText(id)}
    >
      ID {id}
    </button>
  );
}

const ISSUE_FILTER = '__payment_issue';
const ISSUE_LABEL: Record<string, string> = {
  receiver_refused: "Receiver didn't pay",
  rider_refused: "Customer didn't pay",
  other: 'Cash not collected',
};

type RideList = {
  items: RideRow[];
  page: number;
  limit: number;
  total: number;
};

export function RidesPage() {
  const [page, setPage] = useStickyState('rides_page', 1);
  const [status, setStatus] = useStickyState('rides_status', '');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [outcome, setOutcome] = useState<'collected' | 'waived'>('collected');
  const [resolveErr, setResolveErr] = useState<string | null>(null);
  const limit = 20;

  const qs = new URLSearchParams({ page: String(page), limit: String(limit) });
  const issues = status === ISSUE_FILTER;
  if (status && !issues) qs.set('status', status);
  const { data, error, loading, reload } = useAdminQuery<RideList>(
    issues ? `/admin/rides/payment-issues?${qs}` : `/admin/rides?${qs}`,
  );

  const [actionErr, setActionErr] = useState<string | null>(null);

  async function resolveIssue() {
    if (!selectedId) return;
    if (note.trim().length < 3) {
      setResolveErr('Write what happened (e.g. "Sender paid by UPI").');
      return;
    }
    setBusy(true);
    setResolveErr(null);
    try {
      await adminFetch(`/admin/rides/${selectedId}/payment-issue/resolve`, {
        method: 'POST',
        body: JSON.stringify({ note: note.trim(), outcome }),
      });
      setNote('');
      setOutcome('collected');
      reload();
      detail.reload();
    } catch (e) {
      if (e instanceof AdminApiError && e.status === 409) {
        setResolveErr('This ride was changed by someone else. It was refreshed: check it before trying again.');
        reload();
        detail.reload();
      } else {
        setResolveErr(e instanceof Error ? e.message : 'Could not save');
      }
    } finally {
      setBusy(false);
    }
  }

  const detail = useAdminQuery<RideRow>(selectedId ? `/admin/rides/${selectedId}` : null);

  function closeCancel() {
    setCancelOpen(false);
    setCancelReason('');
  }

  async function confirmCancel() {
    if (!selectedId) return;
    setBusy(true);
    try {
      await adminFetch(`/admin/rides/${selectedId}/cancel`, {
        method: 'POST',
        body: JSON.stringify({ reasonCode: 'admin_cancel', reasonText: cancelReason.trim() || 'Ops cancel' }),
      });
      closeCancel();
      setActionErr(null);
      reload();
      detail.reload();
    } catch (e) {
      // 409 = the ride already moved on (the pilot finished it, the customer cancelled, another admin cancelled).
      closeCancel();
      setActionErr(
        e instanceof AdminApiError && e.status === 409
          ? 'This ride already changed (finished or cancelled by someone else). It was refreshed.'
          : e instanceof Error
            ? e.message
            : 'Could not cancel the ride',
      );
      reload();
      detail.reload();
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {actionErr ? <div className="alert alert-danger mb-3">{actionErr}</div> : null}
      <ListPage
        title="Rides"
        page={page}
        limit={limit}
        total={data?.total ?? 0}
        onPage={setPage}
        loading={loading}
        error={error}
        filters={
          <select
            className="field w-full sm:w-auto"
            aria-label="Filter by status"
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
              setPage(1);
            }}
          >
            <option value="">All statuses</option>
            <option value={ISSUE_FILTER}>Payment not collected</option>
            {[
              'searching',
              'pilot_arriving',
              'pilot_arrived',
              'in_progress',
              'completed',
              'no_pilot_found',
              'cancelled_by_rider',
              'cancelled_by_pilot',
              'cancelled_by_system',
            ].map((s) => (
              <option key={s} value={s}>
                {statusLabel(s)}
              </option>
            ))}
          </select>
        }
      >
        <div className="space-y-2 md:hidden">
          {(data?.items ?? []).map((row) => (
            <div
              key={row.id}
              role="button"
              tabIndex={0}
              aria-label={`Open ride ${row.id}`}
              className="surface cursor-pointer p-3"
              onClick={() => setSelectedId(row.id)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  setSelectedId(row.id);
                }
              }}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 text-sm font-medium text-[var(--prila-ink)]">
                  <span className="block truncate">{row.pickup?.name ?? '—'}</span>
                  <span className="block truncate text-slate-500">→ {row.drop?.name ?? '—'}</span>
                </div>
                <div className="whitespace-nowrap font-semibold tabular-nums">{formatInr(row.fareTotalPaise)}</div>
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
                <StatusBadge status={row.status} />
                {isStuck(row) ? <StuckBadge updatedAt={row.updatedAt} /> : null}
                {row.paymentIssue && !row.paymentIssue.resolvedAt ? (
                  <span className="badge badge-warn">{ISSUE_LABEL[row.paymentIssue.code] ?? 'Cash not collected'}</span>
                ) : null}
                <span>{SERVICE_LABEL[row.serviceType] ?? row.serviceType}</span>
                {row.shakti ? <span className="badge badge-accent">Shakti</span> : null}
                <span className="whitespace-nowrap">· {row.createdAt ? formatDateTime(row.createdAt) : '—'}</span>
              </div>
            </div>
          ))}
        </div>
        <div className="surface hidden overflow-x-auto md:block">
          <table className="min-w-full text-left text-sm">
            <thead className="bg-slate-50 text-xs text-slate-500">
              <tr>
                <th className="px-4 py-3">When</th>
                <th className="px-4 py-3">Service</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Route</th>
                <th className="px-4 py-3 text-right">Fare</th>
              </tr>
            </thead>
            <tbody>
              {!loading && (data?.items ?? []).length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-12 text-center text-sm text-slate-500">
                    No rides match these filters. Try another status or clear the filter.
                  </td>
                </tr>
              ) : null}
              {(data?.items ?? []).map((row) => (
                <tr
                  key={row.id}
                  className="cursor-pointer focus-visible:bg-violet-50"
                  tabIndex={0}
                  aria-label={`Open ride ${row.id}`}
                  onClick={() => setSelectedId(row.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setSelectedId(row.id);
                    }
                  }}
                >
                  <td className="px-4 py-3 text-slate-500 whitespace-nowrap">
                    {row.createdAt ? formatDateTime(row.createdAt) : '—'}
                  </td>
                  <td className="px-4 py-3">
                    {row.serviceType}
                    {row.shakti ? (
                      <span className="badge badge-accent ml-2">Shakti</span>
                    ) : null}
                  </td>
                  <td className="px-4 py-3">
                    <StatusBadge status={row.status} />
                    {isStuck(row) ? <StuckBadge updatedAt={row.updatedAt} /> : null}
                    {row.paymentIssue && !row.paymentIssue.resolvedAt ? (
                      <span className="badge badge-warn ml-2">
                        {ISSUE_LABEL[row.paymentIssue.code] ?? 'Cash not collected'}
                      </span>
                    ) : null}
                  </td>
                  <td className="px-4 py-3 text-slate-600">
                    {row.pickup?.name ?? '—'} → {row.drop?.name ?? '—'}
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 text-right font-medium tabular-nums">{formatInr(row.fareTotalPaise)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </ListPage>

      {selectedId ? (
        <div className="fixed inset-0 z-40 flex justify-end bg-black/30" onClick={() => setSelectedId(null)}>
          <aside
            className="h-dvh max-h-dvh w-full overflow-y-auto overscroll-contain bg-white shadow-xl sm:max-w-md"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sticky top-0 z-10 flex items-start justify-between gap-3 border-b border-[var(--prila-border)] bg-white px-5 py-3">
              <div>
                <h2 className="text-[15px] font-semibold text-[var(--prila-ink)]">Ride detail</h2>
                <p className="text-xs text-slate-500 break-all">{selectedId}</p>
              </div>
              <button type="button" className="btn btn-secondary min-h-11 shrink-0" onClick={() => setSelectedId(null)}>
                Close
              </button>
            </div>
            <div className="px-5 pb-5">
            {detail.loading ? <p className="mt-4 text-sm text-slate-500">Loading…</p> : null}
            {detail.error ? <p className="mt-4 text-sm text-red-600">{detail.error}</p> : null}
            {detail.data ? (
              <div className="mt-4 space-y-3 text-sm">
                <div>
                  <span className="text-slate-500">Status</span>
                  <div className="mt-0.5">
                    <StatusBadge status={detail.data.status} />
                    {isStuck(detail.data) ? <StuckBadge updatedAt={detail.data.updatedAt} /> : null}
                    <span className="badge ml-2">
                      {SERVICE_LABEL[detail.data.serviceType] ?? cap(detail.data.serviceType)}
                    </span>
                    {detail.data.shakthiRequested || detail.data.shakti ? (
                      <span className="badge badge-accent ml-2">Shakthi</span>
                    ) : null}
                  </div>
                </div>
                <div>
                  <span className="text-slate-500">Route</span>
                  <div>{detail.data.pickup?.address || detail.data.pickup?.name || '—'}</div>
                  <div className="text-slate-500">↓</div>
                  <div>{detail.data.drop?.address || detail.data.drop?.name || '—'}</div>
                </div>
                <div>
                  <span className="text-slate-500">Fare</span>
                  <div>
                    {[
                      formatInr(detail.data.fareTotalPaise),
                      detail.data.paymentMethod ? (PAYMENT_LABEL[detail.data.paymentMethod] ?? cap(detail.data.paymentMethod)) : null,
                      detail.data.paymentStatus ? cap(detail.data.paymentStatus) : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                    {detail.data.payAt ? ` · parcel, pay at ${detail.data.payAt}` : ''}
                  </div>
                </div>
                {detail.data.pilotCancelCount ? (
                  <div className="rounded-xl bg-slate-50 p-3 text-slate-700">
                    {detail.data.pilotCancelCount === 1 ? 'A pilot' : `${detail.data.pilotCancelCount} pilots`} cancelled
                    after accepting; the ride was offered again automatically.
                  </div>
                ) : null}
                {detail.data.paymentIssue ? (
                  <div className="rounded-xl border border-amber-200 bg-amber-50 p-3">
                    <div className="font-semibold text-amber-900">
                      {ISSUE_LABEL[detail.data.paymentIssue.code] ?? 'Cash not collected'} ·{' '}
                      {formatInr(detail.data.fareTotalPaise)}
                    </div>
                    <div className="text-xs text-amber-800">
                      {formatDateTime(detail.data.paymentIssue.at)} · follow up with the sender / customer
                    </div>
                    {detail.data.paymentIssue.resolvedAt ? (
                      <div className="mt-2 text-sm text-slate-700">
                        Resolved by {detail.data.paymentIssue.resolvedBy} on{' '}
                        {formatDateTime(detail.data.paymentIssue.resolvedAt)}:{' '}
                        {detail.data.paymentIssue.resolutionNote}
                      </div>
                    ) : (
                      <div className="mt-3 space-y-2">
                        <label className="block text-xs font-medium text-amber-900" htmlFor="resolve-note">
                          What happened? (required)
                        </label>
                        <input
                          id="resolve-note"
                          className="field w-full"
                          placeholder="e.g. Sender paid ₹50 by UPI"
                          value={note}
                          onChange={(e) => setNote(e.target.value)}
                        />
                        <label className="block text-xs font-medium text-amber-900" htmlFor="resolve-outcome">
                          Outcome
                        </label>
                        <select
                          id="resolve-outcome"
                          className="field w-full"
                          value={outcome}
                          onChange={(e) => setOutcome(e.target.value as 'collected' | 'waived')}
                        >
                          <option value="collected">Collected — cash was received</option>
                          <option value="waived">Waived — forgive the pilot's disputed dues</option>
                        </select>
                        <p className="text-xs text-amber-800">
                          Collected: the cash was recovered, so the pilot's disputed dues are cleared normally. Waived:
                          the cash is written off and the pilot's disputed dues are forgiven.
                        </p>
                        {resolveErr ? <p className="text-xs text-red-600">{resolveErr}</p> : null}
                        <button
                          type="button"
                          className="btn btn-warn btn-sm"
                          disabled={busy}
                          onClick={() => void resolveIssue()}
                        >
                          Mark resolved
                        </button>
                      </div>
                    )}
                  </div>
                ) : null}
                <div>
                  <span className="text-slate-500">Customer</span>
                  <div className="font-medium">
                    {detail.data.rider?.name || detail.data.rider?.phone || 'Unknown customer'}
                  </div>
                  {detail.data.rider?.name && detail.data.rider.phone ? (
                    <div className="text-slate-600">{detail.data.rider.phone}</div>
                  ) : null}
                  {detail.data.riderId ? <CopyId id={detail.data.riderId} /> : null}
                </div>
                <div>
                  <span className="text-slate-500">Pilot</span>
                  {detail.data.pilot ? (
                    <>
                      <div className="font-medium">
                        {detail.data.pilot.name || detail.data.pilot.phone || 'Unknown pilot'}
                      </div>
                      {detail.data.pilot.name && detail.data.pilot.phone ? (
                        <div className="text-slate-600">{detail.data.pilot.phone}</div>
                      ) : null}
                      {detail.data.pilot.vehicleType || detail.data.pilot.vehicleNumber ? (
                        <div className="text-slate-600">
                          {[detail.data.pilot.vehicleType && cap(detail.data.pilot.vehicleType), detail.data.pilot.vehicleNumber]
                            .filter(Boolean)
                            .join(' · ')}
                        </div>
                      ) : null}
                      <CopyId id={detail.data.pilot.id} />
                    </>
                  ) : (
                    <div className="text-slate-400">Unassigned</div>
                  )}
                </div>
                <div>
                  <span className="text-slate-500">Timeline</span>
                  <ol className="mt-2 space-y-2 border-l border-slate-200 pl-3">
                    {(detail.data.timeline ?? []).map((t, i) => (
                      <li key={`${t.at}-${i}`}>
                        <div className="font-medium">
                          {t.from ? `${statusLabel(t.from)} → ` : ''}
                          {statusLabel(t.to)}
                        </div>
                        <div className="text-xs text-slate-500">
                          {formatDateTime(t.at)} · {t.actor ?? 'system'}
                        </div>
                      </li>
                    ))}
                  </ol>
                </div>
                <RideChatLog rideId={detail.data.id} />
                {!TERMINAL.includes(detail.data.status) ? (
                  <button
                    type="button"
                    className="btn btn-danger mt-4 w-full"
                    onClick={() => setCancelOpen(true)}
                    disabled={busy}
                  >
                    Cancel ride
                  </button>
                ) : null}
              </div>
            ) : null}
            </div>
          </aside>
        </div>
      ) : null}

      <ConfirmDialog
        open={cancelOpen}
        title="Cancel this ride?"
        body="This ends the ride now, frees the pilot and tells the customer. No cancellation fee is charged. It cannot be undone."
        confirmLabel={busy ? 'Cancelling…' : 'Cancel ride'}
        danger
        onCancel={closeCancel}
        onConfirm={() => void confirmCancel()}
      >
        <div className="mt-4">
          <label htmlFor="cancel-reason" className="text-xs text-slate-600">
            Reason (optional, saved in the ride's history)
          </label>
          <input
            id="cancel-reason"
            className="field mt-1 w-full"
            list="cancel-reasons"
            maxLength={120}
            placeholder="Ops cancel"
            autoComplete="off"
            value={cancelReason}
            onChange={(e) => setCancelReason(e.target.value)}
          />
          <datalist id="cancel-reasons">
            {CANCEL_REASONS.map((r) => (
              <option key={r} value={r} />
            ))}
          </datalist>
        </div>
      </ConfirmDialog>
    </>
  );
}
