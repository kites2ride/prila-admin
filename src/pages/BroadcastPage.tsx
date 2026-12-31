import { useState } from 'react';
import { Send } from 'lucide-react';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { PageHeader } from '../components/ui';
import { adminFetch } from '../lib/adminFetch';
import { formatDateTime, formatNumber } from '../lib/format';
import { toast } from '../lib/toast';
import { useAdminQuery } from '../lib/useAdminQuery';

type Audience = 'all_customers' | 'all_pilots' | 'inactive_customers_7d' | 'new_customers_0_rides' | 'single_phone';
type Route = 'home' | 'wallet' | 'offers' | 'earnings';

const AUDIENCES: { id: Audience; label: string }[] = [
  { id: 'all_customers', label: 'All Customers' },
  { id: 'all_pilots', label: 'All Pilots' },
  { id: 'inactive_customers_7d', label: 'Inactive Customers (7+ days)' },
  { id: 'new_customers_0_rides', label: 'New Customers (0 rides)' },
  { id: 'single_phone', label: 'Single User (Test Phone)' },
];
const ROUTES: { id: Route; label: string }[] = [
  { id: 'home', label: 'Home' },
  { id: 'wallet', label: 'Wallet & Offers' },
  { id: 'earnings', label: 'Earnings (Pilots)' },
];
const AUDIENCE_LABEL = Object.fromEntries(AUDIENCES.map((a) => [a.id, a.label])) as Record<Audience, string>;
const TITLE_MAX = 65;
const BODY_MAX = 200;

type CampaignStatus = 'scheduled' | 'sending' | 'sent' | 'cancelled' | 'failed';
type AreaFilter = { cityId?: string; centerLat?: number; centerLng?: number; radiusKm?: number };
type Campaign = {
  id: string;
  audience: Audience;
  targetPhone: string | null;
  title: string;
  status: CampaignStatus;
  scheduledAt: string | null;
  failureReason: string | null;
  areaFilter: { cityId: string | null; centerLat: number | null; centerLng: number | null; radiusKm: number | null } | null;
  totalTargeted: number;
  successCount: number;
  failureCount: number;
  createdAt: string;
};
type City = { id: string; name: string };
type Preview = { users: number; devices: number; cappedUsers?: number; matchedUsers?: number };
type SendResult = {
  status?: 'sent' | 'scheduled';
  scheduledAt?: string;
  heldForQuietHours?: boolean;
  totalTargeted: number;
  successCount: number;
  failureCount: number;
  fcmDisabled: boolean;
  users: number;
};
type AreaMode = 'all' | 'city' | 'radius';
type Timing = 'now' | 'later';

const STATUS_BADGE: Record<CampaignStatus, { label: string; cls: string }> = {
  scheduled: { label: 'Scheduled', cls: 'badge-info' },
  sending: { label: 'Sending', cls: 'badge-warn' },
  sent: { label: 'Sent', cls: 'badge-success' },
  cancelled: { label: 'Cancelled', cls: '' },
  failed: { label: 'Failed', cls: 'badge-danger' },
};

const digits = (v: string) => v.replace(/\D/g, '');

/** The admin types IST wall-clock time; Prila runs on IST, so +05:30 is exact (no DST). */
const istLocalToIso = (local: string) => new Date(`${local}:00+05:30`).toISOString();
const istNowLocal = (plusMin = 0) => new Date(Date.now() + 330 * 60_000 + plusMin * 60_000).toISOString().slice(0, 16);
/** Quiet hours are 22:00-08:00 IST (same rule the server enforces). */
const isQuietHour = (hour: number) => hour >= 22 || hour < 8;
const hourOfLocal = (local: string) => Number(local.slice(11, 13));
const num = (v: string) => (v.trim() === '' ? NaN : Number(v));

function Counter({ value, max }: { value: number; max: number }) {
  return (
    <span className={`text-xs tabular-nums ${value > max * 0.9 ? 'text-amber-600' : 'text-slate-400'}`}>
      {value}/{max}
    </span>
  );
}

export function BroadcastPage() {
  const [audience, setAudience] = useState<Audience>('single_phone');
  const [phone, setPhone] = useState('');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [imageUrl, setImageUrl] = useState('');
  const [route, setRoute] = useState<Route>('home');
  const [saveToInbox, setSaveToInbox] = useState(true);
  const [imageOk, setImageOk] = useState(true);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [checking, setChecking] = useState(false);
  const [sending, setSending] = useState(false);
  const [lastResult, setLastResult] = useState<SendResult | null>(null);
  const [areaMode, setAreaMode] = useState<AreaMode>('all');
  const [cityId, setCityId] = useState('');
  const [lat, setLat] = useState('');
  const [lng, setLng] = useState('');
  const [radiusKm, setRadiusKm] = useState('5');
  const [timing, setTiming] = useState<Timing>('now');
  const [when, setWhen] = useState('');
  const [cancelId, setCancelId] = useState<string | null>(null);

  const history = useAdminQuery<{ items: Campaign[] }>('/admin/notifications/campaigns?limit=20');
  const citiesQ = useAdminQuery<{ items: City[] }>('/admin/cities');
  const cityName = (id: string | null | undefined) => citiesQ.data?.items.find((c) => c.id === id)?.name ?? 'a city';

  const phoneDigits = digits(phone).slice(-10);
  const phoneValid = audience !== 'single_phone' || phoneDigits.length === 10;
  const bulk = audience !== 'single_phone';
  const areaOn = bulk && areaMode !== 'all';
  const latN = num(lat);
  const lngN = num(lng);
  const radN = num(radiusKm);
  const areaValid =
    !areaOn ||
    (areaMode === 'city'
      ? cityId !== ''
      : latN >= -90 && latN <= 90 && lngN >= -180 && lngN <= 180 && radN >= 0.1 && radN <= 200);
  const areaFilter: AreaFilter | undefined = !areaOn
    ? undefined
    : areaMode === 'city'
      ? { cityId }
      : { centerLat: latN, centerLng: lngN, radiusKm: radN };
  const whenValid = timing === 'now' || (when !== '' && new Date(`${when}:00+05:30`).getTime() >= Date.now() + 60_000);
  const scheduledQuiet = timing === 'later' && bulk && when !== '' && isQuietHour(hourOfLocal(when));
  const nowQuiet = timing === 'now' && bulk && isQuietHour(Number(istNowLocal().slice(11, 13)));
  const canSend =
    title.trim().length > 0 && body.trim().length > 0 && phoneValid && areaValid && whenValid && !nowQuiet && !checking && !sending;
  const targetPhone = audience === 'single_phone' ? phoneDigits : undefined;
  const areaLabel = !areaOn
    ? 'All areas'
    : areaMode === 'city'
      ? `City: ${cityName(cityId)}`
      : `${radN} km around ${latN.toFixed(4)}, ${lngN.toFixed(4)}`;

  async function review() {
    setChecking(true);
    try {
      const p = await adminFetch<Preview>('/admin/notifications/audience-count', {
        method: 'POST',
        body: JSON.stringify({ audience, targetPhone, areaFilter }),
      });
      setPreview(p);
    } catch (ex) {
      toast(ex instanceof Error ? ex.message : 'Could not count the audience', 'danger');
    } finally {
      setChecking(false);
    }
  }

  async function send() {
    setPreview(null);
    setSending(true);
    try {
      const res = await adminFetch<SendResult>('/admin/notifications/broadcast', {
        method: 'POST',
        body: JSON.stringify({
          audience,
          targetPhone,
          title: title.trim(),
          body: body.trim(),
          imageUrl: imageUrl.trim() || undefined,
          deepLinkRoute: route,
          saveToInbox,
          areaFilter,
          scheduledAt: timing === 'later' ? istLocalToIso(when) : undefined,
        }),
      });
      setLastResult(res);
      if (res.status === 'scheduled') {
        toast(
          res.heldForQuietHours
            ? `Scheduled. It falls in quiet hours, so it will go out at 8:00 AM IST.`
            : `Scheduled for ${formatDateTime(res.scheduledAt)} IST`,
          'success',
        );
      } else {
        toast(
          res.fcmDisabled
            ? 'Saved, but FCM is not configured on the server so no push was delivered'
            : `Sent to ${formatNumber(res.successCount)} of ${formatNumber(res.totalTargeted)} devices`,
          res.fcmDisabled ? 'info' : 'success',
        );
      }
      history.reload();
    } catch (ex) {
      toast(ex instanceof Error ? ex.message : 'Send failed', 'danger');
    } finally {
      setSending(false);
    }
  }

  async function cancelCampaign() {
    const id = cancelId;
    setCancelId(null);
    if (!id) return;
    try {
      await adminFetch(`/admin/notifications/campaigns/${id}/cancel`, { method: 'PATCH' });
      toast('Scheduled campaign cancelled', 'success');
    } catch (ex) {
      toast(ex instanceof Error ? ex.message : 'Could not cancel', 'danger');
    }
    history.reload();
  }

  const confirmBody = preview
    ? `${AUDIENCE_LABEL[audience]}${targetPhone ? ` (+91 ${targetPhone})` : ''}\nArea: ${areaLabel}\n` +
      (timing === 'later' ? `Goes out: ${formatDateTime(istLocalToIso(when))} IST\n` : '') +
      `\n${formatNumber(preview.users)} ${preview.users === 1 ? 'user' : 'users'} · ${formatNumber(preview.devices)} ${
        preview.devices === 1 ? 'device' : 'devices'
      } will receive this${timing === 'later' ? ' (counted now; recounted when it sends)' : ''}.\n` +
      (preview.cappedUsers ? `${formatNumber(preview.cappedUsers)} already got a notification in the last 24 h and are skipped.\n` : '') +
      (preview.devices === 0 ? '\nNobody has a registered device in this audience yet.' : '') +
      (scheduledQuiet ? '\nThis time is in quiet hours (10 PM–8 AM IST): it will be held and sent at 8:00 AM IST.' : '') +
      (saveToInbox ? '\nIt will also be saved in their in-app Notifications inbox.' : '')
    : '';

  return (
    <div className="space-y-6">
      <PageHeader
        title="Notifications / Broadcast"
        description="Send a push notification to a group, or to one phone first to test it. Users who turned off offers are skipped automatically."
      />

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <section className="surface space-y-4 p-4">
          <label className="block text-sm">
            <span className="text-[13px] font-medium text-slate-600">Audience</span>
            <select
              className="field mt-1 w-full"
              value={audience}
              onChange={(e) => setAudience(e.target.value as Audience)}
            >
              {AUDIENCES.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.label}
                </option>
              ))}
            </select>
          </label>

          {audience === 'single_phone' ? (
            <label className="block text-sm">
              <span className="text-[13px] font-medium text-slate-600">Test phone number</span>
              <div className="mt-1 flex items-center gap-2">
                <span className="field flex w-16 shrink-0 items-center justify-center text-slate-500">+91</span>
                <input
                  className="field w-full tabular-nums"
                  inputMode="numeric"
                  placeholder="10-digit mobile number"
                  value={phone}
                  maxLength={14}
                  onChange={(e) => setPhone(e.target.value)}
                />
              </div>
              {phone && !phoneValid ? <span className="mt-1 block text-xs text-rose-600">Enter a 10-digit number</span> : null}
            </label>
          ) : null}

          {bulk ? (
            <div className="space-y-2 text-sm">
              <label className="block">
                <span className="text-[13px] font-medium text-slate-600">Area</span>
                <select className="field mt-1 w-full" value={areaMode} onChange={(e) => setAreaMode(e.target.value as AreaMode)}>
                  <option value="all">All areas</option>
                  <option value="city">A city</option>
                  <option value="radius">Radius around a point</option>
                </select>
              </label>
              {areaMode === 'city' ? (
                <select className="field w-full" value={cityId} onChange={(e) => setCityId(e.target.value)}>
                  <option value="">Choose a city…</option>
                  {(citiesQ.data?.items ?? []).map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              ) : null}
              {areaMode === 'radius' ? (
                <div className="grid grid-cols-3 gap-2">
                  <input className="field tabular-nums" inputMode="decimal" placeholder="Latitude" value={lat} onChange={(e) => setLat(e.target.value)} />
                  <input className="field tabular-nums" inputMode="decimal" placeholder="Longitude" value={lng} onChange={(e) => setLng(e.target.value)} />
                  <input className="field tabular-nums" inputMode="decimal" placeholder="Radius km" value={radiusKm} onChange={(e) => setRadiusKm(e.target.value)} />
                </div>
              ) : null}
              {areaOn && !areaValid ? (
                <span className="block text-xs text-rose-600">
                  {areaMode === 'city' ? 'Choose a city' : 'Enter a valid latitude, longitude and a radius between 0.1 and 200 km'}
                </span>
              ) : null}
              {areaOn ? (
                <span className="block text-xs text-slate-500">
                  Customers are placed by their last ride or fare search; pilots by their live position. People we cannot place are skipped.
                </span>
              ) : null}
            </div>
          ) : null}

          <fieldset className="space-y-2 text-sm">
            <legend className="text-[13px] font-medium text-slate-600">Send timing</legend>
            <div className="flex gap-4">
              <label className="flex items-center gap-2">
                <input type="radio" name="timing" checked={timing === 'now'} onChange={() => setTiming('now')} />
                Send now
              </label>
              <label className="flex items-center gap-2">
                <input type="radio" name="timing" checked={timing === 'later'} onChange={() => setTiming('later')} />
                Schedule for later
              </label>
            </div>
            {timing === 'later' ? (
              <label className="block">
                <span className="text-xs text-slate-500">Date &amp; time (IST)</span>
                <input
                  type="datetime-local"
                  className="field mt-1 w-full"
                  min={istNowLocal(2)}
                  value={when}
                  onChange={(e) => setWhen(e.target.value)}
                />
                {when && !whenValid ? <span className="mt-1 block text-xs text-rose-600">Pick a time at least a minute from now</span> : null}
              </label>
            ) : null}
            {scheduledQuiet ? (
              <div className="alert alert-warn">
                That time is inside quiet hours (10 PM–8 AM IST). It will be held and sent at 8:00 AM IST instead.
              </div>
            ) : null}
            {nowQuiet ? (
              <div className="alert alert-warn">
                Quiet hours (10 PM–8 AM IST): broadcasts to groups are blocked right now. Schedule it for after 8 AM instead.
              </div>
            ) : null}
          </fieldset>

          <label className="block text-sm">
            <span className="flex items-center justify-between text-[13px] font-medium text-slate-600">
              Title <Counter value={title.length} max={TITLE_MAX} />
            </span>
            <input
              className="field mt-1 w-full"
              maxLength={TITLE_MAX}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </label>

          <label className="block text-sm">
            <span className="flex items-center justify-between text-[13px] font-medium text-slate-600">
              Message <Counter value={body.length} max={BODY_MAX} />
            </span>
            <textarea
              className="field mt-1 w-full"
              rows={3}
              maxLength={BODY_MAX}
              value={body}
              onChange={(e) => setBody(e.target.value)}
            />
          </label>

          <label className="block text-sm">
            <span className="text-[13px] font-medium text-slate-600">Banner image URL (optional)</span>
            <input
              className="field mt-1 w-full"
              placeholder="https://…/banner.png"
              value={imageUrl}
              onChange={(e) => {
                setImageUrl(e.target.value);
                setImageOk(true);
              }}
            />
          </label>

          <label className="block text-sm">
            <span className="text-[13px] font-medium text-slate-600">When tapped, open</span>
            <select className="field mt-1 w-full" value={route} onChange={(e) => setRoute(e.target.value as Route)}>
              {ROUTES.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.label}
                </option>
              ))}
            </select>
          </label>

          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={saveToInbox} onChange={(e) => setSaveToInbox(e.target.checked)} />
            Also save in user&apos;s in-app Notifications inbox
          </label>

          <button type="button" className="btn btn-primary" disabled={!canSend} onClick={() => void review()}>
            <Send size={16} strokeWidth={1.85} aria-hidden={true} />
            {checking ? 'Counting audience…' : sending ? 'Working…' : timing === 'later' ? 'Review & schedule' : 'Review & send'}
          </button>

          {lastResult?.fcmDisabled ? (
            <div className="alert alert-warn">
              FCM credentials are not set on the server (FIREBASE_SERVICE_ACCOUNT_PATH), so nothing was delivered. The inbox
              copy was saved.
            </div>
          ) : null}
        </section>

        <aside className="space-y-3">
          <p className="text-[13px] font-medium text-slate-600">Preview</p>
          <div className="surface space-y-2 p-3">
            {imageUrl && imageOk ? (
              <img
                src={imageUrl}
                alt=""
                className="h-32 w-full rounded-lg object-cover"
                onError={() => setImageOk(false)}
              />
            ) : null}
            {imageUrl && !imageOk ? <p className="text-xs text-rose-600">That image URL could not be loaded.</p> : null}
            <p className="text-[11px] uppercase tracking-wide text-slate-400">Prila · now</p>
            <p className="break-words text-sm font-semibold text-[var(--prila-ink)]">{title || 'Notification title'}</p>
            <p className="break-words text-[13px] text-slate-500">{body || 'Your message appears here.'}</p>
          </div>
        </aside>
      </div>

      <section className="surface overflow-hidden">
        <div className="px-4 pt-4">
          <h2 className="text-[15px] font-semibold text-[var(--prila-ink)]">Campaign history</h2>
        </div>
        {history.error ? <div className="alert alert-danger m-4">{history.error}</div> : null}
        <div className="stack-box overflow-x-auto"><table className="stack-table mt-3 min-w-full text-left text-sm">
          <thead className="bg-slate-50 text-xs text-slate-500">
            <tr>
              <th className="px-4 py-3">When</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3">Audience</th>
              <th className="px-4 py-3">Title</th>
              <th className="px-4 py-3 text-right">Sent</th>
              <th className="px-4 py-3 text-right">Failed</th>
              <th className="px-4 py-3 text-right">Delivery</th>
              <th className="px-4 py-3" />
            </tr>
          </thead>
          <tbody>
            {(history.data?.items ?? []).map((c) => {
              const rate = c.totalTargeted > 0 ? Math.round((c.successCount / c.totalTargeted) * 100) : null;
              return (
                <tr key={c.id} className="border-t border-slate-100">
                  <td data-label="When" className="whitespace-nowrap px-4 py-3 text-slate-500">
                    {c.status === 'scheduled' && c.scheduledAt ? formatDateTime(c.scheduledAt) : formatDateTime(c.createdAt)}
                  </td>
                  <td data-label="Status" className="px-4 py-3">
                    <span className={`badge ${STATUS_BADGE[c.status]?.cls ?? ''}`} title={c.failureReason ?? undefined}>
                      {STATUS_BADGE[c.status]?.label ?? c.status}
                    </span>
                  </td>
                  <td data-label="Audience" className="px-4 py-3">
                    {AUDIENCE_LABEL[c.audience] ?? c.audience}
                    {c.targetPhone ? <span className="ml-1 text-slate-400">+91 {c.targetPhone}</span> : null}
                    {c.areaFilter?.cityId ? <span className="ml-1 text-slate-400">· {cityName(c.areaFilter.cityId)}</span> : null}
                    {c.areaFilter?.radiusKm ? <span className="ml-1 text-slate-400">· {c.areaFilter.radiusKm} km radius</span> : null}
                  </td>
                  <td data-label="Title" data-wide className="max-w-[260px] truncate px-4 py-3">{c.title}</td>
                  <td data-label="Sent" className="px-4 py-3 text-right tabular-nums">{formatNumber(c.successCount)}</td>
                  <td data-label="Failed" className="px-4 py-3 text-right tabular-nums">{formatNumber(c.failureCount)}</td>
                  <td data-label="Delivery" className="px-4 py-3 text-right tabular-nums">{rate === null ? '—' : `${rate}%`}</td>
                  <td data-wide className="px-4 py-3 text-right">
                    {c.status === 'scheduled' ? (
                      <button type="button" className="btn btn-secondary btn-sm" onClick={() => setCancelId(c.id)}>
                        Cancel
                      </button>
                    ) : null}
                  </td>
                </tr>
              );
            })}
            {!history.loading && (history.data?.items.length ?? 0) === 0 ? (
              <tr>
                <td colSpan={8} className="px-4 py-8 text-center text-slate-400">
                  No campaigns yet. Send a test to your own phone first.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table></div>
      </section>

      <ConfirmDialog
        open={preview !== null}
        title="Send this notification?"
        body={confirmBody}
        confirmLabel={timing === 'later' ? 'Schedule' : preview && preview.devices === 0 ? 'Send anyway' : 'Send now'}
        onCancel={() => setPreview(null)}
        onConfirm={() => send()}
      />
      <ConfirmDialog
        open={cancelId !== null}
        title="Cancel this scheduled campaign?"
        body="It will not be sent. This cannot be undone."
        confirmLabel="Cancel campaign"
        danger
        onCancel={() => setCancelId(null)}
        onConfirm={() => cancelCampaign()}
      />
    </div>
  );
}
