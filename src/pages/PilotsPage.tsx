import { useState } from 'react';
import { SlideOver } from '../components/SlideOver';
import { useMediaQuery } from '../lib/useMediaQuery';
import { ListPage } from '../components/ListPage';
import { Avatar, StatusBadge, statusLabel } from '../components/ui';
import { PilotRideHistoryModal } from '../components/PilotRideHistoryModal';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { adminFetch } from '../lib/adminFetch';
import { useAdminQuery } from '../lib/useAdminQuery';
import { useStickyState } from '../lib/useStickyState';
import { formatInr } from '../lib/format';

type PilotRow = {
  id: string;
  phone: string;
  name?: string;
  gender?: 'female' | 'male' | 'other' | null;
  shakti?: boolean;
  vehicleType?: string;
  vehicleNumber?: string;
  kycStatus?: string;
  online?: boolean;
  status: string;
  suspendReason?: string;
  ratingAvg?: number;
  ratingCount?: number;
  duesPaise: number;
  balancePaise: number;
  lifetimeTrips: number;
  rideCount?: number;
  createdAt?: string;
};

type PilotList = { items: PilotRow[]; page: number; limit: number; total: number };

type Wallet = {
  balancePaise: number;
  duesPaise: number;
  disputedDuesPaise?: number;
  pendingBalancePaise?: number;
  maxCashDuesPaise?: number;
  lifetimeGrossPaise: number;
  lifetimeNetPaise: number;
  lifetimeCommissionPaise: number;
  lifetimeTrips: number;
};

export function PilotsPage() {
  const [page, setPage] = useStickyState('pilots_page', 1);
  const [status, setStatus] = useStickyState('pilots_status', '');
  const [shaktiOnly, setShaktiOnly] = useStickyState('pilots_shakti', false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [suspendOpen, setSuspendOpen] = useState(false);
  const [unsuspendOpen, setUnsuspendOpen] = useState(false);
  const [duesOpen, setDuesOpen] = useState(false);
  const [duesRupees, setDuesRupees] = useState('');
  const [duesKey, setDuesKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [historyId, setHistoryId] = useState<string | null>(null);
  const isDesktop = useMediaQuery('(min-width: 1280px)');
  const [limit, setLimit] = useStickyState('pilots_limit', 20);

  const qs = new URLSearchParams({ page: String(page), limit: String(limit) });
  if (status) qs.set('status', status);
  if (shaktiOnly) qs.set('shakti', '1');
  const { data, error, loading, reload } = useAdminQuery<PilotList>(`/admin/pilots?${qs}`);
  const walletQ = useAdminQuery<Wallet>(selectedId ? `/admin/pilots/${selectedId}/wallet` : null);
  const selected = data?.items.find((p) => p.id === selectedId) ?? null;
  const historyOf = data?.items.find((p) => p.id === historyId) ?? null;

  async function setGender(gender: 'female' | 'male' | 'other') {
    if (!selectedId) return;
    setBusy(true);
    try {
      await adminFetch(`/admin/pilots/${selectedId}/gender`, { method: 'PATCH', body: JSON.stringify({ gender }) });
      reload();
    } finally {
      setBusy(false);
    }
  }

  async function suspend() {
    if (!selectedId) return;
    setBusy(true);
    try {
      await adminFetch(`/admin/pilots/${selectedId}/suspend`, {
        method: 'POST',
        body: JSON.stringify({ reason: 'Ops suspension' }),
      });
      setSuspendOpen(false);
      reload();
      walletQ.reload();
    } finally {
      setBusy(false);
    }
  }

  async function unsuspend() {
    if (!selectedId) return;
    setBusy(true);
    try {
      await adminFetch(`/admin/pilots/${selectedId}/unsuspend`, { method: 'POST' });
      setUnsuspendOpen(false);
      reload();
    } finally {
      setBusy(false);
    }
  }

  async function settleDues() {
    if (!selectedId) return;
    const rupees = Number(duesRupees);
    if (!Number.isFinite(rupees) || rupees <= 0) return;
    setBusy(true);
    try {
      await adminFetch(`/admin/pilots/${selectedId}/dues/settle`, {
        method: 'POST',
        body: JSON.stringify({ amountPaise: Math.round(rupees * 100), note: 'Ops dues settle', idempotencyKey: duesKey }),
      });
      setDuesOpen(false);
      setDuesRupees('');
      reload();
      walletQ.reload();
    } finally {
      setBusy(false);
    }
  }

  const detail = (
    <>
      {!selected ? (
              <p className="text-sm text-slate-500">Select a pilot to view wallet and actions.</p>
            ) : (
              <div className="space-y-3">
                <div>
                  <div className="text-lg font-semibold">{selected.name || selected.phone}</div>
                  <div className="text-xs break-all text-slate-500">{selected.id}</div>
                  <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
                    <label htmlFor="pilot-gender" className="text-slate-500">Gender (admin-verified)</label>
                    <select
                      id="pilot-gender"
                      className="field"
                      disabled={busy}
                      value={selected.gender ?? ''}
                      onChange={(e) => e.target.value && void setGender(e.target.value as 'female' | 'male' | 'other')}
                    >
                      <option value="">Not verified</option>
                      <option value="female">Female</option>
                      <option value="male">Male</option>
                      <option value="other">Other</option>
                    </select>
                  </div>
                  {selected.suspendReason ? (
                    <div className="mt-1 text-sm text-red-600">Suspended: {selected.suspendReason}</div>
                  ) : null}
                </div>
                <div className="grid grid-cols-2 gap-2 text-sm">
                  <div className="rounded-xl bg-slate-50 p-3">
                    <div className="text-xs text-slate-500">Balance</div>
                    <div className="font-semibold">{formatInr(walletQ.data?.balancePaise ?? selected.balancePaise)}</div>
                  </div>
                  <div className="rounded-xl bg-slate-50 p-3">
                    <div className="text-xs text-slate-500">Dues</div>
                    <div className="font-semibold">{formatInr(walletQ.data?.duesPaise ?? selected.duesPaise)}</div>
                  </div>
                  <div className="rounded-xl bg-slate-50 p-3">
                    <div className="text-xs text-slate-500">Disputed dues</div>
                    <div className="font-semibold">{formatInr(walletQ.data?.disputedDuesPaise ?? 0)}</div>
                  </div>
                  <div className="rounded-xl bg-slate-50 p-3">
                    <div className="text-xs text-slate-500">Pending balance</div>
                    <div className="font-semibold">{formatInr(walletQ.data?.pendingBalancePaise ?? 0)}</div>
                  </div>
                  <div className="rounded-xl bg-slate-50 p-3">
                    <div className="text-xs text-slate-500">Lifetime trips</div>
                    <div className="font-semibold">{walletQ.data?.lifetimeTrips ?? selected.lifetimeTrips}</div>
                  </div>
                  <div className="rounded-xl bg-slate-50 p-3">
                    <div className="text-xs text-slate-500">Lifetime net</div>
                    <div className="font-semibold">{formatInr(walletQ.data?.lifetimeNetPaise ?? 0)}</div>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2 pt-2">
                  {selected.status === 'suspended' ? (
                    <button
                      type="button"
                      className="btn btn-success"
                      disabled={busy}
                      onClick={() => setUnsuspendOpen(true)}
                    >
                      Unsuspend
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="btn btn-danger"
                      disabled={busy}
                      onClick={() => setSuspendOpen(true)}
                    >
                      Suspend
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={busy || (walletQ.data?.duesPaise ?? selected.duesPaise) <= 0}
                    onClick={() => {
                      setDuesKey(crypto.randomUUID());
                      setDuesOpen(true);
                    }}
                  >
                    Settle dues
                  </button>
                </div>
              </div>
            )}
    </>
  );

  return (
    <>
      <ListPage
        title="Pilots"
        page={page}
        limit={limit}
        total={data?.total ?? 0}
        onPage={setPage}
        onLimit={(n) => {
          setLimit(n);
          setPage(1);
        }}
        loading={loading}
        error={error}
        filters={
          <div className="flex flex-wrap items-center gap-3 [&_select]:w-full sm:[&_select]:w-auto">
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={shaktiOnly}
              onChange={(e) => {
                setShaktiOnly(e.target.checked);
                setPage(1);
              }}
            />
            Shakti pilots only
          </label>
          <select
            className="field"
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
              setPage(1);
            }}
          >
            <option value="">All statuses</option>
            {['active', 'suspended', 'deleted'].map((s) => (
              <option key={s} value={s}>
                {statusLabel(s)}
              </option>
            ))}
          </select>
          </div>
        }
      >
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_20rem]">
          <div className="grid grid-cols-1 gap-2 md:grid-cols-2 xl:hidden">
            {(data?.items ?? []).map((row) => (
              <div
                key={row.id}
                role="button"
                tabIndex={0}
                aria-selected={selectedId === row.id}
                className={`surface cursor-pointer p-3 ${selectedId === row.id ? 'border-[var(--prila-purple)]' : ''}`}
                onClick={() => setSelectedId(row.id)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setSelectedId(row.id);
                  }
                }}
              >
                <div className="flex items-center gap-3">
                  <Avatar name={row.name || row.phone || '?'} />
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-semibold text-[var(--prila-ink)]">{row.name || row.phone}</div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
                      <span className="capitalize">{row.vehicleType ?? '—'}</span>
                      {row.online ? <span className="badge badge-success">Online</span> : null}
                      {row.shakti ? <span className="badge badge-success">Shakti</span> : null}
                    </div>
                  </div>
                  <StatusBadge status={row.status} />
                </div>
                <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                  <div className="text-sm">
                    <span className="text-xs text-slate-500">Dues </span>
                    <span className="whitespace-nowrap font-medium tabular-nums">{formatInr(row.duesPaise)}</span>
                  </div>
                  <button
                    type="button"
                    className={`btn btn-secondary btn-sm min-h-11 tabular-nums ${row.rideCount ? '' : 'text-slate-500'}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      setHistoryId(row.id);
                    }}
                    onKeyDown={(e) => e.stopPropagation()}
                  >
                    {row.rideCount ? `Ride history (${row.rideCount})` : '0 rides'}
                  </button>
                </div>
              </div>
            ))}
          </div>
          <div className="surface hidden overflow-x-auto xl:block">
            <table className="min-w-full text-left text-sm">
              <thead className="bg-slate-50 text-xs text-slate-500">
                <tr>
                  <th className="px-3 py-3">Pilot</th>
                  <th className="px-3 py-3">Status</th>
                  <th className="px-3 py-3 text-right">Rating</th>
                  <th className="px-3 py-3 text-right">Dues</th>
                  <th className="px-3 py-3">Rides</th>
                </tr>
              </thead>
              <tbody>
                {(data?.items ?? []).map((row) => (
                  <tr
                    key={row.id}
                    className={`cursor-pointer focus-visible:bg-violet-50 ${selectedId === row.id ? 'bg-violet-50' : ''}`}
                    tabIndex={0}
                    aria-selected={selectedId === row.id}
                    onClick={() => setSelectedId(row.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setSelectedId(row.id);
                      }
                    }}
                  >
                    <td className="px-3 py-3">
                      <div className="flex items-center gap-3">
                        <Avatar name={row.name || row.phone || '?'} />
                        <div className="min-w-0">
                          <div className="max-w-[11rem] truncate font-semibold text-[var(--prila-ink)]">{row.name || row.phone}</div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
                            <span className="capitalize">{row.vehicleType ?? '—'}</span>
                            <StatusBadge status={row.kycStatus ? `KYC ${row.kycStatus}` : null} />
                            {row.online ? <span className="badge badge-success">Online</span> : null}
                            {row.shakti ? <span className="badge badge-success">Shakti</span> : null}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="px-3 py-3">
                      <StatusBadge status={row.status} />
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums">
                      {row.ratingAvg != null ? `${row.ratingAvg.toFixed(1)} (${row.ratingCount ?? 0})` : '—'}
                    </td>
                    <td className="whitespace-nowrap px-3 py-3 text-right font-medium tabular-nums">{formatInr(row.duesPaise)}</td>
                    <td className="px-3 py-3">
                      <button
                        type="button"
                        className={`btn btn-secondary btn-sm tabular-nums ${row.rideCount ? '' : 'text-slate-500'}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          setHistoryId(row.id);
                        }}
                        onKeyDown={(e) => e.stopPropagation()}
                      >
                        {row.rideCount ? `Ride history (${row.rideCount})` : '0 rides'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {isDesktop ? <div className="surface p-4">{detail}</div> : null}
        </div>
      </ListPage>
      <SlideOver open={!isDesktop && !!selected} title={selected?.name || selected?.phone || 'Pilot'} onClose={() => setSelectedId(null)}>
        {detail}
      </SlideOver>

      {historyOf ? <PilotRideHistoryModal pilot={historyOf} onClose={() => setHistoryId(null)} /> : null}
      <ConfirmDialog
        open={suspendOpen}
        title="Suspend pilot"
        body="Pilot will be forced offline and cannot go online until unsuspended."
        confirmLabel={busy ? 'Working…' : 'Suspend'}
        onConfirm={() => suspend()}
        onCancel={() => setSuspendOpen(false)}
      />
      <ConfirmDialog
        open={unsuspendOpen}
        title="Unsuspend pilot"
        body="Restore active status so the pilot can go online (subject to quality gate)."
        confirmLabel={busy ? 'Working…' : 'Unsuspend'}
        onConfirm={() => unsuspend()}
        onCancel={() => setUnsuspendOpen(false)}
      />
      {duesOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl">
            <h2 className="text-[15px] font-semibold text-[var(--prila-ink)]">Settle dues</h2>
            <p className="mt-2 text-sm text-slate-600">
              Outstanding: {formatInr(walletQ.data?.duesPaise ?? selected?.duesPaise ?? 0)}
            </p>
            <label className="mt-3 block text-sm">
              Amount (₹)
              <input
                className="field mt-1 w-full"
                value={duesRupees}
                onChange={(e) => setDuesRupees(e.target.value)}
                inputMode="numeric"
              />
            </label>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setDuesOpen(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy}
                onClick={() => void settleDues()}
              >
                {busy ? 'Working…' : 'Settle'}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
