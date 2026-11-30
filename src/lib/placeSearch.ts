import { adminFetch, AdminApiError } from './adminFetch';

/**
 * Place search for the admin (city names, addresses). It runs on OUR server (`/admin/maps/places`, `/admin/maps/geocode`)
 * with the server Google key, never in the browser, so it works without Places enabled on the website key and any real
 * Google error comes back as a readable message.
 */
export type PlaceHit = { id: string; label: string; secondary: string; lat: number; lng: number };
export type ResolvedPlace = { name: string; lat: number; lng: number };

type Found = { name: string; formattedAddress: string; lat: number; lng: number };

export async function suggestPlaces(query: string, signal?: AbortSignal): Promise<PlaceHit[]> {
  const q = query.trim();
  if (q.length < 2) return [];
  const r = await adminFetch<{ items: Found[] }>(`/admin/maps/places?q=${encodeURIComponent(q)}`, { signal });
  return r.items.map((p, i) => ({
    id: `${i}:${p.lat},${p.lng}`,
    label: p.name || p.formattedAddress.split(',')[0]!.trim(),
    secondary: p.formattedAddress,
    lat: p.lat,
    lng: p.lng,
  }));
}

export function resolvePlace(hit: PlaceHit): ResolvedPlace {
  return { name: hit.label, lat: hit.lat, lng: hit.lng };
}

/** "Nekkonda" to a point. null when Google cannot find the town; other failures throw a readable error. */
export async function geocodeTown(
  query: string,
  signal?: AbortSignal,
): Promise<{ name: string; formattedAddress: string; lat: number; lng: number } | null> {
  try {
    return await adminFetch(`/admin/maps/geocode?q=${encodeURIComponent(query.trim())}`, { signal });
  } catch (e) {
    if (e instanceof AdminApiError && e.code === 'PLACE_NOT_FOUND') return null;
    throw e;
  }
}
