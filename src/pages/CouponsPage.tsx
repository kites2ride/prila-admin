import { useCallback, useEffect, useId, useMemo, useState } from 'react';
import { Plus, Ticket } from 'lucide-react';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { Field, Toggle, inputCls } from '../components/formKit';
import { Pager } from '../components/Pager';
import { StatCard } from '../components/StatCard';
import { Badge, EmptyState, PageHeader } from '../components/ui';
import { adminFetch } from '../lib/adminFetch';
import { isValidRupees, paiseToRupeesInput, rupeesToPaise } from '../lib/currency';
import { formatDateTime, formatInr } from '../lib/format';
import { toast } from '../lib/toast';
import { useAdminQuery } from '../lib/useAdminQuery';

type Status = 'active' | 'scheduled' | 'paused' | 'expired' | 'exhausted';
type Coupon = {
  id: string;
  code: string;
  title: string;
  description: string;
  isSystemDefault: boolean;
  presetKey: 'shakthi_wednesday' | 'student_daily' | null;
  discountType: 'flat' | 'percentage';
  discountValue: number;
  maxDiscountPaise: number | null;
  minFarePaise: number;
  daysOfWeek: number[];
  requiresShakthi: boolean;
  startsAt: string | null;
  expiresAt: string | null;
  maxTotalUses: number | null;
  usedCount: number;
  maxUsesPerUser: number | null;
  maxUsesPerUserPerDay: number | null;
  audience: 'all' | 'new_users' | 'students';
  serviceTypes: string[];
  citySlugs: string[];
  paymentMethods: string[];
  isPublic: boolean;
  isActive: boolean;
  status: Status;
  redeemedCount: number;
  discountBurnPaise: number;
};
type ListPayload = {
  items: Coupon[];
  stats: { activeCoupons: number; totalRedemptions: number; totalDiscountPaise: number; expiredOrInactive: number };
};
type ConfigPayload = { key: string; version: number; value: Record<string, unknown> };
type CityRow = { id?: string; _id?: string; name: string; slug: string };

const SERVICES = ['bike', 'auto', 'parcel', 'logistics'] as const;
const PAYMENTS = ['cash', 'upi'] as const;
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;
const AUDIENCE_LABEL = { all: 'Everyone', new_users: 'New users', students: 'Verified students' } as const;
const STATUS_TONE: Record<Status, 'success' | 'info' | 'warn' | 'neutral' | 'danger'> = {
  active: 'success', scheduled: 'info', paused: 'warn', expired: 'neutral', exhausted: 'danger',
};
const STATUS_LABEL: Record<Status, string> = {
  active: 'Active', scheduled: 'Scheduled', paused: 'Paused', expired: 'Expired', exhausted: 'Exhausted',
};
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Live = customers can use it (or will, once it starts). Everything else needs the Reactivate confirmation. */
const isOn = (c: Pick<Coupon, 'status'>) => c.status === 'active' || c.status === 'scheduled';

type Rules = Pick<Coupon, 'discountType' | 'discountValue' | 'maxDiscountPaise' | 'minFarePaise'>;

export function offerSummary(c: Rules): string {
  const base = c.discountType === 'flat' ? `${formatInr(c.discountValue)} off` : `${c.discountValue}% off`;
  const capTxt = c.discountType === 'percentage' && c.maxDiscountPaise ? `, up to ${formatInr(c.maxDiscountPaise)}` : '';
  const min = c.minFarePaise > 0 ? ` · min fare ${formatInr(c.minFarePaise)}` : '';
  return base + capTxt + min;
}

function daysText(days: number[]): string {
  if (days.length === 0 || days.length === 7) return 'Every day';
  return `Every ${[...days].sort().map((d) => DAY_NAMES[d]).join(', ')} (IST)`;
}

/** e.g. "Every Wednesday (IST) · Shakthi rides · Up to ₹50" */
function ruleSummary(c: Pick<Coupon, 'daysOfWeek' | 'requiresShakthi' | 'audience' | 'maxDiscountPaise' | 'minFarePaise'>): string {
  return [
    daysText(c.daysOfWeek),
    c.requiresShakthi ? 'Shakthi rides' : null,
    c.audience === 'students' ? 'Verified students' : c.audience === 'new_users' ? 'New customers' : null,
    c.maxDiscountPaise ? `Up to ${formatInr(c.maxDiscountPaise)}` : null,
    c.minFarePaise > 0 ? `Min fare ${formatInr(c.minFarePaise)}` : null,
  ].filter(Boolean).join(' · ');
}

/** Why a coupon cannot be used right now (shown in the reactivation dialog). */
function inactiveReason(c: Coupon): string {
  if (c.status === 'expired') return `Expired on ${c.expiresAt ? formatDateTime(c.expiresAt) : '—'}`;
  if (c.status === 'exhausted') return `All ${c.maxTotalUses ?? c.usedCount} uses are taken`;
  return c.isSystemDefault ? 'Switched off' : 'Paused';
}

type PillSource = Pick<Coupon, 'audience' | 'serviceTypes' | 'citySlugs' | 'paymentMethods' | 'isPublic' | 'daysOfWeek' | 'requiresShakthi'>;

function Pills({ c }: { c: PillSource }) {
  const pills = [
    c.daysOfWeek.length > 0 && c.daysOfWeek.length < 7 ? daysText(c.daysOfWeek) : null,
    c.requiresShakthi ? 'Shakthi' : null,
    c.audience !== 'all' ? AUDIENCE_LABEL[c.audience] : null,
    c.serviceTypes.length ? c.serviceTypes.map(cap).join(', ') : 'All services',
    c.citySlugs.length ? c.citySlugs.map(cap).join(', ') : 'All cities',
    c.paymentMethods.length ? c.paymentMethods.map((p) => p.toUpperCase()).join(', ') : null,
    c.isPublic ? null : 'Private',
  ].filter((p): p is string => Boolean(p));
  return (
    <div className="flex flex-wrap gap-1">
      {pills.map((p) => (
        <span key={p} className="badge">{p}</span>
      ))}
    </div>
  );
}

function Usage({ c }: { c: Coupon }) {
  return <span className="tabular-nums">{c.usedCount} / {c.maxTotalUses ?? '∞'}</span>;
}

type FilterKey = 'all' | 'active' | 'scheduled' | 'inactive';
const FILTERS: { key: FilterKey; label: string; match: (c: Coupon) => boolean }[] = [
  { key: 'all', label: 'All', match: () => true },
  { key: 'active', label: 'Active', match: (c) => c.status === 'active' },
  { key: 'scheduled', label: 'Scheduled', match: (c) => c.status === 'scheduled' },
  { key: 'inactive', label: 'Expired / Inactive', match: (c) => c.status === 'paused' || c.status === 'expired' || c.status === 'exhausted' },
];

/* ───────────── page ───────────── */

export function CouponsPage() {
  const list = useAdminQuery<ListPayload>('/admin/coupons');
  const cfg = useAdminQuery<ConfigPayload>('/admin/config/app_config_customer');
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [pendingEnabled, setPendingEnabled] = useState<boolean | null>(null);
  const [savingMaster, setSavingMaster] = useState(false);
  const [editing, setEditing] = useState<Coupon | 'new' | null>(null);
  const [limits, setLimits] = useState<Coupon | null>(null);
  const [viewing, setViewing] = useState<Coupon | null>(null);
  const [reactivating, setReactivating] = useState<Coupon | null>(null);
  const [busy, setBusy] = useState<Set<string>>(new Set());
  const [filter, setFilter] = useState<FilterKey>('all');

  useEffect(() => {
    if (cfg.data) setEnabled(cfg.data.value.couponsEnabled === true);
  }, [cfg.data]);

  async function applyMaster(next: boolean) {
    setSavingMaster(true);
    try {
      // Re-read right before saving so another admin's change to App config is never overwritten.
      const latest = await adminFetch<ConfigPayload>('/admin/config/app_config_customer');
      await adminFetch<ConfigPayload>('/admin/config/app_config_customer', {
        method: 'PATCH',
        body: JSON.stringify({ value: { ...latest.value, couponsEnabled: next } }),
      });
      setEnabled(next);
      cfg.reload();
      toast(next ? 'Coupons are now ON for customers' : 'Coupons are now OFF');
    } catch (ex) {
      toast(ex instanceof Error ? ex.message : 'Could not update the coupons switch', 'danger');
    } finally {
      setSavingMaster(false);
      setPendingEnabled(null);
    }
  }

  /** ON -> OFF pauses straight away. OFF / expired / exhausted -> ON always asks for the typed confirmation. */
  async function onSwitch(c: Coupon) {
    if (!isOn(c)) {
      setReactivating(c);
      return;
    }
    setBusy((b) => new Set(b).add(c.id));
    try {
      await adminFetch(`/admin/coupons/${c.id}/toggle`, { method: 'PATCH', body: JSON.stringify({ isActive: false }) });
      toast(`${c.code} paused`);
      list.reload();
    } catch (ex) {
      toast(ex instanceof Error ? ex.message : 'Could not update the coupon', 'danger');
    } finally {
      setBusy((b) => {
        const n = new Set(b);
        n.delete(c.id);
        return n;
      });
    }
  }

  const items = list.data?.items ?? [];
  const stats = list.data?.stats;
  const defaults = ['shakthi_wednesday', 'student_daily']
    .map((k) => items.find((c) => c.presetKey === k))
    .filter((c): c is Coupon => !!c);
  const custom = items.filter((c) => !c.isSystemDefault);
  const shown = custom.filter(FILTERS.find((f) => f.key === filter)!.match);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Coupons"
        description="Discount codes customers can apply when booking. Prila absorbs the discount: pilots are always paid on the full fare."
        actions={
          <>
            <div className="flex items-center gap-3 rounded-xl border border-[var(--prila-border)] bg-[var(--prila-surface)] px-3 py-1.5">
              <span className="text-[13px] font-medium text-[var(--prila-text-2)]">
                Coupons section: {enabled === null ? '…' : enabled ? 'ON' : 'OFF'}
              </span>
              <Toggle
                checked={enabled === true}
                disabled={enabled === null || savingMaster}
                label="Coupons section"
                onChange={(v) => setPendingEnabled(v)}
              />
            </div>
            <button type="button" className="btn btn-primary" onClick={() => setEditing('new')}>
              <Plus size={16} strokeWidth={1.85} aria-hidden={true} />
              Create coupon
            </button>
          </>
        }
      />

      {enabled === false ? (
        <div className="alert alert-warn" role="status">
          Coupons are OFF. Customers cannot see or apply any coupon, including active ones, until you turn this on.
        </div>
      ) : null}
      {list.error ? <div className="alert alert-danger">{list.error}</div> : null}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatCard compact label="Active coupons" value={stats ? stats.activeCoupons : '—'} hint="Defaults + custom" />
        <StatCard compact label="Total redemptions" value={stats ? stats.totalRedemptions : '—'} hint="Completed rides" />
        <StatCard compact label="Total discount burn" value={stats ? formatInr(stats.totalDiscountPaise) : '—'} hint="Absorbed by Prila" />
        <StatCard compact label="Expired / inactive" value={stats ? stats.expiredOrInactive : '—'} hint="Defaults + custom" />
      </div>

      {/* Section 1: the two recurring defaults */}
      <section aria-labelledby="coupons-defaults" className="space-y-2">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
          <h2 id="coupons-defaults" className="text-base font-semibold text-[var(--prila-ink)]">Default recurring coupons</h2>
          <span className="text-xs text-[var(--prila-muted)]">Always available · cannot be deleted</span>
        </div>
        {list.loading && defaults.length === 0 ? (
          <p className="text-sm text-[var(--prila-muted)]">Loading…</p>
        ) : (
          <div className="surface divide-y divide-[var(--prila-border)] overflow-hidden">
            {defaults.map((c) => {
              const toggle = (
                <Toggle checked={isOn(c)} disabled={busy.has(c.id)} label={`${isOn(c) ? 'Turn off' : 'Turn on'} ${c.code}`} onChange={() => void onSwitch(c)} />
              );
              const stat = (
                <p className="text-xs tabular-nums text-[var(--prila-text-2)] md:whitespace-nowrap">
                  {c.redeemedCount} uses · {formatInr(c.discountBurnPaise)} burn
                </p>
              );
              return (
                <article key={c.id} className="flex flex-col gap-2 px-4 py-3 md:flex-row md:items-center md:justify-between md:gap-4">
                  <div className="flex items-start justify-between gap-3 md:hidden">
                    <div className="min-w-0">
                      <h3 className="truncate text-sm font-semibold text-[var(--prila-ink)]">{c.title}</h3>
                      <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-sm">
                        <span className="badge font-mono">{c.code}</span>
                        <span className="font-medium text-[var(--prila-text)]">{c.discountValue}% off</span>
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <Badge tone={STATUS_TONE[c.status]}>{STATUS_LABEL[c.status]}</Badge>
                      {toggle}
                    </div>
                  </div>
                  <div className="hidden min-w-0 flex-1 md:block">
                    <div className="flex items-center gap-2">
                      <h3 className="truncate text-sm font-semibold text-[var(--prila-ink)]">{c.title}</h3>
                      <span className="badge shrink-0 font-mono">{c.code}</span>
                      <span className="shrink-0 text-sm font-medium text-[var(--prila-text)]">{c.discountValue}% off</span>
                    </div>
                    <p className="truncate text-xs text-[var(--prila-muted)]">{ruleSummary(c)}</p>
                  </div>
                  <p className="text-xs text-[var(--prila-muted)] md:hidden">{ruleSummary(c)}</p>
                  {stat}
                  <div className="flex items-center gap-2 md:shrink-0">
                    <span className="hidden items-center gap-2 md:flex">
                      <Badge tone={STATUS_TONE[c.status]}>{STATUS_LABEL[c.status]}</Badge>
                      {toggle}
                    </span>
                    <button type="button" className="btn btn-secondary btn-sm flex-1 max-md:min-h-11 md:flex-none" onClick={() => setLimits(c)}>Edit limits</button>
                    <button type="button" className="btn btn-secondary btn-sm flex-1 max-md:min-h-11 md:flex-none" onClick={() => setViewing(c)}>Redemptions</button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Section 2: every admin-created coupon, permanently */}
      <section aria-labelledby="coupons-custom" className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 id="coupons-custom" className="text-base font-semibold text-[var(--prila-ink)]">Custom coupons</h2>
            <p className="text-sm text-[var(--prila-muted)]">Every coupon you create stays here, even after it expires.</p>
          </div>
          <div className="flex max-w-full overflow-x-auto rounded-full border border-[var(--prila-border)] bg-[var(--prila-surface)] p-1 text-sm" role="tablist">
            {FILTERS.map((f) => (
              <button
                key={f.key}
                type="button"
                role="tab"
                aria-selected={filter === f.key}
                onClick={() => setFilter(f.key)}
                className={`min-h-9 shrink-0 whitespace-nowrap rounded-full px-3 py-1 ${filter === f.key ? 'bg-[var(--prila-ink)] text-white' : 'text-[var(--prila-text-2)]'}`}
              >
                {f.label} <span className="tabular-nums opacity-70">{custom.filter(f.match).length}</span>
              </button>
            ))}
          </div>
        </div>

        {list.loading && items.length === 0 ? (
          <p className="text-sm text-[var(--prila-muted)]">Loading coupons…</p>
        ) : custom.length === 0 && !list.error ? (
          <EmptyState
            title="No custom coupons yet"
            hint="Create a coupon, then switch Coupons section ON when you are ready."
            action={
              <button type="button" className="btn btn-primary" onClick={() => setEditing('new')}>
                Create coupon
              </button>
            }
          />
        ) : shown.length === 0 ? (
          <p className="text-sm text-[var(--prila-muted)]">No coupons in this tab.</p>
        ) : (
          <>
            {/* Wide screens */}
            <div className="surface hidden overflow-x-auto xl:block">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr>
                    <th className="px-4 py-3">Code</th>
                    <th className="px-4 py-3">Offer</th>
                    <th className="px-4 py-3">Targeting &amp; schedule</th>
                    <th className="px-4 py-3">Usage</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">On / off</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((c) => (
                    <tr key={c.id}>
                      <td className="px-4 py-3 align-top">
                        <div className="font-mono text-[13px] font-semibold text-[var(--prila-ink)]">{c.code}</div>
                        <div className="text-xs text-[var(--prila-muted)]">{c.title}</div>
                      </td>
                      <td className="px-4 py-3 align-top">{offerSummary(c)}</td>
                      <td className="space-y-1 px-4 py-3 align-top">
                        <Pills c={c} />
                        <Schedule c={c} />
                      </td>
                      <td className="px-4 py-3 align-top"><Usage c={c} /></td>
                      <td className="px-4 py-3 align-top"><Badge tone={STATUS_TONE[c.status]}>{STATUS_LABEL[c.status]}</Badge></td>
                      <td className="px-4 py-3 align-top">
                        <Toggle checked={isOn(c)} disabled={busy.has(c.id)} label={`${isOn(c) ? 'Turn off' : 'Turn on'} ${c.code}`} onChange={() => void onSwitch(c)} />
                      </td>
                      <td className="px-4 py-3 align-top">
                        <div className="flex justify-end gap-2">
                          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setViewing(c)}>Redemptions</button>
                          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setEditing(c)}>Edit</button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Phones and tablets */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:hidden">
              {shown.map((c) => (
                <section key={c.id} className="surface space-y-3 p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="font-mono text-[15px] font-semibold text-[var(--prila-ink)]">{c.code}</div>
                      <div className="truncate text-xs text-[var(--prila-muted)]">{c.title}</div>
                    </div>
                    <Badge tone={STATUS_TONE[c.status]}>{STATUS_LABEL[c.status]}</Badge>
                  </div>
                  <p className="text-sm text-[var(--prila-text)]">{offerSummary(c)}</p>
                  <Pills c={c} />
                  <Schedule c={c} />
                  <div className="flex items-center justify-between text-sm text-[var(--prila-text-2)]">
                    <span>Used <Usage c={c} /></span>
                    <span className="flex items-center gap-2">
                      {isOn(c) ? 'On' : 'Off'}
                      <Toggle checked={isOn(c)} disabled={busy.has(c.id)} label={`${isOn(c) ? 'Turn off' : 'Turn on'} ${c.code}`} onChange={() => void onSwitch(c)} />
                    </span>
                  </div>
                  <div className="flex gap-2">
                    <button type="button" className="btn btn-secondary min-h-11 flex-1" onClick={() => setViewing(c)}>Redemptions</button>
                    <button type="button" className="btn btn-secondary min-h-11 flex-1" onClick={() => setEditing(c)}>Edit</button>
                  </div>
                </section>
              ))}
            </div>
          </>
        )}
      </section>

      <ConfirmDialog
        open={pendingEnabled !== null}
        danger={pendingEnabled === false}
        title={pendingEnabled ? 'Turn coupons ON?' : 'Turn coupons OFF?'}
        body={
          pendingEnabled
            ? 'Customers will be able to see public coupons and apply codes when booking. Discounts are paid by Prila.'
            : 'Customers will no longer be able to see or apply any coupon. Rides already booked with a coupon keep their discount.'
        }
        confirmLabel={pendingEnabled ? 'Turn on' : 'Turn off'}
        onCancel={() => setPendingEnabled(null)}
        onConfirm={() => (pendingEnabled !== null ? applyMaster(pendingEnabled) : undefined)}
      />

      {editing ? (
        <CouponFormModal
          coupon={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            list.reload();
          }}
        />
      ) : null}
      {limits ? (
        <LimitsModal
          coupon={limits}
          onClose={() => setLimits(null)}
          onSaved={() => {
            setLimits(null);
            list.reload();
          }}
        />
      ) : null}
      {reactivating ? (
        <ReactivateModal
          coupon={reactivating}
          onClose={() => setReactivating(null)}
          onDone={() => {
            setReactivating(null);
            list.reload();
          }}
        />
      ) : null}
      {viewing ? <RedemptionsModal coupon={viewing} onClose={() => setViewing(null)} /> : null}
    </div>
  );
}

function Schedule({ c }: { c: Pick<Coupon, 'startsAt' | 'expiresAt'> }) {
  if (!c.startsAt && !c.expiresAt) return <p className="text-xs text-[var(--prila-muted)]">No end date</p>;
  return (
    <p className="text-xs text-[var(--prila-muted)]">
      {c.startsAt ? `From ${formatDateTime(c.startsAt)}` : ''}
      {c.startsAt && c.expiresAt ? ' · ' : ''}
      {c.expiresAt ? `Until ${formatDateTime(c.expiresAt)}` : ''}
    </p>
  );
}

/* ───────────── shared modal shell ───────────── */

function Modal({ title, subtitle, onClose, children, narrow }: { title: string; subtitle?: string; onClose: () => void; children: React.ReactNode; narrow?: boolean }) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.querySelector('dialog[open]')) onClose();
    };
    window.addEventListener('keydown', h);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', h);
      document.body.style.overflow = prev;
    };
  }, [onClose]);
  return (
    <div
      className="prila-fade fixed inset-0 z-40 flex items-end justify-center overscroll-contain bg-black/50 p-0 sm:items-center sm:p-4"
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={`prila-pop flex max-h-[94dvh] w-full flex-col overflow-hidden rounded-t-2xl border border-[var(--prila-border)] bg-[var(--prila-surface)] shadow-[var(--prila-shadow-pop)] ${narrow ? 'sm:max-w-md' : 'sm:max-w-3xl'} sm:rounded-2xl`}
      >
        <header className="flex shrink-0 items-start justify-between gap-3 border-b border-[var(--prila-border)] px-4 py-3 sm:px-5">
          <div className="min-w-0">
            <h2 className="truncate text-lg font-semibold text-[var(--prila-ink)]">{title}</h2>
            {subtitle ? <p className="text-sm text-[var(--prila-muted)]">{subtitle}</p> : null}
          </div>
          <button type="button" className="btn btn-secondary btn-sm min-h-11 min-w-11" aria-label="Close" onClick={onClose}>✕</button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">{children}</div>
      </div>
    </div>
  );
}

/* ───────────── redemptions ───────────── */

type RedemptionRow = {
  id: string; code: string; rideId: string; riderName: string | null; riderPhone: string | null;
  discountPaise: number; status: 'reserved' | 'redeemed' | 'released'; createdAt: string;
};

function RedemptionsModal({ coupon, onClose }: { coupon: Coupon; onClose: () => void }) {
  const [page, setPage] = useState(1);
  const limit = 20;
  const q = useAdminQuery<{ items: RedemptionRow[]; total: number }>(`/admin/coupons/${coupon.id}/redemptions?page=${page}&limit=${limit}`);
  const rows = q.data?.items ?? [];
  const tone = { reserved: 'info', redeemed: 'success', released: 'neutral' } as const;
  return (
    <Modal title={`${coupon.code} redemptions`} subtitle={`${coupon.usedCount} in use · ${offerSummary(coupon)}`} onClose={onClose}>
      <div className="space-y-3 p-4 sm:p-5">
        {q.error ? <div className="alert alert-danger">{q.error}</div> : null}
        {q.loading && rows.length === 0 ? <p className="text-sm text-[var(--prila-muted)]">Loading…</p> : null}
        {!q.loading && rows.length === 0 && !q.error ? (
          <EmptyState title="No redemptions yet" hint="A coupon shows up here as soon as a customer books a ride with it." />
        ) : null}
        {rows.length > 0 ? (
          <>
            <div className="hidden overflow-x-auto sm:block">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr>
                    <th className="px-3 py-2">Customer</th>
                    <th className="px-3 py-2">Discount</th>
                    <th className="px-3 py-2">Status</th>
                    <th className="px-3 py-2">When</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.id}>
                      <td className="px-3 py-2">{r.riderName || '—'} <span className="text-xs text-[var(--prila-muted)]">{r.riderPhone}</span></td>
                      <td className="px-3 py-2 tabular-nums">{formatInr(r.discountPaise)}</td>
                      <td className="px-3 py-2"><Badge tone={tone[r.status]}>{cap(r.status)}</Badge></td>
                      <td className="px-3 py-2">{formatDateTime(r.createdAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="space-y-2 sm:hidden">
              {rows.map((r) => (
                <div key={r.id} className="surface flex items-center justify-between gap-3 p-3 text-sm">
                  <div className="min-w-0">
                    <div className="truncate font-medium text-[var(--prila-ink)]">{r.riderName || r.riderPhone || '—'}</div>
                    <div className="text-xs text-[var(--prila-muted)]">{formatDateTime(r.createdAt)}</div>
                  </div>
                  <div className="text-right">
                    <div className="tabular-nums">{formatInr(r.discountPaise)}</div>
                    <Badge tone={tone[r.status]}>{cap(r.status)}</Badge>
                  </div>
                </div>
              ))}
            </div>
            <Pager page={page} limit={limit} total={q.data?.total ?? 0} onPage={setPage} />
          </>
        ) : null}
      </div>
    </Modal>
  );
}

/* ───────────── reactivate (typed confirmation) ───────────── */

function ReactivateModal({ coupon, onClose, onDone }: { coupon: Coupon; onClose: () => void; onDone: () => void }) {
  const uid = useId();
  const expired = coupon.status === 'expired';
  const exhausted = coupon.status === 'exhausted';
  // Evergreen defaults simply go back to "never expires"; every other expired coupon needs a new end date.
  const needsDate = expired && !coupon.isSystemDefault;
  const [expires, setExpires] = useState(() => toLocalInput(new Date(Date.now() + 7 * 86_400_000).toISOString()));
  const [limit, setLimit] = useState('');
  const [confirm, setConfirm] = useState('');
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const dateOk = !needsDate || (!!expires && new Date(expires).getTime() > Date.now());
  const limitN = Number(limit);
  const limitOk = !exhausted || limit.trim() === '' || (Number.isInteger(limitN) && limitN > coupon.usedCount);
  const canSubmit = confirm.trim().toUpperCase() === 'CONFIRM' && dateOk && limitOk && !saving;

  async function submit() {
    setSaving(true);
    setErr(null);
    try {
      await adminFetch(`/admin/coupons/${coupon.id}/reactivate`, {
        method: 'POST',
        body: JSON.stringify({
          confirmText: confirm.trim(),
          ...(needsDate ? { expiresAt: new Date(expires).toISOString() } : {}),
          ...(exhausted ? { maxTotalUses: limit.trim() ? limitN : null } : {}),
        }),
      });
      toast(`${coupon.code} is on again`);
      onDone();
    } catch (ex) {
      setErr(ex instanceof Error ? ex.message : 'Could not reactivate the coupon');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal title="Reactivate coupon" subtitle={coupon.title} onClose={onClose} narrow>
      <div className="space-y-4 p-4 sm:p-5">
        <div className="surface space-y-1 p-3">
          <div className="font-mono text-[15px] font-semibold text-[var(--prila-ink)]">{coupon.code}</div>
          <p className="text-sm text-[var(--prila-text-2)]">{inactiveReason(coupon)}</p>
        </div>
        {needsDate ? (
          <Field label="New expiry date & time" htmlFor={`${uid}-exp`} error={dateOk ? undefined : 'Pick a time in the future'}>
            <input id={`${uid}-exp`} type="datetime-local" className={inputCls(!dateOk)} value={expires} onChange={(e) => setExpires(e.target.value)} />
          </Field>
        ) : null}
        {exhausted ? (
          <Field label="New max total uses (optional)" htmlFor={`${uid}-lim`} error={limitOk ? undefined : `Must be higher than ${coupon.usedCount} (already used)`} hint="Blank = unlimited.">
            <input id={`${uid}-lim`} className={inputCls(!limitOk)} inputMode="numeric" value={limit} onChange={(e) => setLimit(e.target.value)} placeholder={String(coupon.usedCount + 100)} />
          </Field>
        ) : null}
        <p className="text-sm text-[var(--prila-text)]">
          Customers will be able to use this coupon again and Prila pays the discount. Type <strong>CONFIRM</strong> to continue.
        </p>
        <Field label="Type CONFIRM" htmlFor={`${uid}-cf`}>
          <input id={`${uid}-cf`} className={inputCls()} value={confirm} autoComplete="off" autoCapitalize="characters" onChange={(e) => setConfirm(e.target.value)} placeholder="CONFIRM" />
        </Field>
        {err ? <p className="text-sm text-red-600" role="alert">{err}</p> : null}
      </div>
      <footer className="sticky bottom-0 flex items-center justify-end gap-2 border-t border-[var(--prila-border)] bg-[var(--prila-surface)] px-4 py-3 sm:px-5">
        <button type="button" className="btn btn-secondary min-h-11" onClick={onClose}>Cancel</button>
        <button type="button" className="btn btn-primary min-h-11" disabled={!canSubmit} onClick={() => void submit()}>
          {saving ? 'Reactivating…' : 'Reactivate coupon'}
        </button>
      </footer>
    </Modal>
  );
}

/* ───────────── default coupons: edit limits only ───────────── */

function LimitsModal({ coupon, onClose, onSaved }: { coupon: Coupon; onClose: () => void; onSaved: () => void }) {
  const uid = useId();
  const [maxDiscount, setMaxDiscount] = useState(coupon.maxDiscountPaise != null ? paiseToRupeesInput(coupon.maxDiscountPaise) : '');
  const [minFare, setMinFare] = useState(coupon.minFarePaise ? paiseToRupeesInput(coupon.minFarePaise) : '');
  const [perDay, setPerDay] = useState(coupon.maxUsesPerUserPerDay != null ? String(coupon.maxUsesPerUserPerDay) : '');
  const [total, setTotal] = useState(coupon.maxTotalUses != null ? String(coupon.maxTotalUses) : '');
  const [touched, setTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const posInt = (v: string) => Number.isInteger(Number(v)) && Number(v) >= 1;
  const errors: Record<string, string | undefined> = {
    maxDiscount: !whole(maxDiscount) || Number(maxDiscount) <= 0 ? 'Whole rupees above 0' : undefined,
    minFare: minFare.trim() !== '' && !whole(minFare) ? 'Whole rupees only' : undefined,
    perDay: perDay.trim() !== '' && !posInt(perDay) ? 'At least 1, or blank for no limit' : undefined,
    total: total.trim() !== '' && (!posInt(total) || Number(total) < coupon.usedCount) ? `Whole number, at least ${Math.max(1, coupon.usedCount)}` : undefined,
  };
  const shown = touched ? errors : {};

  async function save() {
    setTouched(true);
    setErr(null);
    if (Object.values(errors).some(Boolean)) return;
    setSaving(true);
    try {
      await adminFetch(`/admin/coupons/${coupon.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          maxDiscountPaise: rupeesToPaise(maxDiscount),
          minFarePaise: minFare.trim() ? rupeesToPaise(minFare) : 0,
          maxUsesPerUserPerDay: perDay.trim() ? Number(perDay) : null,
          maxTotalUses: total.trim() ? Number(total) : null,
        }),
      });
      toast(`${coupon.code} limits updated`);
      onSaved();
    } catch (ex) {
      setErr(ex instanceof Error ? ex.message : 'Save failed');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal title={`Edit limits: ${coupon.code}`} subtitle={ruleSummary(coupon)} onClose={onClose} narrow>
      <div className="space-y-4 p-4 sm:p-5">
        <Field label="Max discount per ride (₹)" htmlFor={`${uid}-max`} error={shown.maxDiscount}>
          <input id={`${uid}-max`} className={inputCls(!!shown.maxDiscount)} inputMode="numeric" value={maxDiscount} onChange={(e) => setMaxDiscount(e.target.value)} />
        </Field>
        <Field label="Minimum fare (₹)" htmlFor={`${uid}-min`} error={shown.minFare} hint="Blank = no minimum.">
          <input id={`${uid}-min`} className={inputCls(!!shown.minFare)} inputMode="numeric" value={minFare} onChange={(e) => setMinFare(e.target.value)} />
        </Field>
        <Field label="Uses per customer per day (IST)" htmlFor={`${uid}-day`} error={shown.perDay} hint="Blank = no daily cap.">
          <input id={`${uid}-day`} className={inputCls(!!shown.perDay)} inputMode="numeric" value={perDay} onChange={(e) => setPerDay(e.target.value)} />
        </Field>
        <Field label="Total uses (all customers)" htmlFor={`${uid}-tot`} error={shown.total} hint="Blank = unlimited.">
          <input id={`${uid}-tot`} className={inputCls(!!shown.total)} inputMode="numeric" value={total} onChange={(e) => setTotal(e.target.value)} />
        </Field>
        <p className="text-xs text-[var(--prila-muted)]">The discount rule ({coupon.discountValue}% off, days and who qualifies) is fixed for default coupons.</p>
        {err ? <p className="text-sm text-red-600" role="alert">{err}</p> : null}
      </div>
      <footer className="sticky bottom-0 flex items-center justify-end gap-2 border-t border-[var(--prila-border)] bg-[var(--prila-surface)] px-4 py-3 sm:px-5">
        <button type="button" className="btn btn-secondary min-h-11" onClick={onClose}>Cancel</button>
        <button type="button" className="btn btn-primary min-h-11" disabled={saving} onClick={() => void save()}>{saving ? 'Saving…' : 'Save limits'}</button>
      </footer>
    </Modal>
  );
}

/* ───────────── create / edit ───────────── */

type Form = {
  code: string; title: string; description: string;
  discountType: 'flat' | 'percentage';
  value: string; // rupees (flat) or percent
  maxDiscount: string; minFare: string;
  startsAt: string; expiresAt: string;
  maxTotalUses: string; maxUsesPerUser: string; maxUsesPerUserPerDay: string;
  daysOfWeek: number[]; requiresShakthi: boolean;
  audience: Coupon['audience'];
  serviceTypes: string[]; citySlugs: string[]; paymentMethods: string[];
  isPublic: boolean; isActive: boolean;
};

const toLocalInput = (iso: string | null) => {
  if (!iso) return '';
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};

function initialForm(c: Coupon | null): Form {
  if (!c) {
    return {
      code: '', title: '', description: '', discountType: 'flat', value: '', maxDiscount: '', minFare: '',
      startsAt: '', expiresAt: '', maxTotalUses: '', maxUsesPerUser: '1', maxUsesPerUserPerDay: '',
      daysOfWeek: [], requiresShakthi: false, audience: 'all',
      serviceTypes: [], citySlugs: [], paymentMethods: [], isPublic: true, isActive: true,
    };
  }
  return {
    code: c.code, title: c.title, description: c.description, discountType: c.discountType,
    value: c.discountType === 'flat' ? paiseToRupeesInput(c.discountValue) : String(c.discountValue),
    maxDiscount: c.maxDiscountPaise != null ? paiseToRupeesInput(c.maxDiscountPaise) : '',
    minFare: c.minFarePaise ? paiseToRupeesInput(c.minFarePaise) : '',
    startsAt: toLocalInput(c.startsAt), expiresAt: toLocalInput(c.expiresAt),
    maxTotalUses: c.maxTotalUses != null ? String(c.maxTotalUses) : '',
    maxUsesPerUser: c.maxUsesPerUser != null ? String(c.maxUsesPerUser) : '',
    maxUsesPerUserPerDay: c.maxUsesPerUserPerDay != null ? String(c.maxUsesPerUserPerDay) : '',
    daysOfWeek: c.daysOfWeek, requiresShakthi: c.requiresShakthi,
    audience: c.audience, serviceTypes: c.serviceTypes, citySlugs: c.citySlugs, paymentMethods: c.paymentMethods,
    isPublic: c.isPublic, isActive: c.isActive,
  };
}

const whole = (rupees: string) => isValidRupees(rupees) && Number.isInteger(Number(rupees));

function validate(f: Form, editing: Coupon | null): Partial<Record<keyof Form, string>> {
  const e: Partial<Record<keyof Form, string>> = {};
  if (!/^[A-Z0-9_-]{3,24}$/.test(f.code)) e.code = '3-24 characters: capital letters, digits, - or _ (no spaces)';
  if (!f.title.trim()) e.title = 'Required';
  const v = Number(f.value);
  if (f.value.trim() === '' || !Number.isFinite(v) || v <= 0) e.value = 'Enter an amount above 0';
  else if (f.discountType === 'percentage' && (!Number.isInteger(v) || v > 100)) e.value = 'Whole percent between 1 and 100';
  else if (f.discountType === 'flat' && !whole(f.value)) e.value = 'Whole rupees only';
  if (f.discountType === 'percentage') {
    if (f.maxDiscount.trim() === '') e.maxDiscount = 'Percentage coupons need a maximum discount';
  }
  if (f.maxDiscount.trim() !== '' && (!whole(f.maxDiscount) || Number(f.maxDiscount) <= 0)) e.maxDiscount = 'Whole rupees above 0';
  if (f.minFare.trim() !== '' && !whole(f.minFare)) e.minFare = 'Whole rupees only';
  if (f.startsAt && f.expiresAt && new Date(f.expiresAt) <= new Date(f.startsAt)) e.expiresAt = 'Expiry must be after the start';
  if (f.maxTotalUses.trim() !== '') {
    const n = Number(f.maxTotalUses);
    if (!Number.isInteger(n) || n < 1) e.maxTotalUses = 'Whole number, at least 1';
    else if (editing && n < editing.usedCount) e.maxTotalUses = `Already used ${editing.usedCount} times`;
  }
  if (f.maxUsesPerUser.trim() !== '' && (!Number.isInteger(Number(f.maxUsesPerUser)) || Number(f.maxUsesPerUser) < 1)) e.maxUsesPerUser = 'At least 1, or blank for no limit';
  if (f.maxUsesPerUserPerDay.trim() !== '' && (!Number.isInteger(Number(f.maxUsesPerUserPerDay)) || Number(f.maxUsesPerUserPerDay) < 1)) e.maxUsesPerUserPerDay = 'At least 1, or blank for no limit';
  return e;
}

function CouponFormModal({ coupon, onClose, onSaved }: { coupon: Coupon | null; onClose: () => void; onSaved: () => void }) {
  const uid = useId();
  const [f, setF] = useState<Form>(() => initialForm(coupon));
  const [touched, setTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const cities = useAdminQuery<{ items: CityRow[] }>('/admin/cities');
  const errors = useMemo(() => validate(f, coupon), [f, coupon]);
  const shown = touched ? errors : {};
  const patch = useCallback((p: Partial<Form>) => setF((cur) => ({ ...cur, ...p })), []);
  const toggleIn = (key: 'serviceTypes' | 'citySlugs' | 'paymentMethods', v: string) =>
    patch({ [key]: f[key].includes(v) ? f[key].filter((x) => x !== v) : [...f[key], v] } as Partial<Form>);

  const preview = {
    discountType: f.discountType,
    discountValue: f.discountType === 'flat' ? rupeesToPaise(f.value || 0) || 0 : Number(f.value) || 0,
    maxDiscountPaise: f.maxDiscount.trim() ? rupeesToPaise(f.maxDiscount) || null : null,
    minFarePaise: f.minFare.trim() ? rupeesToPaise(f.minFare) || 0 : 0,
    audience: f.audience, serviceTypes: f.serviceTypes, citySlugs: f.citySlugs, paymentMethods: f.paymentMethods, isPublic: f.isPublic,
    daysOfWeek: f.daysOfWeek, requiresShakthi: f.requiresShakthi,
  };

  async function save() {
    setTouched(true);
    setErr(null);
    if (Object.keys(errors).length > 0) return;
    setSaving(true);
    const body = {
      ...(coupon ? {} : { code: f.code }),
      title: f.title.trim(),
      description: f.description.trim(),
      discountType: f.discountType,
      discountValue: f.discountType === 'flat' ? rupeesToPaise(f.value) : Number(f.value),
      maxDiscountPaise: f.maxDiscount.trim() ? rupeesToPaise(f.maxDiscount) : null,
      minFarePaise: f.minFare.trim() ? rupeesToPaise(f.minFare) : 0,
      startsAt: f.startsAt ? new Date(f.startsAt).toISOString() : null,
      expiresAt: f.expiresAt ? new Date(f.expiresAt).toISOString() : null,
      maxTotalUses: f.maxTotalUses.trim() ? Number(f.maxTotalUses) : null,
      maxUsesPerUser: f.maxUsesPerUser.trim() ? Number(f.maxUsesPerUser) : null,
      maxUsesPerUserPerDay: f.maxUsesPerUserPerDay.trim() ? Number(f.maxUsesPerUserPerDay) : null,
      daysOfWeek: f.daysOfWeek,
      requiresShakthi: f.requiresShakthi,
      audience: f.audience,
      serviceTypes: f.serviceTypes,
      citySlugs: f.citySlugs,
      paymentMethods: f.paymentMethods,
      isPublic: f.isPublic,
      // Switching an existing coupon on goes through Reactivate (typed confirmation), never through Save.
      ...(coupon ? {} : { isActive: f.isActive }),
    };
    try {
      await adminFetch(coupon ? `/admin/coupons/${coupon.id}` : '/admin/coupons', {
        method: coupon ? 'PATCH' : 'POST',
        body: JSON.stringify(body),
      });
      toast(coupon ? `${f.code} updated` : `${f.code} created`);
      onSaved();
    } catch (ex) {
      setErr(ex instanceof Error ? ex.message : 'Save failed');
    } finally {
      setSaving(false);
    }
  }

  const chip = (on: boolean) =>
    `btn btn-sm min-h-10 ${on ? 'btn-primary' : 'btn-secondary'}`;

  return (
    <Modal title={coupon ? `Edit ${coupon.code}` : 'Create coupon'} onClose={onClose}>
      <div className="grid gap-5 p-4 sm:p-5 md:grid-cols-[1fr_260px]">
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Code" htmlFor={`${uid}-code`} error={shown.code} hint={coupon ? 'The code cannot change after creation.' : 'Customers type this. Capital letters, no spaces.'}>
              <input id={`${uid}-code`} className={inputCls(!!shown.code)} value={f.code} disabled={!!coupon} maxLength={24}
                onChange={(e) => patch({ code: e.target.value.toUpperCase().replace(/\s+/g, '') })} placeholder="WELCOME50" />
            </Field>
            <Field label="Title" htmlFor={`${uid}-title`} error={shown.title} counter={`${f.title.length}/60`}>
              <input id={`${uid}-title`} className={inputCls(!!shown.title)} value={f.title} maxLength={60}
                onChange={(e) => patch({ title: e.target.value })} placeholder="Welcome offer" />
            </Field>
          </div>
          <Field label="Description" htmlFor={`${uid}-desc`} counter={`${f.description.length}/200`}>
            <input id={`${uid}-desc`} className={inputCls()} value={f.description} maxLength={200}
              onChange={(e) => patch({ description: e.target.value })} placeholder="Shown under the coupon in the app" />
          </Field>

          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Type" htmlFor={`${uid}-type`}>
              <select id={`${uid}-type`} className={inputCls()} value={f.discountType}
                onChange={(e) => patch({ discountType: e.target.value as Form['discountType'] })}>
                <option value="flat">Flat (₹ off)</option>
                <option value="percentage">Percentage (% off)</option>
              </select>
            </Field>
            <Field label={f.discountType === 'flat' ? 'Discount (₹)' : 'Discount (%)'} htmlFor={`${uid}-val`} error={shown.value}>
              <input id={`${uid}-val`} className={inputCls(!!shown.value)} inputMode="numeric" value={f.value}
                onChange={(e) => patch({ value: e.target.value })} placeholder={f.discountType === 'flat' ? '30' : '20'} />
            </Field>
            <Field label={f.discountType === 'percentage' ? 'Max discount (₹)' : 'Max discount (₹, optional)'} htmlFor={`${uid}-max`} error={shown.maxDiscount}>
              <input id={`${uid}-max`} className={inputCls(!!shown.maxDiscount)} inputMode="numeric" value={f.maxDiscount}
                onChange={(e) => patch({ maxDiscount: e.target.value })} placeholder="50" />
            </Field>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Minimum fare (₹)" htmlFor={`${uid}-min`} error={shown.minFare} hint="Blank = no minimum.">
              <input id={`${uid}-min`} className={inputCls(!!shown.minFare)} inputMode="numeric" value={f.minFare}
                onChange={(e) => patch({ minFare: e.target.value })} placeholder="0" />
            </Field>
            <Field label="Audience" htmlFor={`${uid}-aud`} hint="Students need an approved, unexpired Student ID.">
              <select id={`${uid}-aud`} className={inputCls()} value={f.audience} onChange={(e) => patch({ audience: e.target.value as Form['audience'] })}>
                <option value="all">Everyone</option>
                <option value="new_users">New users (no completed ride)</option>
                <option value="students">Verified students</option>
              </select>
            </Field>
            <Field label="Starts" htmlFor={`${uid}-st`} hint="Blank = starts now.">
              <input id={`${uid}-st`} type="datetime-local" className={inputCls()} value={f.startsAt} onChange={(e) => patch({ startsAt: e.target.value })} />
            </Field>
            <Field label="Expires" htmlFor={`${uid}-ex`} error={shown.expiresAt} hint="Blank = never expires.">
              <input id={`${uid}-ex`} type="datetime-local" className={inputCls(!!shown.expiresAt)} value={f.expiresAt} onChange={(e) => patch({ expiresAt: e.target.value })} />
            </Field>
            <Field label="Total uses" htmlFor={`${uid}-tot`} error={shown.maxTotalUses} hint="Blank = unlimited.">
              <input id={`${uid}-tot`} className={inputCls(!!shown.maxTotalUses)} inputMode="numeric" value={f.maxTotalUses}
                onChange={(e) => patch({ maxTotalUses: e.target.value })} placeholder="500" />
            </Field>
            <Field label="Uses per customer" htmlFor={`${uid}-per`} error={shown.maxUsesPerUser} hint="Blank = unlimited.">
              <input id={`${uid}-per`} className={inputCls(!!shown.maxUsesPerUser)} inputMode="numeric" value={f.maxUsesPerUser}
                onChange={(e) => patch({ maxUsesPerUser: e.target.value })} />
            </Field>
            <Field label="Uses per customer per day (IST)" htmlFor={`${uid}-day`} error={shown.maxUsesPerUserPerDay} hint="Blank = no daily cap.">
              <input id={`${uid}-day`} className={inputCls(!!shown.maxUsesPerUserPerDay)} inputMode="numeric" value={f.maxUsesPerUserPerDay}
                onChange={(e) => patch({ maxUsesPerUserPerDay: e.target.value })} />
            </Field>
          </div>

          <fieldset>
            <legend className="mb-1 text-sm font-medium text-[var(--prila-text-2)]">Days of week (IST) <span className="font-normal text-[var(--prila-muted)]">(none selected = every day)</span></legend>
            <div className="flex flex-wrap gap-2">
              {DAY_NAMES.map((d, i) => (
                <button key={d} type="button" aria-pressed={f.daysOfWeek.includes(i)} className={chip(f.daysOfWeek.includes(i))}
                  onClick={() => patch({ daysOfWeek: f.daysOfWeek.includes(i) ? f.daysOfWeek.filter((x) => x !== i) : [...f.daysOfWeek, i].sort() })}>
                  {d.slice(0, 3)}
                </button>
              ))}
            </div>
          </fieldset>
          <fieldset>
            <legend className="mb-1 text-sm font-medium text-[var(--prila-text-2)]">Services <span className="font-normal text-[var(--prila-muted)]">(none selected = all)</span></legend>
            <div className="flex flex-wrap gap-2">
              {SERVICES.map((s) => (
                <button key={s} type="button" aria-pressed={f.serviceTypes.includes(s)} className={chip(f.serviceTypes.includes(s))} onClick={() => toggleIn('serviceTypes', s)}>{cap(s)}</button>
              ))}
            </div>
          </fieldset>
          <fieldset>
            <legend className="mb-1 text-sm font-medium text-[var(--prila-text-2)]">Cities <span className="font-normal text-[var(--prila-muted)]">(none selected = all)</span></legend>
            <div className="flex flex-wrap gap-2">
              {(cities.data?.items ?? []).map((c) => (
                <button key={c.slug} type="button" aria-pressed={f.citySlugs.includes(c.slug)} className={chip(f.citySlugs.includes(c.slug))} onClick={() => toggleIn('citySlugs', c.slug)}>{c.name}</button>
              ))}
              {cities.loading ? <span className="text-xs text-[var(--prila-muted)]">Loading cities…</span> : null}
            </div>
          </fieldset>
          <fieldset>
            <legend className="mb-1 text-sm font-medium text-[var(--prila-text-2)]">Payment <span className="font-normal text-[var(--prila-muted)]">(none selected = all)</span></legend>
            <div className="flex flex-wrap gap-2">
              {PAYMENTS.map((p) => (
                <button key={p} type="button" aria-pressed={f.paymentMethods.includes(p)} className={chip(f.paymentMethods.includes(p))} onClick={() => toggleIn('paymentMethods', p)}>{p.toUpperCase()}</button>
              ))}
            </div>
          </fieldset>

          <div className="flex flex-wrap gap-x-8 gap-y-3 border-t border-[var(--prila-border)] pt-4">
            <label className="flex items-center gap-3 text-sm text-[var(--prila-text)]">
              <Toggle checked={f.isPublic} label="Show in the app's offers list" onChange={(v) => patch({ isPublic: v })} />
              Public (listed in the app)
            </label>
            <label className="flex items-center gap-3 text-sm text-[var(--prila-text)]">
              <Toggle checked={f.requiresShakthi} label="Prila Shakthi rides only" onChange={(v) => patch({ requiresShakthi: v })} />
              Prila Shakthi rides only
            </label>
            {coupon ? null : (
              <label className="flex items-center gap-3 text-sm text-[var(--prila-text)]">
                <Toggle checked={f.isActive} label="Start active" onChange={(v) => patch({ isActive: v })} />
                Start active
              </label>
            )}
          </div>
        </div>

        <aside className="md:sticky md:top-0 md:self-start">
          <p className="mb-2 text-xs font-medium uppercase tracking-wide text-[var(--prila-muted)]">Preview</p>
          <div className="surface space-y-2 border-dashed p-4">
            <div className="flex items-center gap-2">
              <Ticket size={18} strokeWidth={1.85} aria-hidden={true} className="text-[var(--prila-purple)]" />
              <span className="font-mono text-[15px] font-semibold text-[var(--prila-ink)]">{f.code || 'CODE'}</span>
            </div>
            <p className="text-sm font-medium text-[var(--prila-text)]">{f.title || 'Coupon title'}</p>
            <p className="text-lg font-semibold text-[var(--prila-purple)]">{offerSummary(preview)}</p>
            {f.description ? <p className="text-xs text-[var(--prila-muted)]">{f.description}</p> : null}
            <Pills c={preview} />
            {f.expiresAt ? <p className="text-xs text-[var(--prila-muted)]">Expires {formatDateTime(f.expiresAt)}</p> : null}
            {f.daysOfWeek.length > 0 ? <p className="text-xs text-[var(--prila-muted)]">{daysText(f.daysOfWeek)}</p> : null}
          </div>
        </aside>
      </div>

      <footer className="sticky bottom-0 flex flex-wrap items-center justify-end gap-2 border-t border-[var(--prila-border)] bg-[var(--prila-surface)] px-4 py-3 sm:px-5">
        {err ? <p className="mr-auto text-sm text-red-600" role="alert">{err}</p> : touched && Object.keys(errors).length > 0 ? <p className="mr-auto text-sm text-red-600" role="alert">Fix the highlighted fields.</p> : null}
        <button type="button" className="btn btn-secondary min-h-11" onClick={onClose}>Cancel</button>
        <button type="button" className="btn btn-primary min-h-11" disabled={saving} onClick={() => void save()}>
          {saving ? 'Saving…' : coupon ? 'Save changes' : 'Create coupon'}
        </button>
      </footer>
    </Modal>
  );
}
