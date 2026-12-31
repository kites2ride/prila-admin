import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Check, ChevronDown, Maximize2, Minimize2, Pencil, Plus } from 'lucide-react';
import { CenterPicker } from '../components/CenterPicker';
import { PlaceSearchInput } from '../components/PlaceSearchInput';
import { ShapeMap, type ShapeMode } from '../components/ShapeMap';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { MsgToast } from '../components/Toaster';
import { AdminApiError, adminFetch } from '../lib/adminFetch';
import { geocodeTown } from '../lib/placeSearch';
import { areaKm2, circlePolygon, slugify, toGeoJson, validateZone, type LatLng } from '../lib/polygon';
import { getServiceAreaTab, redirectLegacyRoute, setServiceAreaTab, type ServiceAreaTab } from '../lib/pathRouter';
import { useAdminQuery } from '../lib/useAdminQuery';
import { CityPricingCard, type CityPricing } from './CityPricingCard';
import { SettingsConfigPage } from './SettingsConfigPage';
import { ZonesPage } from './ZonesPage';

export type ServiceKey = 'bike' | 'auto' | 'parcel' | 'logistics';
export const SERVICE_LABEL: Record<ServiceKey, string> = { bike: 'Bike', auto: 'Auto', parcel: 'Parcel', logistics: 'Logistics' };
const SERVICE_KEYS = Object.keys(SERVICE_LABEL) as ServiceKey[];

export type City = {
  id: string;
  name: string;
  slug: string;
  enabled: boolean;
  timezone?: string;
  center: { lng: number; lat: number };
  services: string[];
  shakthiEnabled?: boolean;
  /** Enabled service zones in this city (server-computed). */
  activeZoneCount?: number;
  pricing: CityPricing;
  version?: number;
};

const TABS: Array<{ id: ServiceAreaTab; label: string }> = [
  { id: 'map', label: 'Map & Zones' },
  { id: 'city', label: 'City & Pricing' },
  { id: 'rules', label: 'Global Rules' },
];

const LAST_CITY_KEY = 'prila_service_area_city';

/** Green: live with an active zone. Amber: live but no active zone. Grey: disabled. */
function cityState(c: Pick<City, 'enabled' | 'activeZoneCount'>) {
  if (!c.enabled) return { cls: 'bg-slate-400', label: 'Disabled' };
  if ((c.activeZoneCount ?? 0) < 1) return { cls: 'bg-amber-500', label: 'No active zones' };
  return { cls: 'bg-emerald-500', label: 'Enabled' };
}

function Dot({ city }: { city: Pick<City, 'enabled' | 'activeZoneCount'> }) {
  const st = cityState(city);
  return <span className={`inline-block h-2 w-2 shrink-0 rounded-full ${st.cls}`} role="img" aria-label={st.label} title={st.label} />;
}

/** Four flat pills instead of a comma-separated text box. */
export function ServicePills({ value, onChange, disabled }: { value: string[]; onChange: (v: ServiceKey[]) => void; disabled?: boolean }) {
  return (
    <div className="flex flex-wrap gap-2" role="group" aria-label="Services offered">
      {SERVICE_KEYS.map((s) => {
        const on = value.includes(s);
        return (
          <button
            key={s}
            type="button"
            aria-pressed={on}
            disabled={disabled}
            onClick={() => onChange(on ? (value.filter((x) => x !== s) as ServiceKey[]) : ([...value, s] as ServiceKey[]))}
            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm ${
              on ? 'border-[var(--prila-purple)] bg-violet-50 font-semibold text-[var(--prila-purple)]' : 'border-[var(--prila-border)] text-slate-600'
            }`}
          >
            {on ? <Check size={14} aria-hidden="true" /> : null}
            {SERVICE_LABEL[s]}
          </button>
        );
      })}
    </div>
  );
}

function CityPicker({ cities, value, onChange }: { cities: City[]; value: string; onChange: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const cur = cities.find((c) => c.id === value);

  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);

  return (
    <div ref={box} className="relative min-w-0 max-w-full">
      <button
        type="button"
        className="field flex min-w-[200px] max-w-full items-center justify-between gap-2 text-left"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <span className="flex items-center gap-2">
          {cur ? <Dot city={cur} /> : null}
          <span className="font-medium">{cur?.name ?? 'No city yet'}</span>
        </span>
        <ChevronDown size={16} aria-hidden="true" />
      </button>
      {open && cities.length ? (
        <ul className="absolute z-30 mt-1 max-h-72 w-full min-w-[220px] overflow-auto rounded-xl border border-[var(--prila-border)] bg-[var(--prila-surface)] py-1 shadow-lg" role="listbox">
          {cities.map((c) => (
            <li key={c.id}>
              <button
                type="button"
                role="option"
                aria-selected={c.id === value}
                className={`flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-slate-50 ${c.id === value ? 'font-semibold' : ''}`}
                onClick={() => {
                  onChange(c.id);
                  setOpen(false);
                }}
              >
                <Dot city={c} />
                {c.name}
                {cityState(c).label !== 'Enabled' ? <span className="ml-auto text-xs text-slate-400">{cityState(c).label.toLowerCase()}</span> : null}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/* ───────────────────────── + Add city ───────────────────────── */

const STARTER_RADII = [2, 5, 10];

function AddCityModal({ onClose, onCreated }: { onClose: () => void; onCreated: (cityId: string, note?: string) => void }) {
  const [name, setName] = useState('');
  const [center, setCenter] = useState<LatLng | null>(null);
  const [foundAddress, setFoundAddress] = useState<string | null>(null);
  const [finding, setFinding] = useState(false);
  const [findErr, setFindErr] = useState<string | null>(null);
  const picked = useRef<string | null>(null); // name set by choosing a suggestion: no need to geocode it again
  const [services, setServices] = useState<string[]>([...SERVICE_KEYS]);
  const [slugText, setSlugText] = useState('');
  const [editSlug, setEditSlug] = useState(false);
  const [starter, setStarter] = useState(true);
  const [radius, setRadius] = useState(5);
  const [shape, setShape] = useState<LatLng[]>([]);
  const [custom, setCustom] = useState(false); // the shape was edited / drawn by hand: never overwrite it with the circle
  const [mode, setMode] = useState<ShapeMode>('preview');
  const [resetKey, setResetKey] = useState(0);
  const [big, setBig] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const slug = editSlug ? slugText : slugify(name);

  function setCircle(c: LatLng, r: number) {
    setShape(circlePolygon(c, r));
    setCustom(false);
    setMode('preview');
    setResetKey((k) => k + 1);
  }

  /** A town was found (suggestion pick or server geocode): pin it, pan to it and draw the starter zone. */
  function place(c: LatLng, address: string | null) {
    setCenter(c);
    setFoundAddress(address);
    setFindErr(null);
    setCircle(c, radius);
  }

  // Typing a town name finds it on the server after a short pause: pin + starter zone appear with no map clicking.
  useEffect(() => {
    const q = name.trim();
    if (picked.current === q) return; // came from a suggestion
    if (q.length < 3) {
      setFinding(false);
      setFindErr(null);
      return;
    }
    const ac = new AbortController();
    const t = window.setTimeout(() => {
      setFinding(true);
      geocodeTown(`${q}, India`, ac.signal)
        .then((r) => {
          if (ac.signal.aborted) return;
          if (r) place({ lat: +r.lat.toFixed(6), lng: +r.lng.toFixed(6) }, r.formattedAddress);
          else {
            setCenter(null);
            setFoundAddress(null);
            setShape([]);
            setResetKey((k) => k + 1);
            setFindErr(`Couldn't find "${q}" on the map. Pick a suggestion, or click the map to place it.`);
          }
        })
        .catch((e: unknown) => {
          if (!ac.signal.aborted) setFindErr(e instanceof Error ? e.message : 'Could not look that town up');
        })
        .finally(() => {
          if (!ac.signal.aborted) setFinding(false);
        });
    }, 600);
    return () => {
      window.clearTimeout(t);
      ac.abort();
    };
    // radius is read when the town is placed; changing it must not re-run the search
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [name]);

  const area = areaKm2(shape);
  const shapeError = starter && shape.length > 0 && mode !== 'draw' ? validateZone(shape) : null;
  const starterOk = !starter || (shape.length === 0 && mode !== 'draw') || validateZone(shape) === null;
  const ready = name.trim().length >= 2 && services.length > 0 && /^[a-z0-9-]+$/.test(slug) && starterOk && !busy;

  async function create(e: FormEvent) {
    e.preventDefault();
    if (!ready) return;
    setBusy(true);
    setErr(null);
    try {
      // No centre yet (typed fast and submitted): the server finds the town itself and answers with the centre.
      const made = await adminFetch<{ id: string; slug: string; center: LatLng }>('/admin/cities', {
        method: 'POST',
        body: JSON.stringify({ name: name.trim(), slug, enabled: true, services, ...(center ? { center } : {}) }),
      });
      let note: string | undefined;
      if (starter) {
        try {
          await adminFetch('/admin/zones', {
            method: 'POST',
            body: JSON.stringify({
              cityId: made.id,
              name: `${name.trim()} core`,
              type: 'service',
              enabled: true,
              services: [],
              district: '',
              // the operator's exact shape when there is one (never replaced by the plain circle)
              coordinates: toGeoJson(shape.length >= 3 ? shape : circlePolygon(made.center, radius)),
            }),
          });
        } catch (ex) {
          note = `${name.trim()} was added, but the starter zone failed: ${ex instanceof Error ? ex.message : 'error'}. Draw one on Map & Zones.`;
        }
      }
      onCreated(made.id, note);
    } catch (ex) {
      setErr(ex instanceof Error ? ex.message : 'Could not add the city');
      setBusy(false);
    }
  }

  return (
    <div
      className="prila-fade fixed inset-0 z-50 flex items-start justify-center overflow-auto overscroll-contain bg-black/50 p-2 sm:p-4"
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
    >
      <form
        onSubmit={create}
        role="dialog"
        aria-modal="true"
        aria-label="Add city"
        className={`prila-pop my-8 w-full space-y-4 rounded-xl border border-[var(--prila-border)] bg-white p-6 shadow-[var(--prila-shadow-pop)] ${big ? 'max-w-3xl' : 'max-w-lg'}`}
      >
        <h2 className="text-lg font-semibold text-[var(--prila-ink)]">Add city</h2>

        <div>
          <PlaceSearchInput
            autoFocus
            required
            label="City / Town name"
            placeholder="e.g. Nekkonda"
            value={name}
            onValueChange={setName}
            onPick={(p) => {
              const short = p.name.includes(',') ? p.name.split(',')[0]!.trim() : p.name;
              picked.current = short;
              setName(short);
              place({ lat: +p.lat.toFixed(6), lng: +p.lng.toFixed(6) }, null);
            }}
          />
          <p className="mt-1 text-xs text-slate-500" aria-live="polite">
            {finding
              ? 'Finding the town…'
              : foundAddress
                ? `Pinned: ${foundAddress}`
                : center
                  ? 'Pinned on the map.'
                  : 'Type the town and it is pinned for you. No map click needed.'}
          </p>
          {findErr ? <p className="mt-1 text-xs text-amber-700">{findErr}</p> : null}
        </div>

        <p className="-mt-2 text-xs text-slate-500">
          {editSlug ? (
            <label className="block">
              Short ID
              <input
                className="field mt-1 w-full font-mono text-xs"
                value={slugText}
                pattern="[a-z0-9\-]+"
                onChange={(e) => setSlugText(e.target.value.toLowerCase())}
              />
              <span className="block pt-1">Used in push topic names. Lowercase letters, numbers and hyphens.</span>
            </label>
          ) : (
            <>
              ID: <code className="font-mono">{slug || '…'}</code>{' '}
              <button
                type="button"
                className="link font-medium"
                onClick={() => {
                  setSlugText(slug);
                  setEditSlug(true);
                }}
              >
                Edit
              </button>
            </>
          )}
        </p>

        <div>
          <div className="mb-1 flex items-center justify-between">
            <span className="text-xs font-medium text-slate-600">
              {mode === 'draw' ? 'Click the map to mark the boundary' : mode === 'edit' ? 'Drag the corners to reshape' : 'Preview'}
            </span>
            <button type="button" className="link inline-flex items-center gap-1 text-xs font-medium" onClick={() => setBig((b) => !b)}>
              {big ? <Minimize2 size={12} aria-hidden="true" /> : <Maximize2 size={12} aria-hidden="true" />}
              {big ? 'Smaller map' : 'Bigger map'}
            </button>
          </div>
          <ShapeMap
            center={center}
            points={starter ? shape : []}
            resetKey={resetKey}
            mode={starter ? mode : 'preview'}
            heightClass={big ? 'h-[460px]' : 'h-56'}
            onPoints={(p) => {
              setShape(p);
              setCustom(true);
            }}
            onCenterClick={(c) => {
              // clicking the map while previewing moves the pin; an edited shape stays as the operator drew it
              setCenter(c);
              setFoundAddress(null);
              setFindErr(null);
              if (!custom) setCircle(c, radius);
            }}
          />
        </div>

        <div>
          <div className="mb-1 text-xs font-medium text-slate-600">Services offered</div>
          <ServicePills value={services} onChange={setServices} />
        </div>

        <div className="space-y-3 rounded-xl border border-[var(--prila-border)] p-3">
          <label className="flex items-center gap-2 text-sm font-medium">
            <input
              type="checkbox"
              checked={starter}
              onChange={(e) => {
                setStarter(e.target.checked);
                if (!e.target.checked) setMode('preview');
              }}
            />
            Auto-create starter service zone
          </label>
          {starter ? (
            <>
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <span className="text-slate-500">Radius</span>
                <div className="flex gap-2" role="radiogroup" aria-label="Starter zone radius">
                  {STARTER_RADII.map((r) => (
                    <button
                      key={r}
                      type="button"
                      role="radio"
                      aria-checked={radius === r && !custom}
                      onClick={() => {
                        setRadius(r);
                        if (center) setCircle(center, r);
                      }}
                      className={`rounded-lg border px-3 py-1 ${radius === r && !custom ? 'border-[var(--prila-purple)] bg-violet-50 font-semibold text-[var(--prila-purple)]' : 'border-[var(--prila-border)]'}`}
                    >
                      {r} km
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  className={`btn btn-secondary btn-sm inline-flex items-center gap-1 ${mode !== 'preview' ? 'ring-2 ring-[var(--prila-purple)]' : ''}`}
                  disabled={!center && shape.length === 0}
                  onClick={() => {
                    setMode('edit');
                    setBig(true);
                  }}
                >
                  <Pencil size={14} aria-hidden="true" /> Edit zone
                </button>
              </div>

              {mode !== 'preview' ? (
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  {mode === 'draw' ? (
                    <>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        disabled={shape.length === 0}
                        onClick={() => {
                          setShape(shape.slice(0, -1));
                          setResetKey((k) => k + 1);
                        }}
                      >
                        Undo last point
                      </button>
                      <button type="button" className="btn btn-secondary btn-sm" disabled={shape.length < 3} onClick={() => setMode('edit')}>
                        Close shape
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => {
                        setShape([]);
                        setCustom(true);
                        setMode('draw');
                        setResetKey((k) => k + 1);
                      }}
                    >
                      Redraw manually
                    </button>
                  )}
                  <button type="button" className="btn btn-secondary btn-sm" disabled={!center} onClick={() => center && setCircle(center, radius)}>
                    Reset to radius
                  </button>
                  {mode === 'edit' ? (
                    <button type="button" className="btn btn-primary btn-sm" onClick={() => setMode('preview')}>
                      Done
                    </button>
                  ) : null}
                </div>
              ) : null}

              <p className="text-xs text-slate-500">
                {shape.length >= 3
                  ? `${custom ? 'Custom shape' : `${radius} km circle`} · ${shape.length} points · ${area.toFixed(1)} km²`
                  : mode === 'draw'
                    ? `${shape.length} point${shape.length === 1 ? '' : 's'} so far. Add at least 3.`
                    : 'The starter zone appears once the town is pinned.'}
                {mode === 'edit' ? ' Drag a corner, drag a mid-point to add one, right-click a corner to remove it.' : ''}
              </p>
              {shapeError ? <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">{shapeError}</p> : null}
            </>
          ) : (
            <p className="text-xs text-slate-500">Without a zone the city is not usable yet. Draw one on Map & Zones.</p>
          )}
        </div>

        {err ? <p className="alert alert-danger">{err}</p> : null}
        <div className="flex justify-end gap-2">
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={!ready}>
            {busy ? 'Adding…' : 'Add city'}
          </button>
        </div>
      </form>
    </div>
  );
}

/* ───────────────────────── City & Pricing tab ───────────────────────── */

function CityEditor({ city, onSaved, onMsg, onDeleted }: { city: City; onSaved: () => void; onMsg: (m: string) => void; onDeleted: () => void }) {
  const [confirmDel, setConfirmDel] = useState(false);
  const [delErr, setDelErr] = useState<string | null>(null);
  const [blocked, setBlocked] = useState(false); // 409: has rides or pilots
  const [name, setName] = useState(city.name);
  const [enabled, setEnabled] = useState(city.enabled);
  const [shakthi, setShakthi] = useState(city.shakthiEnabled === true);
  const [services, setServices] = useState<string[]>(city.services);
  const [center, setCenter] = useState(city.center);
  const [slug, setSlug] = useState(city.slug);
  const [editSlug, setEditSlug] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const dirty =
    name.trim() !== city.name ||
    enabled !== city.enabled ||
    shakthi !== (city.shakthiEnabled === true) ||
    slug !== city.slug ||
    services.slice().sort().join() !== city.services.slice().sort().join() ||
    center.lat !== city.center.lat ||
    center.lng !== city.center.lng;

  async function save() {
    setBusy(true);
    setErr(null);
    try {
      await adminFetch(`/admin/cities/${city.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: name.trim(),
          slug,
          enabled,
          timezone: city.timezone ?? 'Asia/Kolkata',
          center,
          services,
          shakthiEnabled: shakthi,
          ...(city.version != null ? { expectedVersion: city.version } : {}),
        }),
      });
      onMsg(`${name.trim()} saved`);
      onSaved();
    } catch (ex) {
      setErr(ex instanceof Error ? ex.message : 'Could not save');
    } finally {
      setBusy(false);
    }
  }

  async function deleteCity() {
    setConfirmDel(false);
    setBusy(true);
    setDelErr(null);
    setBlocked(false);
    try {
      await adminFetch(`/admin/cities/${city.id}`, { method: 'DELETE' });
      onMsg(`${city.name} deleted`);
      onDeleted();
    } catch (ex) {
      setBlocked(ex instanceof AdminApiError && ex.status === 409);
      setDelErr(ex instanceof Error ? ex.message : 'Could not delete the city');
    } finally {
      setBusy(false);
    }
  }

  async function disableInstead() {
    setBusy(true);
    try {
      await adminFetch(`/admin/cities/${city.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: city.name, slug: city.slug, enabled: false, timezone: city.timezone ?? 'Asia/Kolkata',
          center: city.center, services: city.services,
          ...(city.version != null ? { expectedVersion: city.version } : {}),
        }),
      });
      setDelErr(null);
      setBlocked(false);
      onMsg(`${city.name} disabled`);
      onSaved();
    } catch (ex) {
      setDelErr(ex instanceof Error ? ex.message : 'Could not disable the city');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <section className="surface space-y-4 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-[15px] font-semibold text-[var(--prila-ink)]">{city.name}</h2>
          <label className="flex items-center gap-2 text-sm font-medium">
            <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
            City is live
          </label>
        </div>
        {!enabled ? <p className="alert alert-warn">A disabled city stops rides, fares and push topics for this town.</p> : null}

        <label className="block text-xs font-medium text-slate-600">
          City name
          <input className="field mt-1 w-full font-normal" value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <p className="text-xs text-slate-500">
          {editSlug ? (
            <label className="block">
              Short ID
              <input className="field mt-1 w-full font-mono text-xs" value={slug} pattern="[a-z0-9\-]+" onChange={(e) => setSlug(e.target.value.toLowerCase())} />
              <span className="block pt-1 text-amber-700">Changing this also changes the city push topic names (city_{slug || '…'}_customer / _pilot).</span>
            </label>
          ) : (
            <>
              ID: <code className="font-mono">{city.slug}</code>{' '}
              <button type="button" className="link font-medium" onClick={() => setEditSlug(true)}>
                Edit
              </button>
            </>
          )}
        </p>

        <div>
          <div className="mb-1 text-xs font-medium text-slate-600">Services offered</div>
          <ServicePills value={services} onChange={setServices} />
        </div>

        <div className="rounded-xl border border-[var(--prila-border)] p-3">
          <label className="flex items-center justify-between gap-3 text-sm font-medium">
            <span>Prila Shakthi</span>
            <span className="flex items-center gap-2">
              <span className="text-xs text-slate-500">{shakthi ? 'ON' : 'OFF'}</span>
              <input type="checkbox" role="switch" aria-label="Prila Shakthi" checked={shakthi} onChange={(e) => setShakthi(e.target.checked)} />
            </span>
          </label>
          <p className="mt-1 text-xs text-slate-500">Enable after onboarding enough verified female pilots in this city</p>
        </div>

        <div>
          <PlaceSearchInput
            label="Move the centre: search a place"
            onPick={(p) => setCenter({ lat: +p.lat.toFixed(6), lng: +p.lng.toFixed(6) })}
            clearOnPick
          />
          <div className="mt-2">
            <CenterPicker value={center} onChange={setCenter} />
          </div>
        </div>

        {err ? <p className="alert alert-danger">{err}</p> : null}
        <button type="button" className="btn btn-primary" disabled={!dirty || busy || name.trim().length < 2 || services.length === 0} onClick={() => void save()}>
          {busy ? 'Saving…' : 'Save city'}
        </button>
      </section>

      <CityPricingCard key={city.id} city={city} onSaved={() => { onMsg(`Pricing times saved for ${city.name}`); onSaved(); }} />

      <section className="surface space-y-3 border-red-200 p-4" aria-label="Danger zone">
        <h2 className="text-[15px] font-semibold text-red-700">Danger zone</h2>
        <p className="text-sm text-slate-600">
          Delete {city.name} with its zones and fare, commission and surge settings. Only possible while it has no rides or pilots; otherwise disable it.
        </p>
        {delErr ? (
          <div className="alert alert-danger flex flex-wrap items-center justify-between gap-2">
            <span>{delErr}</span>
            {blocked && city.enabled ? (
              <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => void disableInstead()}>
                Disable city instead
              </button>
            ) : null}
          </div>
        ) : null}
        <button type="button" className="btn btn-danger" disabled={busy} onClick={() => setConfirmDel(true)}>
          Delete city
        </button>
      </section>

      <ConfirmDialog
        open={confirmDel}
        danger
        title={`Delete ${city.name}?`}
        body={'This removes the city, all its zones and its fare and commission rules for good.\nIt is recorded in the audit log and cannot be undone.'}
        confirmLabel="Delete city"
        onConfirm={() => deleteCity()}
        onCancel={() => setConfirmDel(false)}
      />
    </div>
  );
}

/* ───────────────────────── page ───────────────────────── */

export function ServiceAreasPage() {
  const citiesQ = useAdminQuery<{ items: City[] }>('/admin/cities');
  const [deletedIds, setDeletedIds] = useState<string[]>([]); // hide at once, before the reload lands
  const cities = (citiesQ.data?.items ?? []).filter((c) => !deletedIds.includes(c.id));
  const [pickedId, setPickedId] = useState(() => {
    try {
      return localStorage.getItem(LAST_CITY_KEY) ?? '';
    } catch {
      return '';
    }
  });
  const cityId = cities.some((c) => c.id === pickedId) ? pickedId : (cities[0]?.id ?? '');
  const city = cities.find((c) => c.id === cityId);
  const [tab, setTab] = useState<ServiceAreaTab>(getServiceAreaTab());
  const [adding, setAdding] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    redirectLegacyRoute();
    const onHash = () => setTab(getServiceAreaTab());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  /** Drop the city from the dropdown right away and move to the next one. */
  function afterCityDeleted(id: string) {
    const next = cities.find((c) => c.id !== id);
    pick(next?.id ?? '');
    setDeletedIds((d) => [...d, id]);
    citiesQ.reload();
  }

  function pick(id: string) {
    setPickedId(id);
    try {
      localStorage.setItem(LAST_CITY_KEY, id);
    } catch {
      /* private mode */
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="mr-2 w-full text-2xl sm:w-auto font-semibold text-[var(--prila-ink)]">Service areas</h1>
        <CityPicker cities={cities} value={cityId} onChange={pick} />
        <button type="button" className="btn btn-secondary" onClick={() => setAdding(true)}>
          <Plus size={16} aria-hidden="true" /> Add city
        </button>
      </div>

      <div className="flex gap-4 overflow-x-auto border-b border-[var(--prila-border)] sm:gap-6" role="tablist" aria-label="Service area sections">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setServiceAreaTab(t.id)}
            className={`-mb-px min-h-11 shrink-0 whitespace-nowrap border-b-2 px-1 pb-2 text-sm font-semibold sm:pointer-fine:min-h-0 ${
              tab === t.id ? 'border-[var(--prila-purple)] text-[var(--prila-purple)]' : 'border-transparent text-slate-600'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      <MsgToast msg={msg} />
      {citiesQ.error ? <div className="alert alert-danger">{citiesQ.error}</div> : null}

      {tab === 'rules' ? (
        <SettingsConfigPage
          title="Global rules"
          configKey="zones"
          description="Service-area enforcement and the messages customers and pilots see when outside it. These apply to every city."
          banner="Enforcement decides who can book and who can go online. With no enabled service zone, enforcement is skipped automatically."
        />
      ) : !city ? (
        <div className="surface p-6 text-sm text-slate-600">
          {citiesQ.loading ? 'Loading…' : 'No city yet. Use “Add city” to launch your first town.'}
        </div>
      ) : tab === 'city' ? (
        <CityEditor key={city.id} city={city} onSaved={() => citiesQ.reload()} onMsg={setMsg} onDeleted={() => afterCityDeleted(city.id)} />
      ) : (
        <ZonesPage cities={cities} cityId={city.id} onChanged={() => citiesQ.reload()} onCityDeleted={(n) => { setMsg(`${n} deleted`); afterCityDeleted(city.id); }} />
      )}

      {adding ? (
        <AddCityModal
          onClose={() => setAdding(false)}
          onCreated={(id, note) => {
            setAdding(false);
            pick(id);
            setMsg(note ?? 'City added. It is ready to take rides.');
            citiesQ.reload();
            setServiceAreaTab('map');
          }}
        />
      ) : null}
    </div>
  );
}
