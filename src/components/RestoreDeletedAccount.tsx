import { useState, type FormEvent } from 'react';
import { ConfirmDialog } from './ConfirmDialog';
import { AdminApiError, adminFetch } from '../lib/adminFetch';
import { formatDateTime } from '../lib/format';
import { toast } from '../lib/toast';

type Lookup =
  | { found: false }
  | {
      found: true;
      accountStatus: 'active' | 'deleted';
      deletedAt: string | null;
      restoreCount: number;
      maxRestores: number;
      restoreLimitReached: boolean;
      canRestore: boolean;
      restoredAt: string | null;
      restoredByAdminId: string | null;
      riderId: string | null;
    };

/** 10-digit Indian mobile from any common spelling (+91 / 91 / 0 prefix, spaces, dashes), else null. */
function normalizeMobile(raw: string): string | null {
  let d = raw.replace(/\D/g, '');
  if (d.length === 12 && d.startsWith('91')) d = d.slice(2);
  else if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  return /^[6-9]\d{9}$/.test(d) ? d : null;
}

/**
 * Restore deleted account: look a deleted customer up by phone (hashed server-side, never stored raw) and restore it
 * once. A phone gets one restore, ever; after that the button stays disabled and the server answers
 * 409 RESTORE_LIMIT_REACHED.
 */
export function RestoreDeletedAccount() {
  const [phone, setPhone] = useState('');
  const [looked, setLooked] = useState<{ phone: string; result: Lookup } | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);

  const mobile = normalizeMobile(phone);

  async function lookup(e?: FormEvent) {
    e?.preventDefault();
    if (!mobile) return;
    setBusy(true);
    setErr(null);
    try {
      // POST: keeps the phone number out of URLs and access logs.
      const result = await adminFetch<Lookup>('/admin/riders/deleted-lookup', {
        method: 'POST',
        body: JSON.stringify({ phone: mobile }),
      });
      setLooked({ phone: mobile, result });
    } catch (e2) {
      setLooked(null);
      setErr(e2 instanceof Error ? e2.message : 'Lookup failed');
    } finally {
      setBusy(false);
    }
  }

  async function restore() {
    if (!looked) return;
    setConfirm(false);
    setBusy(true);
    setErr(null);
    try {
      const result = await adminFetch<Lookup>('/admin/riders/restore', {
        method: 'POST',
        body: JSON.stringify({ phone: looked.phone }),
      });
      setLooked({ phone: looked.phone, result });
      toast('Account restored. The customer can sign in again with OTP.');
    } catch (e2) {
      if (e2 instanceof AdminApiError && e2.code === 'RESTORE_LIMIT_REACHED') {
        setErr('RESTORE_LIMIT_REACHED: this account was already restored once and can never be restored again.');
        void lookup();
      } else {
        setErr(e2 instanceof Error ? e2.message : 'Restore failed');
      }
    } finally {
      setBusy(false);
    }
  }

  const r = looked?.result;
  const showPhone = looked ? `+91 ${looked.phone.slice(0, 5)} ${looked.phone.slice(5)}` : '';

  return (
    <section className="surface p-4" aria-labelledby="restore-deleted-title">
      <h2 id="restore-deleted-title" className="text-base font-semibold">
        Restore deleted account
      </h2>
      <p className="mt-1 text-sm text-slate-500">
        A deleted number cannot sign up again. Restore it only after a verified email request from the customer. Each
        number can be restored <strong>once</strong>; a second deletion is permanent.
      </p>
      <form className="mt-3 flex flex-wrap items-start gap-2" onSubmit={(e) => void lookup(e)}>
        <label htmlFor="restore-phone" className="sr-only">
          Phone number
        </label>
        <input
          id="restore-phone"
          className="field w-full sm:w-64"
          inputMode="tel"
          autoComplete="off"
          placeholder="Phone number, e.g. 98765 43210"
          value={phone}
          onChange={(e) => {
            setPhone(e.target.value);
            setErr(null);
          }}
        />
        <button type="submit" className="btn btn-secondary" disabled={busy || !mobile}>
          {busy && !looked ? 'Looking up…' : 'Look up'}
        </button>
      </form>
      {phone && !mobile ? <p className="mt-1 text-xs text-slate-500">Enter a 10-digit Indian mobile number.</p> : null}

      {err ? (
        <p key={err} className="prila-fade mt-3 text-sm text-red-600" role="alert">
          {err}
        </p>
      ) : null}

      {r && !r.found ? (
        <p key={looked?.phone} className="prila-fade mt-3 text-sm text-slate-600" role="status">
          No deleted account found for {showPhone}.
        </p>
      ) : null}

      {r && r.found ? (
        // Keyed on the phone: a new lookup re-plays the entrance; a restore on the same number only pops its status.
        <div key={looked?.phone} className="prila-pop mt-3 rounded-lg border border-[var(--prila-border)] p-3 text-sm">
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
            <dt className="text-slate-500">Phone</dt>
            <dd className="tabular-nums">{showPhone}</dd>
            <dt className="text-slate-500">Status</dt>
            <dd key={r.accountStatus} className="prila-pop">
              {r.accountStatus === 'deleted' ? (
                <span className="badge badge-danger">Deleted</span>
              ) : (
                <span className="badge badge-success">Active (restored)</span>
              )}
            </dd>
            <dt className="text-slate-500">Deleted at</dt>
            <dd className="tabular-nums">{r.deletedAt ? formatDateTime(r.deletedAt) : '—'}</dd>
            <dt className="text-slate-500">Restores used</dt>
            <dd key={r.restoreCount} className="prila-pop tabular-nums font-semibold" data-testid="restores-used">
              {r.restoreCount} / {r.maxRestores}
              {r.restoreLimitReached ? ' — Permanent' : ''}
            </dd>
            {r.restoredAt ? (
              <>
                <dt className="prila-fade text-slate-500">Restored</dt>
                <dd className="prila-fade tabular-nums">
                  {formatDateTime(r.restoredAt)}
                  {r.restoredByAdminId ? ` by ${r.restoredByAdminId}` : ''}
                </dd>
              </>
            ) : null}
          </dl>
          <div className="mt-3">
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy || !r.canRestore}
              title={
                r.restoreLimitReached
                  ? 'The one-time restore was already used'
                  : r.accountStatus !== 'deleted'
                    ? 'This account is not deleted'
                    : undefined
              }
              onClick={() => setConfirm(true)}
            >
              {busy ? 'Restoring…' : 'Restore account'}
            </button>
            {r.restoreLimitReached ? (
              <p className="prila-fade mt-2 text-xs text-slate-500">
                Restore disabled: the one-time restore for this number was already used (1 / 1 — Permanent).
              </p>
            ) : null}
          </div>
        </div>
      ) : null}

      <ConfirmDialog
        open={confirm}
        title="Restore this deleted account?"
        body={`${showPhone} will be able to sign in again with OTP. Name and saved places erased at deletion do not come back. This uses the number's only restore: if the customer deletes again, it is permanent. Recorded in the audit log.`}
        confirmLabel="Restore account"
        onConfirm={() => void restore()}
        onCancel={() => setConfirm(false)}
      />
    </section>
  );
}
