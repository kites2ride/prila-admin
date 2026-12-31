import { useCallback, useEffect, useId, useMemo, useState } from 'react';
import { Card, Field, inputCls, Toggle } from '../components/formKit';
import { SaveButton } from '../components/SaveButton';
import { adminFetch } from '../lib/adminFetch';
import { toast } from '../lib/toast';
import { useAdminQuery } from '../lib/useAdminQuery';

type SupportConfig = {
  id?: string;
  pilotSupportPhone: string | null;
  pilotSupportWhatsApp: string | null;
  customerSupportPhone: string | null;
  customerSupportWhatsApp: string | null;
  customerSupportEmail?: string | null;
  supportHoursEn: string | null;
  supportHoursTe: string | null;
  emergencyNumber?: string | null;
  sosNotifyPhone?: string | null;
  updatedByAdminId?: string | null;
  updatedAt?: string | null;
};

type Form = {
  pilotPhone: string;
  pilotWhatsApp: string;
  customerPhone: string;
  customerWhatsApp: string;
  customerEmail: string;
  hoursEn: string;
  hoursTe: string;
  emergency: string;
  sosNotify: string;
};
type Errors = Partial<Record<keyof Form, string>>;

const HOURS_MAX = 200;
const DEFAULT_EMERGENCY = '112';

/** Form key -> API field. Only keys whose value changed are sent (the PUT accepts partial bodies). */
const API_FIELD: Record<keyof Form, string> = {
  pilotPhone: 'pilotSupportPhone',
  pilotWhatsApp: 'pilotSupportWhatsApp',
  customerPhone: 'customerSupportPhone',
  customerWhatsApp: 'customerSupportWhatsApp',
  customerEmail: 'customerSupportEmail',
  hoursEn: 'supportHoursEn',
  hoursTe: 'supportHoursTe',
  emergency: 'emergencyNumber',
  sosNotify: 'sosNotifyPhone',
};

const fromServer = (c: SupportConfig): Form => ({
  pilotPhone: c.pilotSupportPhone ?? '',
  pilotWhatsApp: c.pilotSupportWhatsApp ?? '',
  customerPhone: c.customerSupportPhone ?? '',
  customerWhatsApp: c.customerSupportWhatsApp ?? '',
  customerEmail: c.customerSupportEmail ?? '',
  hoursEn: c.supportHoursEn ?? '',
  hoursTe: c.supportHoursTe ?? '',
  emergency: c.emergencyNumber?.trim() || DEFAULT_EMERGENCY,
  sosNotify: c.sosNotifyPhone ?? '',
});

/** Indian mobile: optional +91 / 91 / 0 prefix, then 10 digits starting 6-9. Spaces, dashes ignored. */
export function normalizeIndianPhone(raw: string): string | null {
  const t = raw.replace(/[\s\-()]/g, '');
  const m = /^(?:\+?91|0)?([6-9]\d{9})$/.exec(t);
  return m ? `+91${m[1]}` : null;
}

/** Emergency number: plain digits, 3-15 (e.g. 112). Empty falls back to 112 on save. */
const emergencyError = (v: string): string | undefined => {
  const t = v.replace(/[\s-]/g, '');
  if (!t) return undefined;
  return /^\d{3,15}$/.test(t) ? undefined : 'Digits only, 3 to 15 digits (e.g. 112)';
};

const phoneError = (v: string): string | undefined =>
  !v.trim() || normalizeIndianPhone(v) ? undefined : 'Enter a valid Indian number, e.g. +91 98765 43210';

const sameNumber = (a: string, b: string) => {
  const x = normalizeIndianPhone(a);
  return x !== null && x === normalizeIndianPhone(b);
};

/** The API rejects blank phone numbers, so a number that was edited must not be left empty. */
const requiredIfChanged = (k: keyof Form, f: Form, base: Form): string | undefined =>
  f[k].trim() === '' && f[k] !== base[k] ? 'Required — the API does not accept an empty number' : undefined;

function validate(f: Form, base: Form): Errors {
  const e: Errors = {};
  if (!f.pilotPhone.trim()) e.pilotPhone = 'Required — shown on the Pilot login Help sheet';
  else e.pilotPhone = phoneError(f.pilotPhone);
  e.pilotWhatsApp = requiredIfChanged('pilotWhatsApp', f, base) ?? phoneError(f.pilotWhatsApp);
  e.customerPhone = requiredIfChanged('customerPhone', f, base) ?? phoneError(f.customerPhone);
  e.customerWhatsApp = requiredIfChanged('customerWhatsApp', f, base) ?? phoneError(f.customerWhatsApp);
  if (f.customerEmail.trim() && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(f.customerEmail.trim())) {
    e.customerEmail = 'Enter a valid email address, e.g. support@prila.in';
  }
  e.emergency = emergencyError(f.emergency);
  e.sosNotify = phoneError(f.sosNotify);
  if (f.hoursEn.length > HOURS_MAX) e.hoursEn = `Max ${HOURS_MAX} characters`;
  if (f.hoursTe.length > HOURS_MAX) e.hoursTe = `Max ${HOURS_MAX} characters`;
  return Object.fromEntries(Object.entries(e).filter(([, v]) => v)) as Errors;
}

const orNull = (s: string) => (s.trim() ? s.trim() : null);
const phoneOrNull = (s: string) => (s.trim() ? normalizeIndianPhone(s) ?? s.trim() : null);

/** Wire value for one form field. Phones are normalised to +91…; emergency empty -> 112; SOS ops number empty -> "". */
function wireValue(k: keyof Form, f: Form): string | null {
  switch (k) {
    case 'pilotPhone':
    case 'pilotWhatsApp':
    case 'customerPhone':
    case 'customerWhatsApp':
      return phoneOrNull(f[k]);
    case 'sosNotify':
      return phoneOrNull(f.sosNotify) ?? '';
    case 'customerEmail':
      return f.customerEmail.trim().toLowerCase();
    case 'emergency':
      return f.emergency.replace(/[\s-]/g, '') || DEFAULT_EMERGENCY;
    default:
      return orNull(f[k]);
  }
}

function fmtTime(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? ''
    : d.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' }) + ' IST';
}

export function SupportSettingsPage() {
  const q = useAdminQuery<SupportConfig>('/admin/settings/support');
  const uid = useId();
  const [form, setForm] = useState<Form | null>(null);
  const [saved, setSaved] = useState<Form | null>(null);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [waSame, setWaSame] = useState(false);
  const [custSame, setCustSame] = useState(false);
  const [touched, setTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [banner, setBanner] = useState<string | null>(null);

  const apply = useCallback((c: SupportConfig) => {
    const f = fromServer(c);
    setForm(f);
    setSaved(f);
    setUpdatedAt(c.updatedAt ?? null);
    setWaSame(Boolean(f.pilotPhone) && sameNumber(f.pilotWhatsApp, f.pilotPhone));
    setCustSame(Boolean(f.pilotPhone) && sameNumber(f.customerPhone, f.pilotPhone));
  }, []);

  useEffect(() => {
    if (q.data) apply(q.data);
  }, [q.data, apply]);

  const dirty = useMemo(() => JSON.stringify(form) !== JSON.stringify(saved), [form, saved]);

  useEffect(() => {
    if (!dirty) return;
    const h = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [dirty]);

  if (q.error && !form) {
    return (
      <div className="mx-auto max-w-3xl space-y-3">
        <h1 className="text-2xl font-semibold text-[var(--prila-ink)]">Support &amp; helpline</h1>
        <div className="alert alert-danger" role="alert">{q.error}</div>
        <button type="button" className="btn btn-secondary" onClick={q.reload}>Retry</button>
      </div>
    );
  }
  if (!form || !saved) {
    return (
      <div className="mx-auto max-w-3xl space-y-1">
        <h1 className="text-2xl font-semibold text-[var(--prila-ink)]">Support &amp; helpline</h1>
        <p className="mt-1 text-sm text-slate-500">Loading…</p>
      </div>
    );
  }

  const errors = validate(form, saved);
  const shown: Errors = touched ? errors : {};
  const id = (n: string) => `${uid}-${n}`;

  // Linked fields mirror the helpline while their toggle is on.
  const patch = (v: Partial<Form>) => {
    setBanner(null);
    setForm((s) => {
      if (!s) return s;
      const n = { ...s, ...v };
      if (v.pilotPhone !== undefined) {
        if (waSame) n.pilotWhatsApp = v.pilotPhone;
        if (custSame) n.customerPhone = v.pilotPhone;
      }
      return n;
    });
  };

  function toggleWa(on: boolean) {
    setWaSame(on);
    if (on) patch({ pilotWhatsApp: form!.pilotPhone });
  }
  function toggleCust(on: boolean) {
    setCustSame(on);
    if (on) patch({ customerPhone: form!.pilotPhone });
  }

  async function save() {
    setErr(null);
    setBanner(null);
    setTouched(true);
    const n = Object.keys(errors).length;
    if (n > 0) {
      setErr(`Fix ${n} highlighted issue${n > 1 ? 's' : ''} before saving.`);
      return;
    }
    setSaving(true);
    try {
      const f = form!;
      const base = saved!;
      const body: Record<string, string | null> = {};
      for (const k of Object.keys(API_FIELD) as (keyof Form)[]) {
        if (f[k] !== base[k]) body[API_FIELD[k]] = wireValue(k, f);
      }
      if (Object.keys(body).length === 0) {
        setSaving(false);
        return;
      }
      const res = await adminFetch<SupportConfig>('/admin/settings/support', {
        method: 'PUT',
        body: JSON.stringify(body),
      });
      apply(res);
      setTouched(false);
      const when = fmtTime(res.updatedAt) || fmtTime(new Date().toISOString());
      const m = `Support & emergency contacts saved. Last updated ${when}.`;
      setBanner(m);
      toast(m, 'success');
    } catch (ex) {
      // Server 400s (e.g. invalid phone) arrive here with the backend's message.
      setErr(ex instanceof Error ? ex.message : 'Save failed');
    } finally {
      setSaving(false);
    }
  }

  function discard() {
    if (dirty && !window.confirm('Discard all unsaved changes?')) return;
    apply({
      pilotSupportPhone: saved!.pilotPhone,
      pilotSupportWhatsApp: saved!.pilotWhatsApp,
      customerSupportPhone: saved!.customerPhone,
      customerSupportWhatsApp: saved!.customerWhatsApp,
      customerSupportEmail: saved!.customerEmail,
      supportHoursEn: saved!.hoursEn,
      supportHoursTe: saved!.hoursTe,
      emergencyNumber: saved!.emergency,
      sosNotifyPhone: saved!.sosNotify,
      updatedAt,
    });
    setTouched(false);
    setErr(null);
  }

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div>
        <h1 className="text-2xl font-semibold text-[var(--prila-ink)]">Support &amp; helpline</h1>
        <p className="mt-1 max-w-2xl text-sm text-slate-500">
          Numbers and hours shown in the Pilot and Customer apps. Indian numbers are saved as +91XXXXXXXXXX.
        </p>
        <p className="text-xs text-slate-400">
          {updatedAt ? `Last updated ${fmtTime(updatedAt)}` : 'Not saved yet'}
        </p>
      </div>

      {err ? <div className="alert alert-danger" role="alert">{err}</div> : null}
      {banner ? <div className="alert alert-success" role="status">{banner}</div> : null}

      <Card title="Pilot support" subtitle="Used on the Pilot login Help sheet and the Pilot Support screens.">
        <Field label="Pilot Helpline Phone Number" htmlFor={id('pp')} error={shown.pilotPhone}>
          <input
            id={id('pp')}
            type="tel"
            inputMode="tel"
            autoComplete="off"
            placeholder="+91 98765 43210"
            className={inputCls(!!shown.pilotPhone)}
            value={form.pilotPhone}
            onChange={(e) => patch({ pilotPhone: e.target.value })}
          />
        </Field>
        <Field label="Pilot WhatsApp Support Number" htmlFor={id('pw')} error={shown.pilotWhatsApp}>
          <div className="mb-2 flex items-center gap-2">
            <Toggle checked={waSame} onChange={toggleWa} label="Same as helpline phone" />
            <span className="text-sm text-slate-600">Same as helpline phone</span>
          </div>
          <input
            id={id('pw')}
            type="tel"
            inputMode="tel"
            autoComplete="off"
            placeholder="+91 98765 43210"
            disabled={waSame}
            className={inputCls(!!shown.pilotWhatsApp)}
            value={form.pilotWhatsApp}
            onChange={(e) => patch({ pilotWhatsApp: e.target.value })}
          />
        </Field>
      </Card>

      <Card
        title="Support & Emergency Contacts"
        subtitle="Shown in the Customer app Help sheet (also before sign-in) and the SOS screen. Managed only from here."
      >
        <Field label="Support Call Number" htmlFor={id('cp')} error={shown.customerPhone}>
          <div className="mb-2 flex items-center gap-2">
            <Toggle checked={custSame} onChange={toggleCust} label="Same as Pilot helpline" />
            <span className="text-sm text-slate-600">Same as Pilot helpline</span>
          </div>
          <input
            id={id('cp')}
            type="tel"
            inputMode="tel"
            autoComplete="off"
            placeholder="+91 98765 43210"
            disabled={custSame}
            className={inputCls(!!shown.customerPhone)}
            value={form.customerPhone}
            onChange={(e) => patch({ customerPhone: e.target.value })}
          />
        </Field>
        <Field label="WhatsApp Support Number" htmlFor={id('cw')} error={shown.customerWhatsApp}>
          <input
            id={id('cw')}
            type="tel"
            inputMode="tel"
            autoComplete="off"
            placeholder="+91 98765 43210"
            className={inputCls(!!shown.customerWhatsApp)}
            value={form.customerWhatsApp}
            onChange={(e) => patch({ customerWhatsApp: e.target.value })}
          />
        </Field>
        <Field
          label="Support Email"
          htmlFor={id('ce')}
          error={shown.customerEmail}
          hint="Deleted customers email this address to request their one-time account restore"
        >
          <input
            id={id('ce')}
            type="email"
            inputMode="email"
            autoComplete="off"
            placeholder="support@prila.in"
            className={inputCls(!!shown.customerEmail)}
            value={form.customerEmail}
            onChange={(e) => patch({ customerEmail: e.target.value })}
          />
        </Field>
        <Field
          label="Emergency SOS Number"
          htmlFor={id('em')}
          error={shown.emergency}
          hint="India / Telangana unified emergency number: 112"
        >
          <input
            id={id('em')}
            type="tel"
            inputMode="numeric"
            autoComplete="off"
            placeholder="112"
            className={inputCls(!!shown.emergency)}
            value={form.emergency}
            onChange={(e) => patch({ emergency: e.target.value })}
          />
        </Field>
        <Field
          label="SOS Ops Alert Number (optional)"
          htmlFor={id('sn')}
          error={shown.sosNotify}
          hint="Gets an SMS at once when anybody presses SOS. The SMS works only after the SOS template is set on the server (MSG91_SOS_TEMPLATE_ID)."
        >
          <input
            id={id('sn')}
            type="tel"
            inputMode="tel"
            autoComplete="off"
            placeholder="+91 98765 43210"
            className={inputCls(!!shown.sosNotify)}
            value={form.sosNotify}
            onChange={(e) => patch({ sosNotify: e.target.value })}
          />
        </Field>
      </Card>

      <Card title="Support operating hours">
        <Field
          label="Support Operating Hours (English)"
          htmlFor={id('he')}
          error={shown.hoursEn}
          counter={`${form.hoursEn.length}/${HOURS_MAX}`}
        >
          <input
            id={id('he')}
            className={inputCls(!!shown.hoursEn)}
            placeholder="Mon-Sat, 9 AM - 8 PM"
            value={form.hoursEn}
            onChange={(e) => patch({ hoursEn: e.target.value })}
          />
        </Field>
        <Field
          label="Support Operating Hours (Telugu)"
          htmlFor={id('ht')}
          error={shown.hoursTe}
          counter={`${form.hoursTe.length}/${HOURS_MAX}`}
        >
          <input
            id={id('ht')}
            lang="te"
            className={inputCls(!!shown.hoursTe)}
            value={form.hoursTe}
            onChange={(e) => patch({ hoursTe: e.target.value })}
          />
        </Field>
      </Card>

      <div className="flex flex-wrap items-center gap-2">
        <SaveButton saving={saving} failed={Boolean(err)} disabled={!dirty} onClick={() => void save()}>
          Save Changes
        </SaveButton>
        <button type="button" disabled={saving || !dirty} onClick={discard} className="btn btn-secondary">
          Discard
        </button>
        {dirty ? <span className="text-xs text-amber-600">Unsaved changes</span> : null}
      </div>
    </div>
  );
}
