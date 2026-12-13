import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { adminFetch, AdminApiError } from '../lib/adminFetch';
import { loadGoogleMaps, MAP_ID, mapsConfigured } from '../lib/googleMaps';
import { areaKm2, circlePolygon, fromGeoJson, toGeoJson, validateZone, type LatLng } from '../lib/polygon';
import { PlaceSearchInput } from '../components/PlaceSearchInput';
import { useAdminQuery } from '../lib/useAdminQuery';
import { MsgToast } from '../components/Toaster';

type ServiceType = 'bike' | 'auto' | 'parcel' | 'logistics';
const SERVICES: ServiceType[] = ['bike', 'auto', 'parcel', 'logistics'];

type City = { id: string; name: string; center: { lng: number; lat: number }; services: string[] };
type Zone = {
  id: string;
  cityId: string;
  name: string;
  enabled: boolean;
  type: 'service' | 'blocked';
  services: ServiceType[];
  district: string;
  version: number;
  areaKm2: number | null;
  coordinates: number[][][];
  /** Service zones of other cities that overlap this one. */
  overlaps?: Array<{ cityId: string; cityName: string; zoneId: string; zoneName: string }>;
};
type Enforcement = { enforce: boolean; serviceZonesExist: boolean; active: boolean };
type ZonesPayload = { items: Zone[]; enforcement: Enforcement };
type Demand = { items: Array<{ cell: string; kind: 'pickup' | 'drop'; count: number; lat: number; lng: number; reasons: string[] }> };
type TestResult = {
  enforced: boolean;
  allowedNow: boolean;
  allowedWhenEnforced: boolean;
  reason: string | null;
  message: string | null;
  cityName: string | null;
  zone: { name: string; district: string } | null;
  blockedBy: { name: string } | null;
};

type Form = { cityId: string; name: string; type: 'service' | 'blocked'; district: string; services: ServiceType[]; enabled: boolean };
const EMPTY_FORM: Form = { cityId: '', name: '', type: 'service', district: '', services: [], enabled: true };

const COLORS = {
  service: '#16A34A',
  blocked: '#DC2626',
  disabled: '#94A3B8',
  editing: '#7C3AED',
  demand: '#F97316',
};

function zoneColor(z: Pick<Zone, 'type' | 'enabled'>) {
  if (!z.enabled) return COLORS.disabled;
  return z.type === 'blocked' ? COLORS.blocked : COLORS.service;
}

const QUICK_RADII = [2, 5, 10];

/** The map + zones for ONE city. The city is chosen in the Service areas header; this never has its own picker. */
export function ZonesPage({
  cities,
  cityId,
  onChanged,
  onCityDeleted,
}: {
  cities: City[];
  cityId: string;
  onChanged?: () => void;
  onCityDeleted?: (cityName: string) => void;
}) {
  const activeCityId = cityId;
  const city = cities.find((c) => c.id === activeCityId);
  const zonesQ = useAdminQuery<ZonesPayload>(activeCityId ? `/admin/zones?cityId=${activeCityId}` : null);
  const faresQ = useAdminQuery<{ items: Array<{ cityId: string; serviceType: string }> }>(
    activeCityId ? `/admin/fares?cityId=${activeCityId}` : null,
  );
  const [showDemand, setShowDemand] = useState(false);
  const demandQ = useAdminQuery<Demand>(showDemand ? '/admin/zones/demand-outside?days=7&limit=100' : null);

  const [mapsError, setMapsError] = useState<string | null>(null);
  const [mapsReady, setMapsReady] = useState(false);
  const [mapsAttempt, setMapsAttempt] = useState(0);

  // editor
  const [editingId, setEditingId] = useState<string | null | undefined>(undefined); // undefined = not editing, null = new
  const [form, setForm] = useState<Form>(EMPTY_FORM);
  const [drawing, setDrawing] = useState(false);
  const [creating, setCreating] = useState(false); // choosing how to start a new zone
  const [radiusKm, setRadiusKm] = useState(5);
  const [pickCenter, setPickCenter] = useState(false); // next map click = centre of a quick-radius zone
  const [vertexTick, setVertexTick] = useState(0);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [alsoDeleteCity, setAlsoDeleteCity] = useState(false);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  // test a point
  const [testText, setTestText] = useState('');
  const [testService, setTestService] = useState<ServiceType | ''>('');
  const [testRole, setTestRole] = useState<'pickup' | 'drop' | 'pilot'>('pickup');
  const [pickingPoint, setPickingPoint] = useState(false);
  const [testResult, setTestResult] = useState<TestResult | null>(null);
  const [testErr, setTestErr] = useState<string | null>(null);

  const mapDiv = useRef<HTMLDivElement | null>(null);
  const map = useRef<google.maps.Map | null>(null);
  const staticPolys = useRef(new Map<string, google.maps.Polygon>());
  const editPoly = useRef<google.maps.Polygon | null>(null);
  const editPathListeners = useRef<google.maps.MapsEventListener[]>([]);
  // Undo: a snapshot of the outline after every change (drag, add, remove, clear). `restoring` = we are writing it back.
  const history = useRef<LatLng[][]>([]);
  const restoring = useRef(false);
  const testMarker = useRef<google.maps.marker.AdvancedMarkerElement | null>(null);
  const demandCircles = useRef<google.maps.Circle[]>([]);

  // Latest values for map listeners (registered once).
  const live = useRef({ drawing, pickingPoint, pickCenter, editing: editingId !== undefined });
  live.current = { drawing, pickingPoint, pickCenter, editing: editingId !== undefined };
  const startEditRef = useRef<(z: Zone | null, o?: { points?: LatLng[]; name?: string }) => void>(() => undefined);
  const radiusRef = useRef(radiusKm);
  radiusRef.current = radiusKm;

  const zones = useMemo(() => zonesQ.data?.items ?? [], [zonesQ.data]);
  const enforcement = zonesQ.data?.enforcement;

  // ---------- load Google Maps once
  useEffect(() => {
    let cancelled = false;
    if (!mapsConfigured()) {
      setMapsError('Google Maps is not configured: set VITE_GOOGLE_MAPS_KEY and VITE_GOOGLE_MAP_ID in prila-admin/.env');
      return;
    }
    setMapsError(null);
    loadGoogleMaps()
      .then(() => !cancelled && setMapsReady(true))
      .catch((e: unknown) => !cancelled && setMapsError(e instanceof Error ? e.message : 'Google Maps failed to load'));
    return () => {
      cancelled = true;
    };
  }, [mapsAttempt]);

  // ---------- create the map once
  const runTest = useCallback(
    async (pt: LatLng) => {
      setTestErr(null);
      setTestText(`${pt.lat.toFixed(6)}, ${pt.lng.toFixed(6)}`);
      if (map.current) {
        if (!testMarker.current) {
          const pin = document.createElement('div');
          pin.className = 'h-4 w-4 rounded-full border-2 border-white bg-violet-600 shadow';
          testMarker.current = new google.maps.marker.AdvancedMarkerElement({ map: map.current, content: pin, zIndex: 50 });
        }
        testMarker.current.position = pt;
        testMarker.current.map = map.current;
      }
      try {
        const r = await adminFetch<TestResult>('/admin/zones/test-point', {
          method: 'POST',
          body: JSON.stringify({ ...pt, role: testRole, serviceType: testService || undefined }),
        });
        setTestResult(r);
      } catch (e) {
        setTestResult(null);
        setTestErr(e instanceof Error ? e.message : 'Test failed');
      }
    },
    [testRole, testService],
  );
  const runTestRef = useRef(runTest);
  runTestRef.current = runTest;

  useEffect(() => {
    if (!mapsReady || !mapDiv.current || map.current) return;
    const m = new google.maps.Map(mapDiv.current, {
      center: city?.center ?? { lat: 17.99, lng: 79.56 },
      zoom: 12,
      mapId: MAP_ID,
      clickableIcons: false,
      streetViewControl: false,
      mapTypeControl: false,
      gestureHandling: 'greedy',
    });
    map.current = m;
    const l = m.addListener('click', (e) => {
      if (!e.latLng) return;
      const pt = e.latLng.toJSON();
      if (live.current.pickingPoint) {
        setPickingPoint(false);
        void runTestRef.current(pt);
        return;
      }
      if (live.current.pickCenter) {
        setPickCenter(false);
        setCreating(false);
        startEditRef.current(null, { points: circlePolygon(pt, radiusRef.current), name: '' });
        return;
      }
      if (live.current.editing && live.current.drawing && editPoly.current) {
        editPoly.current.getPath().push(new google.maps.LatLng(pt.lat, pt.lng));
      }
    });
    return () => l.remove();
  }, [mapsReady]);

  // cursor feedback
  useEffect(() => {
    map.current?.setOptions({ draggableCursor: pickingPoint || pickCenter || (editingId !== undefined && drawing) ? 'crosshair' : null });
  }, [pickingPoint, pickCenter, drawing, editingId, mapsReady]);

  // Show the selected city: fit all of ITS zones, or sit on its centre while it has none. Never stay on another city.
  const fitPoints = useCallback((groups: LatLng[][]) => {
    const m = map.current;
    if (!m) return;
    const pts = groups.flat();
    if (!pts.length) return;
    const b = new google.maps.LatLngBounds();
    for (const p of pts) b.extend(p);
    m.fitBounds(b, 48);
  }, []);

  useEffect(() => {
    if (!mapsReady || !map.current || !city) return;
    const mine = zones.filter((z) => z.cityId === city.id);
    if (mine.length) fitPoints(mine.map((z) => fromGeoJson(z.coordinates)));
    else {
      map.current.setCenter(city.center);
      map.current.setZoom(12);
    }
    // zones for a newly picked city arrive a moment later: re-fit then
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mapsReady, city?.id, zonesQ.data]);

  // switching city abandons any half-made zone
  useEffect(() => {
    cancelEdit();
    setCreating(false);
    setPickCenter(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeCityId]);

  // ---------- draw saved zones
  useEffect(() => {
    if (!mapsReady || !map.current) return;
    for (const p of staticPolys.current.values()) {
      google.maps.event.clearInstanceListeners(p);
      p.setMap(null);
    }
    staticPolys.current.clear();
    for (const z of zones) {
      const color = zoneColor(z);
      const poly = new google.maps.Polygon({
        map: map.current,
        paths: fromGeoJson(z.coordinates),
        strokeColor: color,
        strokeWeight: 2,
        strokeOpacity: z.enabled ? 0.9 : 0.6,
        fillColor: color,
        fillOpacity: z.enabled ? (z.type === 'blocked' ? 0.3 : 0.18) : 0.08,
        zIndex: z.type === 'blocked' ? 20 : 10,
        visible: z.id !== editingId,
      });
      poly.addListener('click', (e) => {
        if (live.current.pickingPoint && e.latLng) {
          setPickingPoint(false);
          void runTestRef.current(e.latLng.toJSON());
          return;
        }
        if (live.current.editing) return; // finish/cancel the current edit first
        startEdit(z);
      });
      staticPolys.current.set(z.id, poly);
    }
  }, [zones, mapsReady]);

  // Saved zones only react to clicks while nothing else is going on. While drawing / picking a centre / testing a
  // point the click must reach the MAP: a polygon under the cursor would otherwise swallow it (you could not draw a
  // blocked zone inside a service zone, or centre a quick radius on top of one).
  useEffect(() => {
    const idle = editingId === undefined && !creating && !pickCenter && !pickingPoint;
    for (const [id, p] of staticPolys.current) {
      p.setVisible(id !== editingId);
      p.setOptions({ clickable: idle });
    }
  }, [editingId, creating, pickCenter, pickingPoint, zones, mapsReady]);

  // the outline being drawn must not swallow clicks either, or points could not be added inside its own area
  useEffect(() => {
    editPoly.current?.setOptions({ clickable: !drawing });
  }, [drawing, editingId]);

  // ---------- demand overlay
  useEffect(() => {
    for (const c of demandCircles.current) c.setMap(null);
    demandCircles.current = [];
    if (!showDemand || !mapsReady || !map.current) return;
    for (const d of demandQ.data?.items ?? []) {
      demandCircles.current.push(
        new google.maps.Circle({
          map: map.current,
          center: { lat: d.lat, lng: d.lng },
          radius: Math.min(1500, 250 + 120 * Math.sqrt(d.count)),
          strokeColor: COLORS.demand,
          strokeWeight: 1,
          fillColor: COLORS.demand,
          fillOpacity: 0.25,
          clickable: false,
          zIndex: 30,
        }),
      );
    }
  }, [showDemand, demandQ.data, mapsReady]);

  // cleanup on unmount
  useEffect(
    () => () => {
      for (const p of staticPolys.current.values()) p.setMap(null);
      stopEditPoly();
      for (const c of demandCircles.current) c.setMap(null);
      if (testMarker.current) testMarker.current.map = null;
    },
    [],
  );

  // ---------- editor
  function stopEditPoly() {
    for (const l of editPathListeners.current) l.remove();
    editPathListeners.current = [];
    if (editPoly.current) {
      google.maps.event.clearInstanceListeners(editPoly.current);
      editPoly.current.setMap(null);
      editPoly.current = null;
    }
  }

  function startEdit(z: Zone | null, preset?: { points?: LatLng[]; name?: string }) {
    if (!map.current) return;
    stopEditPoly();
    setMsg(null);
    setErr(null);
    const path = new google.maps.MVCArray<google.maps.LatLng>(
      z
        ? fromGeoJson(z.coordinates).map((p) => new google.maps.LatLng(p.lat, p.lng))
        : (preset?.points ?? []).map((p) => new google.maps.LatLng(p.lat, p.lng)),
    );
    const poly = new google.maps.Polygon({
      map: map.current,
      editable: true,
      strokeColor: COLORS.editing,
      strokeWeight: 3,
      fillColor: COLORS.editing,
      fillOpacity: 0.15,
      zIndex: 40,
    });
    // Set the path after construction: an EMPTY `paths` option (new zone) makes Google create no
    // path at all, so getPath() would be undefined and the "+ New zone" click would crash.
    poly.setPath(path);
    // Right-click a point to delete it.
    poly.addListener('rightclick', (e) => {
      if (e.vertex !== undefined && poly.getPath().getLength() > 0) poly.getPath().removeAt(e.vertex);
    });
    const bump = () => setVertexTick((t) => t + 1);
    history.current = [path.getArray().map((q) => q.toJSON())];
    const changed = () => {
      if (!restoring.current) {
        const snap = path.getArray().map((q) => q.toJSON());
        const last = history.current[history.current.length - 1];
        if (!last || JSON.stringify(last) !== JSON.stringify(snap)) history.current = [...history.current.slice(-199), snap];
      }
      bump();
    };
    editPathListeners.current = [
      path.addListener('insert_at', changed),
      path.addListener('remove_at', changed),
      path.addListener('set_at', changed),
    ];
    editPoly.current = poly;
    setEditingId(z ? z.id : null);
    setForm(
      z
        ? { cityId: z.cityId, name: z.name, type: z.type, district: z.district, services: z.services, enabled: z.enabled }
        : { ...EMPTY_FORM, cityId: activeCityId, district: '', name: preset?.name ?? '' },
    );
    setDrawing(!z && !preset?.points); // custom polygon: start in "add points" mode; a quick radius is already drawn
    setCreating(false);
    bump();
    // Bring the zone being edited / created into view.
    const pts = z ? fromGeoJson(z.coordinates) : (preset?.points ?? []);
    if (pts.length) fitPoints([pts]);
  }
  startEditRef.current = startEdit;

  /** Replace the outline in one go (undo / clear) without filling the undo history with every step. */
  function replacePath(pts: LatLng[], record: boolean) {
    const path = editPoly.current?.getPath();
    if (!path) return;
    restoring.current = true;
    path.clear();
    for (const q of pts) path.push(new google.maps.LatLng(q.lat, q.lng));
    restoring.current = false;
    if (record) history.current = [...history.current.slice(-199), pts];
    setVertexTick((t) => t + 1);
  }

  function undo() {
    if (history.current.length <= 1) return;
    history.current = history.current.slice(0, -1);
    replacePath(history.current[history.current.length - 1]!, false);
  }

  function cancelEdit() {
    stopEditPoly();
    setCreating(false);
    setPickCenter(false);
    setEditingId(undefined);
    setDrawing(false);
    setForm(EMPTY_FORM);
  }

  const points: LatLng[] = useMemo(() => {
    void vertexTick;
    return editPoly.current ? editPoly.current.getPath().getArray().map((p) => p.toJSON()) : [];
  }, [vertexTick, editingId]);
  const shapeError = editingId !== undefined ? validateZone(points) : null;
  const area = areaKm2(points);
  const editingZone = zones.find((z) => z.id === editingId);
  const isLastZone = zones.length === 1 && editingZone?.id === zones[0]?.id;
  const formError = !form.name.trim() ? 'Give the zone a name.' : null;

  async function save() {
    if (editingId === undefined || !activeCityId) return;
    setConfirmOpen(false);
    setSaving(true);
    setErr(null);
    try {
      const body = {
        cityId: form.cityId || activeCityId,
        name: form.name.trim(),
        type: form.type,
        district: form.district.trim(),
        services: form.services,
        enabled: form.enabled,
        coordinates: toGeoJson(points),
        ...(editingZone ? { expectedVersion: editingZone.version } : {}),
      };
      await adminFetch(editingId ? `/admin/zones/${editingId}` : '/admin/zones', {
        method: editingId ? 'PATCH' : 'POST',
        body: JSON.stringify(body),
      });
      setMsg(`Zone "${body.name}" saved.`);
      cancelEdit();
      zonesQ.reload();
      onChanged?.();
    } catch (e) {
      setErr(
        e instanceof AdminApiError && e.code === 'VERSION_CONFLICT'
          ? 'Someone else changed this zone. Cancel, reload and edit again.'
          : e instanceof Error
            ? e.message
            : 'Save failed',
      );
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    if (!editingId || !editingZone) return;
    setDeleteOpen(false);
    setSaving(true);
    setErr(null);
    try {
      if (isLastZone && alsoDeleteCity && city) {
        // The city delete removes its zones too, and refuses (409) if the city has rides or pilots, so the zone stays.
        await adminFetch(`/admin/cities/${city.id}`, { method: 'DELETE' });
        cancelEdit();
        onCityDeleted?.(city.name);
        return;
      }
      await adminFetch(`/admin/zones/${editingId}?expectedVersion=${editingZone.version}`, { method: 'DELETE' });
      setMsg(`Zone "${editingZone.name}" deleted.`);
      cancelEdit();
      zonesQ.reload();
      onChanged?.();
    } catch (e) {
      setErr(
        e instanceof AdminApiError && e.code === 'VERSION_CONFLICT'
          ? 'Someone else changed this zone. Cancel, reload and try again.'
          : e instanceof Error
            ? e.message
            : 'Delete failed',
      );
    } finally {
      setSaving(false);
    }
  }

  const confirmBody = editingId !== undefined
    ? [
        `${editingId ? 'Update' : 'Create'} ${form.type} zone "${form.name.trim()}" in ${city?.name ?? 'this city'}.`,
        `Area ${area.toFixed(2)} km² · ${points.length} points · services: ${form.services.length ? form.services.join(', ') : 'all'} · ${form.enabled ? 'enabled' : 'disabled'}.`,
        form.type === 'blocked'
          ? 'Customers will NOT be able to start rides inside this area.'
          : 'Customers can book and pilots can go online inside this area.',
        'This takes effect immediately and is recorded in the audit log.',
      ].join('\n')
    : '';

  // Services the city offers that no active service zone covers (a zone with no services ticked covers all).
  const coverageHint = useMemo(() => {
    if (!city) return null;
    const mine = zones.filter((z) => z.cityId === city.id && z.enabled && z.type === 'service');
    const label = (x: string) => x.charAt(0).toUpperCase() + x.slice(1);
    const offered = city.services;
    if (!offered.length) return null;
    if (!mine.length) return zonesQ.loading ? null : `${city.name} has no active service zone yet, so none of its services can take rides.`;
    const uncovered = offered.filter((sv) => !mine.some((z) => !z.services.length || z.services.includes(sv as ServiceType)));
    return uncovered.length
      ? `${uncovered.map(label).join(', ')} ${uncovered.length > 1 ? 'are' : 'is'} offered in ${city.name} but no active service zone covers ${uncovered.length > 1 ? 'them' : 'it'}. Edit a zone's services or add a zone.`
      : null;
  }, [city, zones, zonesQ.loading]);

  // ---------- UI
  return (
    <div className="space-y-4">
      <p className="max-w-2xl text-sm text-slate-500">
        Green = service (rides allowed). Red = blocked (no pickups). Grey = disabled. The server enforces these on
        estimate, booking and pilot go-online.
      </p>

      {enforcement && !enforcement.active ? (
        <div className="alert alert-warn">
          {!enforcement.serviceZonesExist
            ? 'No enabled service zone exists yet, so the service area is NOT enforced (customers can book anywhere). Draw at least one service zone to turn it on.'
            : 'Enforcement is switched off in Zone rules (zones.enforce = false). Zones are shown but not applied.'}
        </div>
      ) : null}
      <MsgToast msg={msg} />
      {zones.some((z) => z.overlaps?.length) ? (
        <div className="alert alert-warn" role="alert">
          <strong>Zones overlap another city.</strong> Customer pickups in the overlap may be treated as the other city (its fares, Shakthi setting and pilots).
          <ul className="mt-1 list-disc pl-5">
            {zones.flatMap((z) =>
              (z.overlaps ?? []).map((o) => (
                <li key={`${z.id}-${o.zoneId}`}>
                  “{z.name}” overlaps “{o.zoneName}” in {o.cityName}
                </li>
              )),
            )}
          </ul>
        </div>
      ) : null}
      {err ? <div className="alert alert-danger">{err}</div> : null}
      {zonesQ.error ? <div className="alert alert-danger">{zonesQ.error}</div> : null}

      <div className="grid gap-4 xl:grid-cols-[1fr_360px]">
        <div className="relative overflow-hidden rounded-2xl border border-slate-200 bg-slate-100">
          <div ref={mapDiv} className="h-[50dvh] min-h-[320px] w-full lg:h-[620px]" />
          {mapsError ? (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-white/90 p-6 text-center text-sm text-slate-700">
              <p>{mapsError}</p>
              {mapsConfigured() ? (
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => setMapsAttempt((n) => n + 1)}
                >
                  Retry
                </button>
              ) : null}
            </div>
          ) : !mapsReady ? (
            <div className="absolute inset-0 flex items-center justify-center text-sm text-slate-500">Loading map…</div>
          ) : null}
          {editingId !== undefined && drawing ? (
            <div className="absolute left-3 top-3 rounded-xl bg-white/95 px-3 py-2 text-xs text-slate-700 shadow">
              Click the map to add points. Drag points to move them, drag the small mid-points to add more, right-click a
              point to delete it.
            </div>
          ) : null}
          {pickCenter ? (
            <div className="absolute left-3 top-3 rounded-xl bg-violet-600 px-3 py-2 text-xs text-white shadow">
              Click the map where the {radiusKm} km zone should be centred.
            </div>
          ) : null}
          {pickingPoint ? (
            <div className="absolute left-3 top-3 rounded-xl bg-violet-600 px-3 py-2 text-xs text-white shadow">
              Click anywhere on the map to test that point.
            </div>
          ) : null}
        </div>

        <div className="space-y-4">
          {editingId === undefined && creating ? (
            <section className="space-y-3 rounded-2xl border border-violet-200 bg-white p-4">
              <h2 className="text-[15px] font-semibold text-[var(--prila-ink)]">New zone</h2>
              <div className="space-y-2 rounded-xl border border-[var(--prila-border)] p-3">
                <div className="text-sm font-semibold">Quick radius</div>
                <p className="text-xs text-slate-500">A round starter zone you can reshape before saving.</p>
                <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Radius in km">
                  {QUICK_RADII.map((r) => (
                    <button
                      key={r}
                      type="button"
                      role="radio"
                      aria-checked={radiusKm === r}
                      onClick={() => setRadiusKm(r)}
                      className={`rounded-lg border px-3 py-1 text-sm ${radiusKm === r ? 'border-violet-600 bg-violet-50 font-semibold text-violet-700' : 'border-slate-200'}`}
                    >
                      {r} km
                    </button>
                  ))}
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={!city}
                    onClick={() => city && startEdit(null, { points: circlePolygon(city.center, radiusKm), name: `${city.name} ${zones.length ? 'zone' : 'core'}` })}
                  >
                    Around {city?.name ?? 'city'} centre
                  </button>
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => setPickCenter((p) => !p)}>
                    {pickCenter ? 'Click the map… (cancel)' : 'Pick centre on map'}
                  </button>
                </div>
              </div>
              <div className="space-y-2 rounded-xl border border-[var(--prila-border)] p-3">
                <div className="text-sm font-semibold">Draw on map</div>
                <p className="text-xs text-slate-500">Click points to mark any Service or Blocked area. Undo the last point, then close the shape.</p>
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => startEdit(null)}>
                  Start drawing
                </button>
              </div>
              <button type="button" className="link text-sm font-medium" onClick={() => { setCreating(false); setPickCenter(false); }}>
                Cancel
              </button>
            </section>
          ) : editingId !== undefined ? (
            <section className="space-y-3 rounded-2xl border border-violet-200 bg-white p-4">
              <h2 className="text-[15px] font-semibold text-[var(--prila-ink)]">{editingId ? `Edit zone (v${editingZone?.version ?? 1})` : 'New zone'}</h2>
              <p className="-mt-1 text-xs text-slate-500">
                {drawing
                  ? 'Click the map to add points, then press Close shape.'
                  : 'Drag a corner to move it, drag a small mid-point to add one, right-click a corner to delete it.'}
              </p>
              <input
                className="field w-full"
                placeholder="Name, e.g. Hanamkonda core"
                value={form.name}
                maxLength={80}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
              />
              <div className="grid grid-cols-2 gap-2">
                <select
                  className="field"
                  value={form.type}
                  onChange={(e) => setForm({ ...form, type: e.target.value as Form['type'] })}
                >
                  <option value="service">Service (rides allowed)</option>
                  <option value="blocked">Blocked (no pickups)</option>
                </select>
                <select
                  className="field"
                  value={form.cityId || activeCityId}
                  onChange={(e) => setForm({ ...form, cityId: e.target.value })}
                  aria-label="City this zone belongs to"
                >
                  {cities.map((c) => (
                    <option key={c.id} value={c.id}>
                      City: {c.name}
                    </option>
                  ))}
                </select>
                <input
                  className="field"
                  placeholder="District (optional)"
                  value={form.district}
                  maxLength={60}
                  onChange={(e) => setForm({ ...form, district: e.target.value })}
                />
              </div>
              <div>
                <div className="text-xs font-medium text-slate-600">Services (none ticked = all services)</div>
                <div className="mt-1 flex flex-wrap gap-3 text-sm">
                  {SERVICES.map((s) => (
                    <label key={s} className="flex items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={form.services.includes(s)}
                        onChange={(e) =>
                          setForm({
                            ...form,
                            services: e.target.checked ? [...form.services, s] : form.services.filter((x) => x !== s),
                          })
                        }
                      />
                      {s}
                    </label>
                  ))}
                </div>
                {form.type === 'service' && faresQ.data
                  ? (form.services.length ? form.services : SERVICES)
                      .filter((sv) => !faresQ.data!.items.some((f) => f.cityId === activeCityId && f.serviceType === sv))
                      .map((sv) => (
                        <p key={sv} className="mt-1 text-xs text-amber-700">
                          Missing fare rule for {sv.charAt(0).toUpperCase() + sv.slice(1)} — add it under Services &amp; fares.
                        </p>
                      ))
                  : null}
              </div>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={form.enabled} onChange={(e) => setForm({ ...form, enabled: e.target.checked })} />
                Enabled
              </label>

              <div className="flex flex-wrap gap-2">
                {drawing ? (
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={points.length < 3}
                    onClick={() => setDrawing(false)}
                  >
                    Close shape
                  </button>
                ) : (
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => setDrawing(true)}>
                    Add points
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={history.current.length <= 1}
                  onClick={undo}
                >
                  Undo
                </button>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={points.length === 0}
                  onClick={() => {
                    replacePath([], true);
                    setDrawing(true);
                  }}
                >
                  Clear
                </button>
              </div>

              <div className="text-xs text-slate-500">
                {points.length} points · {area.toFixed(2)} km²
              </div>
              {shapeError || formError ? (
                <div className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">{shapeError ?? formError}</div>
              ) : null}

              <div className="flex gap-2">
                <button
                  type="button"
                  className="btn btn-primary flex-1"
                  disabled={Boolean(shapeError || formError) || saving}
                  onClick={() => setConfirmOpen(true)}
                >
                  {saving ? 'Saving…' : editingId ? 'Save shape' : 'Save zone'}
                </button>
                <button type="button" className="btn btn-secondary" onClick={cancelEdit}>
                  Cancel
                </button>
              </div>
              {editingId ? (
                <button
                  type="button"
                  className="link text-sm font-medium text-red-600"
                  disabled={saving}
                  onClick={() => { setAlsoDeleteCity(false); setDeleteOpen(true); }}
                >
                  Delete zone
                </button>
              ) : null}
            </section>
          ) : creating ? null : (
            <section className="surface p-4">
              <div className="flex items-center justify-between">
                <h2 className="text-[15px] font-semibold text-[var(--prila-ink)]">Zones in {city?.name ?? '…'}</h2>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={!mapsReady || !activeCityId}
                  onClick={() => setCreating(true)}
                >
                  + New zone
                </button>
              </div>
              {coverageHint ? <p className="mt-3 rounded-lg bg-sky-50 px-3 py-2 text-xs text-sky-900">{coverageHint}</p> : null}
              {zonesQ.loading ? <p className="mt-3 text-sm text-slate-500">Loading…</p> : null}
              {!zonesQ.loading && zones.length === 0 ? (
                <p className="mt-3 text-sm text-slate-500">No zones yet. Click “New zone”: a quick radius takes one click.</p>
              ) : null}
              <ul className="mt-3 space-y-2">
                {zones.map((z) => (
                  <li key={z.id} className="rounded-xl border border-[var(--prila-border)] p-3">
                    <div className="flex items-center gap-2">
                      <span className="h-3 w-3 shrink-0 rounded-full" style={{ background: zoneColor(z) }} />
                      <span className="font-medium">{z.name}</span>
                      <span className="ml-auto text-xs text-slate-400">v{z.version}</span>
                    </div>
                    <div className="mt-0.5 text-xs text-slate-500">
                      {z.type}
                      {z.district ? ` · ${z.district}` : ''} · {z.services.length ? z.services.join(', ') : 'all services'}
                      {z.areaKm2 != null ? ` · ${z.areaKm2} km²` : ''}
                      {z.enabled ? '' : ' · disabled'}
                    </div>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm mt-2"
                      disabled={!mapsReady}
                      onClick={() => startEdit(z)}
                    >
                      Edit zone
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section className="surface space-y-2 p-4">
            <h2 className="text-[15px] font-semibold text-[var(--prila-ink)]">Test a point</h2>
            <PlaceSearchInput
              placeholder="Search an address, or paste lat, lng"
              onPick={(p) => {
                map.current?.setCenter({ lat: p.lat, lng: p.lng });
                void runTest({ lat: p.lat, lng: p.lng });
              }}
            />
            {testText ? <p className="text-xs text-slate-500">Testing {testText}</p> : null}
            <div className="grid grid-cols-2 gap-2">
              <select
                className="field"
                value={testRole}
                onChange={(e) => setTestRole(e.target.value as typeof testRole)}
              >
                <option value="pickup">as customer pickup</option>
                <option value="drop">as customer drop</option>
                <option value="pilot">as pilot going online</option>
              </select>
              <select
                className="field"
                value={testService}
                onChange={(e) => setTestService(e.target.value as ServiceType | '')}
              >
                <option value="">any service</option>
                {SERVICES.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>
            <button
              type="button"
              className={`w-full rounded-lg border px-3 py-2 text-sm ${pickingPoint ? 'border-violet-600 bg-violet-50 text-violet-700' : 'border-slate-200'}`}
              disabled={!mapsReady}
              onClick={() => setPickingPoint((p) => !p)}
            >
              {pickingPoint ? 'Click on the map… (cancel)' : 'Pick on map'}
            </button>
            {testErr ? <p className="text-sm text-red-600">{testErr}</p> : null}
            {testResult ? (
              <div
                className={`rounded-xl px-3 py-2 text-sm ${
                  testResult.allowedWhenEnforced ? 'bg-emerald-50 text-emerald-800' : 'bg-red-50 text-red-800'
                }`}
              >
                <div className="font-semibold">{testResult.allowedWhenEnforced ? 'In service ✓' : 'Not allowed ✕'}</div>
                {testResult.zone ? (
                  <div>
                    Zone: {testResult.zone.name}
                    {testResult.cityName ? ` · ${testResult.cityName}` : ''}
                  </div>
                ) : null}
                {testResult.blockedBy ? <div>Blocked by: {testResult.blockedBy.name}</div> : null}
                {testResult.message ? <div className="mt-1 italic">“{testResult.message}”</div> : null}
                {!testResult.enforced ? (
                  <div className="mt-1 text-xs text-amber-700">
                    Enforcement is currently OFF, so the server allows everything right now.
                  </div>
                ) : null}
              </div>
            ) : null}
          </section>

          <section className="surface space-y-2 p-4">
            <label className="flex items-center gap-2 text-sm font-semibold">
              <input type="checkbox" checked={showDemand} onChange={(e) => setShowDemand(e.target.checked)} />
              Demand outside zones (last 7 days)
            </label>
            {showDemand ? (
              demandQ.loading ? (
                <p className="text-sm text-slate-500">Loading…</p>
              ) : (demandQ.data?.items.length ?? 0) === 0 ? (
                <p className="text-sm text-slate-500">No turned-away requests yet.</p>
              ) : (
                <ul className="max-h-48 space-y-1 overflow-auto text-xs text-slate-600">
                  {demandQ.data?.items.slice(0, 15).map((d) => (
                    <li key={`${d.cell}-${d.kind}`} className="flex justify-between gap-2">
                      <span>
                        {d.kind} · {d.lat.toFixed(4)}, {d.lng.toFixed(4)}
                      </span>
                      <span className="font-semibold">{d.count}</span>
                    </li>
                  ))}
                </ul>
              )
            ) : null}
          </section>
        </div>
      </div>

      <ConfirmDialog
        open={deleteOpen}
        danger
        title="Delete this zone?"
        body={[
          `Delete "${editingZone?.name ?? ''}" for good.`,
          editingZone?.type === 'blocked'
            ? 'Pickups inside this area will no longer be blocked.'
            : 'Customers will no longer be able to book and pilots to go online inside this area, unless another service zone covers it.',
          'This takes effect immediately and is recorded in the audit log. It cannot be undone.',
        ].join('\n')}
        confirmLabel={isLastZone && alsoDeleteCity ? 'Delete zone and city' : 'Delete zone'}
        onConfirm={() => void remove()}
        onCancel={() => setDeleteOpen(false)}
      >
        {isLastZone && city ? (
          <label className="mt-3 flex items-start gap-2 text-sm text-slate-700">
            <input type="checkbox" className="mt-0.5" checked={alsoDeleteCity} onChange={(e) => setAlsoDeleteCity(e.target.checked)} />
            <span>Also delete city &ldquo;{city.name}&rdquo; (only possible if it has no rides or pilots)</span>
          </label>
        ) : null}
      </ConfirmDialog>

      <ConfirmDialog
        open={confirmOpen}
        title={editingId ? 'Save zone changes?' : 'Create zone?'}
        body={confirmBody}
        confirmLabel="Save zone"
        onConfirm={() => void save()}
        onCancel={() => setConfirmOpen(false)}
      />
    </div>
  );
}
