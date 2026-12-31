export type RouteId =
  | 'overview'
  | 'live-map'
  | 'kyc'
  | 'app-config'
  | 'support'
  | 'support-tickets'
  | 'support-settings'
  | 'referrals'
  | 'maintenance'
  | 'app-update'
  | 'service-areas'
  | 'cities'
  | 'services-fares'
  | 'service-control'
  | 'rides'
  | 'dispatch'
  | 'surge'
  | 'maps'
  | 'zones'
  | 'zone-rules'
  | 'landmarks'
  | 'pilot-quality'
  | 'pilots'
  | 'customers'
  | 'payouts'
  | 'home-promo'
  | 'coupons'
  | 'ads'
  | 'push'
  | 'broadcast'
  | 'reports'
  | 'analytics'
  | 'nudges'
  | 'sos'
  | 'audit'
  | 'profile'
  | 'settings'
  | 'login';

const ROUTES: RouteId[] = [
  'overview',
  'live-map',
  'kyc',
  'app-config',
  'dispatch',
  'surge',
  'maps',
  'pilot-quality',
  'pilots',
  'customers',
  'payouts',
  'home-promo',
  'coupons',
  'ads',
  'push',
  'broadcast',
  'reports',
  'analytics',
  'nudges',
  'sos',
  'support',
  'support-tickets',
  'support-settings',
  'referrals',
  'maintenance',
  'app-update',
  'service-areas',
  'cities',
  'zones',
  'zone-rules',
  'landmarks',
  'services-fares',
  'service-control',
  'rides',
  'audit',
  'profile',
  'settings',
  'login',
];

/** Old URLs keep working: they open Service areas on the matching tab. */
const LEGACY: Record<string, ServiceAreaTab> = { cities: 'city', zones: 'map', 'zone-rules': 'rules' };

export type ServiceAreaTab = 'map' | 'city' | 'rules';

export function getRoute(): RouteId {
  const hash = window.location.hash.replace(/^#\/?/, '') || 'overview';
  const id = hash.split('?')[0] as RouteId;
  if (id in LEGACY) return 'service-areas';
  return ROUTES.includes(id) ? id : 'overview';
}

/** Which Service areas tab the URL asks for: `#/service-areas?tab=city`, or an old cities/zones/zone-rules link. */
export function getServiceAreaTab(): ServiceAreaTab {
  const hash = window.location.hash.replace(/^#\/?/, '');
  const [id, query] = hash.split('?');
  if (id && id in LEGACY) return LEGACY[id]!;
  const t = new URLSearchParams(query ?? '').get('tab');
  return t === 'city' || t === 'rules' ? t : 'map';
}

export function setServiceAreaTab(tab: ServiceAreaTab): void {
  window.location.hash = `#/service-areas?tab=${tab}`;
}

/** Rewrite an old #/cities, #/zones or #/zone-rules address to its new home (no extra history entry). */
export function redirectLegacyRoute(): void {
  const id = window.location.hash.replace(/^#\/?/, '').split('?')[0] ?? '';
  if (id in LEGACY) window.history.replaceState(null, '', `#/service-areas?tab=${LEGACY[id]}`);
}

export function navigate(route: RouteId): void {
  window.location.hash = `#/${route}`;
}

export function onRouteChange(cb: () => void): () => void {
  const handler = () => cb();
  window.addEventListener('hashchange', handler);
  return () => window.removeEventListener('hashchange', handler);
}
