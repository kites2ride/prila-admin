import { useEffect, useRef, useState } from 'react';
import { Pager } from './Pager';
import { Badge, StatusBadge } from './ui';
import { Kpi, RideCard, scrollToFirstRide } from './CustomerRideHistoryModal';
import { useAdminQuery } from '../lib/useAdminQuery';
import { formatDate, formatDateTime, formatInr, formatTime, shortAddress } from '../lib/format';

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

/** Centered pop-up: one pilot's trips with all-time fare / earnings / fee totals, for dues reconciliation. */
export function PilotRideHistoryModal({ pilot, onClose }: { pilot: Pilot; onClose: () => void }) {
  const [status, setStatus] = useState('');
  const [service, setService] = useState('');
  const [payment, setPayment] = useState('');
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(20);
  const listRef = useRef<HTMLDivElement>(null);
  const goTo = (p: number) => {
    setPage(p);
    scrollToFirstRide(listRef.current);
  };

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [onClose]);

  const qs = new URLSearchParams({ page: String(page), limit: String(limit) });
  if (status) qs.set('status', status);
  if (service) qs.set('serviceType', service);
  if (payment) qs.set('paymentMethod', payment);
  const { data, error, loading, reload } = useAdminQuery<History>(`/admin/pilots/${pilot.id}/rides?${qs}`);

  const filtered = Boolean(status || service || payment);
  const s = data?.summary;
  const pg = data?.pagination;
  const name = pilot.name || pilot.phone;

  // The list got shorter and this page is gone: show the last page that still exists.
  const lastPage = pg ? Math.max(1, Math.ceil(pg.total / limit)) : page;
  useEffect(() => {
    if (page > lastPage) setPage(lastPage);
  }, [page, lastPage]);

  const reset = (fn: () => void) => {
    fn();
    goTo(1);
  };

  return (
    <div
      className="prila-fade fixed inset-0 z-50 flex items-end justify-center overscroll-contain bg-black/50 p-0 sm:items-center sm:p-4"
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`${name} ride history`}
        className="prila-pop flex h-[94dvh] w-full flex-col overflow-hidden rounded-t-2xl border sm:h-[88dvh] short:!h-[96dvh] sm:w-[92vw] sm:max-w-7xl sm:rounded-2xl border border-[var(--prila-border)] bg-white shadow-[var(--prila-shadow-pop)]"
      >
        <header className="sticky top-0 z-10 flex shrink-0 items-start justify-between gap-3 border-b border-[var(--prila-border)] px-4 py-3 sm:px-5 sm:py-4 short:!py-2">
          <div className="min-w-0">
            <h2 className="truncate text-lg font-semibold text-[var(--prila-ink)]">{name}</h2>
            <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-sm text-slate-500">
              <span>{pilot.phone}</span>
              <span aria-hidden="true">·</span>
              <span className="capitalize">
                {pilot.vehicleType ?? '—'}
                {pilot.vehicleNumber ? ` · ${pilot.vehicleNumber}` : ''}
              </span>
              <StatusBadge status={pilot.kycStatus ? `KYC ${pilot.kycStatus}` : null} />
              {pilot.shakti ? <span className="badge badge-success">Shakthi</span> : null}
            </div>
          </div>
          <button type="button" className="btn btn-secondary btn-sm min-h-11 min-w-11" aria-label="Close ride history" onClick={onClose}>
            ✕
          </button>
        </header>

        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain">
        <div className="grid shrink-0 grid-cols-2 gap-2 border-b border-[var(--prila-border)] px-3 py-3 sm:grid-cols-4 sm:gap-3 sm:px-5">
          <Kpi
            label="Total trips"
            value={s ? String(s.totalRides) : '—'}
            sub={s ? `${s.completedRides} done · ${s.cancelledRides} cancelled · ${s.pilotCancelledRides} by pilot` : undefined}
          />
          <Kpi label="Pilot earnings" value={s ? formatInr(s.totalPilotEarningsPaise) : '—'} />
          <Kpi
            label="Gross fare"
            value={s ? formatInr(s.totalFarePaise) : '—'}
            sub={s ? `Platform fee ${formatInr(s.totalPlatformFeePaise)}` : undefined}
          />
          <Kpi label="Last trip" value={s?.lastRideAt ? formatDate(s.lastRideAt) : '—'} sub={s?.lastRideAt ? formatTime(s.lastRideAt) : undefined} />
        </div>

        <div className="flex shrink-0 flex-col gap-2 border-b border-[var(--prila-border)] px-3 py-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:px-5">
          <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0" role="group" aria-label="Filter by status">
            {STATUS_TABS.map((t) => (
              <button
                key={t.key}
                type="button"
                aria-pressed={status === t.key}
                className={`btn btn-sm shrink-0 whitespace-nowrap ${status === t.key ? 'btn-primary' : 'btn-secondary'}`}
                onClick={() => reset(() => setStatus(t.key))}
              >
                {t.label}
              </button>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
            <select className="field h-9 min-h-0 w-full py-0 sm:h-auto sm:min-h-10 sm:w-auto sm:py-2" aria-label="Filter by service" value={service} onChange={(e) => reset(() => setService(e.target.value))}>
              {SERVICES.map((x) => (
                <option key={x.key} value={x.key}>{x.label}</option>
              ))}
            </select>
            <select className="field h-9 min-h-0 w-full py-0 sm:h-auto sm:min-h-10 sm:w-auto sm:py-2" aria-label="Filter by payment" value={payment} onChange={(e) => reset(() => setPayment(e.target.value))}>
              {PAYMENTS.map((x) => (
                <option key={x.key} value={x.key}>{x.label}</option>
              ))}
            </select>
          </div>
        </div>

        <div ref={listRef} className="min-h-[14rem] sm:flex-1 sm:overflow-auto">
          {error ? (
            <div className="flex flex-col items-center gap-3 px-6 py-12 text-center">
              <p className="text-sm text-red-600" role="alert">{error}</p>
              <button type="button" className="btn btn-secondary" onClick={reload}>Retry</button>
            </div>
          ) : (
            <>
            <ul className="grid gap-2.5 p-3 sm:grid-cols-2 xl:hidden">
              {loading && !data
                ? Array.from({ length: 3 }, (_, i) => <li key={i} aria-hidden="true" className="h-28 animate-pulse rounded-lg bg-slate-200/70" />)
                : (data?.rides ?? []).map((r) => (
                    <RideCard
                      key={r._id}
                      service={SERVICE_LABEL[r.serviceType] ?? r.serviceType}
                      shakthi={r.isShakthi}
                      createdAt={r.createdAt}
                      id={r._id}
                      status={r.status}
                      rating={r.rating}
                      pickup={shortAddress(r.pickupAddress)}
                      drop={shortAddress(r.dropAddress)}
                      party={
                        <>
                          <div className="text-[11px] text-slate-500">Customer</div>
                          {r.rider ? (
                            <>
                              <div className="font-medium">{r.rider.name || r.rider.phone}</div>
                              {r.rider.name ? <div className="text-slate-500">{r.rider.phone}</div> : null}
                            </>
                          ) : (
                            <div className="text-slate-500">—</div>
                          )}
                        </>
                      }
                      fare={formatInr(r.finalFarePaise)}
                      pay={PAY_LABEL[r.paymentMethod] ?? r.paymentMethod}
                      sub={
                        r.pilotEarningPaise != null
                          ? `Earned ${formatInr(r.pilotEarningPaise)}${r.platformFeePaise != null ? ` · Fee ${formatInr(r.platformFeePaise)}` : ''}`
                          : undefined
                      }
                      note={
                        r.cancelReason || r.cancelledBy
                          ? `${r.cancelledBy ? `By ${r.cancelledBy}` : ''}${r.cancelledBy && r.cancelReason ? ' · ' : ''}${r.cancelReason ?? ''}`
                          : undefined
                      }
                    />
                  ))}
            </ul>
            <table className="hidden w-full text-left text-sm xl:table">
              <thead className="sticky top-0 z-[1] bg-slate-50 text-xs text-slate-500">
                <tr>
                  <th className="whitespace-nowrap px-4 py-2.5">Booked</th>
                  <th className="whitespace-nowrap px-4 py-2.5">Service</th>
                  <th className="w-full px-4 py-2.5">Route</th>
                  <th className="whitespace-nowrap px-4 py-2.5">Customer</th>
                  <th className="whitespace-nowrap px-4 py-2.5">Fare &amp; Pay</th>
                  <th className="whitespace-nowrap px-4 py-2.5">Status</th>
                </tr>
              </thead>
              <tbody>
                {loading && !data
                  ? Array.from({ length: 8 }, (_, i) => (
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
                        <td className="whitespace-nowrap px-4 py-3">
                          <div className="tabular-nums">{formatDateTime(r.createdAt)}</div>
                          <div className="font-mono text-xs text-slate-500" title={r._id}>#{r._id.slice(-6)}</div>
                        </td>
                        <td className="whitespace-nowrap px-4 py-3">
                          <div className="flex gap-1">
                            <Badge>{SERVICE_LABEL[r.serviceType] ?? r.serviceType}</Badge>
                            {r.isShakthi ? <Badge tone="accent">Shakthi</Badge> : null}
                          </div>
                        </td>
                        <td className="w-full max-w-0 px-4 py-3">
                          <div className="truncate" title={r.pickupAddress}>{shortAddress(r.pickupAddress) || '—'}</div>
                          <div className="truncate text-slate-500" title={r.dropAddress}>→ {shortAddress(r.dropAddress) || '—'}</div>
                        </td>
                        <td className="whitespace-nowrap px-4 py-3">
                          {r.rider ? (
                            <>
                              <div className="max-w-[14rem] truncate font-medium">{r.rider.name || r.rider.phone}</div>
                              {r.rider.name ? <div className="text-xs text-slate-500">{r.rider.phone}</div> : null}
                            </>
                          ) : (
                            <span className="text-slate-500">—</span>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3">
                          <div className="flex items-center gap-2">
                            <span className="font-semibold tabular-nums">{formatInr(r.finalFarePaise)}</span>
                            <Badge>{PAY_LABEL[r.paymentMethod] ?? r.paymentMethod}</Badge>
                          </div>
                          <div className="mt-0.5 text-xs tabular-nums text-slate-500">
                            {r.pilotEarningPaise != null
                              ? `Earned ${formatInr(r.pilotEarningPaise)}${r.platformFeePaise != null ? ` · Fee ${formatInr(r.platformFeePaise)}` : ''}`
                              : '—'}
                          </div>
                        </td>
                        <td className="whitespace-nowrap px-4 py-3">
                          <StatusBadge status={r.status} />
                          {r.cancelReason || r.cancelledBy ? (
                            <div className="mt-1 max-w-[14rem] truncate text-xs text-slate-500" title={`${r.cancelledBy ? `By ${r.cancelledBy}` : ''} ${r.cancelReason ?? ''}`}>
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
            </>
          )}
          {!error && !loading && data && data.rides.length === 0 ? (
            <p className="px-6 py-12 text-center text-sm text-slate-500">{filtered ? 'No rides match this filter' : 'No rides yet'}</p>
          ) : null}
        </div>
        </div>

        {pg && pg.total > 0 ? (
          <footer className="sticky bottom-0 shrink-0 border-t border-[var(--prila-border)] px-4 py-3 sm:px-5 short:!py-1.5">
            <Pager
              page={page}
              limit={limit}
              total={pg.total}
              onPage={goTo}
              onLimit={(n) => {
                setLimit(n);
                goTo(1);
              }}
              busy={loading}
              noun="rides"
            />
          </footer>
        ) : null}
      </div>
    </div>
  );
}
