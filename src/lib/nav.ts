import type { ComponentType } from 'react';
import {
  Bell, BellRing, Bike, Flame, FileText, Gauge, Hexagon, IndianRupee, Landmark, LayoutDashboard,
  LifeBuoy, MessagesSquare, PhoneCall, Map, Images, Ticket, MapPinned, Megaphone, Radio, Receipt, Route, Gift, ScrollText, ShieldCheck, Siren,
  SlidersHorizontal, Smartphone, Users, BarChart3, Send, ToggleRight, Wallet, Wrench,
} from 'lucide-react';
import type { RouteId } from './pathRouter';

export type NavIcon = ComponentType<{ size?: number; strokeWidth?: number; 'aria-hidden'?: boolean; className?: string }>;

export const NAV_ICONS: Record<string, NavIcon> = {
  overview: LayoutDashboard, 'live-map': Map, rides: Route, kyc: ShieldCheck, sos: Siren, support: LifeBuoy, 'support-tickets': MessagesSquare,
  pilots: Bike, customers: Users, 'pilot-quality': Gauge, payouts: Wallet, 'services-fares': IndianRupee, 'service-control': ToggleRight,
  analytics: BarChart3, reports: FileText, surge: Flame, maps: Receipt, 'home-promo': Megaphone, coupons: Ticket, ads: Images, push: Bell, broadcast: Send, nudges: BellRing,
  'app-config': SlidersHorizontal, dispatch: Radio, 'service-areas': MapPinned,
  landmarks: Landmark, maintenance: Wrench, 'app-update': Smartphone, 'support-settings': PhoneCall, referrals: Gift, audit: ScrollText,
};
export const iconFor = (id: RouteId) => NAV_ICONS[id] ?? Hexagon;

export const NAV_GROUPS: { label: string; divider?: boolean; items: { id: RouteId; label: string }[] }[] = [
  {
    label: 'Operations',
    items: [
      { id: 'overview', label: 'Overview' },
      { id: 'live-map', label: 'Live map' },
      { id: 'rides', label: 'Rides' },
      { id: 'customers', label: 'Customers' },
      { id: 'sos', label: 'SOS alerts' },
      { id: 'kyc', label: 'KYC review' },
      { id: 'support-tickets', label: 'Support tickets' },
      { id: 'support', label: 'Support' },
    ],
  },
  {
    label: 'Pilots & money',
    items: [
      { id: 'pilots', label: 'Pilots' },
      { id: 'payouts', label: 'Payouts' },
      { id: 'services-fares', label: 'Services & fares' },
      { id: 'service-control', label: 'Services Control' },
    ],
  },
  {
    label: 'Growth',
    items: [
      { id: 'analytics', label: 'Analytics' },
      { id: 'home-promo', label: 'Home promo' },
      { id: 'coupons', label: 'Coupons' },
      { id: 'ads', label: 'Promotions & Ads' },
      { id: 'push', label: 'Push' },
      { id: 'broadcast', label: 'Broadcast' },
      { id: 'nudges', label: 'Nudges' },
    ],
  },
  {
    label: 'Configuration',
    items: [
      { id: 'app-config', label: 'App config' },
      { id: 'service-areas', label: 'Service areas' },
      { id: 'landmarks', label: 'Landmarks' },
      { id: 'maintenance', label: 'Maintenance' },
      { id: 'app-update', label: 'App update' },
      { id: 'support-settings', label: 'Support & helpline' },
      { id: 'referrals', label: 'Referral program' },
    ],
  },
  { label: 'Security', items: [{ id: 'audit', label: 'Audit log' }] },
  // Pinned last, set apart by a divider.
  {
    label: 'Miscellaneous',
    divider: true,
    items: [
      { id: 'surge', label: 'Surge heatmap' },
      { id: 'dispatch', label: 'Dispatch' },
      { id: 'pilot-quality', label: 'Pilot quality' },
      { id: 'maps', label: 'Maps (cost)' },
      { id: 'reports', label: 'Reports' },
    ],
  },
];
