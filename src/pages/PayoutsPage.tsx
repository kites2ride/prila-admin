import { useState } from 'react';
import { ListPage } from '../components/ListPage';
import { StatusBadge, statusLabel } from '../components/ui';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { adminFetch, AdminApiError } from '../lib/adminFetch';
import { useAdminQuery } from '../lib/useAdminQuery';
import { useStickyState } from '../lib/useStickyState';
import { formatDateTime, formatInr } from '../lib/format';

type Payout = {
  id: string;
  pilotId: string;
  amountPaise: number;
  status: string;
  method?: string;
  upiId?: string;
  holderName?: string;
  accountLast4?: string;
  ifsc?: string;
  createdAt?: string;
};

type PayoutList = { items: Payout[]; page: number; limit: number; total: number };

/** Read-only saved KYC payout destination, exactly as the backend returns it. */
function destinationText(p: Payout): string {
  if (p.upiId) return `UPI · ${p.upiId}`;
  if (p.accountLast4 || p.ifsc || p.holderName) {
    return `Bank · ${p.holderName ?? '—'} · ••••${p.accountLast4 ?? '----'} · ${p.ifsc ?? '—'}`;
  }
  return '';
}

function payoutErrorText(e: unknown): string {
  if (e instanceof AdminApiError) {
    if (e.code === 'DUES_OUTSTANDING') {
      const d = (e.details ?? {}) as { duesPaise?: number; disputedDuesPaise?: number };
      const extra =
        typeof d.duesPaise === 'number' || typeof d.disputedDuesPaise === 'number'
          ? ` (dues ${formatInr(d.duesPaise ?? 0)}, disputed ${formatInr(d.disputedDuesPaise ?? 0)})`
          : '';
      return `Pilot still owes platform dues${extra}. Settle dues, or resolve the disputed ride, before paying out.`;
    }
    if (e.code === 'PAYOUT_DESTINATION_MISSING') {
      return 'This pilot has no saved payout destination. Ask them to add a UPI ID or bank account in the pilot app.';
    }
    return e.message;
  }
  return e instanceof Error ? e.message : 'Could not process payout';
}

export function PayoutsPage() {
  const [page, setPage] = useStickyState('payouts_page', 1);
  const [status, setStatus] = useStickyState('payouts_status', 'requested');
  const [selected, setSelected] = useState<Payout | null>(null);
  const [action, setAction] = useState<'approve' | 'pay' | 'reject' | null>(null);
  const [actionErr, setActionErr] = useState<string | null>(null);
  const limit = 20;
  const qs = new URLSearchParams({ page: String(page), limit: String(limit) });
  if (status) qs.set('status', status);
  const { data, error, loading, reload } = useAdminQuery<PayoutList>(`/admin/payouts?${qs}`);

  async function run() {
    if (!selected || !action) return;
    try {
      // Paid only to the pilot's saved KYC destination; the server ignores method / upiId.
      await adminFetch(`/admin/payouts/${selected.id}/process`, {
        method: 'POST',
        body: JSON.stringify({ action }),
      });
      setActionErr(null);
      reload();
    } catch (e) {
      setActionErr(payoutErrorText(e));
    }
    setAction(null);
    setSelected(null);
  }

  return (
    <>
      <ListPage
        title="Payouts"
        page={page}
        limit={limit}
        total={data?.total ?? 0}
        onPage={setPage}
        loading={loading}
        error={error}
        filters={
          <select
            className="field w-full sm:w-auto"
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
              setPage(1);
            }}
          >
            <option value="">All statuses</option>
            {['requested', 'approved', 'paid', 'rejected'].map((s) => (
              <option key={s} value={s}>
                {statusLabel(s)}
              </option>
            ))}
          </select>
        }
      >
        {actionErr ? (
          <p className="mb-3 rounded-xl border border-red-300 px-3 py-2 text-sm text-red-600" role="alert">
            {actionErr}
          </p>
        ) : null}
        <div className="surface overflow-x-auto">
          <table className="min-w-full text-left text-sm">
            <thead className="bg-slate-50 text-xs text-slate-500">
              <tr>
                <th className="px-4 py-3">When</th>
                <th className="px-4 py-3">Pilot</th>
                <th className="px-4 py-3">Pay to (saved KYC destination)</th>
                <th className="px-4 py-3 text-right">Amount</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Actions</th>
              </tr>
            </thead>
            <tbody>
              {(data?.items ?? []).map((row) => (
                <tr key={row.id} className="border-t border-slate-100">
                  <td className="px-4 py-3 text-slate-500 whitespace-nowrap">
                    {row.createdAt ? formatDateTime(row.createdAt) : '—'}
                  </td>
                  <td className="mono px-4 py-3 break-all text-xs text-slate-600">{row.pilotId}</td>
                  <td className="px-4 py-3 text-xs text-slate-600">{destinationText(row) || 'No saved destination'}</td>
                  <td className="whitespace-nowrap px-4 py-3 text-right font-medium tabular-nums">{formatInr(row.amountPaise)}</td>
                  <td className="px-4 py-3">
                    <StatusBadge status={row.status} />
                  </td>
                  <td className="px-4 py-3 space-x-2">
                    {row.status === 'requested' ? (
                      <>
                        <button
                          type="button"
                          className="text-violet-700"
                          onClick={() => {
                            setSelected(row);
                            setAction('approve');
                          }}
                        >
                          Approve
                        </button>
                        <button
                          type="button"
                          className="text-red-600"
                          onClick={() => {
                            setSelected(row);
                            setAction('reject');
                          }}
                        >
                          Reject
                        </button>
                      </>
                    ) : null}
                    {row.status === 'approved' || row.status === 'requested' ? (
                      <button
                        type="button"
                        className="text-emerald-700"
                        onClick={() => {
                          setSelected(row);
                          setAction('pay');
                        }}
                      >
                        Mark paid
                      </button>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </ListPage>

      <ConfirmDialog
        open={Boolean(action && selected)}
        title={`${action} payout?`}
        body={
          selected
            ? `${formatInr(selected.amountPaise)} for pilot ${selected.pilotId}` +
              (action === 'pay' ? ` — paid to saved destination: ${destinationText(selected) || 'none on file'}` : '')
            : ''
        }
        confirmLabel="Confirm"
        onCancel={() => {
          setAction(null);
          setSelected(null);
        }}
        onConfirm={() => void run()}
      />
    </>
  );
}
