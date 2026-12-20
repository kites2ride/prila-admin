/**
 * The ONLY way to show the Prila logo in the admin panel. Official artwork only
 * (3-swoosh mark + italic `prila` with gradient `i` + optional tagline). Never
 * redraw it with text or CSS. Masters + generator: docs/brand/.
 *
 * Variants:
 *   full     stacked mark + prila + "Your Ride to Freedom"  (login hero)
 *   compact  horizontal mark + prila, no tagline             (sidebar, headers)
 *   mark     3-swoosh icon only                              (small badges)
 *
 * `tone` picks the artwork: "auto" follows the panel theme (data-theme on <html>,
 * see .logo-on-light / .logo-on-dark in index.css), "dark" forces white-text
 * artwork for dark surfaces, "light" forces dark-text artwork for light surfaces.
 */
export type PrilaLogoVariant = 'full' | 'compact' | 'mark';
export type PrilaLogoTone = 'auto' | 'light' | 'dark';

type Props = {
  variant?: PrilaLogoVariant;
  tone?: PrilaLogoTone;
  /** Rendered height in px. Defaults: full 160, compact 28, mark 32. */
  height?: number;
  className?: string;
};

const DEFAULT_HEIGHT: Record<PrilaLogoVariant, number> = { full: 160, compact: 28, mark: 32 };

function src(variant: PrilaLogoVariant, tone: 'light' | 'dark') {
  return variant === 'mark' ? '/brand/prila-mark.png' : `/brand/prila-logo-${variant}-${tone}.png`;
}

export function PrilaLogo({ variant = 'compact', tone = 'auto', height, className = '' }: Props) {
  const h = height ?? DEFAULT_HEIGHT[variant];
  const img = (t: 'light' | 'dark', extra: string) => (
    <img src={src(variant, t)} alt="Prila" style={{ height: h }} className={`w-auto ${extra} ${className}`} />
  );
  if (variant === 'mark' || tone !== 'auto') return img(tone === 'dark' ? 'dark' : 'light', '');
  return (
    <>
      {img('light', 'logo-on-light')}
      {img('dark', 'logo-on-dark')}
    </>
  );
}
