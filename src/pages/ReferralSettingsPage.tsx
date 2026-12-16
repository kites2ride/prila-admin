import { useCallback, useEffect, useId, useMemo, useState } from 'react';
import { Card, Field, inputCls, Toggle } from '../components/formKit';
import { SaveButton } from '../components/SaveButton';
import { adminFetch } from '../lib/adminFetch';
import {
  referralFromServer, referralPreview, referralToPayload, validateReferral,
  type ReferralConfig, type ReferralForm,
} from '../lib/referral';
import { toast } from '../lib/toast';
import { useAdminQuery } from '../lib/useAdminQuery';

function fmtTime(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? ''
    : d.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' }) + ' IST';
}

const Heading = () => (
  <div>
    <h1 className="text-2xl font-semibold text-[var(--prila-ink)]">Referral program</h1>
    <p className="mt-1 max-w-2xl text-sm text-slate-500">
      Rules for rider and pilot referrals. The server applies them; the apps only display what it returns.
    </p>
  </div>
);

function Rupee({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-2">
      <span className="text-sm text-slate-500" aria-hidden>₹</span>
      {children}
    </div>
  );
}

export function ReferralSettingsPage() {
  const q = useAdminQuery<ReferralConfig>('/admin/settings/referrals');
  const uid = useId();
  const [form, setForm] = useState<ReferralForm | null>(null);
  const [saved, setSaved] = useState<ReferralForm | null>(null);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const apply = useCallback((c: ReferralConfig) => {
    const f = referralFromServer(c);
    setForm(f);
    setSaved(f);
    setUpdatedAt(c.updatedAt ?? null);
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
        <Heading />
        <div className="alert alert-danger" role="alert">{q.error}</div>
        <button type="button" className="btn btn-secondary" onClick={q.reload}>Retry</button>
      </div>
    );
  }
  if (!form || !saved) {
    return (
      <div className="mx-auto max-w-3xl space-y-5" aria-busy="true" aria-label="Loading referral settings">
        <Heading />
        {[0, 1, 2].map((i) => (
          <div key={i} className="surface h-36 animate-pulse p-5" />
        ))}
      </div>
    );
  }

  const errors = validateReferral(form);
  const invalid = Object.keys(errors).length > 0;
  const shown = touched ? errors : {};
  const id = (n: string) => `${uid}-${n}`;
  const patch = (v: Partial<ReferralForm>) => {
    setErr(null);
    setForm((s) => (s ? { ...s, ...v } : s));
  };

  async function save() {
    setErr(null);
    setTouched(true);
    if (invalid) return;
    setSaving(true);
    try {
      const res = await adminFetch<ReferralConfig>('/admin/settings/referrals', {
        method: 'PUT',
        body: JSON.stringify(referralToPayload(form!)),
      });
      apply(res);
      setTouched(false);
      toast('Referral settings saved.', 'success');
    } catch (ex) {
      // Backend validation messages arrive here as the Error message.
      setErr(ex instanceof Error ? ex.message : 'Save failed');
    } finally {
      setSaving(false);
    }
  }

  function discard() {
    if (dirty && !window.confirm('Discard all unsaved changes?')) return;
    setForm(saved);
    setTouched(false);
    setErr(null);
  }

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div>
        <Heading />
        <p className="mt-1 text-xs text-slate-400">{updatedAt ? `Last updated ${fmtTime(updatedAt)}` : 'Not saved yet'}</p>
      </div>

      {err ? <div className="alert alert-danger" role="alert">{err}</div> : null}

      <section className="surface flex items-center justify-between gap-4 p-5">
        <div>
          <h2 className="text-[15px] font-semibold text-[var(--prila-ink)]">Enable Referral Program</h2>
          <p className="mt-0.5 text-[13px] text-slate-500">
            {form.enabled ? 'Active — riders and pilots can refer and earn.' : 'Inactive — no new referral rewards are issued.'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-sm text-slate-600">{form.enabled ? 'Active' : 'Inactive'}</span>
          <Toggle checked={form.enabled} onChange={(v) => patch({ enabled: v })} label="Enable Referral Program (Active / Inactive)" />
        </div>
      </section>

      <div className="alert alert-success" role="status" aria-label="Referral banner preview">
        <p className="text-xs font-medium uppercase tracking-wide opacity-70">Rider banner preview</p>
        <p className="mt-1 text-sm">{referralPreview(form)}</p>
      </div>

      <Card title="Customer Referral Reward (Riders)" subtitle="Both the referrer and the friend get a flat ride coupon once the friend qualifies.">
        <Field label="Required Trips to Qualify" htmlFor={id('rt')} error={shown.riderTrips} hint="Completed rides the invited friend needs.">
          <input id={id('rt')} inputMode="numeric" className={inputCls(!!shown.riderTrips)} value={form.riderTrips} onChange={(e) => patch({ riderTrips: e.target.value })} />
        </Field>
        <Field label="Coupon Amount (₹)" htmlFor={id('rc')} error={shown.riderCouponRupees} hint="Flat ride coupon value, e.g. 30">
          <Rupee>
            <input id={id('rc')} inputMode="decimal" className={inputCls(!!shown.riderCouponRupees)} value={form.riderCouponRupees} onChange={(e) => patch({ riderCouponRupees: e.target.value })} />
          </Rupee>
        </Field>
        <Field label="Coupon Validity (Days)" htmlFor={id('rd')} error={shown.riderDays} hint="Days the coupon stays usable after it is issued.">
          <input id={id('rd')} inputMode="numeric" className={inputCls(!!shown.riderDays)} value={form.riderDays} onChange={(e) => patch({ riderDays: e.target.value })} />
        </Field>
      </Card>

      <Card title="Pilot Referral Reward (Pilots)" subtitle="Reward paid to a pilot who refers another pilot.">
        <Field label="Pilot Required Trips" htmlFor={id('pt')} error={shown.pilotTrips} hint="Completed trips the referred pilot needs.">
          <input id={id('pt')} inputMode="numeric" className={inputCls(!!shown.pilotTrips)} value={form.pilotTrips} onChange={(e) => patch({ pilotTrips: e.target.value })} />
        </Field>
        <Field label="Pilot Wallet Reward (₹)" htmlFor={id('pr')} error={shown.pilotRewardRupees} hint="e.g. 100">
          <Rupee>
            <input id={id('pr')} inputMode="decimal" className={inputCls(!!shown.pilotRewardRupees)} value={form.pilotRewardRupees} onChange={(e) => patch({ pilotRewardRupees: e.target.value })} />
          </Rupee>
        </Field>
      </Card>

      <div className="flex flex-wrap items-center gap-2">
        <SaveButton saving={saving} failed={Boolean(err)} disabled={!dirty || invalid} onClick={() => void save()}>
          Save Referral Settings
        </SaveButton>
        <button type="button" disabled={saving || !dirty} onClick={discard} className="btn btn-secondary">
          Discard
        </button>
        {dirty ? <span className="text-xs text-amber-600">Unsaved changes</span> : null}
      </div>
    </div>
  );
}
