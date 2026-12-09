import { useEffect, useState } from 'react';
import { Badge, StatusBadge } from './ui';
import { useAdminQuery } from '../lib/useAdminQuery';
import { formatDateTime, formatInr } from '../lib/format';

type Customer = { id: string; name: string | null; phone: string; isStudentEligible: boolean };

type RideRow = {
  _id: string;
  serviceType: 'bike' | 'auto' | 'parcel' | 'logistics';
  isShakthi?: boolean;
  status: string;
  cancelReason: string | null;
  createdAt: string | null;
  pickupAddress: string;
  dropAddress: string;
  finalFarePaise: number;
  discountPaise: number;
  paymentMethod: string;
  pilot: { id: string; name: string | null; phone: string; vehicleNumber: string | null } | null;
};
type History = {
  summary: { totalRides: number; completedRides: number; cancelledRides: number; totalPaidPaise: number; lastRideAt: string | null };
  rides: RideRow[];
  pagination: { page: number; limit: number; total: number; totalPages: number };
};

const STATUS_TABS = [
  { key: '', label: 'All' },
  { key: 'completed', label: 'Completed' },
  { key: 'active', label: 'Active' },
  { key: 'cancelled', label: 'Cancelled' },
] as const;
const SERVICES = [
  { key: '', label: 'All services' },
  { key: 'bike', label: 'Bike' },
  { key: 'auto', label: 'Auto' },
  { key: 'parcel', label: 'Parcel' },
  { key: 'logistics', label: 'Logistics' },
] as const;
const SERVICE_LABEL: Record<string, string> = { bike: 'Bike', auto: 'Auto', parcel: 'Parcel', logistics: 'Logistics' };
const PAY_LABEL: Record<string, string> = { cash: 'Cash', upi: 'UPI', credits: 'Credits' };
const LIMIT = 20;

export function Kpi({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-lg border border-[var(--prila-border)] bg-white px-3 py-2.5">
      <div className="text-xs text-slate-500">{label}</div>
      <div className="mt-0.5 text-lg font-semibold tabular-nums">{value}</div>
      {sub ? <div className="text-xs text-slate-500">{sub}</div> : null}
    </div>
  );
}

/** Centered pop-up: one customer's ride history with all-time totals and status/service filters. */
export function CustomerRideHistoryModal({ customer, onClose }: { customer: Customer; onClose: () => void }) {
  const [status, setStatus] = useState('');
  const [service, setService] = useState('');
  const [page, setPage] = useState(1);

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [onClose]);

  const qs = new URLSearchParams({ page: String(page), limit: String(LIMIT) });
  if (status) qs.set('status', status);
  if (service) qs.set('serviceType', service);
  const { data, error, loading, reload } = useAdminQuery<History>(`/admin/customers/${customer.id}/rides?${qs}`);

  const filtered = Boolean(status || service);
  const s = data?.summary;
  const pg = data?.pagination;
  const title = `${customer.name || customer.phone} ride history`;

  return (
    <div
      className="prila-fade fixed inset-0 z-50 flex items-center justify-center overscroll-contain bg-black/50 p-4"
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="prila-pop flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-[var(--prila-border)] bg-white shadow-[var(--prila-shadow-pop)]"
      >
        <header className="flex items-start justify-between gap-3 border-b border-[var(--prila-border)] px-5 py-4">
          <div className="min-w-0">
            <h2 className="truncate text-lg font-semibold text-[var(--prila-ink)]">{customer.name || customer.phone}</h2>
            <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-sm text-slate-500">
              <span>{customer.phone}</span>
              {customer.isStudentEligible ? <span className="badge badge-success">Student</span> : null}
            </div>
          </div>
          <button type="button" className="btn btn-secondary btn-sm" aria-label="Close ride history" onClick={onClose}>
            ✕
          </button>
        </header>

        <div className="grid grid-cols-2 gap-3 border-b border-[var(--prila-border)] px-5 py-3 sm:grid-cols-4">
          <Kpi label="Total rides" value={s ? String(s.totalRides) : '—'} />
          <Kpi label="Completed" value={s ? String(s.completedRides) : '—'} sub={s ? `${s.cancelledRides} cancelled` : undefined} />
          <Kpi label="Total paid" value={s ? formatInr(s.totalPaidPaise) : '—'} />
          <Kpi label="Last booked" value={s?.lastRideAt ? formatDateTime(s.lastRideAt) : '—'} />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--prila-border)] px-5 py-3">
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter by status">
            {STATUS_TABS.map((t) => (
              <button
                key={t.key}
                type="button"
                aria-pressed={status === t.key}
                className={`btn btn-sm ${status === t.key ? 'btn-primary' : 'btn-secondary'}`}
                onClick={() => {
                  setStatus(t.key);
                  setPage(1);
                }}
              >
                {t.label}
              </button>
            ))}
          </div>
          <select
            className="field"
            aria-label="Filter by service"
            value={service}
            onChange={(e) => {
              setService(e.target.value);
              setPage(1);
            }}
          >
            {SERVICES.map((x) => (
              <option key={x.key} value={x.key}>
                {x.label}
              </option>
            ))}
          </select>
        </div>

        <div className="min-h-[14rem] flex-1 overflow-auto">
          {error ? (
            <div className="flex flex-col items-center gap-3 px-6 py-12 text-center">
              <p className="text-sm text-red-600" role="alert">{error}</p>
              <button type="button" className="btn btn-secondary" onClick={reload}>
                Retry
              </button>
            </div>
          ) : (
            <table className="min-w-full text-left text-sm">
              <thead className="sticky top-0 bg-slate-50 text-xs text-slate-500">
                <tr>
                  <th className="px-4 py-2.5">Booked</th>
                  <th className="px-4 py-2.5">Service</th>
                  <th className="px-4 py-2.5">Route</th>
                  <th className="px-4 py-2.5">Pilot</th>
                  <th className="px-4 py-2.5">Paid</th>
                  <th className="px-4 py-2.5">Status</th>
                </tr>
              </thead>
              <tbody>
                {loading && !data
                  ? Array.from({ length: 5 }, (_, i) => (
                      <tr key={i} aria-hidden="true">
                        {Array.from({ length: 6 }, (_, j) => (
                          <td key={j} className="px-4 py-3">
                            <div className="h-4 animate-pulse rounded bg-slate-200/70" />
                          </td>
                        ))}
                      </tr>
                    ))
                  : (data?.rides ?? []).map((r) => (
                      <tr key={r._id} className="border-t border-[var(--prila-border)] align-top">
                        <td className="px-4 py-3">
                          <div className="whitespace-nowrap tabular-nums">{formatDateTime(r.createdAt)}</div>
                          <div className="font-mono text-xs text-slate-500" title={r._id}>#{r._id.slice(-6)}</div>
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex flex-wrap gap-1">
                            <Badge>{SERVICE_LABEL[r.serviceType] ?? r.serviceType}</Badge>
                            {r.isShakthi ? <Badge tone="accent">Shakthi</Badge> : null}
                          </div>
                        </td>
                        <td className="max-w-[16rem] px-4 py-3">
                          <div className="truncate" title={r.pickupAddress}>{r.pickupAddress || '—'}</div>
                          <div className="truncate text-slate-500" title={r.dropAddress}>→ {r.dropAddress || '—'}</div>
                        </td>
                        <td className="px-4 py-3">
                          {r.pilot ? (
                            <>
                              <div className="font-medium">{r.pilot.name || r.pilot.phone}</div>
                              <div className="text-xs text-slate-500">
                                {r.pilot.name ? r.pilot.phone : null}
                                {r.pilot.vehicleNumber ? `${r.pilot.name ? ' · ' : ''}${r.pilot.vehicleNumber}` : null}
                              </div>
                            </>
                          ) : (
                            <span className="text-slate-500">Unassigned</span>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-semibold tabular-nums">{formatInr(r.finalFarePaise)}</div>
                          <div className="text-xs text-slate-500">
                            {PAY_LABEL[r.paymentMethod] ?? r.paymentMethod}
                            {r.discountPaise > 0 ? ` · ${formatInr(r.discountPaise)} off` : ''}
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <StatusBadge status={r.status} />
                          {r.cancelReason ? <div className="mt-1 max-w-[12rem] text-xs text-slate-500">{r.cancelReason}</div> : null}
                        </td>
                      </tr>
                    ))}
              </tbody>
            </table>
          )}
          {!error && !loading && data && data.rides.length === 0 ? (
            <p className="px-6 py-12 text-center text-sm text-slate-500">
              {filtered ? 'No rides match this filter' : 'No rides yet'}
            </p>
          ) : null}
        </div>

        {pg && pg.total > LIMIT ? (
          <footer className="flex items-center justify-between border-t border-[var(--prila-border)] px-5 py-3 text-sm">
            <span className="tabular-nums text-slate-500">
              Page {pg.page} of {pg.totalPages} · {pg.total} rides
            </span>
            <div className="flex gap-2">
              <button type="button" className="btn btn-secondary btn-sm" disabled={page <= 1 || loading} onClick={() => setPage((p) => p - 1)}>
                Prev
              </button>
              <button type="button" className="btn btn-secondary btn-sm" disabled={page >= pg.totalPages || loading} onClick={() => setPage((p) => p + 1)}>
                Next
              </button>
            </div>
          </footer>
        ) : null}
      </div>
    </div>
  );
}
