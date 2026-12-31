import { useRef, useState } from 'react';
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
  approvedBy?: string | null;
  approvedAt?: string | null;
  paidBy?: string | null;
  paidAt?: string | null;
  paymentRef?: string | null;
};

type PayoutAction = 'approve' | 'pay' | 'reject';

/** Same rule as the backend: the reference is what ties this payout to the bank statement. */
const PAYMENT_REF = /^[A-Za-z0-9/_-]{6,40}$/;

type PayoutList = { items: Payout[]; page: number; limit: number; total: number };

/** Read-only saved KYC payout destination, exactly as the backend returns it. */
function destinationText(p: Payout): string {
  if (p.upiId) return `UPI · ${p.upiId}`;
  if (p.accountLast4 || p.ifsc || p.holderName) {
    return `Bank · ${p.holderName ?? '—'} · ••••${p.accountLast4 ?? '----'} · ${p.ifsc ?? '—'}`;
  }
  return '';
}

function payoutErrorText(e: unknown, action: PayoutAction): string {
  // No clear answer from the server (network drop, 5xx): the payment may or may not be recorded.
  if (action === 'pay' && (!(e instanceof AdminApiError) || e.status >= 500)) {
    return 'No clear answer from the server, so this payout may or may not be marked paid. Refresh and check the payout before trying again.';
  }
  if (e instanceof AdminApiError) {
    if (e.code === 'INVALID_STATE') {
      return action === 'pay'
        ? `${e.message} Check this payout in the list before sending any money again.`
        : 'This payout was already changed by someone else. Refresh and check it before trying again.';
    }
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
  const [action, setAction] = useState<PayoutAction | null>(null);
  const [payRef, setPayRef] = useState('');
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const [actionErr, setActionErr] = useState<string | null>(null);
  const limit = 20;
  const qs = new URLSearchParams({ page: String(page), limit: String(limit) });
  if (status) qs.set('status', status);
  const { data, error, loading, reload } = useAdminQuery<PayoutList>(`/admin/payouts?${qs}`);

  const refOk = PAYMENT_REF.test(payRef.trim());

  function openAction(row: Payout, next: PayoutAction) {
    setSelected(row);
    setAction(next);
    setPayRef('');
    setActionErr(null);
  }

  function closeAction() {
    setSelected(null);
    setAction(null);
    setPayRef('');
    setActionErr(null);
  }

  async function run() {
    if (!selected || !action || inFlight.current) return;
    if (action === 'pay' && !refOk) return;
    inFlight.current = true;
    setBusy(true);
    setActionErr(null);
    try {
      // Paid only to the pilot's saved KYC destination; the server ignores method / upiId.
      await adminFetch(`/admin/payouts/${selected.id}/process`, {
        method: 'POST',
        body: JSON.stringify(action === 'pay' ? { action, paymentRef: payRef.trim() } : { action }),
      });
      closeAction();
      reload();
    } catch (e) {
      // The dialog stays open: the typed reference is kept and a failed payment cannot pass for a paid one.
      setActionErr(payoutErrorText(e, action));
      if (e instanceof AdminApiError && e.code === 'INVALID_STATE') reload();
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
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
        <div className="stack-box surface overflow-x-auto">
          <table className="stack-table min-w-full text-left text-sm">
            <thead className="bg-slate-50 text-xs text-slate-500">
              <tr>
                <th className="px-4 py-3">When</th>
                <th className="px-4 py-3">Pilot</th>
                <th className="px-4 py-3">Pay to (saved KYC destination)</th>
                <th className="px-4 py-3 text-right">Amount</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Approved / paid by</th>
                <th className="px-4 py-3">Actions</th>
              </tr>
            </thead>
            <tbody>
              {(data?.items ?? []).map((row) => (
                <tr key={row.id} className="border-t border-slate-100">
                  <td data-label="When" className="px-4 py-3 text-slate-500 whitespace-nowrap">
                    {row.createdAt ? formatDateTime(row.createdAt) : '—'}
                  </td>
                  <td data-label="Pilot" className="mono px-4 py-3 break-all text-xs text-slate-600">{row.pilotId}</td>
                  <td data-label="Pay to (saved KYC destination)" data-wide className="px-4 py-3 text-xs text-slate-600">{destinationText(row) || 'No saved destination'}</td>
                  <td data-label="Amount" className="whitespace-nowrap px-4 py-3 text-right font-medium tabular-nums">{formatInr(row.amountPaise)}</td>
                  <td data-label="Status" className="px-4 py-3">
                    <StatusBadge status={row.status} />
                  </td>
                  <td data-label="Approved / paid by" data-wide className="px-4 py-3 text-xs break-words text-slate-600">
                    {row.approvedBy ? (
                      <div>
                        Approved by {row.approvedBy}
                        {row.approvedAt ? ` · ${formatDateTime(row.approvedAt)}` : ''}
                      </div>
                    ) : null}
                    {row.paidBy ? (
                      <div>
                        Paid by {row.paidBy}
                        {row.paidAt ? ` · ${formatDateTime(row.paidAt)}` : ''}
                      </div>
                    ) : null}
                    {row.paymentRef ? (
                      <div>
                        Ref <span className="mono">{row.paymentRef}</span>
                      </div>
                    ) : null}
                    {row.approvedBy || row.paidBy || row.paymentRef ? null : '—'}
                  </td>
                  <td data-wide className="px-4 py-3">
                    {row.status === 'requested' || row.status === 'approved' ? (
                      <div className="flex flex-wrap gap-2">
                    {row.status === 'requested' ? (
                      <>
                        <button
                          type="button"
                          className="btn btn-soft btn-sm"
                          disabled={busy}
                          onClick={() => openAction(row, 'approve')}
                        >
                          Approve
                        </button>
                        <button
                          type="button"
                          className="btn btn-danger-soft btn-sm"
                          disabled={busy}
                          onClick={() => openAction(row, 'reject')}
                        >
                          Reject
                        </button>
                      </>
                    ) : null}
                        <button
                          type="button"
                          className="btn btn-success btn-sm"
                          disabled={busy}
                          onClick={() => openAction(row, 'pay')}
                        >
                          Mark paid
                        </button>
                      </div>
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
        confirmDisabled={action === 'pay' && !refOk}
        onCancel={closeAction}
        onConfirm={() => run()}
      >
        {action === 'pay' ? (
          <div className="mt-4">
            <label htmlFor="payment-ref" className="text-xs text-slate-600">
              Bank / UPI reference (UTR), required
            </label>
            <input
              id="payment-ref"
              autoFocus
              autoComplete="off"
              spellCheck={false}
              disabled={busy}
              aria-describedby="payment-ref-hint"
              aria-invalid={Boolean(payRef) && !refOk}
              className={`field mt-1 w-full ${payRef && !refOk ? 'field-bad' : ''}`}
              value={payRef}
              onChange={(e) => setPayRef(e.target.value)}
            />
            <p id="payment-ref-hint" className={`mt-1 text-xs ${payRef && !refOk ? 'text-red-600' : 'text-slate-500'}`}>
              Send the money first, then enter its reference: 6 to 40 letters, digits, / _ or -, no spaces.
            </p>
          </div>
        ) : null}
        {actionErr ? (
          <p className="mt-4 rounded-xl border border-red-300 px-3 py-2 text-sm text-red-600" role="alert">
            {actionErr}
          </p>
        ) : null}
      </ConfirmDialog>
    </>
  );
}
