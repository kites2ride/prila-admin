import { ListPage } from '../components/ListPage';
import { useAdminQuery } from '../lib/useAdminQuery';
import { useStickyState } from '../lib/useStickyState';
import { formatDateTime } from '../lib/format';

type AuditList = {
  items: Array<{
    id: string;
    actor: string;
    action: string;
    key?: string;
    at: string;
  }>;
  page: number;
  limit: number;
  total: number;
};

export function AuditPage() {
  const [page, setPage] = useStickyState('audit_page', 1);
  const limit = 20;
  const { data, error, loading } = useAdminQuery<AuditList>(`/admin/audit?page=${page}&limit=${limit}`);

  return (
    <ListPage
      title="Audit log"
      page={page}
      limit={limit}
      total={data?.total ?? 0}
      onPage={setPage}
      loading={loading}
      error={error}
    >
      <div className="stack-box surface overflow-x-auto">
        <table className="stack-table min-w-full text-left text-sm">
          <thead className="bg-slate-50 text-xs text-slate-500">
            <tr>
              <th className="px-4 py-3">When</th>
              <th className="px-4 py-3">Actor</th>
              <th className="px-4 py-3">Action</th>
              <th className="px-4 py-3">Key</th>
            </tr>
          </thead>
          <tbody>
            {(data?.items ?? []).map((row) => (
              <tr key={row.id} className="border-t border-slate-100">
                <td data-label="When" className="px-4 py-3 text-slate-500 whitespace-nowrap">{formatDateTime(row.at)}</td>
                <td data-label="Actor" className="px-4 py-3">{row.actor}</td>
                <td data-label="Action" className="px-4 py-3">{row.action}</td>
                <td data-label="Key" className="px-4 py-3 text-slate-500">{row.key ?? '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </ListPage>
  );
}
