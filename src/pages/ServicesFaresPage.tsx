import { useEffect, useState, type FormEvent } from 'react';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { adminFetch, AdminApiError } from '../lib/adminFetch';
import { isValidRupees, paiseToRupeesInput, rupeesToPaise } from '../lib/currency';
import { formatInr } from '../lib/format';
import { useAdminQuery } from '../lib/useAdminQuery';
import { MsgToast } from '../components/Toaster';

type Service = {
  type: string;
  name: string;
  enabled: boolean;
  order: number;
  capacity: number;
  maxWeightKg?: number | null;
  minWeightKg?: number | null;
};

type City = { id: string; name: string };
type Fare = {
  cityId: string;
  serviceType: string;
  version: number;
  baseFarePaise: number;
  perKmPaise: number;
  perMinutePaise: number;
  minimumFarePaise: number;
  nightMultiplier: number;
  surgeMultiplier: number;
  waitingPerMinutePaise: number;
  /** Optional: older API responses omit these; defaults apply. */
  freeWaitSeconds?: number;
  maxWaitingPaise?: number;
  cancellationFeePaise: number;
  platformFeePaise: number;
};

type MoneyKey =
  | 'baseFarePaise'
  | 'perKmPaise'
  | 'perMinutePaise'
  | 'minimumFarePaise'
  | 'waitingPerMinutePaise'
  | 'maxWaitingPaise'
  | 'cancellationFeePaise'
  | 'platformFeePaise';
type MultKey = 'nightMultiplier' | 'surgeMultiplier';
type IntKey = 'freeWaitSeconds';
type FareKey = MoneyKey | MultKey | IntKey;

const DEFAULT_FREE_WAIT_SECONDS = 180;
const MAX_FREE_WAIT_SECONDS = 900;
const MAX_WAITING_PAISE_LIMIT = 50_000; // Rs 500

/** The API field names stay exactly as they are; only what the admin sees changes. */
const MONEY_FIELDS: { key: MoneyKey; label: string }[] = [
  { key: 'baseFarePaise', label: 'Base Fare' },
  { key: 'perKmPaise', label: 'Per Km Rate' },
  { key: 'perMinutePaise', label: 'Per Minute Rate' },
  { key: 'minimumFarePaise', label: 'Minimum Fare' },
  { key: 'waitingPerMinutePaise', label: 'Waiting Charge (per min)' },
  { key: 'maxWaitingPaise', label: 'Max Waiting Charge (₹)' },
  { key: 'cancellationFeePaise', label: 'Cancellation Fee' },
  { key: 'platformFeePaise', label: 'Platform Fee' },
];
const MULT_FIELDS: { key: MultKey; label: string }[] = [
  { key: 'nightMultiplier', label: 'Night Multiplier' },
  { key: 'surgeMultiplier', label: 'Fixed Surge Multiplier' },
];
const INT_FIELDS: { key: IntKey; label: string }[] = [{ key: 'freeWaitSeconds', label: 'Free Wait Time (seconds)' }];
const LABEL: Record<FareKey, string> = Object.fromEntries(
  [...MONEY_FIELDS, ...MULT_FIELDS, ...INT_FIELDS].map((f) => [f.key, f.label]),
) as Record<FareKey, string>;
const isMoneyKey = (k: FareKey): k is MoneyKey => MONEY_FIELDS.some((m) => m.key === k);

/** Form state: money in RUPEES and multipliers as plain numbers, all kept as text so typing "1." works. */
type FareForm = Record<FareKey, string>;

const DEFAULT_FARE_PAISE: Record<MoneyKey, number> = {
  baseFarePaise: 2000,
  perKmPaise: 800,
  perMinutePaise: 100,
  minimumFarePaise: 3000,
  waitingPerMinutePaise: 100,
  maxWaitingPaise: 3000,
  cancellationFeePaise: 2000,
  platformFeePaise: 500,
};

/** API fare (paise) -> form (rupees). The only place paise become rupees on load. */
function toForm(f: Omit<Fare, 'cityId' | 'serviceType' | 'version' | 'freeWaitSeconds' | 'maxWaitingPaise'> & Partial<Fare>): FareForm {
  const out = {} as FareForm;
  for (const { key } of MONEY_FIELDS) out[key] = paiseToRupeesInput(f[key] ?? DEFAULT_FARE_PAISE[key]);
  out.freeWaitSeconds = String(f.freeWaitSeconds ?? DEFAULT_FREE_WAIT_SECONDS);
  for (const { key } of MULT_FIELDS) out[key] = String(f[key]);
  return out;
}

const emptyFare: FareForm = toForm({ ...DEFAULT_FARE_PAISE, nightMultiplier: 1.2, surgeMultiplier: 1, freeWaitSeconds: DEFAULT_FREE_WAIT_SECONDS });

const FIELD_HINTS: Partial<Record<FareKey, string>> = {
  nightMultiplier: "Used during the city's night hours (Cities → Pricing times). 1 = no night fare.",
  freeWaitSeconds: 'Grace period before waiting is charged. 0 to 900 seconds.',
  surgeMultiplier: 'Fixed extra for this service on top of live surge. Keep 1 normally.',
};

/** Only the money fields are validated; the multipliers behave exactly as before. */
const freeWaitValid = (v: string) => /^\d+$/.test(v.trim()) && Number(v) <= MAX_FREE_WAIT_SECONDS;
const moneyValid = (k: MoneyKey, v: string) =>
  isValidRupees(v) && (k !== 'maxWaitingPaise' || rupeesToPaise(v) <= MAX_WAITING_PAISE_LIMIT);
const fareValid = (f: FareForm) =>
  MONEY_FIELDS.every(({ key }) => moneyValid(key, f[key])) && freeWaitValid(f.freeWaitSeconds);

/** Form (rupees) -> API payload (integer paise). The only place rupees become paise on save. */
function toPayload(f: FareForm): Record<FareKey, number> {
  const out = {} as Record<FareKey, number>;
  for (const { key } of MONEY_FIELDS) out[key] = rupeesToPaise(f[key]);
  for (const { key } of MULT_FIELDS) out[key] = Number(f[key]);
  out.freeWaitSeconds = Number(f.freeWaitSeconds);
  return out;
}

const SAMPLE_KM = 5;
const SAMPLE_MIN = 12;
/** Quick sanity figure: max(minimum, base + km*perKm + min*perMin) + platform fee. Before night / surge. */
function sampleFarePaise(f: FareForm): number | null {
  if (!fareValid(f)) return null;
  const p = toPayload(f);
  return Math.max(p.minimumFarePaise, p.baseFarePaise + SAMPLE_KM * p.perKmPaise + SAMPLE_MIN * p.perMinutePaise) + p.platformFeePaise;
}
/** A 5 km ride above this is almost certainly a rupees-vs-paise typo (₹1000). */
const SAMPLE_WARN_PAISE = 100_000;

const rupees = (paise: number) => formatInr(paise, { exact: paise % 100 !== 0 });

export function ServicesFaresPage() {
  const servicesQ = useAdminQuery<{ items: Service[] }>('/admin/services');
  const citiesQ = useAdminQuery<{ items: City[] }>('/admin/cities');
  const [cityId, setCityId] = useState('');
  const [togglingType, setTogglingType] = useState<string | null>(null);
  const effectiveCity = cityId || citiesQ.data?.items[0]?.id || '';
  const faresQ = useAdminQuery<{ items: Fare[] }>(
    effectiveCity ? `/admin/fares?cityId=${effectiveCity}` : null,
    { resetOnPathChange: true }, // never show (or save) another city's fares in this form
  );
  const [serviceType, setServiceType] = useState('bike');
  const [fare, setFare] = useState<FareForm>(emptyFare);
  const [preview, setPreview] = useState<{ total: string; waiting: string | null } | null>(null);
  const [simWaitMin, setSimWaitMin] = useState('0');
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    const existing = faresQ.data?.items.find((f) => f.serviceType === serviceType);
    if (existing) {
      setFare(toForm(existing));
    } else {
      setFare(emptyFare);
    }
  }, [faresQ.data, serviceType]);

  // The form belongs to the city whose fares are loaded. While another city is loading it is empty and Save is off.
  const switching =
    faresQ.loading || !faresQ.data || faresQ.data.items.some((f) => f.cityId !== effectiveCity);

  const missingRules = switching
    ? []
    : (servicesQ.data?.items ?? []).filter(
        (s) => s.enabled && !faresQ.data?.items.some((f) => f.serviceType === s.type),
      );

  async function toggleService(type: string, enabled: boolean) {
    await adminFetch(`/admin/services/${type}`, {
      method: 'PATCH',
      body: JSON.stringify({ enabled }),
    });
    servicesQ.reload();
  }

  /** Disables a service's switch while its PATCH is in flight. */
  async function runToggle(type: string, enabled: boolean) {
    setTogglingType(type);
    try {
      await toggleService(type, enabled);
    } finally {
      setTogglingType(null);
    }
  }

  const saved = faresQ.data?.items.find((f) => f.serviceType === serviceType);
  const baseline: FareForm = saved ? toForm(saved) : emptyFare;
  const canSave = Boolean(effectiveCity) && !switching && fareValid(fare);
  const sample = sampleFarePaise(fare);
  const savedSample = sampleFarePaise(baseline);
  const serviceName = servicesQ.data?.items.find((x) => x.type === serviceType)?.name ?? serviceType;
  const cityName = citiesQ.data?.items.find((c) => c.id === effectiveCity)?.name ?? 'the selected city';

  /** Every field that differs from what is saved, shown in rupees only. */
  function changeSummary(): string {
    const lines = (Object.keys(fare) as FareKey[])
      .filter((k) =>
        isMoneyKey(k) ? rupeesToPaise(fare[k]) !== rupeesToPaise(baseline[k]) : Number(fare[k]) !== Number(baseline[k]),
      )
      .map((k) => {
        const show = (v: string) =>
          isMoneyKey(k) ? rupees(rupeesToPaise(v)) : k === 'freeWaitSeconds' ? `${Number(v)} s` : `${Number(v)}×`;
        return `${LABEL[k]}: ${saved ? `${show(baseline[k])} → ` : ''}${show(fare[k])}`;
      });
    return lines.length ? lines.join('\n') : 'No amounts changed.';
  }

  async function saveFare() {
    if (!canSave) return;
    setErr(null);
    try {
      await adminFetch('/admin/fares', {
        method: 'PUT',
        body: JSON.stringify({
          cityId: effectiveCity,
          serviceType,
          ...toPayload(fare),
          ...(saved ? { expectedVersion: saved.version } : {}),
        }),
      });
      setMsg('Fare rule saved');
      faresQ.reload();
    } catch (ex) {
      if (ex instanceof AdminApiError && ex.status === 409) {
        setErr('Someone else changed this fare while you were editing. The latest values were reloaded: check them and save again.');
        faresQ.reload();
      } else {
        setErr(ex instanceof Error ? ex.message : 'Save failed');
      }
    } finally {
      setConfirmOpen(false);
    }
  }

  async function runPreview(e: FormEvent) {
    e.preventDefault();
    if (!effectiveCity) return;
    const simMin = Number(simWaitMin);
    if (!Number.isFinite(simMin) || simMin < 0 || simMin > 240) {
      setErr('Simulated wait must be between 0 and 240 minutes');
      return;
    }
    const freeSec = freeWaitValid(fare.freeWaitSeconds) ? Number(fare.freeWaitSeconds) : 0;
    const billableSec = Math.max(0, Math.round(simMin * 60) - freeSec);
    try {
      const data = await adminFetch<{ breakdown: { totalPaise: number; waitingPaise?: number } }>('/admin/fares/preview', {
        method: 'POST',
        body: JSON.stringify({
          cityId: effectiveCity,
          serviceType,
          distanceM: 8400,
          durationSec: 1200,
          waitingSec: billableSec,
          isNight: false,
          applySurge: true,
        }),
      });
      const w = data.breakdown.waitingPaise;
      setPreview({
        total: `Preview total: ${formatInr(data.breakdown.totalPaise, { exact: true })}`,
        waiting: typeof w === 'number' ? `Waiting charge: ${formatInr(w, { exact: true })}` : null,
      });
    } catch (ex) {
      setErr(ex instanceof Error ? ex.message : 'Preview failed');
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-[var(--prila-ink)]">Services & fares</h1>
        <p className="mt-1 max-w-2xl text-sm text-slate-500">All fare amounts are in Rupees (₹). Confirm before saving fare rules.</p>
      </div>
      <MsgToast msg={msg} />
      {err ? <div className="alert alert-danger">{err}</div> : null}
      {missingRules.length ? (
        <div className="alert alert-warn" role="status">
          No fare rule yet for {missingRules.map((s) => s.name ?? s.type).join(', ')} in{' '}
          {citiesQ.data?.items.find((c) => c.id === effectiveCity)?.name ?? 'this city'}. Customers there can't book
          {missingRules.length > 1 ? ' these services' : ' it'} until you save one.
        </div>
      ) : null}

      <section className="surface p-4">
        <h2 className="text-[15px] font-semibold text-[var(--prila-ink)]">Services</h2>
        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          {(servicesQ.data?.items ?? []).map((s) => {
            const saving = togglingType === s.type;
            return (
              <div
                key={s.type}
                className={`flex items-center justify-between gap-3 rounded-xl border px-3 py-2 text-sm transition-colors ${
                  s.enabled ? 'border-slate-200' : 'border-slate-100 bg-slate-50/60 text-slate-400'
                }`}
              >
                <span className="flex flex-col items-start gap-0.5">
                  <span className="font-medium">{s.name}</span>
                  <span className="rounded bg-slate-100 px-1.5 text-[11px] leading-4 text-slate-500">{s.type}</span>
                </span>
                <span className="flex items-center gap-2">
                  <span className={`text-xs font-medium ${s.enabled ? 'text-emerald-600' : 'text-slate-400'}`}>
                    {s.enabled ? 'On' : 'Off'}
                  </span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={s.enabled}
                    aria-label={`${s.name ?? s.type} service`}
                    disabled={saving}
                    onClick={() => void runToggle(s.type, !s.enabled)}
                    className={`relative h-[22px] w-10 shrink-0 rounded-full transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 ${
                      s.enabled ? 'bg-emerald-500' : 'bg-slate-300'
                    }`}
                  >
                    <span
                      className={`absolute left-0.5 top-0.5 h-[18px] w-[18px] rounded-full bg-[#ffffff] shadow-sm transition-transform duration-200 ease-[cubic-bezier(0.23,1,0.32,1)] ${
                        s.enabled ? 'translate-x-[18px]' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </span>
              </div>
            );
          })}
        </div>
      </section>

      <section className="surface p-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
          <label className="text-sm">
            City
            <select
              className="field ml-2 max-w-full"
              value={effectiveCity}
              onChange={(e) => {
                setFare(emptyFare); // clear at once: the old city's numbers must not sit in the form
                setMsg(null);
                setErr(null);
                setCityId(e.target.value);
              }}
            >
              {(citiesQ.data?.items ?? []).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <label className="text-sm">
            Service
            <select
              className="field ml-2 max-w-full"
              value={serviceType}
              onChange={(e) => setServiceType(e.target.value)}
            >
              {['bike', 'auto', 'parcel', 'logistics'].map((t) => (
                <option key={t} value={t}>
                  {servicesQ.data?.items.find((x) => x.type === t)?.name ?? t}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {MONEY_FIELDS.map(({ key, label }) => {
            const bad = !moneyValid(key, fare[key]);
            return (
              <label key={key} className="text-xs font-medium text-slate-500">
                {label}
                <span className="relative mt-1 block">
                  <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-sm text-slate-400" aria-hidden="true">
                    ₹
                  </span>
                  <input
                    type="number"
                    inputMode="decimal"
                    step="0.5"
                    min="0"
                    className={`field w-full pl-7 ${bad ? 'border-rose-400' : ''}`}
                    value={fare[key]}
                    onChange={(e) => setFare({ ...fare, [key]: e.target.value })}
                  />
                </span>
                {bad ? (
                  <span className="mt-1 block font-normal text-rose-600">
                    {key === 'maxWaitingPaise' ? 'Enter 0 to 500 ₹ (up to 2 decimals)' : 'Enter an amount in ₹ (up to 2 decimals)'}
                  </span>
                ) : null}
                {key === 'maxWaitingPaise' && !bad ? (
                  <span className="mt-1 block font-normal text-slate-400">Cap on the total waiting charge per ride. 0 to 500 ₹.</span>
                ) : null}
              </label>
            );
          })}
          {INT_FIELDS.map(({ key, label }) => {
            const bad = !freeWaitValid(fare[key]);
            return (
              <label key={key} className="text-xs font-medium text-slate-500">
                {label}
                <input
                  type="number"
                  inputMode="numeric"
                  step="1"
                  min="0"
                  max={MAX_FREE_WAIT_SECONDS}
                  className={`field mt-1 w-full ${bad ? 'border-rose-400' : ''}`}
                  value={fare[key]}
                  onChange={(e) => setFare({ ...fare, [key]: e.target.value })}
                />
                {bad ? (
                  <span className="mt-1 block font-normal text-rose-600">Enter whole seconds, 0 to {MAX_FREE_WAIT_SECONDS}</span>
                ) : FIELD_HINTS[key] ? (
                  <span className="mt-1 block font-normal text-slate-400">{FIELD_HINTS[key]}</span>
                ) : null}
              </label>
            );
          })}
          {MULT_FIELDS.map(({ key, label }) => (
            <label key={key} className="text-xs font-medium text-slate-500">
              {label}
              <input
                type="number"
                step="any"
                className="field mt-1 w-full"
                value={fare[key]}
                onChange={(e) => setFare({ ...fare, [key]: e.target.value })}
              />
              {FIELD_HINTS[key] ? <span className="mt-1 block font-normal text-slate-400">{FIELD_HINTS[key]}</span> : null}
            </label>
          ))}
        </div>

        <p
          className={`mt-4 rounded-lg px-3 py-2 text-sm ${
            sample !== null && sample > SAMPLE_WARN_PAISE ? 'bg-amber-50 text-amber-800' : 'bg-slate-50 text-slate-600'
          }`}
          aria-live="polite"
        >
          <span className="font-medium">Sample Fare Estimate</span>{' '}
          {sample === null ? (
            '— fill in every amount to see it.'
          ) : (
            <>
              — Sample {SAMPLE_KM} km, {SAMPLE_MIN} min ride: <span className="font-semibold">~{rupees(sample)}</span>
              {saved && savedSample !== null && savedSample !== sample ? (
                <span className="text-slate-400"> (saved rule: ~{rupees(savedSample)})</span>
              ) : null}
              <span className="text-slate-400"> · before night / surge</span>
              {sample > SAMPLE_WARN_PAISE ? (
                <span className="block text-xs">
                  That is unusually high for {SAMPLE_KM} km. Check the amounts are in rupees (₹20, not ₹2000).
                </span>
              ) : null}
            </>
          )}
        </p>

        <div className="mt-4 flex flex-wrap gap-2">
          <button
            type="button"
            className="btn btn-primary"
            disabled={!canSave}
            onClick={() => setConfirmOpen(true)}
          >
            Save fare rule
          </button>
          <label className="flex items-center gap-2 text-xs font-medium text-slate-500">
            Simulated Wait (minutes)
            <input
              type="number"
              inputMode="decimal"
              min="0"
              max="240"
              step="1"
              className="field w-24"
              value={simWaitMin}
              onChange={(e) => setSimWaitMin(e.target.value)}
            />
          </label>
          <button type="button" className="btn btn-secondary" onClick={(e) => void runPreview(e)}>
            Preview (8.4 km / 20 min)
          </button>
        </div>
        <p className="mt-2 text-xs text-slate-400">
          The free wait time is subtracted from the simulated wait before charging, and the max waiting charge caps the result.
        </p>
        {preview ? (
          <div className="mt-3 space-y-0.5 text-sm font-medium text-slate-700">
            <p>{preview.total}</p>
            {preview.waiting ? <p className="font-normal text-slate-500">{preview.waiting}</p> : null}
          </div>
        ) : null}
      </section>

      <ConfirmDialog
        open={confirmOpen}
        title="Confirm fare change"
        body={`Update ${serviceName} fares for ${cityName}?\n\n${changeSummary()}${
          sample !== null ? `\n\nSample ${SAMPLE_KM} km, ${SAMPLE_MIN} min ride: ~${rupees(sample)}` : ''
        }`}
        confirmLabel="Save fares"
        onCancel={() => setConfirmOpen(false)}
        onConfirm={() => void saveFare()}
      />
    </div>
  );
}
