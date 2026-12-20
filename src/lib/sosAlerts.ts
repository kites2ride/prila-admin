import { useEffect, useSyncExternalStore } from 'react';
import { io, type Socket } from 'socket.io-client';
import { adminFetch } from './adminFetch';
import { getToken } from './session';

/**
 * Live SOS alerts.
 *
 * One monitor runs for the whole admin shell (started from <Shell>):
 *   - socket events `admin:sos_alert` and `admin:sos_location_update` update the alert list instantly,
 *   - GET /admin/sos?status=OPEN every 15 s is the fallback (socket down, proxy without websockets, missed event),
 *   - while any alert is OPEN and nobody has acknowledged it, an alert tone repeats every 20 s.
 * Browsers block audio until the user interacts with the page, so the tone is armed on the first click / key press.
 */

export type SosStatus = 'OPEN' | 'ACKNOWLEDGED' | 'RESOLVED';
export type SosLocation = { lat: number; lng: number; accuracyMeters: number | null; capturedAt: string | null };

export type SosEmergencyContact = { name: string | null; phone: string | null };

export type SosAlert = {
  id: string;
  rideId: string | null;
  userId: string | null;
  userRole: 'CUSTOMER' | 'PILOT' | null;
  userName: string | null;
  userPhone: string | null;
  pilotId: string | null;
  pilotName: string | null;
  pilotPhone: string | null;
  vehicleNumber: string | null;
  emergencyContact: SosEmergencyContact | null;
  status: SosStatus;
  initialLocation: SosLocation | null;
  latestLocation: SosLocation | null;
  mapsUrl: string | null;
  notes: string | null;
  resolvedBy: string | null;
  resolvedAt: string | null;
  createdAt: string | null;
  updatedAt: string | null;
};

const POLL_MS = 15_000;
const REPEAT_MS = 20_000;
const MUTE_KEY = 'prila_admin_sos_muted';
/** Socket namespace the backend serves admin events on. */
const ADMIN_NAMESPACE = '/admin';

const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v : null);
const idOf = (v: unknown): string | null => {
  if (typeof v === 'string' && v) return v;
  if (v && typeof v === 'object' && '_id' in v) return idOf((v as { _id: unknown })._id);
  return null;
};
const isoOf = (v: unknown): string | null => {
  if (typeof v === 'string' && v) return v;
  if (typeof v === 'number' && Number.isFinite(v)) return new Date(v).toISOString();
  return null;
};

export function normalizeStatus(v: unknown): SosStatus {
  const s = String(v ?? '').toUpperCase();
  if (s === 'ACKNOWLEDGED' || s === 'ACK') return 'ACKNOWLEDGED';
  if (s === 'RESOLVED' || s === 'CLOSED') return 'RESOLVED';
  return 'OPEN';
}

function loc(v: unknown): SosLocation | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  const lat = Number(o.lat);
  const lng = Number(o.lng);
  if (o.lat == null || o.lng == null || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  const acc = Number(o.accuracyMeters);
  return {
    lat,
    lng,
    accuracyMeters: o.accuracyMeters != null && Number.isFinite(acc) ? acc : null,
    capturedAt: isoOf(o.capturedAt),
  };
}

function contact(v: unknown): SosEmergencyContact | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  const name = str(o.name);
  const phone = str(o.phone);
  return name || phone ? { name, phone } : null;
}

/** Accepts the current SosAlert JSON and the older shape ({ riderId, lat, lng, note, status: open|ack|closed }). */
export function normalizeSos(raw: unknown): SosAlert | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  const id = idOf(o.id) ?? idOf(o._id);
  if (!id) return null;
  const legacy = loc({ lat: o.lat, lng: o.lng, capturedAt: o.createdAt });
  const initial = loc(o.initialLocation) ?? legacy;
  const latest = loc(o.latestLocation) ?? initial;
  const here = latest ?? initial;
  const role = o.userRole === 'PILOT' ? 'PILOT' : o.userRole === 'CUSTOMER' || o.riderId ? 'CUSTOMER' : null;
  return {
    id,
    rideId: idOf(o.rideId),
    userId: idOf(o.userId) ?? idOf(o.riderId),
    userRole: role,
    userName: str(o.userName),
    userPhone: str(o.userPhone),
    pilotId: idOf(o.pilotId),
    pilotName: str(o.pilotName),
    pilotPhone: str(o.pilotPhone),
    vehicleNumber: str(o.vehicleNumber),
    emergencyContact: contact(o.emergencyContact),
    status: normalizeStatus(o.status),
    initialLocation: initial,
    latestLocation: latest,
    mapsUrl: str(o.mapsUrl) ?? (here ? mapsLink(here.lat, here.lng) : null),
    notes: str(o.notes) ?? str(o.note),
    resolvedBy: str(o.resolvedBy),
    resolvedAt: isoOf(o.resolvedAt),
    createdAt: isoOf(o.createdAt),
    updatedAt: isoOf(o.updatedAt),
  };
}

export const mapsLink = (lat: number, lng: number) => `https://www.google.com/maps?q=${lat},${lng}`;

/* ------------------------------------------------------------------ store */

type Snapshot = {
  /** Alerts seen live (poll / socket / admin actions), newest first. Overlays page lists. */
  live: Record<string, { alert: SosAlert; seenAt: number }>;
  openCount: number;
  openAlerts: SosAlert[];
  muted: boolean;
  /** True once the browser lets us play sound (after the first user gesture). */
  audioReady: boolean;
  socketUp: boolean;
  /** Bumped whenever the set of alerts changes so list pages can reload. */
  rev: number;
};

function readMuted(): boolean {
  try {
    return localStorage.getItem(MUTE_KEY) === '1';
  } catch {
    return false;
  }
}

let snap: Snapshot = { live: {}, openCount: 0, openAlerts: [], muted: readMuted(), audioReady: false, socketUp: false, rev: 0 };
const listeners = new Set<() => void>();

function commit(next: Partial<Snapshot>, bump = false) {
  const merged = { ...snap, ...next };
  if (next.live) {
    const open = Object.values(next.live)
      .map((e) => e.alert)
      .filter((a) => a.status === 'OPEN')
      .sort((a, b) => (Date.parse(b.createdAt ?? '') || 0) - (Date.parse(a.createdAt ?? '') || 0));
    merged.openAlerts = open;
    merged.openCount = open.length;
  }
  if (bump) merged.rev = snap.rev + 1;
  snap = merged;
  listeners.forEach((l) => l());
}

/** Record fresh alert data from the poll, a socket event or an admin action. Returns true if the alert is new here. */
export function upsertSos(alert: SosAlert, opts?: { silent?: boolean }): boolean {
  const isNew = !(alert.id in snap.live);
  commit({ live: { ...snap.live, [alert.id]: { alert, seenAt: Date.now() } } }, isNew || alert.status !== snap.live[alert.id]?.alert.status);
  if (isNew && alert.status === 'OPEN' && !opts?.silent) void beep();
  return isNew;
}

function patchLocation(p: { id: string; latestLocation?: unknown; mapsUrl?: unknown; status?: unknown }) {
  const cur = snap.live[p.id];
  const latest = loc(p.latestLocation);
  if (!cur) {
    // An update for an alert we have not seen: pull the full record.
    void refreshOpen();
    return;
  }
  upsertSos({
    ...cur.alert,
    latestLocation: latest ?? cur.alert.latestLocation,
    mapsUrl: str(p.mapsUrl) ?? (latest ? mapsLink(latest.lat, latest.lng) : cur.alert.mapsUrl),
    status: p.status != null ? normalizeStatus(p.status) : cur.alert.status,
  });
}

export function useSosState(): Snapshot {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => snap,
    () => snap,
  );
}

/* ------------------------------------------------------------------ polling */

let polling = false;
async function refreshOpen(): Promise<void> {
  if (polling || !getToken()) return;
  polling = true;
  try {
    const data = await adminFetch<{ items?: unknown[] } | unknown[]>('/admin/sos?status=OPEN&limit=50');
    const rows = (Array.isArray(data) ? data : data?.items ?? []).map(normalizeSos).filter((a): a is SosAlert => a !== null);
    const fresh = new Set(rows.map((r) => r.id));
    const live = { ...snap.live };
    let anyNew = false;
    // Anything we believed OPEN but the server no longer lists as OPEN was handled elsewhere: forget it (pages refetch).
    for (const [id, e] of Object.entries(live)) {
      if (e.alert.status === 'OPEN' && !fresh.has(id)) delete live[id];
    }
    for (const r of rows) {
      if (!(r.id in snap.live)) anyNew = true;
      live[r.id] = { alert: r, seenAt: Date.now() };
    }
    commit({ live }, anyNew || rows.length !== snap.openCount);
    if (anyNew) void beep();
  } catch {
    /* polling is best effort; the socket (or the next tick) will catch up */
  } finally {
    polling = false;
  }
}

/* ------------------------------------------------------------------ sound */

let audioCtx: AudioContext | null = null;

function ensureAudio(): AudioContext | null {
  if (audioCtx) return audioCtx;
  const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  try {
    audioCtx = new Ctor();
  } catch {
    audioCtx = null;
  }
  return audioCtx;
}

function armAudio() {
  const ctx = ensureAudio();
  if (!ctx) return;
  void ctx.resume().then(
    () => {
      if (!snap.audioReady && ctx.state === 'running') commit({ audioReady: true });
    },
    () => undefined,
  );
}

/** Three short two-tone pulses (siren-ish, about 1.4 s). Silent when muted or before the first user gesture. */
export async function beep(force = false): Promise<void> {
  if (snap.muted && !force) return;
  const ctx = audioCtx;
  if (!ctx || ctx.state !== 'running') return;
  const t0 = ctx.currentTime + 0.02;
  for (let i = 0; i < 3; i++) {
    for (const [j, freq] of [880, 660].entries()) {
      const start = t0 + i * 0.5 + j * 0.2;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'square';
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.12, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.18);
      osc.connect(gain).connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.2);
    }
  }
}

export function setSosMuted(muted: boolean) {
  try {
    localStorage.setItem(MUTE_KEY, muted ? '1' : '0');
  } catch {
    /* storage unavailable: mute lasts for this tab only */
  }
  commit({ muted });
  if (!muted) {
    armAudio();
    void beep(true); // audible confirmation that sound is on
  }
}

/* ------------------------------------------------------------------ monitor */

function socketOrigin(): string {
  const explicit = import.meta.env.VITE_SOCKET_URL as string | undefined;
  if (explicit) return explicit;
  const base = (import.meta.env.VITE_API_BASE_URL as string | undefined) ?? '';
  if (/^https?:\/\//i.test(base)) return new URL(base).origin;
  return window.location.origin;
}

let users = 0;
let stop: (() => void) | null = null;

function start(): () => void {
  const gesture = () => armAudio();
  window.addEventListener('pointerdown', gesture);
  window.addEventListener('keydown', gesture);

  let socket: Socket | null = null;
  const token = getToken();
  if (token) {
    socket = io(`${socketOrigin()}${ADMIN_NAMESPACE}`, {
      path: '/socket.io',
      auth: { token },
      transports: ['websocket', 'polling'],
      reconnectionDelayMax: 10_000,
    });
    socket.on('connect', () => {
      commit({ socketUp: true });
      void refreshOpen(); // catch up on anything missed while disconnected
    });
    socket.on('disconnect', () => commit({ socketUp: false }));
    socket.on('connect_error', () => commit({ socketUp: false }));
    socket.on('admin:sos_alert', (payload: unknown) => {
      const a = normalizeSos(payload);
      if (a) upsertSos(a);
    });
    socket.on('admin:sos_location_update', (payload: unknown) => {
      if (payload && typeof payload === 'object' && typeof (payload as { id?: unknown }).id === 'string') {
        patchLocation(payload as { id: string });
      }
    });
  }

  void refreshOpen();
  const poll = window.setInterval(() => void refreshOpen(), POLL_MS);
  // Repeat the tone while something is still OPEN, but not forever-loud: one burst every 20 s.
  const repeat = window.setInterval(() => {
    if (snap.openCount > 0) void beep();
  }, REPEAT_MS);

  return () => {
    window.removeEventListener('pointerdown', gesture);
    window.removeEventListener('keydown', gesture);
    window.clearInterval(poll);
    window.clearInterval(repeat);
    socket?.close();
    commit({ socketUp: false, live: {} }, true);
  };
}

/** Mount once in the authenticated shell. Reference counted so StrictMode double-mounts are harmless. */
export function useSosMonitor(): void {
  useEffect(() => {
    if (users++ === 0) stop = start();
    return () => {
      if (--users === 0) {
        stop?.();
        stop = null;
      }
    };
  }, []);
}
