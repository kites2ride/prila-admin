import { useState } from 'react';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { adminFetch } from '../lib/adminFetch';
import { formatDateTime } from '../lib/format';
import { useAdminQuery } from '../lib/useAdminQuery';

type Alert = {
  id: string;
  type: 'SHAKTHI_PILOT_MISMATCH' | 'SHAKTHI_RIDER_FLAGGED';
  severity: 'high' | 'medium';
  rideId: string | null;
  note: string | null;
  createdAt: string;
  pilot: { id: string; name: string | null; phone: string; vehicleNumber: string | null; selfieUrl: string | null; safetyPaused: boolean } | null;
  rider: { id: string; name: string | null; phone: string; strikes: number; flagged: boolean; blocked: boolean } | null;
};

type Pending = { alert: Alert; action: 'suspend' | 'block' };

/** Open Prila Shakthi safety alerts: pilot identity mismatches (high) and customers flagged by pilots. */
export function ShakthiAlerts() {
  const { data, error, reload } = useAdminQuery<{ items: Alert[]; total: number }>('/admin/safety-alerts?status=open&limit=50');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const items = data?.items ?? [];

  async function run(path: string, body?: object) {
    setBusy(true);
    setErr(null);
    try {
      await adminFetch(path, { method: 'POST', body: body ? JSON.stringify(body) : undefined });
      reload();
    } catch (ex) {
      setErr(ex instanceof Error ? ex.message : 'Could not complete that action');
    } finally {
      setBusy(false);
      setPending(null);
    }
  }

  return (
    <section className="surface space-y-3 p-4" aria-labelledby="shakthi-alerts">
      <div className="flex items-baseline justify-between gap-2">
        <h2 id="shakthi-alerts" className="text-[15px] font-semibold">
          Prila Shakthi safety alerts
        </h2>
        <span className="text-xs text-[var(--prila-muted)]">{items.length} open</span>
      </div>
      {error || err ? <p className="alert alert-danger">{err ?? error}</p> : null}
      {items.length === 0 ? <p className="text-sm text-[var(--prila-muted)]">No open Shakthi alerts.</p> : null}
      <ul className="space-y-3">
        {items.map((a) => (
          <li
            key={a.id}
            className={`rounded-xl border p-3 text-sm ${a.severity === 'high' ? 'border-red-400' : 'border-[var(--prila-border)]'}`}
          >
            <div className="flex flex-wrap items-center gap-2">
              <span className={`badge ${a.severity === 'high' ? 'badge-danger' : 'badge-warn'}`}>
                {a.severity === 'high' ? 'High priority' : 'Review'}
              </span>
              <span className="font-semibold">
                {a.type === 'SHAKTHI_PILOT_MISMATCH' ? 'Customer says pilot does not match photo / gender' : 'Customer flagged by pilots (male passenger on Shakthi)'}
              </span>
              <span className="ml-auto text-xs text-[var(--prila-muted)]">{formatDateTime(a.createdAt)}</span>
            </div>

            <div className="mt-3 flex flex-wrap gap-4">
              {a.type === 'SHAKTHI_PILOT_MISMATCH' && a.pilot ? (
                <div className="flex items-start gap-3">
                  {a.pilot.selfieUrl ? (
                    <img src={a.pilot.selfieUrl} alt={`Selfie of ${a.pilot.name ?? 'pilot'}`} className="h-24 w-24 rounded-lg object-cover" />
                  ) : (
                    <div className="flex h-24 w-24 items-center justify-center rounded-lg bg-slate-100 text-xs text-[var(--prila-muted)]">No selfie</div>
                  )}
                  <div>
                    <div className="text-xs text-[var(--prila-muted)]">Pilot</div>
                    <div className="font-semibold">{a.pilot.name ?? 'No name'}</div>
                    <div>{a.pilot.phone}</div>
                    <div className="font-mono text-xs">{a.pilot.vehicleNumber ?? '—'}</div>
                    {a.pilot.safetyPaused ? <span className="badge badge-warn mt-1">Paused</span> : null}
                  </div>
                </div>
              ) : null}
              {a.rider ? (
                <div>
                  <div className="text-xs text-[var(--prila-muted)]">Customer</div>
                  <div className="font-semibold">{a.rider.name ?? 'No name'}</div>
                  <div>{a.rider.phone}</div>
                  {a.type === 'SHAKTHI_RIDER_FLAGGED' ? <div className="text-xs">{a.rider.strikes} strikes</div> : null}
                </div>
              ) : null}
              {a.rideId ? (
                <div>
                  <div className="text-xs text-[var(--prila-muted)]">Ride</div>
                  <div className="font-mono text-xs break-all">{a.rideId}</div>
                </div>
              ) : null}
            </div>

            <div className="mt-3 flex flex-wrap gap-2">
              {a.type === 'SHAKTHI_PILOT_MISMATCH' && a.pilot ? (
                <>
                  <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => void run(`/admin/pilots/${a.pilot!.id}/unpause`)}>
                    Unpause Pilot
                  </button>
                  <button type="button" className="btn btn-danger-soft btn-sm" disabled={busy} onClick={() => setPending({ alert: a, action: 'suspend' })}>
                    Suspend Pilot
                  </button>
                </>
              ) : null}
              {a.type === 'SHAKTHI_RIDER_FLAGGED' && a.rider ? (
                <>
                  <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => void run(`/admin/riders/${a.rider!.id}/shakthi/clear-flag`)}>
                    Clear Flag
                  </button>
                  <button type="button" className="btn btn-danger-soft btn-sm" disabled={busy} onClick={() => setPending({ alert: a, action: 'block' })}>
                    Block Shakthi
                  </button>
                </>
              ) : null}
            </div>
          </li>
        ))}
      </ul>

      <ConfirmDialog
        open={pending !== null}
        danger
        title={pending?.action === 'suspend' ? 'Suspend this pilot?' : 'Block Shakthi for this customer?'}
        body={
          pending?.action === 'suspend'
            ? 'The pilot is taken offline and cannot go online until you unsuspend the account.'
            : 'This customer will no longer be able to request Prila Shakthi rides. Regular rides stay available.'
        }
        confirmLabel={pending?.action === 'suspend' ? 'Suspend Pilot' : 'Block Shakthi'}
        onCancel={() => setPending(null)}
        onConfirm={() => {
          if (!pending) return undefined;
          if (pending.action === 'suspend' && pending.alert.pilot) {
            return run(`/admin/pilots/${pending.alert.pilot.id}/shakthi-suspend`, { reason: 'Shakthi identity mismatch' });
          } else if (pending.alert.rider) {
            return run(`/admin/riders/${pending.alert.rider.id}/shakthi/block`);
          }
          return undefined;
        }}
      />
    </section>
  );
}
