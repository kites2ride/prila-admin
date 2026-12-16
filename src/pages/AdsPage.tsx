import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { Copy, ImagePlus, Loader2, Plus } from 'lucide-react';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { Field, Toggle, inputCls } from '../components/formKit';
import { Badge, EmptyState, PageHeader } from '../components/ui';
import { AdminApiError, adminFetch } from '../lib/adminFetch';
import { formatDateTime, formatNumber } from '../lib/format';
import { toast } from '../lib/toast';
import { useAdminQuery } from '../lib/useAdminQuery';

type Slot = 'BOOKING_SEARCHING' | 'ACTIVE_RIDE' | 'HOME_BANNER' | 'POST_RIDE';
type Ratio = '16:5' | '16:9';
type CtaType = 'NONE' | 'IN_APP' | 'WHATSAPP' | 'CALL' | 'WEB_URL';
type Ad = {
  id: string;
  title: string;
  advertiserName: string;
  slot: Slot;
  aspectRatio: Ratio;
  imageUrlEn: string;
  imageUrlTe: string | null;
  ctaType: CtaType;
  ctaValue: string | null;
  targetDistricts: string[];
  priority: number;
  isActive: boolean;
  startAt: string | null;
  endAt: string | null;
  impressionsCount: number;
  clicksCount: number;
};
type CityRow = { name: string; slug: string };
type UploadResult = { imageUrl: string; aspectRatio: Ratio; width: number; height: number };

const SLOTS: { id: Slot; label: string; short: string; ratio: Ratio; example: string }[] = [
  { id: 'BOOKING_SEARCHING', label: 'Searching for Pilot (Booking)', short: 'Booking Searching', ratio: '16:5', example: '1280 × 400' },
  { id: 'ACTIVE_RIDE', label: 'Active Ride Tracking', short: 'Active Ride', ratio: '16:5', example: '1280 × 400' },
  { id: 'HOME_BANNER', label: 'Home Screen Promo', short: 'Home Banner', ratio: '16:9', example: '1280 × 720' },
  { id: 'POST_RIDE', label: 'Post-Ride Summary', short: 'Post-Ride', ratio: '16:9', example: '1280 × 720' },
];
const slotInfo = (s: Slot) => SLOTS.find((x) => x.id === s)!;
const RATIO_VALUE: Record<Ratio, number> = { '16:5': 16 / 5, '16:9': 16 / 9 };
const CSS_RATIO: Record<Ratio, string> = { '16:5': '16 / 5', '16:9': '16 / 9' };
const TOLERANCE = 0.03;
const MAX_BYTES = 5 * 1024 * 1024;

const IN_APP_PRESETS = [
  { value: '/coupons', label: 'Coupons' },
  { value: '/refer', label: 'Refer & earn' },
  { value: '/shakthi', label: 'Prila Shakthi' },
];

type Status = 'active' | 'scheduled' | 'paused' | 'expired';
function statusOf(a: Ad, now = Date.now()): Status {
  if (!a.isActive) return 'paused';
  if (a.endAt && new Date(a.endAt).getTime() < now) return 'expired';
  if (a.startAt && new Date(a.startAt).getTime() > now) return 'scheduled';
  return 'active';
}
const STATUS_TONE = { active: 'success', scheduled: 'info', paused: 'warn', expired: 'neutral' } as const;
const STATUS_LABEL = { active: 'Active', scheduled: 'Scheduled', paused: 'Paused', expired: 'Expired' } as const;
const STATUS_FILTERS: { key: '' | Status; label: string }[] = [
  { key: '', label: 'All' },
  { key: 'active', label: 'Active' },
  { key: 'scheduled', label: 'Scheduled' },
  { key: 'paused', label: 'Paused' },
  { key: 'expired', label: 'Expired' },
];
const cap = (s: string) => s.replace(/\b\w/g, (c) => c.toUpperCase());
const ctr = (a: Ad) => (a.impressionsCount > 0 ? `${((a.clicksCount / a.impressionsCount) * 100).toFixed(1)}%` : '—');

function Thumb({ ratio, url, className = '' }: { ratio: Ratio; url: string | null; className?: string }) {
  return (
    <div
      className={`overflow-hidden rounded-lg border border-[var(--prila-border)] bg-slate-100 ${className}`}
      style={{ aspectRatio: CSS_RATIO[ratio] }}
    >
      {url ? <img src={url} alt="" loading="lazy" className="h-full w-full object-cover" /> : null}
    </div>
  );
}

function Segmented<T extends string>({ value, onChange, items }: { value: T; onChange: (v: T) => void; items: { key: T; label: string }[] }) {
  return (
    <div className="flex max-w-full overflow-x-auto rounded-full border border-[var(--prila-border)] bg-[var(--prila-surface)] p-1 text-sm" role="tablist">
      {items.map((f) => (
        <button
          key={f.key}
          type="button"
          role="tab"
          aria-selected={value === f.key}
          onClick={() => onChange(f.key)}
          className={`min-h-9 shrink-0 whitespace-nowrap rounded-full px-3 py-1 ${value === f.key ? 'bg-[var(--prila-ink)] text-white' : 'text-[var(--prila-text-2)]'}`}
        >
          {f.label}
        </button>
      ))}
    </div>
  );
}

function Districts({ a }: { a: Ad }) {
  return a.targetDistricts.length === 0 ? (
    <span className="badge">All Districts</span>
  ) : (
    <div className="flex flex-wrap gap-1">
      {a.targetDistricts.map((d) => <span key={d} className="badge">{cap(d)}</span>)}
    </div>
  );
}

function Schedule({ a }: { a: Ad }) {
  return (
    <span className="text-xs text-[var(--prila-text-2)]">
      {a.startAt ? formatDateTime(a.startAt) : 'Now'} – {a.endAt ? formatDateTime(a.endAt) : 'No end'}
    </span>
  );
}

function Perf({ a }: { a: Ad }) {
  return (
    <span className="text-xs tabular-nums text-[var(--prila-text-2)]">
      {formatNumber(a.impressionsCount)} views · {formatNumber(a.clicksCount)} clicks · <strong>{ctr(a)}</strong> CTR
    </span>
  );
}

/* ───────────── page ───────────── */

export function AdsPage() {
  const [slot, setSlot] = useState<'' | Slot>('');
  const [status, setStatus] = useState<'' | Status>('');
  const list = useAdminQuery<Ad[]>(`/admin/ads${slot ? `?slot=${slot}` : ''}`);
  const [editing, setEditing] = useState<Ad | 'new' | null>(null);
  const [deleting, setDeleting] = useState<Ad | null>(null);
  const [busy, setBusy] = useState<Set<string>>(new Set());

  const rows = useMemo(() => (list.data ?? []).filter((a) => !status || statusOf(a) === status), [list.data, status]);

  function markBusy(id: string, on: boolean) {
    setBusy((b) => {
      const n = new Set(b);
      if (on) n.add(id);
      else n.delete(id);
      return n;
    });
  }

  async function toggle(a: Ad) {
    markBusy(a.id, true);
    try {
      await adminFetch(`/admin/ads/${a.id}`, { method: 'PATCH', body: JSON.stringify({ isActive: !a.isActive }) });
      toast(`"${a.title}" ${a.isActive ? 'paused' : 'activated'}`);
      list.reload();
    } catch (ex) {
      toast(ex instanceof Error ? ex.message : 'Could not update the ad', 'danger');
    } finally {
      markBusy(a.id, false);
    }
  }

  async function remove(a: Ad) {
    try {
      await adminFetch(`/admin/ads/${a.id}`, { method: 'DELETE' });
      toast(`"${a.title}" deleted`);
      list.reload();
    } catch (ex) {
      toast(ex instanceof Error ? ex.message : 'Could not delete the ad', 'danger');
    } finally {
      setDeleting(null);
    }
  }

  const actions = (a: Ad, block?: boolean) => (
    <div className={`flex gap-2 ${block ? '' : 'justify-end'}`}>
      <button type="button" className={`btn btn-secondary ${block ? 'min-h-11 flex-1' : 'btn-sm'}`} onClick={() => setEditing(a)}>Edit</button>
      <button type="button" className={`btn btn-secondary ${block ? 'min-h-11 flex-1' : 'btn-sm'} text-red-600`} onClick={() => setDeleting(a)}>Delete</button>
    </div>
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Promotions & Ads"
        description="Banner campaigns shown inside the customer app. Each placement has a fixed image ratio so creatives never look stretched."
        actions={
          <button type="button" className="btn btn-primary" onClick={() => setEditing('new')}>
            <Plus size={16} strokeWidth={1.85} aria-hidden={true} />
            Create Ad
          </button>
        }
      />

      <div className="flex flex-wrap items-center gap-3">
        <Segmented
          value={slot}
          onChange={setSlot}
          items={[{ key: '' as '' | Slot, label: 'All' }, ...SLOTS.map((s) => ({ key: s.id as '' | Slot, label: s.short }))]}
        />
        <Segmented value={status} onChange={setStatus} items={STATUS_FILTERS} />
      </div>

      {list.error ? <div className="alert alert-danger">{list.error}</div> : null}

      {list.loading && !list.data ? (
        <p className="text-sm text-[var(--prila-muted)]">Loading ads…</p>
      ) : rows.length === 0 && !list.error ? (
        <EmptyState
          title={list.data?.length ? 'No ads match these filters' : 'No ads yet'}
          hint="Upload a banner, pick where it shows, and set who sees it."
          action={<button type="button" className="btn btn-primary" onClick={() => setEditing('new')}>Create Ad</button>}
        />
      ) : (
        <>
          <div className="surface hidden overflow-x-auto md:block">
            <table className="w-full text-left text-sm">
              <thead>
                <tr>
                  <th className="px-4 py-3">Banner</th>
                  <th className="px-4 py-3">Campaign</th>
                  <th className="px-4 py-3">Placement</th>
                  <th className="px-4 py-3">Districts</th>
                  <th className="px-4 py-3">Schedule</th>
                  <th className="px-4 py-3">Performance</th>
                  <th className="px-4 py-3">Active</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((a) => {
                  const st = statusOf(a);
                  return (
                    <tr key={a.id}>
                      <td className="w-40 px-4 py-3 align-top"><Thumb ratio={a.aspectRatio} url={a.imageUrlEn} className="w-36" /></td>
                      <td className="px-4 py-3 align-top">
                        <div className="font-semibold text-[var(--prila-ink)]">{a.title}</div>
                        <div className="text-xs text-[var(--prila-muted)]">{a.advertiserName} · priority {a.priority}</div>
                      </td>
                      <td className="px-4 py-3 align-top">
                        <div className="flex flex-wrap gap-1"><Badge tone="accent">{slotInfo(a.slot).short}</Badge><span className="badge font-mono">{a.aspectRatio}</span></div>
                      </td>
                      <td className="px-4 py-3 align-top"><Districts a={a} /></td>
                      <td className="px-4 py-3 align-top"><Schedule a={a} /></td>
                      <td className="px-4 py-3 align-top"><Perf a={a} /></td>
                      <td className="px-4 py-3 align-top">
                        <div className="flex items-center gap-2">
                          <Toggle checked={a.isActive} disabled={busy.has(a.id)} label={`${a.isActive ? 'Pause' : 'Activate'} ${a.title}`} onChange={() => void toggle(a)} />
                          <Badge tone={STATUS_TONE[st]}>{STATUS_LABEL[st]}</Badge>
                        </div>
                      </td>
                      <td className="px-4 py-3 align-top">{actions(a)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="space-y-3 md:hidden">
            {rows.map((a) => {
              const st = statusOf(a);
              return (
                <section key={a.id} className="surface space-y-3 p-4">
                  <Thumb ratio={a.aspectRatio} url={a.imageUrlEn} className="w-full" />
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="truncate font-semibold text-[var(--prila-ink)]">{a.title}</div>
                      <div className="text-xs text-[var(--prila-muted)]">{a.advertiserName}</div>
                    </div>
                    <Toggle checked={a.isActive} disabled={busy.has(a.id)} label={`${a.isActive ? 'Pause' : 'Activate'} ${a.title}`} onChange={() => void toggle(a)} />
                  </div>
                  <div className="flex flex-wrap items-center gap-1">
                    <Badge tone={STATUS_TONE[st]}>{STATUS_LABEL[st]}</Badge>
                    <Badge tone="accent">{slotInfo(a.slot).short}</Badge>
                    <span className="badge font-mono">{a.aspectRatio}</span>
                  </div>
                  <Districts a={a} />
                  <div><Schedule a={a} /></div>
                  <div><Perf a={a} /></div>
                  {actions(a, true)}
                </section>
              );
            })}
          </div>
        </>
      )}

      {editing ? (
        <AdModal
          ad={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            list.reload();
          }}
        />
      ) : null}

      <ConfirmDialog
        open={deleting !== null}
        danger
        title="Delete this ad?"
        body={`"${deleting?.title ?? ''}" and its performance numbers will be removed permanently. To stop showing it temporarily, pause it instead.`}
        confirmLabel="Delete ad"
        onCancel={() => setDeleting(null)}
        onConfirm={() => deleting && void remove(deleting)}
      />
    </div>
  );
}

/* ───────────── create / edit ───────────── */

function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.querySelector('dialog[open]')) onClose();
    };
    window.addEventListener('keydown', h);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', h);
      document.body.style.overflow = prev;
    };
  }, [onClose]);
  return (
    <div
      className="prila-fade fixed inset-0 z-40 flex items-end justify-center overscroll-contain bg-black/50 p-0 sm:items-center sm:p-4"
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="prila-pop flex max-h-[94dvh] w-full flex-col overflow-hidden rounded-t-2xl border border-[var(--prila-border)] bg-[var(--prila-surface)] shadow-[var(--prila-shadow-pop)] sm:max-w-3xl sm:rounded-2xl"
      >
        <header className="flex shrink-0 items-center justify-between gap-3 border-b border-[var(--prila-border)] px-4 py-3 sm:px-5">
          <h2 className="truncate text-lg font-semibold text-[var(--prila-ink)]">{title}</h2>
          <button type="button" className="btn btn-secondary btn-sm min-h-11 min-w-11" aria-label="Close" onClick={onClose}>✕</button>
        </header>
        {children}
      </div>
    </div>
  );
}

const toLocalInput = (iso: string | null) => {
  if (!iso) return '';
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};

function parseWhatsapp(v: string | null): { phone: string; message: string } {
  if (!v) return { phone: '', message: '' };
  if (/^https?:\/\//i.test(v)) {
    try {
      const u = new URL(v);
      return { phone: u.pathname.replace(/\D/g, ''), message: u.searchParams.get('text') ?? '' };
    } catch {
      return { phone: '', message: '' };
    }
  }
  return { phone: v, message: '' };
}

/** Reads the image's natural size in the browser so a wrong ratio is caught before any upload. */
function readSize(file: File): Promise<{ w: number; h: number }> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve({ w: img.naturalWidth, h: img.naturalHeight });
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Could not read this image'));
    };
    img.src = url;
  });
}

function Uploader({
  label, required, slot, url, onChange,
}: {
  label: string; required?: boolean; slot: Slot; url: string; onChange: (u: string) => void;
}) {
  const uid = useId();
  const info = slotInfo(slot);
  const fileRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function pick(file: File | undefined) {
    if (!file) return;
    setErr(null);
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) return setErr('Use a PNG, JPG or WEBP image.');
    if (file.size > MAX_BYTES) return setErr('Image is larger than 5 MB.');
    try {
      const { w, h } = await readSize(file);
      const want = RATIO_VALUE[info.ratio];
      if (Math.abs(w / h - want) / want > TOLERANCE) {
        return setErr(`This image is ${w} × ${h} px. ${info.label} needs ratio ${info.ratio} (e.g. ${info.example} px, ±3%).`);
      }
    } catch (ex) {
      return setErr(ex instanceof Error ? ex.message : 'Could not read this image');
    }
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append('slot', slot); // before the file so the server sees it first
      fd.append('file', file);
      const res = await adminFetch<UploadResult>('/admin/ads/upload', { method: 'POST', body: fd });
      onChange(res.imageUrl);
    } catch (ex) {
      setErr(ex instanceof AdminApiError || ex instanceof Error ? ex.message : 'Upload failed');
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      toast('Image URL copied');
    } catch {
      toast('Could not copy', 'danger');
    }
  }

  return (
    <div className="space-y-2">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-sm font-medium text-slate-700">{label}{required ? ' *' : ' (optional)'}</span>
        <span className="badge font-mono">{info.ratio}</span>
      </div>
      <div className="relative max-w-md">
        <Thumb ratio={info.ratio} url={url || null} className="w-full" />
        {!url && !uploading ? (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-xs text-slate-400">
            Preview · {info.ratio}
          </div>
        ) : null}
        {uploading ? (
          <div className="absolute inset-0 flex items-center justify-center gap-2 rounded-lg bg-white/70 text-sm text-slate-700" role="status">
            <Loader2 size={18} className="animate-spin" aria-hidden={true} /> Uploading…
          </div>
        ) : null}
      </div>
      <input ref={fileRef} id={uid} type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" onChange={(e) => void pick(e.target.files?.[0])} />
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn btn-secondary btn-sm min-h-10" disabled={uploading} onClick={() => fileRef.current?.click()}>
          <ImagePlus size={15} aria-hidden={true} /> {url ? 'Replace image' : 'Choose image'}
        </button>
        {url && !required ? (
          <button type="button" className="btn btn-secondary btn-sm min-h-10" disabled={uploading} onClick={() => onChange('')}>Remove</button>
        ) : null}
      </div>
      {url ? (
        <div className="flex max-w-md items-center gap-2">
          <input readOnly aria-label={`${label} hosted URL`} className={`${inputCls()} text-xs`} value={url} onFocus={(e) => e.currentTarget.select()} />
          <button type="button" className="btn btn-secondary btn-sm min-h-10" aria-label="Copy URL" onClick={() => void copy()}><Copy size={15} aria-hidden={true} /></button>
        </div>
      ) : null}
      {err ? <p className="text-xs text-red-600" role="alert">{err}</p> : null}
    </div>
  );
}

function AdModal({ ad, onClose, onSaved }: { ad: Ad | null; onClose: () => void; onSaved: () => void }) {
  const uid = useId();
  const cities = useAdminQuery<{ items: CityRow[] }>('/admin/cities');
  const wa = parseWhatsapp(ad?.ctaType === 'WHATSAPP' ? ad.ctaValue : null);

  const [title, setTitle] = useState(ad?.title ?? '');
  const [advertiser, setAdvertiser] = useState(ad?.advertiserName ?? '');
  const [priority, setPriority] = useState(String(ad?.priority ?? 1));
  const [isActive, setIsActive] = useState(ad?.isActive ?? true);
  const [slot, setSlot] = useState<Slot>(ad?.slot ?? 'HOME_BANNER');
  const [imgEn, setImgEn] = useState(ad?.imageUrlEn ?? '');
  const [imgTe, setImgTe] = useState(ad?.imageUrlTe ?? '');
  const [ctaType, setCtaType] = useState<CtaType>(ad?.ctaType ?? 'NONE');
  const [inApp, setInApp] = useState(ad?.ctaType === 'IN_APP' && ad.ctaValue ? ad.ctaValue : IN_APP_PRESETS[0]!.value);
  const [phone, setPhone] = useState(ad?.ctaType === 'WHATSAPP' ? wa.phone : ad?.ctaType === 'CALL' ? (ad.ctaValue ?? '').replace(/^tel:/, '') : '');
  const [waMsg, setWaMsg] = useState(wa.message);
  const [url, setUrl] = useState(ad?.ctaType === 'WEB_URL' ? (ad.ctaValue ?? '') : '');
  const [districts, setDistricts] = useState<string[]>(ad?.targetDistricts ?? []);
  const [startAt, setStartAt] = useState(toLocalInput(ad?.startAt ?? null));
  const [endAt, setEndAt] = useState(toLocalInput(ad?.endAt ?? null));
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const info = slotInfo(slot);

  function changeSlot(next: Slot) {
    const nextInfo = slotInfo(next);
    if (nextInfo.ratio !== info.ratio && (imgEn || imgTe)) {
      setImgEn('');
      setImgTe('');
      toast(`Images removed: ${info.ratio} banners can't be used for a ${nextInfo.ratio} slot. Upload new ones.`, 'info');
    }
    setSlot(next);
  }

  const cityNames = (cities.data?.items ?? []).map((c) => c.name);
  const toggleDistrict = (d: string) =>
    setDistricts((cur) => (cur.some((x) => x.toLowerCase() === d.toLowerCase()) ? cur.filter((x) => x.toLowerCase() !== d.toLowerCase()) : [...cur, d]));

  function ctaValue(): string | null {
    switch (ctaType) {
      case 'IN_APP': return inApp;
      case 'CALL': return phone.trim();
      case 'WEB_URL': return url.trim();
      case 'WHATSAPP': {
        const digits = phone.replace(/\D/g, '');
        const full = digits.length === 10 ? `91${digits}` : digits;
        return waMsg.trim() ? `https://wa.me/${full}?text=${encodeURIComponent(waMsg.trim())}` : full;
      }
      default: return null;
    }
  }

  const prio = Number(priority);
  const errors = {
    title: title.trim() ? '' : 'Required',
    advertiser: advertiser.trim() ? '' : 'Required',
    priority: Number.isInteger(prio) && prio >= 1 && prio <= 10 ? '' : 'Whole number from 1 to 10',
    image: imgEn ? '' : 'Upload the English banner',
    cta:
      ctaType === 'WEB_URL' && !/^https:\/\/\S+$/i.test(url.trim()) ? 'Enter an https:// link'
      : (ctaType === 'CALL' || ctaType === 'WHATSAPP') && phone.replace(/\D/g, '').length < 8 ? 'Enter a valid phone number'
      : '',
    dates: startAt && endAt && new Date(endAt) <= new Date(startAt) ? 'End must be after start' : '',
  };
  const valid = Object.values(errors).every((e) => !e);

  async function save() {
    if (!valid) return;
    setSaving(true);
    setErr(null);
    const body = {
      title: title.trim(),
      advertiserName: advertiser.trim(),
      slot,
      imageUrlEn: imgEn,
      imageUrlTe: imgTe || null,
      ctaType,
      ctaValue: ctaValue(),
      targetDistricts: districts,
      priority: prio,
      isActive,
      startAt: startAt ? new Date(startAt).toISOString() : null,
      endAt: endAt ? new Date(endAt).toISOString() : null,
    };
    try {
      await adminFetch(ad ? `/admin/ads/${ad.id}` : '/admin/ads', { method: ad ? 'PATCH' : 'POST', body: JSON.stringify(body) });
      toast(ad ? 'Ad updated' : 'Ad created');
      onSaved();
    } catch (ex) {
      setErr(ex instanceof Error ? ex.message : 'Could not save the ad');
    } finally {
      setSaving(false);
    }
  }

  const section = 'text-sm font-semibold text-[var(--prila-ink)]';
  return (
    <Modal title={ad ? 'Edit ad' : 'Create ad'} onClose={onClose}>
      <div className="min-h-0 flex-1 space-y-6 overflow-y-auto overscroll-contain px-4 py-4 sm:px-5">
        <section className="space-y-3">
          <h3 className={section}>Basic info</h3>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Title" htmlFor={`${uid}-t`}>
              <input id={`${uid}-t`} className={inputCls()} maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} />
            </Field>
            <Field label="Advertiser name" htmlFor={`${uid}-a`}>
              <input id={`${uid}-a`} className={inputCls()} maxLength={120} value={advertiser} onChange={(e) => setAdvertiser(e.target.value)} />
            </Field>
            <Field label="Priority (1–10)" htmlFor={`${uid}-p`} hint="Higher shows first." error={errors.priority}>
              <input id={`${uid}-p`} type="number" min={1} max={10} className={inputCls(!!errors.priority)} value={priority} onChange={(e) => setPriority(e.target.value)} />
            </Field>
            <div className="flex items-end gap-3 pb-1">
              <Toggle checked={isActive} onChange={setIsActive} label="Active" />
              <span className="text-sm text-slate-700">{isActive ? 'Active' : 'Paused'}</span>
            </div>
          </div>
        </section>

        <section className="space-y-3">
          <h3 className={section}>Placement</h3>
          <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="Placement slot">
            {SLOTS.map((s) => (
              <button
                key={s.id}
                type="button"
                role="radio"
                aria-checked={slot === s.id}
                onClick={() => changeSlot(s.id)}
                className={`rounded-xl border p-3 text-left ${slot === s.id ? 'border-[var(--prila-purple)] bg-[var(--prila-purple)]/5' : 'border-[var(--prila-border)]'}`}
              >
                <div className="text-sm font-medium text-[var(--prila-ink)]">{s.label}</div>
                <div className="mt-1 text-xs text-slate-500">Required Ratio: {s.ratio} (e.g., {s.example} px)</div>
              </button>
            ))}
          </div>
        </section>

        <section className="space-y-4">
          <h3 className={section}>Banner images</h3>
          <p className="text-xs text-slate-500">Required Ratio: {info.ratio} (e.g., {info.example} px). Images are compressed to WebP on upload.</p>
          <Uploader label="English banner" required slot={slot} url={imgEn} onChange={setImgEn} />
          <Uploader label="Telugu banner" slot={slot} url={imgTe} onChange={setImgTe} />
        </section>

        <section className="space-y-3">
          <h3 className={section}>Tap action</h3>
          <Field label="When a customer taps the banner" htmlFor={`${uid}-c`} error={errors.cta}>
            <select id={`${uid}-c`} className={inputCls()} value={ctaType} onChange={(e) => setCtaType(e.target.value as CtaType)}>
              <option value="NONE">None (Display Only)</option>
              <option value="IN_APP">In-App Screen</option>
              <option value="WHATSAPP">WhatsApp Chat</option>
              <option value="CALL">Phone Call</option>
              <option value="WEB_URL">External Website</option>
            </select>
          </Field>
          {ctaType === 'IN_APP' ? (
            <Field label="Screen" htmlFor={`${uid}-ia`}>
              <select id={`${uid}-ia`} className={inputCls()} value={inApp} onChange={(e) => setInApp(e.target.value)}>
                {IN_APP_PRESETS.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
              </select>
            </Field>
          ) : null}
          {ctaType === 'WHATSAPP' || ctaType === 'CALL' ? (
            <Field label="Phone number" htmlFor={`${uid}-ph`} hint="10-digit numbers get +91 for WhatsApp.">
              <input id={`${uid}-ph`} type="tel" inputMode="tel" className={inputCls()} value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+91 98765 43210" />
            </Field>
          ) : null}
          {ctaType === 'WHATSAPP' ? (
            <Field label="Prefilled message (optional)" htmlFor={`${uid}-wm`}>
              <input id={`${uid}-wm`} className={inputCls()} maxLength={300} value={waMsg} onChange={(e) => setWaMsg(e.target.value)} />
            </Field>
          ) : null}
          {ctaType === 'WEB_URL' ? (
            <Field label="Website link" htmlFor={`${uid}-u`}>
              <input id={`${uid}-u`} type="url" className={inputCls()} value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://" />
            </Field>
          ) : null}
        </section>

        <section className="space-y-3">
          <h3 className={section}>Targeting &amp; schedule</h3>
          <div>
            <div className="mb-1 text-sm font-medium text-slate-700">Districts</div>
            <div className="flex flex-wrap gap-2">
              <button type="button" aria-pressed={districts.length === 0} onClick={() => setDistricts([])} className={`btn btn-sm min-h-10 ${districts.length === 0 ? 'btn-primary' : 'btn-secondary'}`}>All Districts</button>
              {cityNames.map((c) => {
                const on = districts.some((d) => d.toLowerCase() === c.toLowerCase());
                return (
                  <button key={c} type="button" aria-pressed={on} onClick={() => toggleDistrict(c)} className={`btn btn-sm min-h-10 ${on ? 'btn-primary' : 'btn-secondary'}`}>{c}</button>
                );
              })}
              {districts
                .filter((d) => !cityNames.some((c) => c.toLowerCase() === d.toLowerCase()))
                .map((d) => (
                  <button key={d} type="button" aria-pressed={true} onClick={() => toggleDistrict(d)} className="btn btn-sm btn-primary min-h-10">{cap(d)}</button>
                ))}
              {cities.loading ? <span className="text-xs text-slate-500">Loading districts…</span> : null}
            </div>
            <p className="mt-1 text-xs text-slate-500">Nothing selected = shown in every district.</p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Start (optional)" htmlFor={`${uid}-s`}>
              <input id={`${uid}-s`} type="datetime-local" className={inputCls()} value={startAt} onChange={(e) => setStartAt(e.target.value)} />
            </Field>
            <Field label="End (optional)" htmlFor={`${uid}-e`} error={errors.dates}>
              <input id={`${uid}-e`} type="datetime-local" className={inputCls(!!errors.dates)} value={endAt} onChange={(e) => setEndAt(e.target.value)} />
            </Field>
          </div>
        </section>
        {err ? <p className="text-sm text-red-600" role="alert">{err}</p> : null}
      </div>
      <footer className="flex shrink-0 items-center justify-end gap-2 border-t border-[var(--prila-border)] bg-[var(--prila-surface)] px-4 py-3 sm:px-5">
        {!valid ? <span className="mr-auto text-xs text-slate-500">{errors.title || errors.advertiser || errors.priority || errors.image || errors.cta || errors.dates}</span> : null}
        <button type="button" className="btn btn-secondary min-h-11" onClick={onClose}>Cancel</button>
        <button type="button" className="btn btn-primary min-h-11" disabled={!valid || saving} onClick={() => void save()}>
          {saving ? 'Saving…' : ad ? 'Save changes' : 'Create ad'}
        </button>
      </footer>
    </Modal>
  );
}
