import { useEffect, useState } from 'react';
import { RotateCw, X } from 'lucide-react';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { adminFetch, AdminApiError } from '../lib/adminFetch';
import { formatRelative } from '../lib/format';
import { useAdminQuery } from '../lib/useAdminQuery';

export const STUDENT_CHANGED_EVENT = 'prila:student-ids-changed';

type Status = 'pending' | 'approved' | 'rejected';
type Row = {
  riderId: string;
  fullName: string | null;
  phone: string;
  dob: string | null;
  age: number | null;
  status: Status | 'none';
  studentCollegeName: string | null;
  studentIdFrontUrl: string | null;
  studentIdBackUrl: string | null;
  studentSubmittedAt: string | null;
  studentRejectionReason: string | null;
  studentVerifiedUntil: string | null;
};
type ListData = { items: Row[]; total: number; pending: number };

const PRESET_REASONS = [
  'Image is blurry or glare',
  'Back side is missing/unreadable',
  'ID card is expired',
  'Name does not match Prila profile',
  'Not a valid college ID',
];

const PILL: Record<string, string> = {
  pending: 'bg-amber-50 text-amber-800',
  approved: 'bg-emerald-50 text-emerald-800',
  rejected: 'bg-red-50 text-red-700',
};

/** Pending count for the sub-tab badge; refreshes with the list and after every review. */
export function useStudentPending(): number {
  const [n, setN] = useState(0);
  useEffect(() => {
    let alive = true;
    const load = () =>
      adminFetch<{ pending: number }>('/admin/kyc/students/count')
        .then((d) => alive && setN(d.pending))
        .catch(() => undefined);
    void load();
    const t = window.setInterval(load, 30_000);
    window.addEventListener(STUDENT_CHANGED_EVENT, load);
    return () => {
      alive = false;
      window.clearInterval(t);
      window.removeEventListener(STUDENT_CHANGED_EVENT, load);
    };
  }, []);
  return n;
}

export function Lightbox({ src, label, onClose }: { src: string; label: string; onClose: () => void }) {
  const [deg, setDeg] = useState(0);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-black/85 p-4" role="dialog" aria-label={label} onClick={onClose}>
      <div className="mb-3 flex items-center justify-between text-sm text-white" onClick={(e) => e.stopPropagation()}>
        <span className="font-medium">{label}</span>
        <div className="flex gap-2">
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setDeg((d) => (d + 90) % 360)}>
            <RotateCw size={14} aria-hidden="true" /> Rotate 90°
          </button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={onClose} aria-label="Close">
            <X size={14} aria-hidden="true" /> Close
          </button>
        </div>
      </div>
      <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto">
        <img
          src={src}
          alt={label}
          onClick={(e) => e.stopPropagation()}
          style={{ transform: `rotate(${deg}deg)` }}
          className="max-h-[85vh] max-w-full object-contain transition-transform duration-200"
        />
      </div>
    </div>
  );
}

function IdPhoto({ title, url, onZoom }: { title: string; url: string | null; onZoom: () => void }) {
  const [deg, setDeg] = useState(0);
  return (
    <figure className="overflow-hidden rounded-xl border border-[var(--prila-border)]">
      <button
        type="button"
        className="flex aspect-[4/3] w-full cursor-zoom-in items-center justify-center overflow-hidden bg-slate-100"
        onClick={onZoom}
        disabled={!url}
        aria-label={`Zoom ${title}`}
      >
        {url ? (
          <img
            src={url}
            alt={title}
            loading="lazy"
            style={{ transform: `rotate(${deg}deg)` }}
            className={`transition-transform duration-200 ${deg % 180 ? 'max-h-full w-auto' : 'h-full w-full'} object-contain`}
          />
        ) : (
          <span className="text-xs text-[var(--prila-muted)]">No photo</span>
        )}
      </button>
      <figcaption className="flex items-center justify-between px-3 py-2 text-sm">
        <span className="font-medium">{title}</span>
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => setDeg((d) => (d + 90) % 360)}>
          <RotateCw size={14} aria-hidden="true" /> Rotate
        </button>
      </figcaption>
    </figure>
  );
}

export function StudentIdsView() {
  const [tab, setTab] = useState<Status>('pending');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const list = useAdminQuery<ListData>(`/admin/kyc/students?status=${tab}&limit=50`);
  const [zoom, setZoom] = useState<{ src: string; label: string } | null>(null);
  const [approveOpen, setApproveOpen] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const [custom, setCustom] = useState('');
  const [preset, setPreset] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const items = list.data?.items ?? [];
  const row = items.find((r) => r.riderId === selectedId) ?? null;

  // Signed photo links last 5 minutes: refresh while the drawer is open, and keep the pending list live.
  useEffect(() => {
    const t = window.setInterval(() => list.reload(), selectedId ? 4 * 60_000 : 30_000);
    return () => window.clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId, tab]);

  function open(id: string) {
    setSelectedId(id);
    setRejecting(false);
    setPreset(null);
    setCustom('');
    setErr(null);
  }

  function done(text: string) {
    setMsg(text);
    setSelectedId(null);
    setRejecting(false);
    list.reload();
    window.dispatchEvent(new Event(STUDENT_CHANGED_EVENT));
  }

  const reason = [preset, custom.trim()].filter(Boolean).join(' — ');

  async function review(action: 'approve' | 'reject') {
    if (!row) return;
    setBusy(true);
    setErr(null);
    try {
      await adminFetch(`/admin/kyc/students/${row.riderId}/review`, {
        method: 'PATCH',
        body: JSON.stringify(action === 'approve' ? { action } : { action, rejectionReason: reason }),
      });
      setApproveOpen(false);
      done(
        action === 'approve'
          ? `${row.fullName ?? 'Rider'} verified for 1 year.`
          : `${row.fullName ?? 'Rider'} rejected. They will see your reason in the app.`,
      );
    } catch (e) {
      setApproveOpen(false);
      if (e instanceof AdminApiError && e.status === 409) {
        setErr(`${e.message}`);
        list.reload();
        window.dispatchEvent(new Event(STUDENT_CHANGED_EVENT));
      } else {
        setErr(e instanceof Error ? e.message : 'Could not save the review');
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex rounded-xl border border-[var(--prila-border)] bg-white p-1 text-sm w-fit" role="tablist" aria-label="Student ID status">
        {(['pending', 'approved', 'rejected'] as Status[]).map((t) => (
          <button
            key={t}
            type="button"
            role="tab"
            aria-selected={tab === t}
            onClick={() => {
              setTab(t);
              setSelectedId(null);
            }}
            className={`rounded-lg px-3 py-1.5 capitalize ${tab === t ? 'bg-violet-50 font-semibold text-[var(--prila-purple)]' : 'text-slate-600'}`}
          >
            {t === 'pending' ? `Waiting${list.data && tab === 'pending' ? ` (${list.data.total})` : ''}` : t}
          </button>
        ))}
      </div>

      {msg ? <p className="rounded-xl bg-green-50 px-4 py-2 text-sm text-green-800">{msg}</p> : null}
      {list.error ? <p className="text-sm text-red-600">{list.error}</p> : null}

      <div className="grid gap-4 lg:grid-cols-[1fr_minmax(0,560px)]">
        <div className="surface overflow-x-auto p-0">
          <table className="w-full min-w-[640px] text-left text-sm">
            <thead className="border-b border-[var(--prila-border)] text-xs uppercase text-[var(--prila-muted)]">
              <tr>
                <th className="px-4 py-3 font-medium">Rider</th>
                <th className="px-4 py-3 font-medium">Phone</th>
                <th className="px-4 py-3 font-medium">Age</th>
                <th className="px-4 py-3 font-medium">College</th>
                <th className="px-4 py-3 font-medium">Submitted</th>
                <th className="px-4 py-3 font-medium">Status</th>
              </tr>
            </thead>
            <tbody>
              {!list.loading && items.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-[var(--prila-muted)]">
                    {tab === 'pending' ? 'Nothing waiting. New submissions appear here automatically.' : 'Nobody here yet.'}
                  </td>
                </tr>
              ) : null}
              {items.map((r) => (
                <tr
                  key={r.riderId}
                  tabIndex={0}
                  onClick={() => open(r.riderId)}
                  onKeyDown={(e) => e.key === 'Enter' && open(r.riderId)}
                  className={`cursor-pointer border-b border-[var(--prila-border)] last:border-0 hover:bg-[var(--prila-bg)] ${
                    selectedId === r.riderId ? 'bg-violet-50/60' : ''
                  }`}
                >
                  <td className="px-4 py-3 font-semibold">{r.fullName ?? 'No name'}</td>
                  <td className="px-4 py-3">{r.phone}</td>
                  <td className="px-4 py-3">{r.age ?? '—'}</td>
                  <td className="px-4 py-3">{r.studentCollegeName ?? '—'}</td>
                  <td className="px-4 py-3 text-[var(--prila-muted)]">{formatRelative(r.studentSubmittedAt)}</td>
                  <td className="px-4 py-3">
                    <span className={`rounded-full px-2 py-0.5 text-xs font-semibold capitalize ${PILL[r.status] ?? ''}`}>{r.status}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {row ? (
          <aside className="surface space-y-4 p-5" aria-label="Student ID review">
            <header className="flex items-start justify-between gap-3">
              <div>
                <p className="text-xs uppercase tracking-wide text-[var(--prila-muted)]">Prila profile name</p>
                <h2 className="text-2xl font-semibold">{row.fullName ?? 'No name set'}</h2>
                <p className="text-sm text-[var(--prila-muted)]">
                  {row.phone} · Age {row.age ?? '—'} · {row.studentCollegeName ?? 'No college'}
                </p>
              </div>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setSelectedId(null)} aria-label="Close review">
                <X size={14} aria-hidden="true" />
              </button>
            </header>

            <p className="text-xs text-[var(--prila-muted)]">Check the name on the card matches the profile name above.</p>

            <div className="grid gap-3 sm:grid-cols-2">
              <IdPhoto
                title="Front"
                url={row.studentIdFrontUrl}
                onZoom={() => row.studentIdFrontUrl && setZoom({ src: row.studentIdFrontUrl, label: 'Front of ID' })}
              />
              <IdPhoto
                title="Back"
                url={row.studentIdBackUrl}
                onZoom={() => row.studentIdBackUrl && setZoom({ src: row.studentIdBackUrl, label: 'Back of ID' })}
              />
            </div>

            {row.status === 'rejected' && row.studentRejectionReason ? (
              <p className="alert alert-danger">Rejected: {row.studentRejectionReason}</p>
            ) : null}
            {row.status === 'approved' && row.studentVerifiedUntil ? (
              <p className="text-sm text-emerald-800">Verified until {new Date(row.studentVerifiedUntil).toLocaleDateString('en-IN')}</p>
            ) : null}

            {row.status === 'pending' ? (
              rejecting ? (
                <div className="space-y-3 rounded-2xl border border-red-200 bg-red-50/40 p-4">
                  <p className="text-sm font-semibold">
                    Why are you rejecting? <span className="text-red-600">(the rider sees this)</span>
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {PRESET_REASONS.map((q) => (
                      <button
                        key={q}
                        type="button"
                        aria-pressed={preset === q}
                        className={`btn btn-sm ${preset === q ? 'btn-danger' : 'btn-danger-soft'}`}
                        onClick={() => setPreset(preset === q ? null : q)}
                      >
                        {q}
                      </button>
                    ))}
                  </div>
                  <input
                    className="field w-full"
                    maxLength={200}
                    placeholder="Optional note for the rider"
                    value={custom}
                    onChange={(e) => setCustom(e.target.value)}
                  />
                  {err ? <p className="text-sm text-red-600">{err}</p> : null}
                  <div className="flex gap-2">
                    <button
                      type="button"
                      className="btn btn-danger"
                      disabled={busy || reason.length < 3}
                      onClick={() => void review('reject')}
                    >
                      {busy ? 'Rejecting…' : 'Reject'}
                    </button>
                    <button type="button" className="btn btn-secondary" onClick={() => setRejecting(false)}>
                      Back
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {err ? <p className="w-full text-sm text-red-600">{err}</p> : null}
                  <button type="button" className="btn btn-success" disabled={busy} onClick={() => setApproveOpen(true)}>
                    Approve (1 Year)
                  </button>
                  <button
                    type="button"
                    className="btn btn-danger-soft"
                    onClick={() => {
                      setRejecting(true);
                      setErr(null);
                    }}
                  >
                    Reject
                  </button>
                </div>
              )
            ) : null}
          </aside>
        ) : null}
      </div>

      {zoom ? <Lightbox src={zoom.src} label={zoom.label} onClose={() => setZoom(null)} /> : null}

      <ConfirmDialog
        open={approveOpen}
        title={`Approve ${row?.fullName ?? 'this rider'}?`}
        body="Student coupons unlock for 1 year and the rider is notified."
        confirmLabel={busy ? 'Approving…' : 'Approve (1 Year)'}
        onCancel={() => setApproveOpen(false)}
        onConfirm={() => void review('approve')}
      />
    </div>
  );
}
