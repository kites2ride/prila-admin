import { useState } from 'react';
import { adminFetch, AdminApiError } from '../lib/adminFetch';

export type RushBand = { start: string; end: string; multiplier: number };
export type CityPricing = { nightStart: string; nightEnd: string; rushHours: RushBand[]; maxMultiplier: number };

type CityLike = {
  id: string;
  name: string;
  slug: string;
  enabled: boolean;
  timezone?: string;
  center: { lng: number; lat: number };
  services: string[];
  version?: number;
  pricing: CityPricing;
};

const MAX = 1.5;
const MULTIPLIERS = [1.05, 1.1, 1.15, 1.2, 1.25, 1.3, 1.4, 1.5];

/**
 * Per-city price timing. Night multiplier itself is per service (Services & fares);
 * rush-hour bands carry their own multiplier; the cap limits everything combined.
 */
export function CityPricingCard({ city, onSaved }: { city: CityLike; onSaved: () => void }) {
  const [p, setP] = useState<CityPricing>(city.pricing);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  /** What this form was filled from. Its version goes out as `expectedVersion`, so a stale tab gets a 409. */
  const [base, setBase] = useState({ version: city.version, pricing: city.pricing });

  // The city was reloaded with a newer version. Take it over unless that would hide someone else's pricing change
  // under unsaved edits here: then the old version stays and saving reports the conflict.
  if (city.version != null && (base.version == null || city.version > base.version)) {
    const untouched = JSON.stringify(p) === JSON.stringify(base.pricing);
    if (untouched || JSON.stringify(city.pricing) === JSON.stringify(base.pricing)) {
      setBase({ version: city.version, pricing: city.pricing });
      if (untouched) setP(city.pricing);
    }
  }

  const nightOff = p.nightStart === p.nightEnd;

  const setBand = (i: number, patch: Partial<RushBand>) =>
    setP({ ...p, rushHours: p.rushHours.map((b, j) => (j === i ? { ...b, ...patch } : b)) });

  async function save() {
    setErr(null);
    setConflict(false);
    if (p.rushHours.some((b) => b.start === b.end)) {
      setErr('A rush-hour band needs different start and end times.');
      return;
    }
    setSaving(true);
    try {
      const saved = await adminFetch<{ version?: number }>(`/admin/cities/${city.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: city.name,
          slug: city.slug,
          enabled: city.enabled,
          timezone: city.timezone ?? 'Asia/Kolkata',
          center: city.center,
          services: city.services,
          pricing: p,
          ...(base.version != null ? { expectedVersion: base.version } : {}),
        }),
      });
      // The reload has not landed yet: a second save right now must not conflict with this one.
      setBase({ version: saved.version, pricing: p });
      onSaved();
    } catch (ex) {
      setConflict(ex instanceof AdminApiError && ex.code === 'VERSION_CONFLICT');
      setErr(ex instanceof Error ? ex.message : 'Could not save');
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="surface p-4" aria-labelledby="pricing-times">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="pricing-times" className="font-semibold">
          Pricing times · {city.name}
        </h2>
        <span className="text-xs text-slate-500">Times in {city.timezone ?? 'Asia/Kolkata'} (24-hour)</span>
      </div>
      <p className="mt-1 text-sm text-slate-600">
        Customers see the reason on the fare screen (“Night fare”, “Rush hour”, “High demand”, “Heavy traffic”). The price
        is locked once they book.
      </p>
      {err ? (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">
          <span>{err}</span>
          {conflict ? (
            <button type="button" className="btn btn-secondary" onClick={() => window.location.reload()}>
              Reload
            </button>
          ) : null}
        </div>
      ) : null}

      <div className="mt-4 grid gap-6 lg:grid-cols-3">
        <fieldset>
          <legend className="text-sm font-medium">Night hours</legend>
          <div className="mt-2 flex items-center gap-2">
            <input
              type="time"
              aria-label="Night starts"
              className="field"
              value={p.nightStart}
              onChange={(e) => setP({ ...p, nightStart: e.target.value })}
            />
            <span className="text-sm text-slate-500">to</span>
            <input
              type="time"
              aria-label="Night ends"
              className="field"
              value={p.nightEnd}
              onChange={(e) => setP({ ...p, nightEnd: e.target.value })}
            />
          </div>
          <p className="mt-2 text-xs text-slate-500">
            {nightOff
              ? 'Night fare is off (same start and end).'
              : 'Uses each service’s night multiplier from Services & fares. May cross midnight.'}
          </p>
        </fieldset>

        <fieldset>
          <legend className="text-sm font-medium">Rush hours</legend>
          <ul className="mt-2 space-y-2">
            {p.rushHours.map((b, i) => (
              <li key={i} className="flex flex-wrap items-center gap-2">
                <input
                  type="time"
                  aria-label={`Rush hour ${i + 1} starts`}
                  className="field"
                  value={b.start}
                  onChange={(e) => setBand(i, { start: e.target.value })}
                />
                <span className="text-sm text-slate-500">to</span>
                <input
                  type="time"
                  aria-label={`Rush hour ${i + 1} ends`}
                  className="field"
                  value={b.end}
                  onChange={(e) => setBand(i, { end: e.target.value })}
                />
                <select
                  aria-label={`Rush hour ${i + 1} multiplier`}
                  className="field"
                  value={b.multiplier}
                  onChange={(e) => setBand(i, { multiplier: Number(e.target.value) })}
                >
                  {MULTIPLIERS.map((m) => (
                    <option key={m} value={m}>
                      {m}×
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className="btn btn-danger-soft"
                  onClick={() => setP({ ...p, rushHours: p.rushHours.filter((_, j) => j !== i) })}
                >
                  Remove
                </button>
              </li>
            ))}
          </ul>
          {p.rushHours.length < 6 ? (
            <button
              type="button"
              className="btn btn-secondary mt-2"
              onClick={() =>
                setP({
                  ...p,
                  rushHours: [...p.rushHours, p.rushHours.length ? { start: '17:00', end: '20:00', multiplier: 1.1 } : { start: '08:00', end: '11:00', multiplier: 1.1 }],
                })
              }
            >
              + Add rush hour
            </button>
          ) : null}
          <p className="mt-2 text-xs text-slate-500">
            {p.rushHours.length ? 'All services. If bands overlap, the higher one is used.' : 'No rush-hour pricing.'}
          </p>
        </fieldset>

        <fieldset>
          <legend className="text-sm font-medium">Overall cap</legend>
          <select
            aria-label="Overall price cap"
            className="field mt-2"
            value={p.maxMultiplier}
            onChange={(e) => setP({ ...p, maxMultiplier: Number(e.target.value) })}
          >
            {[1, 1.1, 1.2, 1.25, 1.3, 1.4, MAX].map((m) => (
              <option key={m} value={m}>
                {m === 1 ? 'No extra charges (1×)' : `${m}× normal fare`}
              </option>
            ))}
          </select>
          <p className="mt-2 text-xs text-slate-500">
            Night × rush hour × high demand × traffic together never go above this. Max {MAX}×.
          </p>
        </fieldset>
      </div>

      <div className="mt-4">
        <button
          type="button"
          disabled={saving}
          className="btn btn-primary"
          onClick={() => void save()}
        >
          {saving ? 'Saving…' : 'Save pricing times'}
        </button>
      </div>
    </section>
  );
}
