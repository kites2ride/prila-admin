import { useState } from 'react';
import { ListPage } from '../components/ListPage';
import { Avatar, StatusBadge } from '../components/ui';
import { CustomerRideHistoryModal } from '../components/CustomerRideHistoryModal';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { adminFetch } from '../lib/adminFetch';
import { useAdminQuery } from '../lib/useAdminQuery';

type Rider = {
  id: string;
  phone: string;
  name: string | null;
  gender: 'female' | 'male' | 'other' | null;
  dob: string | null;
  dobLocked: boolean;
  isStudentEligible: boolean;
  status: string;
  rideCount?: number;
  createdAt?: string;
};
type RiderList = { items: Rider[]; page: number; limit: number; total: number };

/** Riders: search, Student badge, and the admin-only DOB correction for genuine sign-up typos. */
export function CustomersPage() {
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [dob, setDob] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [pinConfirm, setPinConfirm] = useState(false);
  const [pinMsg, setPinMsg] = useState<string | null>(null);
  const [historyId, setHistoryId] = useState<string | null>(null);
  const limit = 20;

  const qs = new URLSearchParams({ page: String(page), limit: String(limit) });
  if (search.trim()) qs.set('search', search.trim());
  const { data, error, loading, reload } = useAdminQuery<RiderList>(`/admin/riders?${qs}`);
  const selected = data?.items.find((r) => r.id === selectedId) ?? null;
  const historyOf = data?.items.find((r) => r.id === historyId) ?? null;

  async function correctDob() {
    if (!selected) return;
    setBusy(true);
    setErr(null);
    try {
      await adminFetch(`/admin/riders/${selected.id}/dob`, {
        method: 'PATCH',
        body: JSON.stringify({ dob, reason }),
      });
      setDob('');
      setReason('');
      reload();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not update the date of birth');
    } finally {
      setBusy(false);
    }
  }

  async function resetRidePin() {
    if (!selected) return;
    setPinConfirm(false);
    setBusy(true);
    setErr(null);
    setPinMsg(null);
    try {
      await adminFetch(`/admin/riders/${selected.id}/reset-ride-pin`, { method: 'POST' });
      setPinMsg('Ride PIN reset. It applies from their next booking.');
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not reset the Ride PIN');
    } finally {
      setBusy(false);
    }
  }

  return (
    <ListPage
      title="Customers"
      description="Riders. Date of birth is locked for riders after sign-up; only an admin can correct a genuine typo."
      page={page}
      limit={limit}
      total={data?.total ?? 0}
      onPage={setPage}
      loading={loading}
      error={error}
      filters={
        <input
          className="field"
          placeholder="Search phone or name"
          aria-label="Search customers"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1);
          }}
        />
      }
    >
      <div className="grid gap-4 lg:grid-cols-[1.4fr_1fr]">
        <div className="surface overflow-x-auto">
          <table className="min-w-full text-left text-sm">
            <thead className="bg-slate-50 text-xs text-slate-500">
              <tr>
                <th className="px-4 py-3">Customer</th>
                <th className="px-4 py-3">Gender</th>
                <th className="px-4 py-3">Date of birth</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Rides</th>
              </tr>
            </thead>
            <tbody>
              {(data?.items ?? []).map((r) => (
                <tr
                  key={r.id}
                  className={`cursor-pointer focus-visible:bg-violet-50 ${selectedId === r.id ? 'bg-violet-50' : ''}`}
                  tabIndex={0}
                  aria-selected={selectedId === r.id}
                  onClick={() => {
                    setSelectedId(r.id);
                    setErr(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setSelectedId(r.id);
                    }
                  }}
                >
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-3">
                      <Avatar name={r.name || r.phone || '?'} />
                      <div className="min-w-0">
                        <div className="truncate font-semibold">{r.name || r.phone}</div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
                          <span>{r.phone}</span>
                          {r.isStudentEligible ? <span className="badge badge-success">Student</span> : null}
                        </div>
                      </div>
                    </div>
                  </td>
                  <td className="px-4 py-3 capitalize">{r.gender ?? '—'}</td>
                  <td className="px-4 py-3 tabular-nums">{r.dob ?? '—'}</td>
                  <td className="px-4 py-3">
                    <StatusBadge status={r.status} />
                  </td>
                  <td className="px-4 py-3">
                    <button
                      type="button"
                      className={`btn btn-secondary btn-sm tabular-nums ${r.rideCount ? '' : 'text-slate-500'}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        setHistoryId(r.id);
                      }}
                      onKeyDown={(e) => e.stopPropagation()}
                    >
                      {r.rideCount ? `Ride history (${r.rideCount})` : '0 rides'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="surface p-4">
          {!selected ? (
            <p className="text-sm text-slate-500">Select a customer to correct their date of birth.</p>
          ) : (
            <div className="space-y-3">
              <div>
                <div className="text-lg font-semibold">{selected.name || selected.phone}</div>
                <div className="text-xs break-all text-slate-500">{selected.id}</div>
                <div className="mt-1 text-sm">
                  Date of birth: <span className="tabular-nums">{selected.dob ?? 'not set'}</span>
                  {selected.dobLocked ? ' (locked)' : ''}
                </div>
              </div>
              <div className="space-y-2">
                <label htmlFor="cust-dob" className="block text-sm font-semibold">
                  Correct date of birth
                </label>
                <input id="cust-dob" type="date" className="field" value={dob} onChange={(e) => setDob(e.target.value)} />
                <label htmlFor="cust-reason" className="block text-sm font-semibold">
                  Reason (kept in the audit log)
                </label>
                <input
                  id="cust-reason"
                  className="field"
                  value={reason}
                  maxLength={200}
                  placeholder="e.g. typo at sign-up, confirmed via Support"
                  onChange={(e) => setReason(e.target.value)}
                />
                {err ? <p className="text-sm text-red-600" role="alert">{err}</p> : null}
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={busy || !dob || reason.trim().length < 3}
                  onClick={() => void correctDob()}
                >
                  {busy ? 'Saving…' : 'Save correction'}
                </button>
              </div>
              <div className="border-t border-[var(--prila-border)] pt-3">
                <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => setPinConfirm(true)}>
                  Reset Ride PIN
                </button>
                {pinMsg ? <p className="mt-2 text-sm text-emerald-700" role="status">{pinMsg}</p> : null}
              </div>
              <ConfirmDialog
                open={pinConfirm}
                title="Reset this rider's Ride PIN?"
                body="They get a new 4-digit PIN from their next booking. A ride already in progress keeps its code. Recorded in the audit log."
                confirmLabel="Reset PIN"
                onConfirm={() => void resetRidePin()}
                onCancel={() => setPinConfirm(false)}
              />
            </div>
          )}
        </div>
      </div>
      {historyOf ? <CustomerRideHistoryModal customer={historyOf} onClose={() => setHistoryId(null)} /> : null}
    </ListPage>
  );
}
