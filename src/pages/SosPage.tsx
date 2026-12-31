import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { ExternalLink, MapPin, Phone, Volume2, VolumeX } from 'lucide-react';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { ListPage } from '../components/ListPage';
import { Badge } from '../components/ui';
import { adminFetch } from '../lib/adminFetch';
import { formatDateTime, formatRelative } from '../lib/format';
import { mapsLink, normalizeSos, setSosMuted, upsertSos, useSosState, type SosAlert, type SosStatus } from '../lib/sosAlerts';
import { toast } from '../lib/toast';
import { useAdminQuery } from '../lib/useAdminQuery';
import { useStickyState } from '../lib/useStickyState';
import { ShakthiAlerts } from './ShakthiAlerts';

type List = { items?: unknown[]; page?: number; limit?: number; total?: number };

const FILTERS: { value: '' | SosStatus; label: string }[] = [
  { value: 'OPEN', label: 'Open' },
  { value: 'ACKNOWLEDGED', label: 'Acknowledged' },
  { value: 'RESOLVED', label: 'Resolved' },
  { value: '', label: 'All statuses' },
];

const STATUS_TONE = { OPEN: 'danger', ACKNOWLEDGED: 'warn', RESOLVED: 'success' } as const;
const STATUS_TEXT = { OPEN: 'Open', ACKNOWLEDGED: 'Acknowledged', RESOLVED: 'Resolved' } as const;

function PhoneLink({ phone }: { phone: string | null }) {
  if (!phone) return <span className="text-[var(--prila-muted)]">No phone</span>;
  return (
    <a
      href={`tel:${phone.replace(/\s+/g, '')}`}
      className="mono inline-flex min-h-8 items-center pointer-coarse:min-h-11 gap-1 font-medium text-[var(--prila-purple)] hover:underline"
    >
      <Phone size={13} aria-hidden={true} />
      {phone}
    </a>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-[var(--prila-muted)]">{label}</dt>
      <dd className="mt-0.5 break-words text-sm text-[var(--prila-ink)]">{children}</dd>
    </div>
  );
}

function AlertCard({
  a,
  busy,
  onAck,
  onResolve,
}: {
  a: SosAlert;
  busy: boolean;
  onAck: () => void;
  onResolve: () => void;
}) {
  const here = a.latestLocation ?? a.initialLocation;
  const ping = a.latestLocation?.capturedAt ?? a.createdAt;
  const url = a.mapsUrl ?? (here ? mapsLink(here.lat, here.lng) : null);
  const hasPilot = a.pilotName || a.pilotPhone || a.vehicleNumber;
  return (
    <li className={`surface p-4 ${a.status === 'OPEN' ? 'border-red-400' : ''}`} data-sos-id={a.id}>
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={STATUS_TONE[a.status]}>{STATUS_TEXT[a.status]}</Badge>
        <span className="badge">{a.userRole === 'PILOT' ? 'Pilot SOS' : 'Customer SOS'}</span>
        <span className="text-xs text-[var(--prila-muted)]">
          Raised {a.createdAt ? `${formatRelative(a.createdAt)} · ${formatDateTime(a.createdAt)}` : '—'}
        </span>
      </div>

      <dl className="mt-3 grid gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
        <Row label={a.userRole === 'PILOT' ? 'Pilot (raised SOS)' : 'Rider'}>
          <div className="font-medium">{a.userName ?? 'Unnamed user'}</div>
          <PhoneLink phone={a.userPhone} />
        </Row>
        <Row label={a.userRole === 'PILOT' ? 'Ride rider / pilot' : 'Pilot'}>
          {hasPilot ? (
            <>
              <div className="font-medium">{a.pilotName ?? '—'}</div>
              <PhoneLink phone={a.pilotPhone} />
              <div className="mono text-xs text-[var(--prila-muted)]">{a.vehicleNumber ?? 'No vehicle number'}</div>
            </>
          ) : (
            <span className="text-[var(--prila-muted)]">No pilot assigned</span>
          )}
        </Row>
        {a.emergencyContact ? (
          <Row label="Emergency contact">
            {a.emergencyContact.name ? <div className="font-medium">{a.emergencyContact.name}</div> : null}
            <PhoneLink phone={a.emergencyContact.phone} />
          </Row>
        ) : null}
        <Row label="Active ride">
          {a.rideId ? <span className="mono break-all text-xs">{a.rideId}</span> : <span className="text-[var(--prila-muted)]">Not on a ride</span>}
        </Row>
        <Row label="Location (live)">
          {here ? (
            <>
              <div className="mono inline-flex items-center gap-1">
                <MapPin size={13} aria-hidden={true} />
                {here.lat.toFixed(6)}, {here.lng.toFixed(6)}
              </div>
              {here.accuracyMeters != null ? (
                <div className="text-xs text-[var(--prila-muted)]">±{Math.round(here.accuracyMeters)} m</div>
              ) : null}
            </>
          ) : (
            <span className="text-[var(--prila-muted)]">No location captured</span>
          )}
        </Row>
        <Row label="Last ping">
          {ping ? (
            <>
              <div className="font-medium">{formatRelative(ping)}</div>
              <div className="text-xs text-[var(--prila-muted)]">{formatDateTime(ping)}</div>
            </>
          ) : (
            '—'
          )}
        </Row>
        {a.status === 'RESOLVED' || a.notes ? (
          <Row label="Resolution note">
            {a.notes ?? '—'}
            {a.resolvedAt ? (
              <div className="text-xs text-[var(--prila-muted)]">
                {a.resolvedBy ? `${a.resolvedBy} · ` : ''}
                {formatDateTime(a.resolvedAt)}
              </div>
            ) : null}
          </Row>
        ) : null}
      </dl>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        {url ? (
          <a href={url} target="_blank" rel="noopener noreferrer" className="btn btn-soft">
            <ExternalLink size={15} aria-hidden={true} />
            Open in Google Maps
          </a>
        ) : null}
        {a.status === 'OPEN' ? (
          <button type="button" className="btn btn-warn" disabled={busy} onClick={onAck}>
            Acknowledge
          </button>
        ) : null}
        {a.status !== 'RESOLVED' ? (
          <button type="button" className="btn btn-success" disabled={busy} onClick={onResolve}>
            Mark Resolved
          </button>
        ) : null}
      </div>
    </li>
  );
}

export function SosPage() {
  const [page, setPage] = useStickyState('sos_page', 1);
  const [status, setStatus] = useStickyState<'' | SosStatus>('sos_status_v2', 'OPEN');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [resolving, setResolving] = useState<SosAlert | null>(null);
  const [note, setNote] = useState('');
  const [noteErr, setNoteErr] = useState<string | null>(null);
  const [actionErr, setActionErr] = useState<string | null>(null);
  const [, tick] = useState(0);
  const noteId = useId();
  const limit = 20;

  const qs = new URLSearchParams({ page: String(page), limit: String(limit) });
  if (status) qs.set('status', status);
  const { data, error, loading, reload } = useAdminQuery<List | unknown[]>(`/admin/sos?${qs}`);

  // Live overlay: socket pings and polls newer than this fetch win over the fetched row.
  const { live, rev, muted } = useSosState();
  const fetchedAt = useRef(0);
  useEffect(() => {
    if (data) fetchedAt.current = Date.now();
  }, [data]);
  const firstRev = useRef(rev);
  useEffect(() => {
    if (rev !== firstRev.current) reload(); // a new alert arrived or a status changed somewhere
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rev]);
  // Relative times ("2 min ago") stay fresh.
  useEffect(() => {
    const t = window.setInterval(() => tick((n) => n + 1), 30_000);
    return () => window.clearInterval(t);
  }, []);

  const rows = useMemo(() => {
    const raw = Array.isArray(data) ? data : data?.items ?? [];
    return raw
      .map(normalizeSos)
      .filter((a): a is SosAlert => a !== null)
      .map((a) => {
        const l = live[a.id];
        return l && l.seenAt > fetchedAt.current ? l.alert : a;
      });
  }, [data, live]);
  const total = Array.isArray(data) ? data.length : data?.total ?? rows.length;

  async function patch(a: SosAlert, body: { status: 'ACKNOWLEDGED' | 'RESOLVED'; note?: string }) {
    setBusyId(a.id);
    setActionErr(null);
    try {
      const res = await adminFetch<unknown>(`/admin/sos/${a.id}`, { method: 'PATCH', body: JSON.stringify(body) });
      const updated = normalizeSos(res) ?? { ...a, status: body.status, notes: body.note ?? a.notes };
      upsertSos(updated, { silent: true });
      toast(body.status === 'RESOLVED' ? 'SOS marked as resolved.' : 'SOS acknowledged.', 'success');
      reload();
      return true;
    } catch (ex) {
      const m = ex instanceof Error ? ex.message : 'Could not update this SOS alert';
      setActionErr(m);
      toast(m, 'danger');
      reload(); // e.g. another admin already handled it: show the current state
      return false;
    } finally {
      setBusyId(null);
    }
  }

  async function confirmResolve() {
    if (!resolving) return;
    const text = note.trim();
    if (text.length < 3) {
      setNoteErr('Add a short resolution note (what happened and what was done).');
      return;
    }
    if (await patch(resolving, { status: 'RESOLVED', note: text })) {
      setResolving(null);
      setNote('');
      setNoteErr(null);
    }
  }

  return (
    <div className="space-y-6">
      <ListPage
        title="SOS alerts"
        description="Live emergency alerts from customers and pilots, with real-time location. The number next to SOS alerts in the menu shows how many are open."
        page={page}
        limit={limit}
        total={total}
        onPage={setPage}
        loading={loading && !data}
        error={error}
        filters={
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Filter by status"
              className="field w-full sm:w-auto"
              value={status}
              onChange={(e) => {
                setStatus(e.target.value as '' | SosStatus);
                setPage(1);
              }}
            >
              {FILTERS.map((f) => (
                <option key={f.value} value={f.value}>
                  {f.label}
                </option>
              ))}
            </select>
            <button type="button" className="btn btn-soft" onClick={() => setSosMuted(!muted)}>
              {muted ? <Volume2 size={15} aria-hidden={true} /> : <VolumeX size={15} aria-hidden={true} />}
              {muted ? 'Unmute sound' : 'Mute sound'}
            </button>
          </div>
        }
      >
        {actionErr ? (
          <div className="alert alert-danger mb-3" role="alert">
            {actionErr}
          </div>
        ) : null}
        <ul className="space-y-3">
          {rows.map((a) => (
            <AlertCard
              key={a.id}
              a={a}
              busy={busyId === a.id}
              onAck={() => void patch(a, { status: 'ACKNOWLEDGED' })}
              onResolve={() => {
                setResolving(a);
                setNote('');
                setNoteErr(null);
              }}
            />
          ))}
        </ul>
      </ListPage>

      <ShakthiAlerts />

      <ConfirmDialog
        open={resolving !== null}
        title="Mark SOS as resolved"
        body={`${resolving?.userName ?? resolving?.userPhone ?? 'This user'} will be marked safe and the alert closes. Record what happened.`}
        confirmLabel="Mark Resolved"
        onCancel={() => setResolving(null)}
        onConfirm={() => confirmResolve()}
      >
        <div className="mt-4">
          <label htmlFor={noteId} className="text-sm font-medium text-slate-700">
            Resolution note
          </label>
          <textarea
            id={noteId}
            autoFocus
            rows={3}
            maxLength={500}
            className={`field mt-1 w-full ${noteErr ? 'field-bad' : ''}`}
            placeholder="e.g. Called rider, false alarm. Pilot confirmed safe."
            value={note}
            onChange={(e) => {
              setNote(e.target.value);
              setNoteErr(null);
            }}
          />
          {noteErr ? (
            <p className="mt-1 text-xs text-red-600" role="alert">
              {noteErr}
            </p>
          ) : null}
        </div>
      </ConfirmDialog>
    </div>
  );
}
