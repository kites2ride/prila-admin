import { useEffect, useState } from 'react';
import { RotateCw, X } from 'lucide-react';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { SlideOver } from '../components/SlideOver';
import { adminFetch, AdminApiError } from '../lib/adminFetch';
import { formatRelative } from '../lib/format';
import { useAdminQuery } from '../lib/useAdminQuery';
import { useMediaQuery } from '../lib/useMediaQuery';
import { INSECURE_DOC_LABEL, safeDocUrl } from '../lib/safeDocUrl';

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
        {safeDocUrl(src) ? (
        <img
          src={safeDocUrl(src)!}
          alt={label}
          onClick={(e) => e.stopPropagation()}
          style={{ transform: `rotate(${deg}deg)` }}
          className="max-h-[85vh] max-w-full object-contain transition-transform duration-200"
        />
        ) : (
          <span className="text-sm font-medium text-red-300" role="alert">{INSECURE_DOC_LABEL}</span>
        )}
      </div>
    </div>
  );
}

function IdPhoto({ title, url: raw, onZoom }: { title: string; url: string | null; onZoom: () => void }) {
  const [deg, setDeg] = useState(0);
  const url = safeDocUrl(raw);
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
        ) : raw ? (
          <span className="px-2 text-xs font-medium text-red-600" role="alert">{INSECURE_DOC_LABEL}</span>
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

/** Most IDs the server approves per bulk call (oldest first): a click must not clear a queue nobody has looked at. */
const BULK_APPROVE_MAX = 100;

export function StudentIdsView() {
  const [tab, setTab] = useState<Status>('pending');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const list = useAdminQuery<ListData>(`/admin/kyc/students?status=${tab}&limit=50`);
  const offersCfg = useAdminQuery<{ value: { studentOffersEnabled?: boolean } }>('/admin/config/app_config_customer');
  const offersPaused = offersCfg.data?.value.studentOffersEnabled === false;
  const [zoom, setZoom] = useState<{ src: string; label: string } | null>(null);
  const [approveOpen, setApproveOpen] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const [custom, setCustom] = useState('');
  const [preset, setPreset] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [bulkAsk, setBulkAsk] = useState<'selected' | 'all' | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [loadedAt, setLoadedAt] = useState(() => new Date().toISOString());

  const items = list.data?.items ?? [];
  const row = items.find((r) => r.riderId === selectedId) ?? null;
  const isWide = useMediaQuery('(min-width: 1280px)');
  const isPending = tab === 'pending';
  const total = list.data?.total ?? 0;
  const bulkCount = Math.min(total, BULK_APPROVE_MAX);
  const allChecked = items.length > 0 && items.every((r) => checked.has(r.riderId));

  // The list's load time is the `before` cut-off for "Approve all": later uploads are never swept in.
  useEffect(() => {
    if (list.data) setLoadedAt(new Date().toISOString());
    // Drop ticks for customers that left the list (approved/rejected elsewhere).
    setChecked((c) => {
      const keep = new Set([...c].filter((id) => (list.data?.items ?? []).some((r) => r.riderId === id)));
      return keep.size === c.size ? c : keep;
    });
  }, [list.data]);

  function toggleAll() {
    setChecked(allChecked ? new Set() : new Set(items.map((r) => r.riderId)));
  }
  function toggleOne(id: string) {
    setChecked((c) => {
      const n = new Set(c);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  }

  async function bulkApprove() {
    const mode = bulkAsk;
    if (!mode || bulkBusy) return;
    setBulkBusy(true);
    setErr(null);
    try {
      const out = await adminFetch<{ approvedCount: number; skippedCount: number }>('/admin/kyc/students/bulk-approve', {
        method: 'POST',
        body: JSON.stringify(
          mode === 'selected' ? { mode: 'selected', ids: [...checked] } : { mode: 'all_pending', before: loadedAt },
        ),
      });
      setBulkAsk(null);
      setChecked(new Set());
      done(
        `Approved ${out.approvedCount} student ID${out.approvedCount === 1 ? '' : 's'}` +
          (out.skippedCount ? ` (${out.skippedCount} already reviewed)` : ''),
      );
    } catch (e) {
      setBulkAsk(null);
      setErr(e instanceof Error ? e.message : 'Could not approve students');
    } finally {
      setBulkBusy(false);
    }
  }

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
          ? `${row.fullName ?? 'Customer'} verified for 1 year.`
          : `${row.fullName ?? 'Customer'} rejected. They will see your reason in the app.`,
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

  const panel = row ? (
    <div className="space-y-4">
      <header className="flex items-start justify-between gap-3">
        <div>
          <p className="text-xs uppercase tracking-wide text-[var(--prila-muted)]">Prila profile name</p>
          <h2 className="text-2xl font-semibold">{row.fullName ?? 'No name set'}</h2>
          <p className="text-sm text-[var(--prila-muted)]">
            {row.phone} · Age {row.age ?? '—'} · {row.studentCollegeName ?? 'No college'}
          </p>
        </div>
        {isWide ? (
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setSelectedId(null)} aria-label="Close review">
            <X size={14} aria-hidden="true" />
          </button>
        ) : null}
      </header>

      <p className="text-xs text-[var(--prila-muted)]">Check the name on the card matches the profile name above.</p>

      <div className="grid gap-3 sm:grid-cols-2">
        <IdPhoto
          title="Front"
          url={row.studentIdFrontUrl}
          onZoom={() => safeDocUrl(row.studentIdFrontUrl) && setZoom({ src: safeDocUrl(row.studentIdFrontUrl)!, label: 'Front of ID' })}
        />
        <IdPhoto
          title="Back"
          url={row.studentIdBackUrl}
          onZoom={() => safeDocUrl(row.studentIdBackUrl) && setZoom({ src: safeDocUrl(row.studentIdBackUrl)!, label: 'Back of ID' })}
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
              Why are you rejecting? <span className="text-red-600">(the customer sees this)</span>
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
              placeholder="Optional note for the customer"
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
    </div>
  ) : null;

  return (
    <div className="space-y-4">
      {offersPaused ? (
        <p className="rounded-lg border border-[var(--prila-border)] bg-slate-50 px-3 py-2 text-xs text-slate-600" role="status">
          Student offers paused. Records stay viewable; turn them back on in App config → Customer.
        </p>
      ) : null}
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
              setChecked(new Set());
            }}
            className={`rounded-lg px-3 py-1.5 capitalize ${tab === t ? 'bg-violet-50 font-semibold text-[var(--prila-purple)]' : 'text-slate-600'}`}
          >
            {t === 'pending' ? `Waiting${list.data && tab === 'pending' ? ` (${list.data.total})` : ''}` : t}
          </button>
        ))}
      </div>

      {isPending && total > 0 ? (
        <div className="surface flex flex-wrap items-center gap-2 p-3">
          <button type="button" className="btn btn-secondary btn-sm" disabled={bulkBusy} onClick={toggleAll}>
            {allChecked ? 'Deselect all' : 'Select all'}
          </button>
          {checked.size > 0 ? (
            <>
              <button type="button" className="btn btn-success btn-sm" disabled={bulkBusy} onClick={() => setBulkAsk('selected')}>
                Approve selected ({checked.size})
              </button>
              <button type="button" className="text-sm text-[var(--prila-muted)] underline" disabled={bulkBusy} onClick={() => setChecked(new Set())}>
                Clear
              </button>
            </>
          ) : null}
          <span className="mx-2 hidden h-6 w-px bg-[var(--prila-border)] sm:inline-block" aria-hidden="true" />
          <button type="button" className="btn btn-success btn-sm ml-auto" disabled={bulkBusy} onClick={() => setBulkAsk('all')}>
            {total > bulkCount ? `Approve oldest ${bulkCount} (of ${total})` : `Approve all (${total})`}
          </button>
        </div>
      ) : null}

      {msg ? <p className="rounded-xl bg-green-50 px-4 py-2 text-sm text-green-800">{msg}</p> : null}
      {list.error ? <p className="text-sm text-red-600">{list.error}</p> : null}

      <div className={`grid grid-cols-1 gap-4 ${panel ? 'xl:grid-cols-[1fr_minmax(0,560px)]' : ''}`}>
        <div className="stack-box surface overflow-x-auto p-0">
          <table className="stack-table w-full text-left text-sm">
            <thead className="border-b border-[var(--prila-border)] text-xs uppercase text-[var(--prila-muted)]">
              <tr>
                {isPending ? (
                  <th className="w-10 px-4 py-3">
                    <span className="sr-only">Select</span>
                  </th>
                ) : null}
                <th className="px-4 py-3 font-medium">ID</th>
                <th className="px-4 py-3 font-medium">Customer</th>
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
                  <td colSpan={isPending ? 8 : 7} className="px-4 py-8 text-center text-[var(--prila-muted)]">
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
                  {isPending ? (
                    <td data-label="Select" className="px-4 py-3" onClick={(e) => e.stopPropagation()}>
                      <input
                        type="checkbox"
                        className="h-4 w-4"
                        aria-label={`Select ${r.fullName ?? r.phone}`}
                        checked={checked.has(r.riderId)}
                        disabled={bulkBusy}
                        onChange={() => toggleOne(r.riderId)}
                      />
                    </td>
                  ) : null}
                  <td data-label="ID card" className="px-4 py-3" onClick={(e) => e.stopPropagation()}>
                    <button
                      type="button"
                      className="flex h-10 w-14 cursor-zoom-in items-center justify-center overflow-hidden rounded-md border border-[var(--prila-border)] bg-slate-100"
                      disabled={!safeDocUrl(r.studentIdFrontUrl)}
                      aria-label={`Zoom ID card of ${r.fullName ?? r.phone}`}
                      title={r.studentIdFrontUrl && !safeDocUrl(r.studentIdFrontUrl) ? INSECURE_DOC_LABEL : undefined}
                      onClick={() => safeDocUrl(r.studentIdFrontUrl) && setZoom({ src: safeDocUrl(r.studentIdFrontUrl)!, label: `ID card — ${r.fullName ?? r.phone}` })}
                    >
                      {safeDocUrl(r.studentIdFrontUrl) ? (
                        <img src={safeDocUrl(r.studentIdFrontUrl)!} alt="" loading="lazy" className="h-full w-full object-cover" />
                      ) : r.studentIdFrontUrl ? (
                        <span className="text-[10px] font-semibold text-red-600">Blocked</span>
                      ) : null}
                    </button>
                  </td>
                  <td data-label="Customer" className="px-4 py-3 font-semibold">{r.fullName ?? 'No name'}</td>
                  <td data-label="Phone" className="px-4 py-3">{r.phone}</td>
                  <td data-label="Age" className="px-4 py-3">{r.age ?? '—'}</td>
                  <td data-label="College" className="px-4 py-3">{r.studentCollegeName ?? '—'}</td>
                  <td data-label="Submitted" className="px-4 py-3 text-[var(--prila-muted)]">{formatRelative(r.studentSubmittedAt)}</td>
                  <td data-label="Status" className="px-4 py-3">
                    <span className={`rounded-full px-2 py-0.5 text-xs font-semibold capitalize ${PILL[r.status] ?? ''}`}>{r.status}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {isWide && panel ? (
          <aside className="surface p-5" aria-label="Student ID review">
            {panel}
          </aside>
        ) : null}
      </div>
      <SlideOver open={!isWide && !!row} title={row?.fullName ?? 'Student ID review'} onClose={() => setSelectedId(null)}>
        {panel}
      </SlideOver>
      {zoom ? <Lightbox src={zoom.src} label={zoom.label} onClose={() => setZoom(null)} /> : null}

      <ConfirmDialog
        open={bulkAsk !== null}
        title={bulkAsk === 'all' ? `Approve ${total > bulkCount ? `the oldest ${bulkCount}` : `all ${total}`}?` : `Approve ${checked.size} selected?`}
        body={
          bulkAsk === 'all'
            ? `Approve ${total > bulkCount ? `the oldest ${bulkCount} of ${total}` : `ALL ${total}`} pending student IDs?` +
              (bulkCount > items.length ? ` Only ${items.length} of them are on this screen.` : '') +
              ' Customers will be notified immediately.'
            : `Approve ${checked.size} selected student IDs? Customers will be notified immediately.`
        }
        confirmLabel={bulkBusy ? 'Approving…' : 'Approve'}
        onCancel={() => !bulkBusy && setBulkAsk(null)}
        onConfirm={() => bulkApprove()}
      />

      <ConfirmDialog
        open={approveOpen}
        title={`Approve ${row?.fullName ?? 'this customer'}?`}
        body="Student coupons unlock for 1 year and the customer is notified."
        confirmLabel={busy ? 'Approving…' : 'Approve (1 Year)'}
        onCancel={() => setApproveOpen(false)}
        onConfirm={() => review('approve')}
      />
    </div>
  );
}
