import { useState } from 'react';
import { ListPage } from '../components/ListPage';
import { StatusBadge, statusLabel } from '../components/ui';
import { adminFetch } from '../lib/adminFetch';
import { useAdminQuery } from '../lib/useAdminQuery';
import { useStickyState } from '../lib/useStickyState';
import { formatDateTime } from '../lib/format';
import { ShakthiAlerts } from './ShakthiAlerts';

type Row = {
  id: string;
  riderId: string;
  rideId?: string | null;
  lat?: number;
  lng?: number;
  note?: string;
  status: string;
  createdAt?: string;
};

type List = { items: Row[]; page: number; limit: number; total: number };

export function SosPage() {
  const [page, setPage] = useStickyState('sos_page', 1);
  const [status, setStatus] = useStickyState('sos_status', 'open');
  const [busy, setBusy] = useState(false);
  const limit = 20;
  const qs = new URLSearchParams({ page: String(page), limit: String(limit) });
  if (status) qs.set('status', status);
  const { data, error, loading, reload } = useAdminQuery<List>(`/admin/sos?${qs}`);

  async function ack(id: string) {
    setBusy(true);
    try {
      await adminFetch(`/admin/sos/${id}/ack`, { method: 'POST' });
      reload();
    } finally {
      setBusy(false);
    }
  }

  return (
    <ListPage
      title="SOS & safety alerts"
      description="Live customer emergency alerts and Prila Shakthi safety reviews"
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
          {['open', 'ack', 'closed'].map((s) => (
            <option key={s} value={s}>
              {statusLabel(s)}
            </option>
          ))}
        </select>
      }
    >
      <ShakthiAlerts />
      <div className="surface overflow-x-auto">
        <table className="min-w-full text-left text-sm">
          <thead className="bg-[var(--prila-bg)] text-xs text-[var(--prila-muted)]">
            <tr>
              <th className="px-4 py-3">When</th>
              <th className="px-4 py-3">Customer</th>
              <th className="px-4 py-3">Location</th>
              <th className="px-4 py-3">Note</th>
              <th className="px-4 py-3">Status</th>
            </tr>
          </thead>
          <tbody>
            {(data?.items ?? []).map((row) => (
              <tr key={row.id} className="border-t border-[var(--prila-border)]">
                <td className="px-4 py-3 text-[var(--prila-muted)] whitespace-nowrap">
                  {row.createdAt ? formatDateTime(row.createdAt) : '—'}
                </td>
                <td className="mono px-4 py-3 break-all text-xs text-slate-600">{row.riderId}</td>
                <td className="px-4 py-3">
                  {row.lat != null && row.lng != null ? `${row.lat.toFixed(4)}, ${row.lng.toFixed(4)}` : '—'}
                </td>
                <td className="px-4 py-3">{row.note ?? '—'}</td>
                <td className="px-4 py-3">
                  {row.status === 'open' ? (
                    <button type="button" className="btn btn-danger-soft btn-sm" disabled={busy} onClick={() => void ack(row.id)}>
                      Ack
                    </button>
                  ) : (
                    <StatusBadge status={row.status} />
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </ListPage>
  );
}
