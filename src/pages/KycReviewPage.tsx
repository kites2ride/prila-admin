import { formatRelative } from '../lib/format';
import { useEffect, useState } from 'react';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { adminFetch, AdminApiError } from '../lib/adminFetch';
import { KYC_CHANGED_EVENT, turnOnAlerts, useAlertStatus } from '../lib/kycAlerts';
import { useAdminQuery } from '../lib/useAdminQuery';
import { INSECURE_DOC_LABEL, safeDocUrl } from '../lib/safeDocUrl';
import { Lightbox, StudentIdsView, useStudentPending } from './StudentIdsView';

type Tab = 'pending' | 'approved' | 'rejected';
type Row = {
  id: string;
  name: string | null;
  phone: string;
  vehicleType: string | null;
  vehicleNumber: string | null;
  submittedAt: string | null;
  reviewedAt: string | null;
  reviewedBy: string | null;
  rejectReason: string | null;
};
type Doc = {
  docId: string;
  label: string;
  isPdf: boolean;
  url: string | null;
  backUrl: string | null;
  /** Typed fields the pilot entered, shown next to the photo to compare. */
  fields: Array<{ field: string; label: string; value: string }>;
  rejectReason: string | null;
  uploadedAt: string | null;
};
type Payout = { method: 'bank' | 'upi'; holderName: string | null; accountLast4: string | null; ifsc: string | null; upiId: string | null };
type Detail = {
  id: string;
  name: string | null;
  phone: string;
  city: string | null;
  vehicleType: string | null;
  vehicleNumber: string | null;
  gender: 'female' | 'male' | 'other' | null;
  /** What the pilot declared at sign-up. Confirm it from the ID, then pick the verified value below. */
  declaredGender: 'female' | 'male' | 'other' | null;
  dob: string | null;
  age: number | null;
  referralCode: string | null;
  payout: Payout | null;
  status: string;
  submittedAt: string | null;
  reviewedAt: string | null;
  reviewedBy: string | null;
  rejectReason: string | null;
  rejectedDocs: string[];
  documents: Doc[];
  missingRequired: string[];
  linksExpireInSec: number;
};

/** Common reasons — one click fills the box; the admin can still edit. */
const QUICK_REASONS = [
  'Photo is blurred or cut off — please take a clear photo',
  'Document has expired — please upload a valid one',
  'Name does not match across documents',
  'Wrong document uploaded',
  'Vehicle number does not match the RC',
  'Selfie is not clear — face must be fully visible',
];

function when(iso: string | null) {
  return formatRelative(iso);
}

function plate(v: string | null) {
  return v ? v.replace(/^([A-Z]{2})(\d{1,2})([A-Z]{0,3})(\d{1,4})$/, '$1 $2 $3 $4').replace(/\s+/g, ' ') : '—';
}

function PilotKycView() {
  const [tab, setTab] = useState<Tab>('pending');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const list = useAdminQuery<{ items: Row[]; total: number }>(`/admin/kyc?status=${tab}&limit=50`);
  const detail = useAdminQuery<Detail>(selectedId ? `/admin/kyc/${selectedId}` : null);

  const [zoom, setZoom] = useState<{ src: string; label: string } | null>(null);
  const [docReasons, setDocReasons] = useState<Record<string, string>>({});
  const [approveOpen, setApproveOpen] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState('');
  const [badDocs, setBadDocs] = useState<string[]>([]);
  const [gender, setGender] = useState<'female' | 'male' | 'other' | ''>('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const alerts = useAlertStatus();

  // Document links expire after 5 minutes — quietly fetch fresh ones while the review is open.
  useEffect(() => {
    if (!selectedId) return;
    const t = window.setInterval(() => detail.reload(), 4 * 60_000);
    return () => window.clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId]);

  // Pending list refreshes with the menu badge (new submissions appear without reload).
  useEffect(() => {
    if (tab !== 'pending') return;
    const t = window.setInterval(() => list.reload(), 30_000);
    return () => window.clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);

  function open(id: string) {
    setSelectedId(id);
    setRejecting(false);
    setReason('');
    setBadDocs([]);
    setDocReasons({});
    setErr(null);
  }

  function done(text: string) {
    setMsg(text);
    setSelectedId(null);
    setRejecting(false);
    list.reload();
    window.dispatchEvent(new Event(KYC_CHANGED_EVENT));
  }

  // Start from what is on file (if any); the admin confirms it against the ID documents.
  useEffect(() => {
    setGender(detail.data?.gender ?? detail.data?.declaredGender ?? '');
  }, [detail.data?.id, detail.data?.gender, detail.data?.declaredGender]);

  async function approve() {
    if (!selectedId) return;
    if (!gender) {
      setApproveOpen(false);
      setErr('Verify the pilot gender from their ID before approving.');
      return;
    }
    setBusy(true);
    setErr(null);
    try {
      await adminFetch(`/admin/kyc/${selectedId}/approve`, { method: 'POST', body: JSON.stringify({ gender }) });
      setApproveOpen(false);
      done(`${detail.data?.name ?? 'Pilot'} approved. They can go online now.`);
    } catch (e) {
      setApproveOpen(false);
      if (e instanceof AdminApiError && e.status === 409) {
        setErr(`${e.message} The list was refreshed.`);
        list.reload();
        detail.reload();
        window.dispatchEvent(new Event(KYC_CHANGED_EVENT));
      } else {
        setErr(e instanceof Error ? e.message : 'Could not approve');
      }
    } finally {
      setBusy(false);
    }
  }

  async function reject() {
    if (!selectedId) return;
    // Each wrong document can carry its own reason; the overall note falls back to them.
    const perDoc = badDocs
      .map((id) => ({ docId: id, reason: (docReasons[id] ?? '').trim() }))
      .filter((d) => d.reason.length >= 3);
    const overall = reason.trim() || perDoc.map((d) => d.reason).join('; ');
    if (overall.length < 5) {
      setErr('A reason is required. The pilot will see it exactly as you write it.');
      return;
    }
    setBusy(true);
    setErr(null);
    try {
      await adminFetch(`/admin/kyc/${selectedId}/reject`, {
        method: 'POST',
        body: JSON.stringify({ reason: overall, docIds: badDocs, docs: perDoc }),
      });
      done(`${detail.data?.name ?? 'Pilot'} rejected. They will see your reason in the app.`);
    } catch (e) {
      if (e instanceof AdminApiError && e.status === 409) {
        setErr(`${e.message} The list was refreshed.`);
        list.reload();
        detail.reload();
        window.dispatchEvent(new Event(KYC_CHANGED_EVENT));
      } else {
        setErr(e instanceof Error ? e.message : 'Could not reject');
      }
    } finally {
      setBusy(false);
    }
  }

  const d = detail.data;
  const items = list.data?.items ?? [];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex max-w-full overflow-x-auto rounded-xl border border-[var(--prila-border)] bg-white p-1 text-sm" role="tablist">
          {(['pending', 'approved', 'rejected'] as Tab[]).map((t) => (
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
        {alerts === 'off' ? (
          <button type="button" className="btn btn-soft ml-auto" onClick={() => void turnOnAlerts()}>
            Alert me about new KYC
          </button>
        ) : alerts === 'blocked' ? (
          <span className="ml-auto max-w-xs text-right text-xs text-[var(--prila-muted)]">
            Notifications are blocked in this browser. Allow them in the site settings, then turn alerts on under
            Settings.
          </span>
        ) : alerts === 'on' ? (
          <span className="ml-auto inline-flex items-center gap-1.5 text-xs text-slate-500">
            <span className="h-2 w-2 rounded-full bg-emerald-500" aria-hidden="true" />
            KYC alerts on
          </span>
        ) : null}
      </div>

      {msg ? <p className="rounded-xl bg-green-50 px-4 py-2 text-sm text-green-800">{msg}</p> : null}
      {list.error ? <p className="text-sm text-red-600">{list.error}</p> : null}

      <div className="grid gap-4 lg:grid-cols-[340px_1fr]">
        <ul className="space-y-2">
          {!list.loading && items.length === 0 ? (
            <li className="rounded-2xl border border-dashed border-[var(--prila-border)] p-6 text-center text-sm text-[var(--prila-muted)]">
              {tab === 'pending' ? 'Nothing waiting. New submissions appear here automatically.' : 'Nobody here yet.'}
            </li>
          ) : null}
          {items.map((r) => (
            <li key={r.id}>
              <button
                type="button"
                onClick={() => open(r.id)}
                className={`w-full rounded-2xl border bg-white p-3 text-left text-sm transition-colors ${
                  selectedId === r.id ? 'border-violet-300 ring-1 ring-violet-200' : 'border-[var(--prila-border)] hover:bg-[var(--prila-bg)]'
                }`}
              >
                <div className="flex items-baseline justify-between gap-2">
                  <span className="font-semibold">{r.name ?? 'No name'}</span>
                  <span className="text-xs text-[var(--prila-muted)]">
                    {tab === 'pending' ? when(r.submittedAt) : when(r.reviewedAt)}
                  </span>
                </div>
                <div className="mt-0.5 text-[var(--prila-muted)]">
                  <span className="capitalize">{r.vehicleType ?? '—'}</span> · <span className="font-mono">{plate(r.vehicleNumber)}</span>
                </div>
                {tab === 'rejected' && r.rejectReason ? <div className="mt-1 text-xs text-red-700">{r.rejectReason}</div> : null}
              </button>
            </li>
          ))}
        </ul>

        <section className="surface min-h-[420px] p-5">
          {!selectedId ? (
            <p className="text-sm text-[var(--prila-muted)]">Pick a pilot on the left to see their documents.</p>
          ) : detail.loading && !d ? (
            <p className="text-sm text-[var(--prila-muted)]">Loading…</p>
          ) : detail.error ? (
            <p className="text-sm text-red-600">{detail.error}</p>
          ) : d ? (
            <div className="space-y-5">
              <header className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="text-xl font-semibold">{d.name ?? 'No name'}</h2>
                  <p className="text-sm text-[var(--prila-muted)]">
                    {d.phone} · {d.city ?? 'No city'} · <span className="capitalize">{d.vehicleType}</span>
                  </p>
                  <p className="text-sm text-[var(--prila-muted)]">
                    Age {d.age ?? '—'}
                    {d.dob ? ` (${d.dob})` : ''} · Declared <span className="capitalize">{d.declaredGender ?? '—'}</span>
                    {d.referralCode ? ` · Referral ${d.referralCode}` : ''}
                  </p>
                  <p className="mt-2 inline-block rounded-lg border-2 border-slate-800 bg-amber-50 px-3 py-1 font-mono text-lg font-semibold tracking-widest">
                    {plate(d.vehicleNumber)}
                  </p>
                </div>
                <div className="text-right text-xs text-[var(--prila-muted)]">
                  Sent {when(d.submittedAt)}
                  {d.reviewedBy ? <div>Reviewed by {d.reviewedBy}</div> : null}
                </div>
              </header>

              {d.status === 'pending' ? (
                <div className="rounded-xl border-2 border-violet-300 p-3">
                  <label htmlFor="kyc-gender" className="block text-sm font-semibold">
                    Gender: verify against the Government ID and Live Selfie
                  </label>
                  <p className="text-xs text-[var(--prila-muted)]">
                    Pilot declared: <span className="font-semibold capitalize">{d.declaredGender ?? '—'}</span>
                  </p>
                  <p className="mb-2 text-xs text-[var(--prila-muted)]">
                    Only admins set this. Female pilots are the only ones offered Prila Shakthi rides. Gender locks after approval; later changes need an admin and are audit-logged.
                  </p>
                  <select
                    id="kyc-gender"
                    className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
                    value={gender}
                    onChange={(e) => setGender(e.target.value as typeof gender)}
                  >
                    <option value="">Select…</option>
                    <option value="female">Female</option>
                    <option value="male">Male</option>
                    <option value="other">Other</option>
                  </select>
                </div>
              ) : d.gender ? (
                <p className="text-sm text-[var(--prila-muted)]">
                  Gender: <span className="capitalize">{d.gender}</span>
                </p>
              ) : null}

              {d.missingRequired.length ? (
                <p className="rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900">
                  Missing: {d.missingRequired.join(', ')}
                </p>
              ) : null}

              <div className="grid gap-3 md:grid-cols-2">
                {d.documents.map((doc) => {
                  const flagged = badDocs.includes(doc.docId) || (d.status === 'rejected' && d.rejectedDocs.includes(doc.docId));
                  const photo = (raw: string | null, side: string) => {
                    // Only https: document links are rendered or opened.
                    const url = safeDocUrl(raw);
                    return (
                    <button
                      type="button"
                      className="block aspect-[4/3] w-full overflow-hidden rounded-lg bg-slate-100"
                      onClick={() => (doc.isPdf ? url && window.open(url, '_blank', 'noopener,noreferrer') : url && setZoom({ src: url, label: `${doc.label} ${side}` }))}
                      aria-label={`Open ${doc.label} ${side}`}
                      disabled={!url}
                    >
                      {!raw ? (
                        <span className="text-xs text-[var(--prila-muted)]">No file</span>
                      ) : !url ? (
                        <span className="px-2 text-xs font-medium text-red-600" role="alert">{INSECURE_DOC_LABEL}</span>
                      ) : doc.isPdf ? (
                        <span className="text-sm font-medium text-[var(--prila-purple)]">Open PDF ↗</span>
                      ) : (
                        <img src={url} alt={`${doc.label} ${side}`} className="h-full w-full object-cover" loading="lazy" />
                      )}
                    </button>
                    );
                  };
                  return (
                    <figure
                      key={doc.docId}
                      className={`space-y-2 rounded-xl border p-3 ${flagged ? 'border-red-400 ring-2 ring-red-200' : 'border-[var(--prila-border)]'}`}
                    >
                      <div className={`grid gap-2 ${doc.backUrl ? 'grid-cols-2' : 'grid-cols-1'}`}>
                        {photo(doc.url, doc.backUrl ? 'front' : '')}
                        {doc.backUrl ? photo(doc.backUrl, 'back') : null}
                      </div>
                      <figcaption className="space-y-1 text-sm">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold">{doc.label}</span>
                          {rejecting ? (
                            <label className="flex items-center gap-1 text-xs text-red-700">
                              <input
                                type="checkbox"
                                className="accent-red-600"
                                checked={badDocs.includes(doc.docId)}
                                onChange={(e) =>
                                  setBadDocs((v) => (e.target.checked ? [...v, doc.docId] : v.filter((x) => x !== doc.docId)))
                                }
                              />
                              Wrong
                            </label>
                          ) : null}
                        </div>
                        {doc.fields.length ? (
                          <dl className="grid grid-cols-[auto_1fr] gap-x-3 text-xs">
                            {doc.fields.map((f) => (
                              <div key={f.field} className="contents">
                                <dt className="text-[var(--prila-muted)]">{f.label}</dt>
                                <dd className="font-mono">{f.value}</dd>
                              </div>
                            ))}
                          </dl>
                        ) : null}
                        {d.status === 'rejected' && doc.rejectReason && d.rejectedDocs.includes(doc.docId) ? (
                          <p className="text-xs text-red-700">Sent back: {doc.rejectReason}</p>
                        ) : null}
                        {rejecting && badDocs.includes(doc.docId) ? (
                          <input
                            className="field w-full"
                            maxLength={300}
                            placeholder={`Why is ${doc.label} wrong? (the pilot sees this)`}
                            value={docReasons[doc.docId] ?? ''}
                            onChange={(e) => setDocReasons((v) => ({ ...v, [doc.docId]: e.target.value }))}
                          />
                        ) : null}
                      </figcaption>
                    </figure>
                  );
                })}
              </div>

              {d.payout ? (
                <div className="rounded-xl border border-[var(--prila-border)] p-3 text-sm">
                  <div className="font-semibold">Payout</div>
                  <p className="text-[var(--prila-muted)]">
                    {d.payout.method === 'upi'
                      ? `UPI ${d.payout.upiId ?? ''}`
                      : `${d.payout.holderName ?? ''} · ${d.payout.ifsc ?? ''} · account ending ${d.payout.accountLast4 ?? ''}`}
                  </p>
                </div>
              ) : null}

              {d.status === 'rejected' && d.rejectReason ? (
                <p className="alert alert-danger">Rejected: {d.rejectReason}</p>
              ) : null}

              {d.status === 'pending' ? (
                rejecting ? (
                  <div className="space-y-3 rounded-2xl border border-red-200 bg-red-50/40 p-4">
                    <label htmlFor="kyc-reason" className="block text-sm font-semibold">
                      Why are you rejecting? <span className="text-red-600">(the pilot sees this; per-document reasons count too)</span>
                    </label>
                    <div className="flex flex-wrap gap-2">
                      {QUICK_REASONS.map((q) => (
                        <button
                          key={q}
                          type="button"
                          className="btn btn-danger-soft btn-sm"
                          onClick={() => setReason(q)}
                        >
                          {q.split(' — ')[0]}
                        </button>
                      ))}
                    </div>
                    <textarea
                      id="kyc-reason"
                      rows={3}
                      maxLength={500}
                      className="field field-bad w-full"
                      placeholder="e.g. RC photo is blurred — please upload a clear photo"
                      value={reason}
                      onChange={(e) => setReason(e.target.value)}
                    />
                    <p className="text-xs text-[var(--prila-muted)]">Tick “Wrong” on the documents the pilot must upload again.</p>
                    {err ? <p className="text-sm text-red-600">{err}</p> : null}
                    <div className="flex gap-2">
                      <button
                        type="button"
                        className="btn btn-danger"
                        disabled={busy || (reason.trim().length < 5 && !badDocs.some((id) => (docReasons[id] ?? '').trim().length >= 3))}
                        onClick={() => void reject()}
                      >
                        {busy ? 'Rejecting…' : 'Reject documents'}
                      </button>
                      <button type="button" className="btn btn-secondary" onClick={() => setRejecting(false)}>
                        Back
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {err ? <p className="w-full text-sm text-red-600">{err}</p> : null}
                    <button
                      type="button"
                      className="btn btn-success"
                      disabled={busy}
                      onClick={() => setApproveOpen(true)}
                    >
                      Approve
                    </button>
                    <button
                      type="button"
                      className="btn btn-danger-soft"
                      onClick={() => {
                        setRejecting(true);
                        setErr(null);
                      }}
                    >
                      Reject…
                    </button>
                  </div>
                )
              ) : null}
            </div>
          ) : null}
        </section>
      </div>

      {zoom ? <Lightbox src={zoom.src} label={zoom.label} onClose={() => setZoom(null)} /> : null}

      <ConfirmDialog
        open={approveOpen}
        title={`Approve ${d?.name ?? 'this pilot'}?`}
        body="They will be able to go online and take rides right away. Their selfie becomes the photo customers see."
        confirmLabel={busy ? 'Approving…' : 'Approve'}
        onCancel={() => setApproveOpen(false)}
        onConfirm={() => void approve()}
      />
    </div>
  );
}

type Section = 'pilot' | 'student';

export function KycReviewPage() {
  const [section, setSection] = useState<Section>('pilot');
  const studentPending = useStudentPending();
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-semibold text-[var(--prila-ink)]">KYC review</h1>
      </div>
      <div className="flex gap-4 overflow-x-auto border-b border-[var(--prila-border)] sm:gap-6" role="tablist" aria-label="KYC type">
        {([['pilot', 'Pilot KYC'], ['student', 'Student IDs']] as Array<[Section, string]>).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={section === id}
            onClick={() => setSection(id)}
            className={`-mb-px inline-flex items-center gap-2 border-b-2 px-1 pb-2 text-sm font-semibold ${
              section === id ? 'border-[var(--prila-purple)] text-[var(--prila-purple)]' : 'border-transparent text-slate-600'
            }`}
          >
            {label}
            {id === 'student' && studentPending ? (
              <span
                className="rounded-full bg-[var(--prila-purple)] px-1.5 text-xs font-semibold leading-5 text-white"
                aria-label={`${studentPending} waiting for review`}
              >
                {studentPending > 99 ? '99+' : studentPending}
              </span>
            ) : null}
          </button>
        ))}
      </div>
      {section === 'pilot' ? <PilotKycView /> : <StudentIdsView />}
    </div>
  );
}
