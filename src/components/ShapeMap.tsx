import { useEffect, useRef, useState } from 'react';
import { loadGoogleMaps, MAP_ID, mapsConfigured } from '../lib/googleMaps';
import type { LatLng } from '../lib/polygon';

export type ShapeMode = 'preview' | 'edit' | 'draw';

const PURPLE = '#7C3AED';

/**
 * Small map that shows ONE polygon (a starter zone) around a city centre.
 *  - preview: the shape is fixed; clicking the map moves the centre (`onCenterClick`)
 *  - edit:    drag corners, drag the small mid-points to add vertices, right-click a vertex to remove it
 *  - draw:    click the map to add points one by one
 * The parent owns the points. It replaces them by bumping `resetKey` (radius pill, Reset, Redraw, a new town);
 * edits made on the map flow out through `onPoints` and are never overwritten by a re-render.
 */
export function ShapeMap({
  center,
  points,
  resetKey,
  mode,
  onPoints,
  onCenterClick,
  heightClass = 'h-56',
}: {
  center: LatLng | null;
  points: LatLng[];
  resetKey: number;
  mode: ShapeMode;
  onPoints: (p: LatLng[]) => void;
  onCenterClick?: (p: LatLng) => void;
  heightClass?: string;
}) {
  const div = useRef<HTMLDivElement>(null);
  const map = useRef<google.maps.Map | null>(null);
  const poly = useRef<google.maps.Polygon | null>(null);
  const pin = useRef<google.maps.marker.AdvancedMarkerElement | null>(null);
  const pathListeners = useRef<google.maps.MapsEventListener[]>([]);
  const silent = useRef(false); // true while WE write the path (no echo back to the parent)
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const live = useRef({ mode, onPoints, onCenterClick, points, center });
  live.current = { mode, onPoints, onCenterClick, points, center };

  useEffect(() => {
    let off = false;
    if (!mapsConfigured()) {
      setError('Google Maps is not configured here. The city can still be added; draw its zone on Map & Zones.');
      return;
    }
    loadGoogleMaps()
      .then(() => !off && setReady(true))
      .catch((e: unknown) => !off && setError(e instanceof Error ? e.message : 'Maps failed to load'));
    return () => {
      off = true;
    };
  }, []);

  function emit() {
    if (silent.current || !poly.current) return;
    live.current.onPoints(poly.current.getPath().getArray().map((p) => p.toJSON()));
  }

  function writePath(pts: LatLng[]) {
    const p = poly.current;
    if (!p) return;
    for (const l of pathListeners.current) l.remove();
    silent.current = true;
    const path = new google.maps.MVCArray<google.maps.LatLng>(pts.map((q) => new google.maps.LatLng(q.lat, q.lng)));
    p.setPath(path);
    silent.current = false;
    pathListeners.current = [
      path.addListener('insert_at', emit),
      path.addListener('remove_at', emit),
      path.addListener('set_at', emit),
    ];
  }

  // create the map once
  useEffect(() => {
    if (!ready || !div.current || map.current) return;
    const m = new google.maps.Map(div.current, {
      center: live.current.center ?? { lat: 17.9689, lng: 79.5941 },
      zoom: 12,
      mapId: MAP_ID,
      clickableIcons: false,
      streetViewControl: false,
      mapTypeControl: false,
      fullscreenControl: false,
      gestureHandling: 'greedy',
    });
    map.current = m;
    const p = new google.maps.Polygon({
      map: m,
      editable: false,
      strokeColor: PURPLE,
      strokeWeight: 3,
      fillColor: PURPLE,
      fillOpacity: 0.15,
      zIndex: 10,
    });
    p.addListener('rightclick', (e) => {
      // right-click a corner to remove it (keep at least a triangle)
      if (live.current.mode === 'edit' && e.vertex !== undefined && p.getPath().getLength() > 3) p.getPath().removeAt(e.vertex);
    });
    poly.current = p;
    writePath(live.current.points);
    m.addListener('click', (e) => {
      if (!e.latLng) return;
      const pt = e.latLng.toJSON();
      const cur = live.current;
      if (cur.mode === 'draw') p.getPath().push(new google.maps.LatLng(pt.lat, pt.lng));
      else if (cur.mode === 'preview') cur.onCenterClick?.({ lat: +pt.lat.toFixed(6), lng: +pt.lng.toFixed(6) });
    });
    fit(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);

  function fit(force = false) {
    const m = map.current;
    if (!m) return;
    const pts = live.current.points;
    if (pts.length >= 3) {
      const b = new google.maps.LatLngBounds();
      for (const q of pts) b.extend(q);
      m.fitBounds(b, 24);
    } else if (force && live.current.center) {
      m.setCenter(live.current.center);
      m.setZoom(13);
    }
  }

  // the parent replaced the shape (radius pill, reset, new town): redraw it and bring it into view
  useEffect(() => {
    if (!poly.current) return;
    writePath(live.current.points);
    fit();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resetKey, ready]);

  // pin follows the centre
  useEffect(() => {
    if (!ready || !map.current) return;
    if (!center) {
      if (pin.current) pin.current.map = null;
      return;
    }
    if (!pin.current) pin.current = new google.maps.marker.AdvancedMarkerElement({ map: map.current, position: center, zIndex: 5 });
    pin.current.position = center;
    pin.current.map = map.current;
    if (live.current.points.length < 3) {
      map.current.setCenter(center);
      map.current.setZoom(13);
    }
  }, [center?.lat, center?.lng, ready]);

  useEffect(() => {
    poly.current?.setOptions({ editable: mode === 'edit', clickable: mode !== 'draw' });
    map.current?.setOptions({ draggableCursor: mode === 'draw' ? 'crosshair' : null });
  }, [mode, ready]);

  useEffect(
    () => () => {
      for (const l of pathListeners.current) l.remove();
      poly.current?.setMap(null);
      if (pin.current) pin.current.map = null;
    },
    [],
  );

  if (error) return <p className="rounded-xl border border-[var(--prila-border)] p-3 text-xs text-amber-700">{error}</p>;
  return (
    <div className="relative">
      <div ref={div} className={`${heightClass} w-full rounded-xl border border-slate-200 bg-slate-100`} />
      {!ready ? <div className="absolute inset-0 flex items-center justify-center text-xs text-slate-500">Loading map…</div> : null}
    </div>
  );
}
