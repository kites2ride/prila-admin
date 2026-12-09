import { useEffect, useState } from 'react';
import { Badge, StatusBadge } from './ui';
import { Kpi } from './CustomerRideHistoryModal';
import { useAdminQuery } from '../lib/useAdminQuery';
import { formatDateTime, formatInr } from '../lib/format';

type Pilot = { id: string; name?: string; phone: string; vehicleType?: string; vehicleNumber?: string; kycStatus?: string; shakti?: boolean };

type RideRow = {
  _id: string;
  serviceType: string;
  isShakthi?: boolean;
  status: string;
  cancelReason: string | null;
  cancelledBy: string | null;
  createdAt: string | null;
  pickupAddress: string;
  dropAddress: string;
  finalFarePaise: number;
  pilotEarningPaise: number | null;
  platformFeePaise: number | null;
  paymentMethod: string;
  rating: number | null;
  rider: { id: string; name: string | null; phone: string } | null;
};
type History = {
  summary: {
    totalRides: number;
    completedRides: number;
    cancelledRides: number;
    pilotCancelledRides: number;
    totalFarePaise: number;
    totalPilotEarningsPaise: number;
    totalPlatformFeePaise: number;
    lastRideAt: string | null;
  };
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
const PAYMENTS = [
  { key: '', label: 'All payments' },
  { key: 'cash', label: 'Cash' },
  { key: 'upi', label: 'UPI' },
] as const;
const SERVICE_LABEL: Record<string, string> = { bike: 'Bike', auto: 'Auto', parcel: 'Parcel', logistics: 'Logistics' };
const PAY_LABEL: Record<string, string> = { cash: 'Cash', upi: 'UPI', credits: 'Credits' };
const LIMIT = 20;

/** Centered pop-up: one pilot's trips with all-time fare / earnings / fee totals, for dues reconciliation. */
export function PilotRideHistoryModal({ pilot, onClose }: { pilot: Pilot; onClose: () => void }) {
  const [status, setStatus] = useState('');
  const [service, setService] = useState('');
  const [payment, setPayment] = useState('');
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
  if (payment) qs.set('paymentMethod', payment);
  const { data, error, loading, reload } = useAdminQuery<History>(`/admin/pilots/${pilot.id}/rides?${qs}`);

  const filtered = Boolean(status || service || payment);
  const s = data?.summary;
  const pg = data?.pagination;
  const name = pilot.name || pilot.phone;
  const reset = (fn: () => void) => {
    fn();
    setPage(1);
  };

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
        aria-label={`${name} ride history`}
        className="prila-pop flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-[var(--prila-border)] bg-white shadow-[var(--prila-shadow-pop)]"
      >
        <header className="flex items-start justify-between gap-3 border-b border-[var(--prila-border)] px-5 py-4">
          <div className="min-w-0">
            <h2 className="truncate text-lg font-semibold text-[var(--prila-ink)]">{name}</h2>
            <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-sm text-slate-500">
              <span>{pilot.phone}</span>
              <span className="capitalize">
                {pilot.vehicleType ?? '—'}
                {pilot.vehicleNumber ? ` · ${pilot.vehicleNumber}` : ''}
              </span>
              <StatusBadge status={pilot.kycStatus ? `KYC ${pilot.kycStatus}` : null} />
              {pilot.shakti ? <span className="badge badge-success">Shakthi</span> : null}
            </div>
          </div>
          <button type="button" className="btn btn-secondary btn-sm" aria-label="Close ride history" onClick={onClose}>
            ✕
          </button>
        </header>

        <div className="grid grid-cols-2 gap-3 border-b border-[var(--prila-border)] px-5 py-3 sm:grid-cols-4">
          <Kpi
            label="Total trips"
            value={s ? String(s.totalRides) : '—'}
            sub={s ? `${s.completedRides} done · ${s.cancelledRides} cancelled · ${s.pilotCancelledRides} by pilot` : undefined}
          />
          <Kpi label="Pilot earnings" value={s ? formatInr(s.totalPilotEarningsPaise) : '—'} />
          <Kpi
            label="Gross fare / Fee"
            value={s ? `${formatInr(s.totalFarePaise)} / ${formatInr(s.totalPlatformFeePaise)}` : '—'}
          />
          <Kpi label="Last trip" value={s?.lastRideAt ? formatDateTime(s.lastRideAt) : '—'} />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--prila-border)] px-5 py-3">
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter by status">
            {STATUS_TABS.map((t) => (
              <button
                key={t.key}
                type="button"
                aria-pressed={status === t.key}
                className={`btn btn-sm ${status === t.key ? 'btn-primary' : 'btn-secondary'}`}
                onClick={() => reset(() => setStatus(t.key))}
              >
                {t.label}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap gap-2">
            <select className="field" aria-label="Filter by service" value={service} onChange={(e) => reset(() => setService(e.target.value))}>
              {SERVICES.map((x) => (
                <option key={x.key} value={x.key}>{x.label}</option>
              ))}
            </select>
            <select className="field" aria-label="Filter by payment" value={payment} onChange={(e) => reset(() => setPayment(e.target.value))}>
              {PAYMENTS.map((x) => (
                <option key={x.key} value={x.key}>{x.label}</option>
              ))}
            </select>
          </div>
        </div>

        <div className="min-h-[14rem] flex-1 overflow-auto">
          {error ? (
            <div className="flex flex-col items-center gap-3 px-6 py-12 text-center">
              <p className="text-sm text-red-600" role="alert">{error}</p>
              <button type="button" className="btn btn-secondary" onClick={reload}>Retry</button>
            </div>
          ) : (
            <table className="min-w-full text-left text-sm">
              <thead className="sticky top-0 bg-slate-50 text-xs text-slate-500">
                <tr>
                  <th className="px-4 py-2.5">Booked</th>
                  <th className="px-4 py-2.5">Service</th>
                  <th className="px-4 py-2.5">Route</th>
                  <th className="px-4 py-2.5">Customer</th>
                  <th className="px-4 py-2.5">Fare &amp; Pay</th>
                  <th className="px-4 py-2.5">Status</th>
                </tr>
              </thead>
              <tbody>
                {loading && !data
                  ? Array.from({ length: 5 }, (_, i) => (
                      <tr key={i} aria-hidden="true">
                        {Array.from({ length: 6 }, (_, j) => (
                          <td key={j} className="px-4 py-3"><div className="h-4 animate-pulse rounded bg-slate-200/70" /></td>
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
                          {r.rider ? (
                            <>
                              <div className="font-medium">{r.rider.name || r.rider.phone}</div>
                              {r.rider.name ? <div className="text-xs text-slate-500">{r.rider.phone}</div> : null}
                            </>
                          ) : (
                            <span className="text-slate-500">—</span>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-semibold tabular-nums">{formatInr(r.finalFarePaise)}</div>
                          {r.pilotEarningPaise != null ? (
                            <div className="text-xs tabular-nums text-slate-500">
                              Earned {formatInr(r.pilotEarningPaise)}
                              {r.platformFeePaise != null ? ` · Fee ${formatInr(r.platformFeePaise)}` : ''}
                            </div>
                          ) : null}
                          <div className="text-xs text-slate-500">{PAY_LABEL[r.paymentMethod] ?? r.paymentMethod}</div>
                        </td>
                        <td className="px-4 py-3">
                          <StatusBadge status={r.status} />
                          {r.cancelReason || r.cancelledBy ? (
                            <div className="mt-1 max-w-[12rem] text-xs text-slate-500">
                              {r.cancelledBy ? <span className="capitalize">By {r.cancelledBy}</span> : null}
                              {r.cancelledBy && r.cancelReason ? ' · ' : null}
                              {r.cancelReason}
                            </div>
                          ) : null}
                          {r.rating != null ? <div className="mt-1 text-xs tabular-nums text-slate-500">★ {r.rating.toFixed(1)}</div> : null}
                        </td>
                      </tr>
                    ))}
              </tbody>
            </table>
          )}
          {!error && !loading && data && data.rides.length === 0 ? (
            <p className="px-6 py-12 text-center text-sm text-slate-500">{filtered ? 'No rides match this filter' : 'No rides yet'}</p>
          ) : null}
        </div>

        {pg && pg.total > LIMIT ? (
          <footer className="flex items-center justify-between border-t border-[var(--prila-border)] px-5 py-3 text-sm">
            <span className="tabular-nums text-slate-500">Page {pg.page} of {pg.totalPages} · {pg.total} rides</span>
            <div className="flex gap-2">
              <button type="button" className="btn btn-secondary btn-sm" disabled={page <= 1 || loading} onClick={() => setPage((p) => p - 1)}>Prev</button>
              <button type="button" className="btn btn-secondary btn-sm" disabled={page >= pg.totalPages || loading} onClick={() => setPage((p) => p + 1)}>Next</button>
            </div>
          </footer>
        ) : null}
      </div>
    </div>
  );
}
