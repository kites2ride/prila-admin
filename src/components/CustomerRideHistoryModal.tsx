import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Pager } from './Pager';
import { Badge, StatusBadge } from './ui';
import { useAdminQuery } from '../lib/useAdminQuery';
import { formatDate, formatDateTime, formatInr, formatTime, shortAddress } from '../lib/format';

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

export function Kpi({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="min-w-0 rounded-lg border border-[var(--prila-border)] bg-white p-2.5 sm:px-3 sm:py-2.5">
      <div className="text-xs text-slate-500">{label}</div>
      <div className="mt-0.5 whitespace-nowrap text-base font-semibold tabular-nums sm:text-lg">{value}</div>
      {sub ? <div className="text-xs text-slate-500">{sub}</div> : null}
    </div>
  );
}

/** Phone layout for one ride (< md): replaces the wide table so nothing is clipped or needs sideways scroll. */
export function RideCard({
  service,
  shakthi,
  createdAt,
  id,
  status,
  rating,
  pickup,
  drop,
  party,
  fare,
  pay,
  sub,
  note,
}: {
  service: string;
  shakthi?: boolean;
  createdAt: string | null;
  id: string;
  status: string;
  rating?: number | null;
  pickup: string;
  drop: string;
  party: ReactNode;
  fare: string;
  pay: string;
  sub?: string;
  note?: string;
}) {
  return (
    <li className="rounded-lg border border-[var(--prila-border)] bg-white p-3">
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1">
          <Badge>{service}</Badge>
          {shakthi ? <Badge tone="accent">Shakthi</Badge> : null}
          <span className="text-xs tabular-nums text-slate-500">{formatDateTime(createdAt)}</span>
          <span className="font-mono text-xs text-slate-400">#{id.slice(-6)}</span>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <StatusBadge status={status} />
          {rating != null ? <span className="text-xs tabular-nums text-slate-500">★ {rating.toFixed(1)}</span> : null}
        </div>
      </div>
      <div className="mt-2 space-y-1 text-sm">
        <div className="flex items-start gap-2">
          <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-emerald-500" aria-label="Pickup" role="img" />
          <span className="min-w-0 break-words">{pickup || '—'}</span>
        </div>
        <div className="flex items-start gap-2">
          <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-rose-500" aria-label="Drop" role="img" />
          <span className="min-w-0 break-words text-slate-600">{drop || '—'}</span>
        </div>
      </div>
      <div className="mt-2.5 flex items-start justify-between gap-3 border-t border-[var(--prila-border)] pt-2.5">
        <div className="min-w-0 break-words text-xs">{party}</div>
        <div className="shrink-0 text-right">
          <div className="whitespace-nowrap font-semibold tabular-nums">{fare}</div>
          <div className="text-xs text-slate-500">{pay}</div>
          {sub ? <div className="text-xs tabular-nums text-slate-500">{sub}</div> : null}
        </div>
      </div>
      {note ? <div className="mt-1.5 break-words text-xs text-slate-500">{note}</div> : null}
    </li>
  );
}

/** Brings the rides list back to its first ride. On phones the whole pop-up body scrolls; on wider screens only the list does. */
export function scrollToFirstRide(list: HTMLElement | null) {
  const body = list?.parentElement;
  if (!list || !body) return;
  list.scrollTop = 0;
  body.scrollTop = Math.min(body.scrollTop, list.offsetTop - body.offsetTop);
}

/** Centered pop-up: one customer's ride history with all-time totals and status/service filters. */
export function CustomerRideHistoryModal({ customer, onClose }: { customer: Customer; onClose: () => void }) {
  const [status, setStatus] = useState('');
  const [service, setService] = useState('');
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
  const { data, error, loading, reload } = useAdminQuery<History>(`/admin/customers/${customer.id}/rides?${qs}`);

  const filtered = Boolean(status || service);
  const s = data?.summary;
  const pg = data?.pagination;
  const title = `${customer.name || customer.phone} ride history`;

  // The list got shorter and this page is gone: show the last page that still exists.
  const lastPage = pg ? Math.max(1, Math.ceil(pg.total / limit)) : page;
  useEffect(() => {
    if (page > lastPage) setPage(lastPage);
  }, [page, lastPage]);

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
        aria-label={title}
        className="prila-pop flex h-[94dvh] w-full flex-col overflow-hidden rounded-t-2xl border sm:h-[88dvh] short:!h-[96dvh] sm:w-[92vw] sm:max-w-7xl sm:rounded-2xl border border-[var(--prila-border)] bg-white shadow-[var(--prila-shadow-pop)]"
      >
        <header className="sticky top-0 z-10 flex shrink-0 items-start justify-between gap-3 border-b border-[var(--prila-border)] px-4 py-3 sm:px-5 sm:py-4 short:!py-2">
          <div className="min-w-0">
            <h2 className="truncate text-lg font-semibold text-[var(--prila-ink)]">{customer.name || customer.phone}</h2>
            <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-sm text-slate-500">
              <span>{customer.phone}</span>
              {customer.isStudentEligible ? <span className="badge badge-success">Student</span> : null}
            </div>
          </div>
          <button type="button" className="btn btn-secondary btn-sm min-h-11 min-w-11" aria-label="Close ride history" onClick={onClose}>
            ✕
          </button>
        </header>

        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain">
        <div className="grid shrink-0 grid-cols-2 gap-2 border-b border-[var(--prila-border)] px-3 py-3 sm:grid-cols-4 sm:gap-3 sm:px-5">
          <Kpi label="Total rides" value={s ? String(s.totalRides) : '—'} />
          <Kpi label="Completed" value={s ? String(s.completedRides) : '—'} sub={s ? `${s.cancelledRides} cancelled` : undefined} />
          <Kpi label="Total paid" value={s ? formatInr(s.totalPaidPaise) : '—'} />
          <Kpi label="Last booked" value={s?.lastRideAt ? formatDate(s.lastRideAt) : '—'} sub={s?.lastRideAt ? formatTime(s.lastRideAt) : undefined} />
        </div>

        <div className="flex shrink-0 flex-col gap-2 border-b border-[var(--prila-border)] px-3 py-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:px-5">
          <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0" role="group" aria-label="Filter by status">
            {STATUS_TABS.map((t) => (
              <button
                key={t.key}
                type="button"
                aria-pressed={status === t.key}
                className={`btn btn-sm shrink-0 whitespace-nowrap ${status === t.key ? 'btn-primary' : 'btn-secondary'}`}
                onClick={() => {
                  setStatus(t.key);
                  goTo(1);
                }}
              >
                {t.label}
              </button>
            ))}
          </div>
          <select
            className="field h-9 min-h-0 w-full py-0 sm:h-auto sm:min-h-10 sm:w-auto sm:py-2"
            aria-label="Filter by service"
            value={service}
            onChange={(e) => {
              setService(e.target.value);
              goTo(1);
            }}
          >
            {SERVICES.map((x) => (
              <option key={x.key} value={x.key}>
                {x.label}
              </option>
            ))}
          </select>
        </div>

        <div ref={listRef} className="min-h-[14rem] sm:flex-1 sm:overflow-auto">
          {error ? (
            <div className="flex flex-col items-center gap-3 px-6 py-12 text-center">
              <p className="text-sm text-red-600" role="alert">{error}</p>
              <button type="button" className="btn btn-secondary" onClick={reload}>
                Retry
              </button>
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
                      pickup={shortAddress(r.pickupAddress)}
                      drop={shortAddress(r.dropAddress)}
                      party={
                        r.pilot ? (
                          <>
                            <div className="text-[11px] text-slate-500">Pilot</div>
                            <div className="font-medium">{r.pilot.name || r.pilot.phone}</div>
                            <div className="text-slate-500">
                              {r.pilot.name ? r.pilot.phone : null}
                              {r.pilot.vehicleNumber ? `${r.pilot.name ? ' · ' : ''}${r.pilot.vehicleNumber}` : null}
                            </div>
                          </>
                        ) : (
                          <>
                            <div className="text-[11px] text-slate-500">Pilot</div>
                            <div className="text-slate-500">Unassigned</div>
                          </>
                        )
                      }
                      fare={formatInr(r.finalFarePaise)}
                      pay={PAY_LABEL[r.paymentMethod] ?? r.paymentMethod}
                      sub={r.discountPaise > 0 ? `${formatInr(r.discountPaise)} off` : undefined}
                      note={r.cancelReason ?? undefined}
                    />
                  ))}
            </ul>
            <table className="hidden w-full text-left text-sm xl:table">
              <thead className="sticky top-0 z-[1] bg-slate-50 text-xs text-slate-500">
                <tr>
                  <th className="whitespace-nowrap px-4 py-2.5">Booked</th>
                  <th className="whitespace-nowrap px-4 py-2.5">Service</th>
                  <th className="w-full px-4 py-2.5">Route</th>
                  <th className="whitespace-nowrap px-4 py-2.5">Pilot</th>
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
                          {r.pilot ? (
                            <>
                              <div className="max-w-[14rem] truncate font-medium">{r.pilot.name || r.pilot.phone}</div>
                              <div className="max-w-[14rem] truncate text-xs text-slate-500">
                                {r.pilot.name ? r.pilot.phone : null}
                                {r.pilot.vehicleNumber ? `${r.pilot.name ? ' · ' : ''}${r.pilot.vehicleNumber}` : null}
                              </div>
                            </>
                          ) : (
                            <span className="text-slate-500">Unassigned</span>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3">
                          <div className="flex items-center gap-2">
                            <span className="font-semibold tabular-nums">{formatInr(r.finalFarePaise)}</span>
                            <Badge>{PAY_LABEL[r.paymentMethod] ?? r.paymentMethod}</Badge>
                          </div>
                          <div className="mt-0.5 text-xs tabular-nums text-slate-500">
                            {r.discountPaise > 0 ? `${formatInr(r.discountPaise)} discount` : '—'}
                          </div>
                        </td>
                        <td className="whitespace-nowrap px-4 py-3">
                          <StatusBadge status={r.status} />
                          {r.cancelReason ? <div className="mt-1 max-w-[14rem] truncate text-xs text-slate-500" title={r.cancelReason}>{r.cancelReason}</div> : null}
                        </td>
                      </tr>
                    ))}
              </tbody>
            </table>
            </>
          )}
          {!error && !loading && data && data.rides.length === 0 ? (
            <p className="px-6 py-12 text-center text-sm text-slate-500">
              {filtered ? 'No rides match this filter' : 'No rides yet'}
            </p>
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
