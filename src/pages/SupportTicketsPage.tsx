import { useState } from 'react';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { ListPage } from '../components/ListPage';
import { StatusBadge, statusLabel } from '../components/ui';
import { AdminApiError, adminFetch } from '../lib/adminFetch';
import { formatDateTime } from '../lib/format';
import { toast } from '../lib/toast';
import { useAdminQuery } from '../lib/useAdminQuery';
import { useStickyState } from '../lib/useStickyState';

type Status = 'open' | 'in_progress' | 'resolved';
type Ticket = {
  id: string;
  ticketCode: string;
  category: string;
  subject: string;
  message: string;
  rideId: string | null;
  status: Status;
  adminReply: string | null;
  createdAt?: string;
  rider: { id: string; name: string | null; phone: string | null };
};
type List = { items: Ticket[]; page: number; limit: number; total: number; open: number };

const STATUSES: Status[] = ['open', 'in_progress', 'resolved'];
const CATEGORY_LABEL: Record<string, string> = {
  RIDE_FARE: 'Ride & fare',
  ACCOUNT_APP: 'Account & app',
  REFERRALS: 'Referrals',
  SAFETY: 'Safety',
  OTHER: 'Other',
};
const REPLY_MAX = 1000;

/** Operations -> Support tickets: what customers sent from Help, and the answer they see under "My Conversations". */
export function SupportTicketsPage() {
  const [page, setPage] = useStickyState('support_tickets_page', 1);
  const [status, setStatus] = useStickyState('support_tickets_status', 'open');
  const limit = 20;
  const qs = new URLSearchParams({ page: String(page), limit: String(limit) });
  if (status) qs.set('status', status);
  const { data, error, loading, reload } = useAdminQuery<List>(`/admin/support/tickets?${qs}`);

  const [selected, setSelected] = useState<Ticket | null>(null);
  const [reply, setReply] = useState('');
  const [next, setNext] = useState<Status>('resolved');

  function open(t: Ticket) {
    setSelected(t);
    setReply(t.adminReply ?? '');
    setNext(t.status === 'open' ? 'in_progress' : t.status);
  }

  const text = reply.trim();
  const newReply = selected !== null && text !== '' && text !== (selected.adminReply ?? '');
  const changed = selected !== null && (newReply || next !== selected.status);

  async function save() {
    if (!selected) return;
    try {
      await adminFetch(`/admin/support/tickets/${selected.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: next, ...(newReply ? { reply: text } : {}) }),
      });
      toast(newReply ? 'Reply sent to the customer' : 'Ticket updated');
      setSelected(null);
    } catch (e) {
      // 409 = another admin answered it meanwhile: close, so nobody overwrites their reply without reading it.
      if (e instanceof AdminApiError && e.status === 409) setSelected(null);
      toast(e instanceof Error ? e.message : 'Could not update the ticket', 'danger');
    }
    reload();
  }

  return (
    <>
      <ListPage
        title="Support tickets"
        description={
          data ? `Requests customers sent from Help in the app. ${data.open} waiting for a first answer.` : 'Requests customers sent from Help in the app.'
        }
        page={page}
        limit={limit}
        total={data?.total ?? 0}
        onPage={setPage}
        loading={loading}
        error={error}
        filters={
          <select
            className="field w-full sm:w-auto"
            aria-label="Filter by status"
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
              setPage(1);
            }}
          >
            <option value="">All statuses</option>
            {STATUSES.map((s) => (
              <option key={s} value={s}>
                {statusLabel(s)}
              </option>
            ))}
          </select>
        }
      >
        <div className="stack-box surface overflow-x-auto">
          <table className="stack-table min-w-full text-left text-sm">
            <thead className="bg-[var(--prila-bg)] text-xs text-[var(--prila-muted)]">
              <tr>
                <th className="px-4 py-3">When</th>
                <th className="px-4 py-3">Customer</th>
                <th className="px-4 py-3">Request</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Actions</th>
              </tr>
            </thead>
            <tbody>
              {(data?.items ?? []).map((t) => (
                <tr key={t.id} className="border-t border-[var(--prila-border)] align-top">
                  <td data-label="When" className="px-4 py-3 whitespace-nowrap text-[var(--prila-muted)]">
                    {t.createdAt ? formatDateTime(t.createdAt) : '—'}
                    <div className="mono text-xs">{t.ticketCode}</div>
                  </td>
                  <td data-label="Customer" className="px-4 py-3">
                    {t.rider.name || 'Customer'}
                    {t.rider.phone ? (
                      <a href={`tel:${t.rider.phone}`} className="mono block text-xs text-[var(--prila-purple)] hover:underline">
                        {t.rider.phone}
                      </a>
                    ) : null}
                  </td>
                  <td data-label="Request" data-wide className="px-4 py-3 max-w-md">
                    <div className="font-medium text-[var(--prila-ink)]">{t.subject}</div>
                    <div className="mt-1 whitespace-pre-wrap break-words">{t.message}</div>
                    <div className="mt-1 text-xs text-[var(--prila-muted)]">
                      {CATEGORY_LABEL[t.category] ?? statusLabel(t.category)}
                      {t.rideId ? ` · ride ${t.rideId}` : ''}
                    </div>
                    {t.adminReply ? (
                      <div className="mt-2 rounded-lg bg-[var(--prila-bg)] p-2 text-xs">
                        <span className="font-semibold">Your reply: </span>
                        <span className="whitespace-pre-wrap break-words">{t.adminReply}</span>
                      </div>
                    ) : null}
                  </td>
                  <td data-label="Status" className="px-4 py-3">
                    <StatusBadge status={t.status} />
                  </td>
                  <td data-label="Actions" data-wide className="px-4 py-3">
                    <button type="button" className="btn btn-soft btn-sm" onClick={() => open(t)}>
                      {t.adminReply ? 'Update' : 'Answer'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </ListPage>

      <ConfirmDialog
        open={selected !== null}
        title={selected ? `${selected.ticketCode}: ${selected.subject}` : ''}
        body={selected?.message ?? ''}
        confirmLabel={newReply ? 'Send reply' : 'Save'}
        confirmDisabled={!changed}
        onCancel={() => setSelected(null)}
        onConfirm={save}
      >
        <div className="mt-4 space-y-3">
          <div>
            <label htmlFor="ticket-reply" className="text-xs text-slate-600">
              Reply (the customer reads this in the app and gets a notification)
            </label>
            <textarea
              id="ticket-reply"
              className="field mt-1 w-full"
              rows={4}
              maxLength={REPLY_MAX}
              value={reply}
              onChange={(e) => setReply(e.target.value)}
            />
          </div>
          <div>
            <label htmlFor="ticket-status" className="text-xs text-slate-600">
              Status
            </label>
            <select id="ticket-status" className="field mt-1 w-full" value={next} onChange={(e) => setNext(e.target.value as Status)}>
              {STATUSES.map((s) => (
                <option key={s} value={s}>
                  {statusLabel(s)}
                </option>
              ))}
            </select>
          </div>
        </div>
      </ConfirmDialog>
    </>
  );
}
