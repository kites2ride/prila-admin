import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { Menu, Minus, Plus, Search, X } from 'lucide-react';
import { navigate, type RouteId } from '../lib/pathRouter';
import { ProfileMenu } from './ProfileMenu';
import { useKycPending } from '../lib/kycAlerts';
import { useSosMonitor, useSosState } from '../lib/sosAlerts';
import { NAV_GROUPS, iconFor } from '../lib/nav';
import { CommandPalette } from './CommandPalette';
import { Toaster } from './Toaster';
import { PINNED_NAV_KEY } from '../lib/session';
import { AmbientGrid } from './AmbientGrid';
import { PrilaLogo } from './PrilaLogo';
import { useMediaQuery } from '../lib/useMediaQuery';

type Props = {
  route: RouteId;
  children: ReactNode;
};

const PINNED_GROUP = 'Operations';
const HOVER_OPEN_MS = 120;
const HOVER_CLOSE_MS = 200;

/** Hover-to-peek only where a hover-capable pointer exists; touch devices open and close strictly on tap. */
const canHover = () => window.matchMedia('(hover: hover)').matches;

function loadPinned(): Record<string, boolean> {
  const state: Record<string, boolean> = {};
  try {
    const raw = JSON.parse(sessionStorage.getItem(PINNED_NAV_KEY) ?? '[]');
    if (Array.isArray(raw)) {
      for (const g of NAV_GROUPS) if (g.label !== PINNED_GROUP && raw.includes(g.label)) state[g.label] = true;
    }
  } catch {
    /* fall back to all collapsed */
  }
  return state;
}

export function Shell({ route, children }: Props) {
  const kycPending = useKycPending();
  useSosMonitor();
  const sosOpen = useSosState().openCount;
  // pinned = held open by the admin (+ / −). peek = open only while the pointer is over the group.
  const [pinned, setPinned] = useState<Record<string, boolean>>(loadPinned);
  const [peek, setPeek] = useState<Record<string, boolean>>({});
  const timers = useRef<Record<string, { open?: number; close?: number }>>({});
  const [menuOpen, setMenuOpen] = useState(false);
  const isDesktop = useMediaQuery('(min-width: 1024px)');
  const closeBtn = useRef<HTMLButtonElement>(null);
  const menuBtn = useRef<HTMLButtonElement>(null);

  // Drawer: Escape closes, page scroll locks, focus moves in; leaving mobile width or changing page closes it.
  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    closeBtn.current?.focus();
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
      menuBtn.current?.focus();
    };
  }, [menuOpen]);
  useEffect(() => {
    if (isDesktop) setMenuOpen(false);
  }, [isDesktop]);
  useEffect(() => {
    setMenuOpen(false);
  }, [route]);

  useEffect(() => {
    try {
      sessionStorage.setItem(PINNED_NAV_KEY, JSON.stringify(Object.keys(pinned).filter((k) => pinned[k])));
    } catch {
      /* storage unavailable */
    }
  }, [pinned]);

  useEffect(() => {
    const t = timers.current;
    return () => {
      for (const entry of Object.values(t)) {
        window.clearTimeout(entry.open);
        window.clearTimeout(entry.close);
      }
    };
  }, []);

  const clearTimers = (label: string) => {
    const t = (timers.current[label] ??= {});
    window.clearTimeout(t.open);
    window.clearTimeout(t.close);
    return t;
  };
  // Hover-intent: open after 120 ms, close after a 200 ms grace. Mouse only; touch and keyboard use the click.
  const hoverIn = (label: string, e: PointerEvent<HTMLElement>) => {
    if (e.pointerType !== 'mouse' || !canHover()) return;
    const t = clearTimers(label);
    t.open = window.setTimeout(() => setPeek((p) => (p[label] ? p : { ...p, [label]: true })), HOVER_OPEN_MS);
  };
  const hoverOut = (label: string, e: PointerEvent<HTMLElement>) => {
    if (e.pointerType !== 'mouse' || !canHover()) return;
    const t = clearTimers(label);
    t.close = window.setTimeout(() => setPeek((p) => (p[label] ? { ...p, [label]: false } : p)), HOVER_CLOSE_MS);
  };
  const togglePin = (label: string) => {
    clearTimers(label);
    if (pinned[label]) {
      setPinned((p) => ({ ...p, [label]: false }));
      setPeek((p) => ({ ...p, [label]: false })); // unpin = collapse right away
    } else {
      setPinned((p) => ({ ...p, [label]: true }));
    }
  };

  const brand = (
    <>
      <PrilaLogo variant="compact" height={28} />
      <span className="rounded-md bg-[var(--prila-purple-soft)] px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--prila-purple)]">
        Ops
      </span>
    </>
  );

  /** One nav, two homes: the fixed desktop sidebar and the mobile drawer. `mobile` = tap-only, 44px rows, no hover-peek. */
  const renderNav = (mobile: boolean) => (
    <nav
      aria-label="Main"
      className={`flex-1 overflow-y-auto overflow-x-hidden overscroll-contain px-3 ${mobile ? 'pb-6' : 'pb-4'}`}
    >
      {NAV_GROUPS.map((group) => {
        const isPinnedGroup = group.label === PINNED_GROUP;
        const held = !!pinned[group.label];
        const open = isPinnedGroup || held || (!mobile && !!peek[group.label]);
        const hasActive = group.items.some((i) => i.id === route);
        return (
          <div
            key={group.label}
            onPointerEnter={isPinnedGroup || mobile ? undefined : (e) => hoverIn(group.label, e)}
            onPointerLeave={isPinnedGroup || mobile ? undefined : (e) => hoverOut(group.label, e)}
            className={`mb-2 ${group.divider ? 'mt-1 border-t border-[var(--prila-border-soft)] pt-3' : ''}`}
          >
            {isPinnedGroup ? (
              <div className="px-3 pb-1 text-xs font-medium text-slate-400">{group.label}</div>
            ) : (
              <button
                type="button"
                aria-expanded={open}
                aria-pressed={held}
                title={held ? 'Collapse' : 'Expand'}
                onClick={() => togglePin(group.label)}
                className={`flex w-full items-center justify-between rounded-md px-3 text-xs font-medium transition-colors duration-150 hover:bg-slate-100 hover:text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--prila-purple)] ${
                  mobile ? 'min-h-11' : 'py-1'
                } ${hasActive && !open ? 'text-[var(--prila-purple)]' : 'text-slate-400'}`}
              >
                <span className="flex items-center gap-1.5">
                  {group.label}
                  {hasActive && !open ? (
                    <span
                      className="h-1.5 w-1.5 rounded-full bg-[var(--prila-purple)]"
                      aria-label="Contains the current page"
                    />
                  ) : null}
                </span>
                <span className="nav-toggle-icon" data-pinned={held} aria-hidden={true}>
                  <Plus size={14} strokeWidth={2} className="nav-toggle-plus" />
                  <Minus size={14} strokeWidth={2} className="nav-toggle-minus" />
                </span>
              </button>
            )}
            <div className="nav-collapse" data-open={open}>
              <div className="nav-collapse-inner space-y-0.5">
                {group.items.map((item) => {
                  const active = route === item.id;
                  const Icon = iconFor(item.id);
                  return (
                    <button
                      key={item.id}
                      type="button"
                      aria-current={active ? 'page' : undefined}
                      onClick={() => {
                        setMenuOpen(false);
                        navigate(item.id);
                      }}
                      className={`block w-full rounded-md px-2.5 text-left text-[13px] whitespace-nowrap transition-colors duration-150 ${
                        mobile ? 'min-h-11 py-2 text-sm' : 'py-1.5'
                      } ${
                        active
                          ? 'bg-[var(--prila-purple-soft)] font-semibold text-[var(--prila-purple)]'
                          : 'font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                      }`}
                    >
                      <span className="flex items-center gap-2.5">
                        <Icon
                          size={16}
                          strokeWidth={1.85}
                          aria-hidden={true}
                          className={active ? 'text-[var(--prila-purple)]' : 'text-slate-500'}
                        />
                        <span className="flex-1">{item.label}</span>
                        {item.id === 'kyc' && kycPending ? (
                          <span
                            className="min-w-5 rounded-full bg-red-600 px-1.5 text-center text-[11px] font-semibold leading-5 text-white"
                            aria-label={`${kycPending} waiting for review`}
                          >
                            {kycPending > 99 ? '99+' : kycPending}
                          </span>
                        ) : null}
                        {item.id === 'sos' && sosOpen ? (
                          <span
                            className="min-w-5 rounded-full bg-red-600 px-1.5 text-center text-[11px] font-semibold leading-5 text-white"
                            aria-label={`${sosOpen} open SOS alerts`}
                          >
                            {sosOpen > 99 ? '99+' : sosOpen}
                          </span>
                        ) : null}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        );
      })}
    </nav>
  );

  const openPalette = () => window.dispatchEvent(new Event('prila:palette'));

  return (
    <div className="min-h-dvh overflow-x-clip bg-[var(--prila-bg)] lg:grid lg:grid-cols-[248px_1fr]">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:rounded-lg focus:bg-[var(--prila-ink)] focus:px-3 focus:py-2 focus:text-sm focus:text-white"
      >
        Skip to content
      </a>

      {/* Desktop sidebar (>= lg) */}
      <aside className="hidden border-r border-[var(--prila-border)] bg-[var(--prila-surface)] lg:sticky lg:top-0 lg:flex lg:h-dvh lg:flex-col">
        <div className="flex items-center gap-3 px-5 py-5">{brand}</div>
        <div className="px-3 pb-3">
          <button
            type="button"
            onClick={openPalette}
            className="flex w-full items-center justify-between rounded-lg border border-[var(--prila-border)] bg-[var(--prila-surface-2)] px-3 py-1.5 text-[13px] text-slate-500 hover:border-slate-300"
          >
            Jump to…
            <kbd className="rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-semibold text-slate-500">
              Ctrl K
            </kbd>
          </button>
        </div>
        {renderNav(false)}
        <div className="mono border-t border-[var(--prila-border-soft)] px-5 py-3 text-[11px] text-slate-400">
          Prila Admin v{__APP_VERSION__}
        </div>
      </aside>

      {/* Mobile drawer (< lg): always mounted so it can slide; inert + invisible while closed */}
      <div className={`fixed inset-0 z-50 lg:hidden ${menuOpen ? '' : 'pointer-events-none invisible delay-200'} transition-[visibility]`}>
        <div
          onClick={() => setMenuOpen(false)}
          aria-hidden="true"
          className={`absolute inset-0 bg-black/50 transition-opacity duration-200 ${menuOpen ? 'opacity-100' : 'opacity-0'}`}
        />
        <aside
          id="mobile-nav"
          role="dialog"
          aria-modal="true"
          aria-label="Navigation"
          inert={!menuOpen}
          className={`absolute inset-y-0 left-0 flex h-dvh w-[min(20rem,calc(100%-3rem))] flex-col border-r border-[var(--prila-border)] bg-[var(--prila-surface)] shadow-[var(--prila-shadow-pop)] transition-transform duration-200 ease-out ${
            menuOpen ? 'translate-x-0' : '-translate-x-full'
          }`}
        >
          <div className="flex items-center justify-between gap-3 px-4 py-2">
            <div className="flex items-center gap-3">{brand}</div>
            <button
              ref={closeBtn}
              type="button"
              aria-label="Close menu"
              onClick={() => setMenuOpen(false)}
              className="flex h-11 w-11 items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100"
            >
              <X size={20} aria-hidden={true} />
            </button>
          </div>
          {renderNav(true)}
          <div className="mono border-t border-[var(--prila-border-soft)] px-5 py-3 text-[11px] text-slate-400">
            Prila Admin v{__APP_VERSION__}
          </div>
        </aside>
      </div>

      <CommandPalette />
      <Toaster />
      <div className="relative min-w-0">
        <AmbientGrid />
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-2 border-b border-[var(--prila-border)] bg-[var(--prila-bg)]/90 px-2 backdrop-blur sm:px-4 md:px-8 lg:justify-end">
          <div className="flex min-w-0 items-center gap-1 lg:hidden">
            <button
              ref={menuBtn}
              type="button"
              aria-label={sosOpen ? `Open menu, ${sosOpen} open SOS alerts` : 'Open menu'}
              aria-expanded={menuOpen}
              aria-controls="mobile-nav"
              onClick={() => setMenuOpen(true)}
              className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-[var(--prila-ink)] hover:bg-slate-100"
            >
              <Menu size={22} aria-hidden={true} />
              {sosOpen ? (
                <span
                  aria-hidden={true}
                  className="absolute right-0 top-0 min-w-5 rounded-full bg-red-600 px-1.5 text-center text-[11px] font-semibold leading-5 text-white"
                >
                  {sosOpen > 99 ? '99+' : sosOpen}
                </span>
              ) : null}
            </button>
            <div className="flex items-center gap-2">{brand}</div>
          </div>
          <div className="flex items-center gap-1 sm:gap-2">
            <button
              type="button"
              aria-label="Search pages"
              onClick={openPalette}
              className="flex h-11 w-11 items-center justify-center rounded-lg text-[var(--prila-ink)] hover:bg-slate-100 lg:hidden"
            >
              <Search size={20} aria-hidden={true} />
            </button>
            <ProfileMenu />
          </div>
        </header>
        <main id="main" className="relative min-w-0 p-4 md:p-8">
          <div className="mx-auto max-w-[1400px]">{children}</div>
        </main>
      </div>
    </div>
  );
}
