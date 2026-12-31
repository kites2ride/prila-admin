import { useEffect, useMemo, useRef, useState } from 'react';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { adminFetch } from '../lib/adminFetch';
import { formatRelative } from '../lib/format';
import { useAdminQuery } from '../lib/useAdminQuery';

type App = 'customer' | 'pilot';
type Audience = App | 'both';
type TopicOption = { citySlug: string; cityName: string; app: App; topic: string };
type DeepLink = { key: string; label: string; uri: string | null };
type TopicsData = {
  topics: TopicOption[];
  deepLinks: Record<App, DeepLink[]>;
  quiet: { startHourIst: number; endHourIst: number };
};
type HistoryItem = {
  id: string;
  adminId: string;
  citySlug: string;
  audience: Audience;
  topics: string[];
  title: string;
  body: string;
  deepLink: string | null;
  urgentOverride: boolean;
  firebaseMessageIds: string[];
  ok: boolean;
  reason: string | null;
  createdAt: string;
};

const AUDIENCES: Array<{ id: Audience; label: string }> = [
  { id: 'customer', label: 'Customers' },
  { id: 'pilot', label: 'Pilots' },
  { id: 'both', label: 'Both' },
];

/** Current hour in India, regardless of the admin's laptop time zone. */
function istHour(now = new Date()): number {
  return Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', hourCycle: 'h23' }).format(now));
}

export function PushPage() {
  const meta = useAdminQuery<TopicsData>('/admin/push/topics');
  const history = useAdminQuery<{ items: HistoryItem[] }>('/admin/push/topic-history');

  const [citySlug, setCitySlug] = useState('');
  const [audience, setAudience] = useState<Audience>('customer');
  const [deepLink, setDeepLink] = useState('');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [urgent, setUrgent] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [hour, setHour] = useState(() => istHour());
  const inflight = useRef(false); // state updates are async, so a fast double-click needs a ref

  useEffect(() => {
    const t = window.setInterval(() => setHour(istHour()), 60_000);
    return () => window.clearInterval(t);
  }, []);

  const topics = meta.data?.topics ?? [];
  const cities = useMemo(() => {
    const seen = new Map<string, string>();
    for (const t of topics) seen.set(t.citySlug, t.cityName);
    return [...seen].map(([slug, name]) => ({ slug, name }));
  }, [topics]);

  // Default to the only active city (or the first).
  useEffect(() => {
    if (!citySlug && cities.length) setCitySlug(cities[0]!.slug);
  }, [cities, citySlug]);

  const cityName = cities.find((c) => c.slug === citySlug)?.name ?? '';
  const apps: App[] = audience === 'both' ? ['customer', 'pilot'] : [audience];
  const targetTopics = apps
    .map((a) => topics.find((t) => t.citySlug === citySlug && t.app === a)?.topic)
    .filter((t): t is string => Boolean(t));

  // A link is offered only if it exists for every app being targeted (so "Both" shows the shared ones).
  const linkOptions = useMemo(() => {
    const lists = apps.map((a) => meta.data?.deepLinks[a] ?? []);
    if (!lists.length) return [];
    return lists[0]!.filter((l) => lists.every((list) => list.some((x) => x.key === l.key)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [meta.data, audience]);

  useEffect(() => {
    if (!linkOptions.some((l) => l.key === deepLink)) setDeepLink('');
  }, [linkOptions, deepLink]);

  const quietStart = meta.data?.quiet.startHourIst ?? 21;
  const quietEnd = meta.data?.quiet.endHourIst ?? 8;
  const quiet = hour >= quietStart || hour < quietEnd;
  const blockedByQuiet = quiet && !urgent;
  const ready = Boolean(citySlug && title.trim() && body.trim() && targetTopics.length === apps.length) && !blockedByQuiet;

  const audienceWord = audience === 'customer' ? 'Customers' : audience === 'pilot' ? 'Pilots' : 'Customers and Pilots';

  async function send() {
    if (inflight.current) return;
    inflight.current = true;
    setBusy(true);
    setMsg(null);
    try {
      const data = await adminFetch<{ ok: boolean; results: Array<{ topic: string; ok: boolean; messageId: string | null; reason: string | null }> }>(
        '/admin/push/topic',
        {
          method: 'POST',
          body: JSON.stringify({
            citySlug,
            audience,
            title: title.trim(),
            body: body.trim(),
            deepLink: deepLink || undefined,
            urgentOverride: urgent || undefined,
          }),
        },
      );
      const failed = data.results.filter((r) => !r.ok);
      if (failed.length) {
        const why = failed.map((f) => `${f.topic}: ${f.reason === 'fcm_disabled' ? 'FCM is not configured on the server' : (f.reason ?? 'failed')}`).join('; ');
        setMsg({ ok: false, text: `Not sent. ${why}` });
      } else {
        setMsg({ ok: true, text: `Sent to ${data.results.map((r) => r.topic).join(' and ')}. Only phones subscribed to the topic receive it.` });
        setTitle('');
        setBody('');
        setUrgent(false);
      }
      history.reload();
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : 'Failed' });
    } finally {
      inflight.current = false;
      setBusy(false);
      setConfirmOpen(false);
    }
  }

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-[var(--prila-ink)]">Push notification</h1>
        <p className="mt-1 max-w-2xl text-sm text-slate-500">
          Sends to everyone subscribed to a city topic. Phones subscribe automatically after sign-in, when notifications are allowed.
        </p>
      </div>

      {meta.error ? <p className="text-sm text-red-600">{meta.error}</p> : null}

      <section className="surface space-y-4 p-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block text-sm">
            City
            <select className="field mt-1 w-full" value={citySlug} onChange={(e) => setCitySlug(e.target.value)} disabled={!cities.length}>
              {cities.map((c) => (
                <option key={c.slug} value={c.slug}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <div className="text-sm">
            <span id="push-audience">Audience</span>
            <div className="mt-1 flex rounded-xl border border-[var(--prila-border)] bg-white p-1" role="radiogroup" aria-labelledby="push-audience">
              {AUDIENCES.map((a) => (
                <button
                  key={a.id}
                  type="button"
                  role="radio"
                  aria-checked={audience === a.id}
                  onClick={() => setAudience(a.id)}
                  className={`flex-1 rounded-lg px-3 py-1.5 ${audience === a.id ? 'bg-violet-50 font-semibold text-[var(--prila-purple)]' : 'text-slate-600'}`}
                >
                  {a.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="text-sm">
          <span className="text-[var(--prila-muted)]">Target topic{targetTopics.length > 1 ? 's' : ''}</span>
          <div className="mt-1 flex flex-wrap gap-2">
            {targetTopics.length ? (
              targetTopics.map((t) => (
                <code key={t} className="rounded-md bg-slate-100 px-2 py-1 font-mono text-xs text-slate-600">
                  {t}
                </code>
              ))
            ) : (
              <span className="text-xs text-[var(--prila-muted)]">No active city yet</span>
            )}
          </div>
        </div>

        <label className="block text-sm">
          Open this screen on tap (optional)
          <select className="field mt-1 w-full" value={deepLink} onChange={(e) => setDeepLink(e.target.value)}>
            {linkOptions.map((l) => (
              <option key={l.key} value={l.key}>
                {l.label}
              </option>
            ))}
          </select>
        </label>

        <label className="block text-sm">
          Title
          <input className="field mt-1 w-full" maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <label className="block text-sm">
          Body
          <textarea className="field mt-1 w-full" rows={3} maxLength={500} value={body} onChange={(e) => setBody(e.target.value)} />
        </label>

        {quiet ? (
          <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900" role="status">
            <p>Quiet hours are on (9 PM – 8 AM IST). Normal pushes are paused so people are not woken up.</p>
            <label className="mt-2 flex items-center gap-2 font-medium">
              <input type="checkbox" className="accent-amber-700" checked={urgent} onChange={(e) => setUrgent(e.target.checked)} />
              Urgent service alert (bypass quiet hours)
            </label>
          </div>
        ) : null}

        {msg ? (
          <p className={`rounded-xl px-4 py-2 text-sm ${msg.ok ? 'bg-green-50 text-green-800' : 'bg-red-50 text-red-700'}`}>{msg.text}</p>
        ) : null}

        <button type="button" className="btn btn-primary" disabled={busy || !ready} onClick={() => setConfirmOpen(true)}>
          {busy ? 'Sending…' : 'Send Topic Push'}
        </button>
      </section>

      <ConfirmDialog
        open={confirmOpen}
        title="Send this notification?"
        body={`Send notification to all subscribed ${cityName} ${audienceWord} (${targetTopics.join(', ')})?${urgent && quiet ? ' This is marked urgent and bypasses quiet hours.' : ''}`}
        confirmLabel={busy ? 'Sending…' : 'Send now'}
        onCancel={() => (busy ? undefined : setConfirmOpen(false))}
        onConfirm={() => send()}
      />

      <section className="space-y-2">
        <h2 className="text-lg font-semibold text-[var(--prila-ink)]">Recent topic pushes</h2>
        <div className="stack-box surface overflow-x-auto p-0">
          <table className="stack-table w-full text-left text-sm">
            <thead className="border-b border-[var(--prila-border)] text-xs uppercase text-[var(--prila-muted)]">
              <tr>
                <th className="px-4 py-2 font-medium">When</th>
                <th className="px-4 py-2 font-medium">Topic</th>
                <th className="px-4 py-2 font-medium">Message</th>
                <th className="px-4 py-2 font-medium">Result</th>
              </tr>
            </thead>
            <tbody>
              {!history.data?.items.length ? (
                <tr>
                  <td colSpan={4} className="px-4 py-6 text-center text-[var(--prila-muted)]">
                    No topic pushes yet.
                  </td>
                </tr>
              ) : null}
              {history.data?.items.map((h) => (
                <tr key={h.id} className="border-b border-[var(--prila-border)] align-top last:border-0">
                  <td data-label="When" className="whitespace-nowrap px-4 py-2 text-[var(--prila-muted)]">
                    {formatRelative(h.createdAt)}
                    <div className="text-xs">{h.adminId}</div>
                  </td>
                  <td data-label="Topic" className="px-4 py-2">
                    {h.topics.map((t) => (
                      <div key={t} className="font-mono text-xs text-slate-600">
                        {t}
                      </div>
                    ))}
                  </td>
                  <td data-label="Message" data-wide className="px-4 py-2">
                    <div className="font-medium">{h.title}</div>
                    <div className="text-xs text-[var(--prila-muted)]">{h.body}</div>
                    {h.deepLink ? <div className="text-xs text-[var(--prila-muted)]">Opens: {h.deepLink}</div> : null}
                    {h.urgentOverride ? <div className="text-xs font-semibold text-amber-700">Urgent override</div> : null}
                  </td>
                  <td data-label="Result" className="px-4 py-2">
                    <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${h.ok ? 'bg-emerald-50 text-emerald-800' : 'bg-red-50 text-red-700'}`}>
                      {h.ok ? 'Sent' : 'Failed'}
                    </span>
                    {h.firebaseMessageIds.map((id) => (
                      <div key={id} className="max-w-[160px] truncate font-mono text-[10px] text-[var(--prila-muted)]" title={id}>
                        {id.split('/').pop()}
                      </div>
                    ))}
                    {!h.ok && h.reason ? <div className="text-xs text-red-700">{h.reason}</div> : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <TestPush />
    </div>
  );
}

/** Existing single-device test push (by user id). Unchanged behaviour: straight to that user's devices. */
function TestPush() {
  const [userId, setUserId] = useState('');
  const [typ, setTyp] = useState<'rider' | 'pilot'>('rider');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string | null>(null);

  async function send() {
    setBusy(true);
    setResult(null);
    try {
      const data = await adminFetch<Record<string, unknown>>('/admin/push/send', {
        method: 'POST',
        body: JSON.stringify({ userId: userId.trim(), userTyp: typ, title, body }),
      });
      setResult(JSON.stringify(data));
    } catch (e) {
      setResult(e instanceof Error ? e.message : 'Failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <details className="surface p-5">
      <summary className="cursor-pointer text-sm font-semibold">Test push to one user (by user ID)</summary>
      <div className="mt-3 space-y-3">
        <div className="grid gap-3 sm:grid-cols-[1fr_140px]">
          <input className="field w-full" placeholder="User ID" value={userId} onChange={(e) => setUserId(e.target.value)} />
          <select className="field w-full" value={typ} onChange={(e) => setTyp(e.target.value as 'rider' | 'pilot')}>
            <option value="customer">Customer</option>
            <option value="pilot">Pilot</option>
          </select>
        </div>
        <input className="field w-full" placeholder="Title" value={title} onChange={(e) => setTitle(e.target.value)} />
        <textarea className="field w-full" rows={2} placeholder="Body" value={body} onChange={(e) => setBody(e.target.value)} />
        <button type="button" className="btn btn-secondary" disabled={busy || userId.trim().length < 8 || !title || !body} onClick={() => void send()}>
          {busy ? 'Sending…' : 'Send test'}
        </button>
        {result ? <pre className="overflow-auto rounded-xl bg-slate-900 p-3 text-xs text-green-300">{result}</pre> : null}
      </div>
    </details>
  );
}
