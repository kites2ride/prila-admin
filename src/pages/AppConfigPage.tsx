import { useCallback, useEffect, useId, useMemo, useState } from 'react';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { Card, Field, Toggle, inputCls } from '../components/formKit';
import { adminFetch } from '../lib/adminFetch';
import { useAdminQuery } from '../lib/useAdminQuery';
import { MsgToast } from '../components/Toaster';
import { SaveButton } from '../components/SaveButton';

/* ───────────── types ───────────── */

type AppKey = 'customer' | 'pilot';
type KycDoc = { id: string; label: string; required: boolean; sides?: number };
type PerkSlide = { key: 'free_ride' | 'commute' | 'quick_verify'; title: string; subtitle: string; imageUrl?: string };
const PERK_LABEL: Record<PerkSlide['key'], string> = {
  free_ride: 'Slide 1 · Free ride',
  commute: 'Slide 2 · Daily commute',
  quick_verify: 'Slide 3 · Quick verify',
};

/** What the backend stores (subset used by this editor). */
type ConfigValue = {
  age?: { minSignupAge?: number; studentMinAge?: number; studentMaxAge?: number };
  flags?: Record<string, boolean>;
  studentOffersEnabled?: boolean;
  studentPromptMaxAge?: number;
  studentPerkSlides?: PerkSlide[];
  differentRideOtpPerRide?: boolean;
  collectCancelFees?: boolean;
  /** Owned by Growth -> Coupons. Carried through untouched so saving App config never resets it. */
  couponsEnabled?: boolean;
  languages?: string[];
  home?: { tilesOrder?: string[]; recentPlacesEnabled?: boolean; promoSectionEnabled?: boolean };
  locationUpdateIntervalSec?: number;
  locationDistanceFilterM?: number;
  kycDocumentsByVehicle?: Record<string, KycDoc[]>;
};
type ConfigPayload = { key: string; version: number; value: ConfigValue };

/** Served by GET /admin/config/:key/meta — the backend owns the catalog and limits. */
type Meta = {
  flags: { key: string; label: string; description: string; default: boolean; risk?: 'money' | 'matching' }[];
  languages: { code: string; label: string }[];
  serviceTypes: string[];
  /** Physical pilot vehicles (no parcel) and the document catalog the backend accepts. */
  pilotVehicleTypes: string[];
  kycDocCatalog: { id: string; label: string; sides: number }[];
  limits: {
    tilesOrder: { min: number; max: number };
    languages: { min: number; max: number };
    age?: { min: number; max: number };
    studentPromptMaxAge?: { min: number; max: number };
    perkSlide?: { maxSlides: number; titleMax: number; subtitleMax: number; imageUrlMax: number };
    locationUpdateIntervalSec: { min: number; max: number };
    locationDistanceFilterM: { min: number; max: number };
    kyc: { maxDocsPerVehicle: number; idPattern: string; labelMax: number };
  };
};

type Form = {
  minSignupAge: string;
  studentMinAge: string;
  studentMaxAge: string;
  studentOffersEnabled: boolean;
  studentPromptMaxAge: string;
  perkSlides: PerkSlide[];
  differentRideOtpPerRide: boolean;
  collectCancelFees: boolean;
  couponsEnabled: boolean;
  flags: Record<string, boolean>;
  languages: string[];
  tilesOrder: string[];
  recentPlacesEnabled: boolean;
  promoSectionEnabled: boolean;
  intervalSec: string;
  distanceM: string;
  kyc: Record<string, KycDoc[]>;
};

const RISK_LABEL = { money: 'Affects money', matching: 'Affects matching' } as const;

/* ───────────── mapping ───────────── */

function fromServer(meta: Meta, v: ConfigValue): Form {
  const flags: Record<string, boolean> = {};
  for (const f of meta.flags) flags[f.key] = v.flags?.[f.key] ?? f.default;
  // Keep flags the apps/ops use that are not in the catalog, so saving never silently drops them.
  for (const [k, on] of Object.entries(v.flags ?? {})) if (!(k in flags)) flags[k] = on;
  return {
    minSignupAge: String(v.age?.minSignupAge ?? 17),
    studentMinAge: String(v.age?.studentMinAge ?? 17),
    studentMaxAge: String(v.age?.studentMaxAge ?? 21),
    studentOffersEnabled: v.studentOffersEnabled ?? true,
    studentPromptMaxAge: String(v.studentPromptMaxAge ?? 24),
    perkSlides: (v.studentPerkSlides ?? []).map((x) => ({ ...x })),
    differentRideOtpPerRide: v.differentRideOtpPerRide ?? true,
    collectCancelFees: v.collectCancelFees ?? false,
    couponsEnabled: v.couponsEnabled ?? false,
    flags,
    languages: v.languages ?? ['en'],
    tilesOrder: v.home?.tilesOrder ?? [],
    recentPlacesEnabled: v.home?.recentPlacesEnabled ?? true,
    promoSectionEnabled: v.home?.promoSectionEnabled ?? true,
    intervalSec: String(v.locationUpdateIntervalSec ?? ''),
    distanceM: String(v.locationDistanceFilterM ?? ''),
    kyc: Object.fromEntries(
      meta.pilotVehicleTypes.map((t) => [t, (v.kycDocumentsByVehicle?.[t] ?? []).map((d) => ({ ...d }))]),
    ),
  };
}

function toServer(app: AppKey, f: Form): ConfigValue {
  if (app === 'customer') {
    return {
      age: {
        minSignupAge: Number(f.minSignupAge),
        studentMinAge: Number(f.studentMinAge),
        studentMaxAge: Number(f.studentMaxAge),
      },
      flags: f.flags,
      studentOffersEnabled: f.studentOffersEnabled,
      studentPromptMaxAge: Number(f.studentPromptMaxAge),
      studentPerkSlides: f.perkSlides.map((x) => ({
        key: x.key,
        title: x.title.trim(),
        subtitle: x.subtitle.trim(),
        ...(x.imageUrl?.trim() ? { imageUrl: x.imageUrl.trim() } : {}),
      })),
      differentRideOtpPerRide: f.differentRideOtpPerRide,
      collectCancelFees: f.collectCancelFees,
      couponsEnabled: f.couponsEnabled,
      languages: f.languages,
      home: {
        tilesOrder: f.tilesOrder,
        recentPlacesEnabled: f.recentPlacesEnabled,
        promoSectionEnabled: f.promoSectionEnabled,
      },
    };
  }
  return {
    flags: f.flags,
    languages: f.languages,
    locationUpdateIntervalSec: Number(f.intervalSec),
    locationDistanceFilterM: Number(f.distanceM),
    kycDocumentsByVehicle: Object.fromEntries(Object.entries(f.kyc).filter(([, docs]) => docs.length > 0)),
  };
}

type Errors = {
  languages?: string;
  tiles?: string;
  interval?: string;
  distance?: string;
  age?: string;
  promptAge?: string;
  perk?: Record<number, { title?: string; subtitle?: string; imageUrl?: string }>;
  kyc: Record<string, Record<number, { id?: string; label?: string }> & { _?: string }>;
};

function validate(app: AppKey, f: Form, m: Meta): Errors {
  const e: Errors = { kyc: {} };
  if (f.languages.length < m.limits.languages.min) e.languages = 'Select at least one language';
  if (app === 'customer') {
    if (f.tilesOrder.length < m.limits.tilesOrder.min) e.tiles = 'Show at least one service tile';
    const lim = m.limits.age ?? { min: 10, max: 99 };
    const ages = [f.minSignupAge, f.studentMinAge, f.studentMaxAge].map(Number);
    if (
      [f.minSignupAge, f.studentMinAge, f.studentMaxAge].some((s) => s.trim() === '') ||
      ages.some((n) => !Number.isInteger(n) || n < lim.min || n > lim.max)
    ) {
      e.age = `Whole numbers from ${lim.min} to ${lim.max}`;
    } else if (ages[1]! > ages[2]!) {
      e.age = 'Student min age must not exceed student max age';
    }
    const pl = m.limits.studentPromptMaxAge ?? { min: 15, max: 35 };
    const pa = Number(f.studentPromptMaxAge);
    if (f.studentOffersEnabled && (f.studentPromptMaxAge.trim() === '' || !Number.isInteger(pa) || pa < pl.min || pa > pl.max)) {
      e.promptAge = `Whole number from ${pl.min} to ${pl.max}`;
    }
    const pk = m.limits.perkSlide ?? { maxSlides: 4, titleMax: 60, subtitleMax: 140, imageUrlMax: 500 };
    if (f.studentOffersEnabled) {
      f.perkSlides.forEach((x, i) => {
        const se: { title?: string; subtitle?: string; imageUrl?: string } = {};
        if (!x.title.trim()) se.title = 'Required';
        else if (x.title.trim().length > pk.titleMax) se.title = `Max ${pk.titleMax} characters`;
        if (!x.subtitle.trim()) se.subtitle = 'Required';
        else if (x.subtitle.trim().length > pk.subtitleMax) se.subtitle = `Max ${pk.subtitleMax} characters`;
        const u = x.imageUrl?.trim();
        if (u) {
          let ok = false;
          try { ok = new URL(u).protocol === 'https:'; } catch { /* invalid */ }
          if (!ok || u.length > pk.imageUrlMax) se.imageUrl = 'Must be a valid https:// image link';
        }
        if (Object.keys(se).length) (e.perk ??= {})[i] = se;
      });
    }
  } else {
    const iv = m.limits.locationUpdateIntervalSec;
    const di = m.limits.locationDistanceFilterM;
    const n = Number(f.intervalSec);
    const d = Number(f.distanceM);
    if (f.intervalSec.trim() === '' || !Number.isInteger(n) || n < iv.min || n > iv.max) {
      e.interval = `Whole number from ${iv.min} to ${iv.max}`;
    }
    if (f.distanceM.trim() === '' || !Number.isInteger(d) || d < di.min || d > di.max) {
      e.distance = `Whole number from ${di.min} to ${di.max}`;
    }
    const idRe = new RegExp(m.limits.kyc.idPattern);
    for (const [vehicle, docs] of Object.entries(f.kyc)) {
      const seen = new Set<string>();
      const rows: Record<number, { id?: string; label?: string }> = {};
      docs.forEach((d, i) => {
        const row: { id?: string; label?: string } = {};
        if (!idRe.test(d.id)) row.id = 'a–z, 0–9, _ (start with a letter)';
        else if (seen.has(d.id)) row.id = 'Duplicate id';
        seen.add(d.id);
        const label = d.label.trim();
        if (!label) row.label = 'Required';
        else if (label.length > m.limits.kyc.labelMax) row.label = `Max ${m.limits.kyc.labelMax}`;
        if (row.id || row.label) rows[i] = row;
      });
      if (Object.keys(rows).length) e.kyc[vehicle] = rows as Errors['kyc'][string];
    }
  }
  return e;
}

const hasErrors = (e: Errors) =>
  Boolean(e.languages || e.tiles || e.interval || e.distance || e.age || e.promptAge || e.perk || Object.keys(e.kyc).length);

/* ───────────── diff ───────────── */

function flat(app: AppKey, f: Form, m: Meta): Record<string, string> {
  const o: Record<string, string> = {};
  for (const [k, on] of Object.entries(f.flags)) {
    o[`Flag · ${m.flags.find((x) => x.key === k)?.label ?? k}`] = on ? 'ON' : 'off';
  }
  o.Languages = f.languages.join(', ') || '—';
  if (app === 'customer') {
    o['Home tiles (order)'] = f.tilesOrder.join(' → ') || '—';
    o['Recent places'] = f.recentPlacesEnabled ? 'ON' : 'off';
    o['Promo section'] = f.promoSectionEnabled ? 'ON' : 'off';
    o['Min signup age'] = f.minSignupAge;
    o['Student age range'] = `${f.studentMinAge}–${f.studentMaxAge}`;
    o['Student offers'] = f.studentOffersEnabled ? 'ON' : 'off';
    o['Student prompt max age'] = f.studentPromptMaxAge;
    o['Student perk slides'] = f.perkSlides.map((x) => `${x.title}${x.imageUrl ? ' [custom image]' : ''}`).join(' | ');
    o['Different ride OTP per ride'] = f.differentRideOtpPerRide ? 'ON' : 'off';
    o['Collect late-cancel fees'] = f.collectCancelFees ? 'ON' : 'off';
  } else {
    o['Location interval'] = `${f.intervalSec}s`;
    o['Location distance filter'] = `${f.distanceM}m`;
    for (const [v, docs] of Object.entries(f.kyc)) {
      o[`KYC · ${v}`] = docs.map((d) => `${d.label}${d.required ? '*' : ''} (${d.id})`).join(', ') || '—';
    }
  }
  return o;
}

/* ───────────── editor for one app ───────────── */

function AppConfigEditor({ app, onDirty }: { app: AppKey; onDirty: (d: boolean) => void }) {
  const key = app === 'customer' ? 'app_config_customer' : 'app_config_pilot';
  const cfgQ = useAdminQuery<ConfigPayload>(`/admin/config/${key}`);
  const metaQ = useAdminQuery<Meta>(`/admin/config/${key}/meta`);
  const meta = metaQ.data;

  const [form, setForm] = useState<Form | null>(null);
  const [saved, setSaved] = useState<Form | null>(null);
  const [version, setVersion] = useState<number | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [touched, setTouched] = useState(false);
  const uid = useId();

  const apply = useCallback(
    (p: ConfigPayload, m: Meta) => {
      const next = fromServer(m, p.value ?? {});
      setForm(next);
      setSaved(next);
      setVersion(p.version);
    },
    [app],
  );

  useEffect(() => {
    if (cfgQ.data && meta) apply(cfgQ.data, meta);
  }, [cfgQ.data, meta, apply]);

  const dirty = useMemo(() => JSON.stringify(form) !== JSON.stringify(saved), [form, saved]);
  useEffect(() => onDirty(dirty), [dirty, onDirty]);
  useEffect(() => () => onDirty(false), [onDirty]);

  useEffect(() => {
    if (!dirty) return;
    const h = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [dirty]);

  const errors = useMemo(() => (form && meta ? validate(app, form, meta) : null), [app, form, meta]);
  const shown = touched ? errors : null;

  const confirmBody = useMemo(() => {
    if (!form || !saved || !meta) return '';
    const b = flat(app, saved, meta);
    const a = flat(app, form, meta);
    const lines = Object.keys(a)
      .filter((k) => a[k] !== b[k])
      .map((k) => `${k}: ${b[k] ?? '—'}  →  ${a[k]}`);
    const risky = meta.flags
      .filter((fl) => fl.risk && form.flags[fl.key] !== saved.flags[fl.key])
      .map((fl) => `⚠ ${fl.label}: ${RISK_LABEL[fl.risk!]} — takes effect for live users.`);
    return [...risky, ...(risky.length ? [''] : []), ...(lines.length ? lines : ['No visible changes.'])].join('\n');
  }, [app, form, saved, meta]);

  if (cfgQ.error || metaQ.error) {
    return (
      <div className="space-y-3">
        <div className="alert alert-danger">
          {cfgQ.error ?? metaQ.error}
        </div>
        <button
          type="button"
          className="btn btn-secondary"
          onClick={() => {
            cfgQ.reload();
            metaQ.reload();
          }}
        >
          Retry
        </button>
      </div>
    );
  }
  if (!form || !saved || !meta || !errors) return <div className="text-sm text-slate-500">Loading…</div>;

  const patch = (p: Partial<Form>) => {
    setMsg(null);
    setForm((s) => (s ? { ...s, ...p } : s));
  };
  const toggleIn = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  const moveTile = (i: number, d: -1 | 1) => {
    const j = i + d;
    if (j < 0 || j >= form.tilesOrder.length) return;
    const next = [...form.tilesOrder];
    [next[i], next[j]] = [next[j]!, next[i]!];
    patch({ tilesOrder: next });
  };
  const patchDoc = (vehicle: string, i: number, p: Partial<KycDoc>) =>
    patch({ kyc: { ...form.kyc, [vehicle]: form.kyc[vehicle]!.map((d, k) => (k === i ? { ...d, ...p } : d)) } });

  function onSave() {
    setErr(null);
    setMsg(null);
    setTouched(true);
    if (hasErrors(errors!)) {
      setErr('Fix the highlighted issues before saving.');
      return;
    }
    if (dirty) setConfirmOpen(true);
  }

  async function save() {
    setSaving(true);
    setErr(null);
    try {
      // No server-side version check on PATCH: detect a concurrent save ourselves.
      const latest = await adminFetch<ConfigPayload>(`/admin/config/${key}`);
      if (version !== null && latest.version !== version) {
        apply(latest, meta!);
        setErr(`Someone else saved this config (now version ${latest.version}). Their changes were loaded — review and save again.`);
        return;
      }
      const next = await adminFetch<ConfigPayload>(`/admin/config/${key}`, {
        method: 'PATCH',
        body: JSON.stringify({ value: toServer(app, form!) }),
      });
      apply(next, meta!);
      setTouched(false);
      setMsg(`Saved · version ${next.version}. Apps pick this up within about a minute.`);
    } catch (ex) {
      setErr(ex instanceof Error ? ex.message : 'Save failed');
    } finally {
      setSaving(false);
      setConfirmOpen(false);
    }
  }

  function discard() {
    if (dirty && !window.confirm('Discard all unsaved changes?')) return;
    setForm(saved);
    setTouched(false);
    setErr(null);
    setMsg(null);
  }

  const id = (n: string) => `${uid}-${n}`;

  return (
    <div className="space-y-5">
      <p className="text-xs text-slate-400">Current version: {version}</p>
      {err ? (
        <div className="alert alert-danger" role="alert">
          {err}
        </div>
      ) : null}
      <MsgToast msg={msg} />

      <Card
        title="Feature flags"
        subtitle="Turn app features on or off for everyone. New features should stay off until tested."
      >
        <ul className="divide-y divide-slate-100">
          {Object.keys(form.flags).map((k) => {
            const m = meta.flags.find((x) => x.key === k);
            return (
              <li key={k} className="flex items-center justify-between gap-4 py-3 first:pt-0 last:pb-0">
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-slate-800">
                    {m?.label ?? k}
                    {m?.risk ? (
                      <span className="badge badge-warn">
                        {RISK_LABEL[m.risk]}
                      </span>
                    ) : null}
                    {!m ? (
                      <span className="badge">
                        Not in catalog
                      </span>
                    ) : null}
                  </p>
                  <p className="text-xs text-slate-500">
                    {m?.description ?? 'Stored flag with no description.'} <span className="text-slate-400">· {k}</span>
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-3">
                  <Toggle
                    checked={form.flags[k] === true}
                    label={`${m?.label ?? k} flag`}
                    onChange={(v) => patch({ flags: { ...form.flags, [k]: v } })}
                  />
                </div>
              </li>
            );
          })}
        </ul>
      </Card>

      <Card title="Languages" subtitle="Languages users can pick in the app.">
        <div className="flex flex-wrap gap-2">
          {meta.languages.map((l) => {
            const on = form.languages.includes(l.code);
            return (
              <label
                key={l.code}
                className={`cursor-pointer rounded-full border px-3 py-1 text-sm ${
                  on ? 'border-violet-600 bg-violet-50 text-violet-700' : 'border-slate-200 text-slate-600'
                }`}
              >
                <input
                  type="checkbox"
                  className="sr-only"
                  checked={on}
                  onChange={() => patch({ languages: toggleIn(form.languages, l.code) })}
                />
                {l.label}
              </label>
            );
          })}
        </div>
        {shown?.languages ? <p className="text-xs text-red-600" role="alert">{shown.languages}</p> : null}
      </Card>

      {app === 'customer' ? (
        <Card title="Home screen" subtitle="Which service tiles appear, and in what order. Cities still control which services exist.">
          <ul className="space-y-2">
            {[...form.tilesOrder, ...meta.serviceTypes.filter((t) => !form.tilesOrder.includes(t))].map((t) => {
              const i = form.tilesOrder.indexOf(t);
              const on = i >= 0;
              return (
                <li key={t} className="flex items-center gap-3 rounded-xl border border-slate-200 px-3 py-2">
                  <input
                    id={id(`tile-${t}`)}
                    type="checkbox"
                    checked={on}
                    onChange={() =>
                      patch({ tilesOrder: on ? form.tilesOrder.filter((x) => x !== t) : [...form.tilesOrder, t] })
                    }
                  />
                  <label htmlFor={id(`tile-${t}`)} className={`flex-1 text-sm capitalize ${on ? '' : 'text-slate-400'}`}>
                    {t}
                  </label>
                  <button
                    type="button"
                    disabled={!on || i === 0}
                    aria-label={`Move ${t} up`}
                    onClick={() => moveTile(i, -1)}
                    className="rounded-lg border border-slate-200 px-2 py-0.5 text-sm disabled:opacity-30"
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    disabled={!on || i === form.tilesOrder.length - 1}
                    aria-label={`Move ${t} down`}
                    onClick={() => moveTile(i, 1)}
                    className="rounded-lg border border-slate-200 px-2 py-0.5 text-sm disabled:opacity-30"
                  >
                    ↓
                  </button>
                </li>
              );
            })}
          </ul>
          {shown?.tiles ? <p className="text-xs text-red-600" role="alert">{shown.tiles}</p> : null}
          <div className="flex items-center justify-between gap-4">
            <p className="text-sm text-slate-700">Show recent places</p>
            <Toggle checked={form.recentPlacesEnabled} label="Recent places" onChange={(v) => patch({ recentPlacesEnabled: v })} />
          </div>
          <div className="flex items-center justify-between gap-4">
            <div>
              <p className="text-sm text-slate-700">Show promo section</p>
              <p className="text-xs text-slate-500">Content is managed under Home promo.</p>
            </div>
            <Toggle checked={form.promoSectionEnabled} label="Promo section" onChange={(v) => patch({ promoSectionEnabled: v })} />
          </div>
          <div className="border-t border-slate-200 pt-4">
            <p className="text-sm font-medium text-slate-800">Age rules</p>
            <p className="mb-3 text-xs text-slate-500">
              Applied by the server on sign-up and student coupons. The customer app picks changes up on its next launch, no release needed.
            </p>
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label="Minimum signup age" htmlFor={id('age-min')}>
                <input id={id('age-min')} inputMode="numeric" className={inputCls(!!shown?.age)} value={form.minSignupAge}
                  onChange={(e) => patch({ minSignupAge: e.target.value.replace(/[^\d]/g, '') })} />
              </Field>
              <Field label="Student min age" htmlFor={id('age-smin')}>
                <input id={id('age-smin')} inputMode="numeric" className={inputCls(!!shown?.age)} value={form.studentMinAge}
                  onChange={(e) => patch({ studentMinAge: e.target.value.replace(/[^\d]/g, '') })} />
              </Field>
              <Field label="Student max age" htmlFor={id('age-smax')}>
                <input id={id('age-smax')} inputMode="numeric" className={inputCls(!!shown?.age)} value={form.studentMaxAge}
                  onChange={(e) => patch({ studentMaxAge: e.target.value.replace(/[^\d]/g, '') })} />
              </Field>
            </div>
            {shown?.age ? <p className="mt-2 text-xs text-red-600" role="alert">{shown.age}</p> : null}
          </div>
          <div className="space-y-3 border-t border-slate-200 pt-4">
            <p className="text-sm font-medium text-slate-800">Student offers</p>
            <div className="flex items-center justify-between gap-4">
              <p className="text-xs text-slate-500">
                Controls student discounts and the College ID prompt in the customer app. Turning off preserves existing verified students.
              </p>
              <Toggle checked={form.studentOffersEnabled} label="Student offers" onChange={(v) => patch({ studentOffersEnabled: v })} />
            </div>
            <div className={form.studentOffersEnabled ? '' : 'opacity-50'}>
              <Field
                label="Student prompt max age (years)"
                htmlFor={id('prompt-age')}
                error={shown?.promptAge}
                hint={`${meta.limits.studentPromptMaxAge?.min ?? 15}–${meta.limits.studentPromptMaxAge?.max ?? 35}`}
              >
                <input id={id('prompt-age')} inputMode="numeric" className={inputCls(!!shown?.promptAge)} value={form.studentPromptMaxAge}
                  disabled={!form.studentOffersEnabled}
                  onChange={(e) => patch({ studentPromptMaxAge: e.target.value.replace(/[^\d]/g, '') })} />
              </Field>
            </div>
            <div className={`space-y-3 ${form.studentOffersEnabled ? '' : 'opacity-50'}`}>
              <div>
                <p className="text-sm font-medium text-slate-800">Student perks showcase</p>
                <p className="text-xs text-slate-500">
                  Shown to new customers after Basic Details. Leave the image empty to use the built-in card for that slide.
                </p>
              </div>
              {form.perkSlides.map((sl, i) => {
                const pe = shown?.perk?.[i];
                const setSlide = (p: Partial<PerkSlide>) =>
                  patch({ perkSlides: form.perkSlides.map((x, j) => (j === i ? { ...x, ...p } : x)) });
                const off = !form.studentOffersEnabled;
                return (
                  <div key={sl.key} className="grid gap-3 rounded-lg border border-slate-200 p-3 sm:grid-cols-[1fr_120px]">
                    <div className="space-y-2">
                      <p className="text-xs font-medium text-slate-600">{PERK_LABEL[sl.key] ?? sl.key}</p>
                      <Field label="Title" htmlFor={id(`perk-t-${i}`)} error={pe?.title}>
                        <input id={id(`perk-t-${i}`)} className={inputCls(!!pe?.title)} value={sl.title} disabled={off}
                          maxLength={meta.limits.perkSlide?.titleMax ?? 60} onChange={(e) => setSlide({ title: e.target.value })} />
                      </Field>
                      <Field label="Subtitle" htmlFor={id(`perk-s-${i}`)} error={pe?.subtitle}>
                        <textarea id={id(`perk-s-${i}`)} rows={2} className={inputCls(!!pe?.subtitle)} value={sl.subtitle} disabled={off}
                          maxLength={meta.limits.perkSlide?.subtitleMax ?? 140} onChange={(e) => setSlide({ subtitle: e.target.value })} />
                      </Field>
                      <Field label="Custom banner image URL (optional)" htmlFor={id(`perk-i-${i}`)} error={pe?.imageUrl} hint="https:// only, 4:3 works best">
                        <div className="flex gap-2">
                          <input id={id(`perk-i-${i}`)} className={inputCls(!!pe?.imageUrl)} value={sl.imageUrl ?? ''} disabled={off}
                            placeholder="https://…" onChange={(e) => setSlide({ imageUrl: e.target.value })} />
                          <button type="button" className="btn btn-secondary btn-sm shrink-0" disabled={off || !sl.imageUrl}
                            onClick={() => setSlide({ imageUrl: undefined })}>
                            Use default card
                          </button>
                        </div>
                      </Field>
                    </div>
                    <div className="flex aspect-[4/3] items-center justify-center overflow-hidden rounded-lg border border-slate-200 bg-slate-50 text-center text-[11px] text-slate-500 sm:self-start">
                      {sl.imageUrl && !pe?.imageUrl ? (
                        <img src={sl.imageUrl} alt={`${sl.title} preview`} className="h-full w-full object-cover" loading="lazy" referrerPolicy="no-referrer" />
                      ) : (
                        'Default card'
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
          <div className="flex items-center justify-between gap-4 border-t border-slate-200 pt-4">
            <div>
              <p className="text-sm font-medium text-slate-800">Different ride OTP per ride</p>
              <p className="text-xs text-slate-500">
                OFF: each customer keeps one fixed 4-digit ride PIN across trips. ON: generates a new random 4-digit OTP for every booking. Applies only after booking when starting a ride (not login OTP).
              </p>
            </div>
            <Toggle checked={form.differentRideOtpPerRide} label="Different ride OTP per ride" onChange={(v) => patch({ differentRideOtpPerRide: v })} />
          </div>
          <div className="flex items-center justify-between gap-4 border-t border-slate-200 pt-4">
            <div>
              <p className="text-sm font-medium text-slate-800">Collect late-cancel fees</p>
              <p className="text-xs text-slate-500">
                ON: a customer who cancels late pays the cancellation fee (Services & fares) with their next ride. The pilot collects it in cash and owes it to Prila. Only cancellations made while this is on are charged. Turn it on only when most customers have the app version that shows the fee before booking.
              </p>
            </div>
            <Toggle checked={form.collectCancelFees} label="Collect late-cancel fees" onChange={(v) => patch({ collectCancelFees: v })} />
          </div>
        </Card>
      ) : (
        <>
          <Card title="Location updates" subtitle="How often an online pilot's location is sent. Lower values use more battery and data.">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field
                label="Update interval (seconds)"
                htmlFor={id('iv')}
                error={shown?.interval}
                hint={`${meta.limits.locationUpdateIntervalSec.min}–${meta.limits.locationUpdateIntervalSec.max}`}
              >
                <input
                  id={id('iv')}
                  inputMode="numeric"
                  className={inputCls(!!shown?.interval)}
                  value={form.intervalSec}
                  onChange={(e) => patch({ intervalSec: e.target.value.replace(/[^\d]/g, '') })}
                />
              </Field>
              <Field
                label="Distance filter (metres)"
                htmlFor={id('di')}
                error={shown?.distance}
                hint={`${meta.limits.locationDistanceFilterM.min}–${meta.limits.locationDistanceFilterM.max}`}
              >
                <input
                  id={id('di')}
                  inputMode="numeric"
                  className={inputCls(!!shown?.distance)}
                  value={form.distanceM}
                  onChange={(e) => patch({ distanceM: e.target.value.replace(/[^\d]/g, '') })}
                />
              </Field>
            </div>
          </Card>

          <Card
            title="KYC documents by vehicle"
            subtitle="Exactly what the pilot app asks for, per physical vehicle. Tick Required for documents a pilot must upload before submitting: the pilot app marks them with a red * and the rest show as Optional. Parcel deliveries are done by bike pilots. Bank / UPI is set up in the pilot's Payout screen, not here."
          >
            {meta.pilotVehicleTypes.map((v) => {
              const docs = form.kyc[v] ?? [];
              const rowErr = shown?.kyc[v] ?? {};
              return (
                <div key={v} className="rounded-xl border border-slate-200 p-3">
                  <div className="mb-2 flex items-center justify-between">
                    <p className="text-sm font-semibold capitalize text-slate-800">{v}</p>
                    <button
                      type="button"
                      disabled={docs.length >= meta.limits.kyc.maxDocsPerVehicle}
                      onClick={() => patch({ kyc: { ...form.kyc, [v]: [...docs, { id: '', label: '', required: true }] } })}
                      className="rounded-full border border-slate-200 px-3 py-1 text-xs disabled:opacity-40"
                    >
                      + Add document
                    </button>
                  </div>
                  {docs.length === 0 ? <p className="text-xs text-slate-400">No documents required.</p> : null}
                  <div className="space-y-2">
                    {docs.map((d, i) => {
                      const re = (rowErr as Record<number, { id?: string; label?: string }>)[i];
                      return (
                        <div key={i} className="grid grid-cols-2 items-start gap-2 border-b border-slate-100 pb-2 last:border-0 sm:grid-cols-[110px_1fr_auto_auto] sm:border-0 sm:pb-0">
                          <div>
                            <select
                              aria-label={`${v} document ${i + 1} id`}
                              className={inputCls(!!re?.id)}
                              value={d.id}
                              onChange={(e) => {
                                const c = meta.kycDocCatalog.find((x) => x.id === e.target.value);
                                patchDoc(v, i, { id: e.target.value, sides: c?.sides, ...(d.label ? {} : { label: c?.label ?? '' }) });
                              }}
                            >
                              <option value="">Choose…</option>
                              {d.id && !meta.kycDocCatalog.some((x) => x.id === d.id) ? <option value={d.id}>{d.id} (unknown)</option> : null}
                              {meta.kycDocCatalog.map((x) => (
                                <option key={x.id} value={x.id}>
                                  {x.id}
                                </option>
                              ))}
                            </select>
                            {d.sides ? <p className="mt-0.5 text-[11px] text-slate-500">{d.sides === 2 ? 'Front + back' : '1 photo'}</p> : null}
                            {re?.id ? <p className="mt-0.5 text-[11px] text-red-600">{re.id}</p> : null}
                          </div>
                          <div>
                            <input
                              aria-label={`${v} document ${i + 1} label`}
                              className={inputCls(!!re?.label)}
                              value={d.label}
                              maxLength={meta.limits.kyc.labelMax}
                              placeholder="Label shown to pilot"
                              onChange={(e) => patchDoc(v, i, { label: e.target.value })}
                            />
                            {re?.label ? <p className="mt-0.5 text-[11px] text-red-600">{re.label}</p> : null}
                          </div>
                          <label className="flex items-center gap-1 pt-2 text-xs text-slate-600">
                            <input
                              type="checkbox"
                              checked={d.required}
                              onChange={(e) => patchDoc(v, i, { required: e.target.checked })}
                            />
                            Required
                          </label>
                          <button
                            type="button"
                            aria-label={`Remove ${v} document ${i + 1}`}
                            onClick={() => patch({ kyc: { ...form.kyc, [v]: docs.filter((_, k) => k !== i) } })}
                            className="justify-self-end rounded-lg border border-slate-200 px-2 py-1.5 text-xs text-red-600"
                          >
                            Remove
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </Card>
        </>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <SaveButton saving={saving} failed={Boolean(err)} disabled={!dirty} onClick={onSave} />
        <button
          type="button"
          disabled={saving || !dirty}
          onClick={discard}
          className="btn btn-secondary"
        >
          Discard
        </button>
        {dirty ? <span className="text-xs text-amber-600">Unsaved changes</span> : null}
      </div>

      <ConfirmDialog
        open={confirmOpen}
        title={`Confirm ${app} app config change`}
        body={confirmBody}
        confirmLabel={saving ? 'Saving…' : 'Save changes'}
        onCancel={() => !saving && setConfirmOpen(false)}
        onConfirm={() => save()}
      />
    </div>
  );
}

/* ───────────── page ───────────── */

export function AppConfigPage() {
  const [which, setWhich] = useState<AppKey>('customer');
  const [dirty, setDirty] = useState(false);

  function switchTo(a: AppKey) {
    if (a === which) return;
    if (dirty && !window.confirm('You have unsaved changes. Discard them and switch?')) return;
    setWhich(a);
  }

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-[var(--prila-ink)]">{which === 'customer' ? 'Customer' : 'Pilot'} app config</h1>
          <p className="mt-1 max-w-2xl text-sm text-slate-500">
            {which === 'customer'
              ? 'Feature flags, languages and home screen layout.'
              : 'Feature flags, languages, location updates and KYC documents.'}
          </p>
        </div>
        <div className="inline-flex rounded-full border border-slate-200 bg-white p-1 text-sm" role="tablist">
          {(['customer', 'pilot'] as AppKey[]).map((a) => (
            <button
              key={a}
              type="button"
              role="tab"
              aria-selected={which === a}
              onClick={() => switchTo(a)}
              className={`rounded-full px-4 py-1.5 capitalize ${which === a ? 'bg-[var(--prila-ink)] text-white shadow-sm' : 'text-slate-600'}`}
            >
              {a}
            </button>
          ))}
        </div>
      </div>
      <AppConfigEditor key={which} app={which} onDirty={setDirty} />
    </div>
  );
}
