import { useAdminQuery } from '../lib/useAdminQuery';
import { formatDateTime } from '../lib/format';

type ChatLogItem = {
  id: string;
  senderRole: 'rider' | 'pilot';
  body: string;
  createdAt: string;
  readAt: string | null;
  pilotId: string;
};

/** Read-only in-ride chat for dispute / safety review (GET /admin/rides/:id/messages). Kept 90 days. */
export function RideChatLog({ rideId }: { rideId: string }) {
  const q = useAdminQuery<{ items: ChatLogItem[] }>(`/admin/rides/${rideId}/messages`);
  const items = q.data?.items ?? [];
  const pilots = new Set(items.map((m) => m.pilotId));

  return (
    <div>
      <span className="text-slate-500">Chat log</span>
      {q.loading ? <p className="mt-1 text-slate-500">Loading…</p> : null}
      {q.error ? <p className="mt-1 text-red-600">{q.error}</p> : null}
      {!q.loading && !q.error && items.length === 0 ? (
        <p className="mt-1 text-slate-400">No messages on this ride.</p>
      ) : null}
      {items.length > 0 ? (
        <ol className="mt-2 space-y-2" aria-label="Ride chat log">
          {items.map((m, i) => {
            const newPilot = pilots.size > 1 && items[i - 1]?.pilotId !== m.pilotId;
            return (
              <li key={m.id}>
                {newPilot ? (
                  <div className="mb-1 text-xs text-slate-500">
                    With pilot <span className="font-mono">{m.pilotId.slice(-6)}</span>
                  </div>
                ) : null}
                <div
                  className={
                    m.senderRole === 'pilot'
                      ? 'rounded-xl border border-slate-200 bg-slate-50 p-2'
                      : 'rounded-xl border border-slate-200 bg-white p-2'
                  }
                >
                  <div className="text-xs font-semibold text-slate-600">
                    {m.senderRole === 'pilot' ? 'Pilot' : 'Customer'}
                  </div>
                  <div className="whitespace-pre-wrap break-words text-[var(--prila-ink)]">{m.body}</div>
                  <div className="mt-0.5 text-xs text-slate-500">
                    {formatDateTime(m.createdAt)}
                    {m.readAt ? ` · read ${formatDateTime(m.readAt)}` : ' · unread'}
                  </div>
                </div>
              </li>
            );
          })}
        </ol>
      ) : null}
    </div>
  );
}
