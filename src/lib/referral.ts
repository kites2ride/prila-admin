import { isValidRupees, paiseToRupeesInput, rupeesToPaise } from './currency';

/** API shape of /admin/settings/referrals. Money fields are integer PAISE. */
export type ReferralConfig = {
  enabled: boolean;
  riderRequiredTrips: number;
  riderRewardAmount: number;
  riderCouponValidityDays: number;
  pilotRequiredTrips: number;
  pilotRewardAmount: number;
  updatedAt?: string | null;
  updatedByAdminId?: string | null;
};

/** Form state: everything is a string the admin types; money is in RUPEES. */
export type ReferralForm = {
  enabled: boolean;
  riderTrips: string;
  riderCouponRupees: string;
  riderDays: string;
  pilotTrips: string;
  pilotRewardRupees: string;
};
export type ReferralErrors = Partial<Record<Exclude<keyof ReferralForm, 'enabled'>, string>>;

/** Keep in sync with the backend's PUT /admin/settings/referrals validation (src/modules/referrals/schemas.ts). */
export const REFERRAL_LIMITS = {
  riderTrips: 50,
  pilotTrips: 500,
  days: 365,
  riderCouponRupees: 1000,
  pilotRewardRupees: 10000,
  minRupees: 1,
} as const;

export const referralFromServer = (c: ReferralConfig): ReferralForm => ({
  enabled: c.enabled,
  riderTrips: String(c.riderRequiredTrips),
  riderCouponRupees: paiseToRupeesInput(c.riderRewardAmount),
  riderDays: String(c.riderCouponValidityDays),
  pilotTrips: String(c.pilotRequiredTrips),
  pilotRewardRupees: paiseToRupeesInput(c.pilotRewardAmount),
});

const isInt = (s: string) => /^\d+$/.test(s.trim());

function intError(s: string, min: number, max: number, what: string): string | undefined {
  if (!s.trim()) return 'Required';
  if (!isInt(s)) return `${what} must be a whole number`;
  const n = Number(s);
  return n < min || n > max ? `Enter a value from ${min} to ${max}` : undefined;
}

function rupeeError(s: string, max: number): string | undefined {
  if (!s.trim()) return 'Required';
  if (!isValidRupees(s)) return 'Enter an amount in rupees (max 2 decimals)';
  if (Number(s) < REFERRAL_LIMITS.minRupees) return `Min ₹${REFERRAL_LIMITS.minRupees}`;
  return Number(s) > max ? `Max ₹${max.toLocaleString('en-IN')}` : undefined;
}

export function validateReferral(f: ReferralForm): ReferralErrors {
  const e: ReferralErrors = {
    riderTrips: intError(f.riderTrips, 1, REFERRAL_LIMITS.riderTrips, 'Trips'),
    riderCouponRupees: rupeeError(f.riderCouponRupees, REFERRAL_LIMITS.riderCouponRupees),
    riderDays: intError(f.riderDays, 1, REFERRAL_LIMITS.days, 'Days'),
    pilotTrips: intError(f.pilotTrips, 1, REFERRAL_LIMITS.pilotTrips, 'Trips'),
    pilotRewardRupees: rupeeError(f.pilotRewardRupees, REFERRAL_LIMITS.pilotRewardRupees),
  };
  return Object.fromEntries(Object.entries(e).filter(([, v]) => v)) as ReferralErrors;
}

/** Rupees -> paise happens here, once. Call only after `validateReferral` returns no errors. */
export const referralToPayload = (f: ReferralForm) => ({
  enabled: f.enabled,
  riderRequiredTrips: Number(f.riderTrips),
  riderRewardAmount: rupeesToPaise(f.riderCouponRupees),
  riderCouponValidityDays: Number(f.riderDays),
  pilotRequiredTrips: Number(f.pilotTrips),
  pilotRewardAmount: rupeesToPaise(f.pilotRewardRupees),
});

/** Live banner text. Falls back to a placeholder for any field that is blank or invalid. */
export function referralPreview(f: ReferralForm): string {
  const trips = isInt(f.riderTrips) && Number(f.riderTrips) > 0 ? Number(f.riderTrips) : null;
  const amt = isValidRupees(f.riderCouponRupees) && f.riderCouponRupees.trim() ? paiseToRupeesInput(rupeesToPaise(f.riderCouponRupees)) : '–';
  const rides = trips === null ? 'N rides' : trips === 1 ? '1 ride' : `${trips} rides`;
  return `Invite friends to Prila. When they complete ${rides}, you both get a ₹${amt} ride coupon.`;
}
