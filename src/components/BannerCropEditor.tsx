import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Cropper, { type Area, type Point } from 'react-easy-crop';
import { CANONICAL, centeredCrop, formatBytes, type BannerRatio, type CropRect } from '../lib/bannerImage';
import { blobLabel, renderBanner, type FitBackground, type LoadedImage, type RenderSettings } from '../lib/bannerRender';

type Props = {
  image: LoadedImage;
  /** URL the cropper displays (object URL of the original, or the remote URL). */
  imageUrl: string;
  ratio: BannerRatio;
  initial: RenderSettings;
  onApply: (s: RenderSettings) => void;
  onCancel: () => void;
};

const BACKGROUNDS: { id: FitBackground; label: string }[] = [
  { id: 'blur-dark', label: 'Blur (darker)' },
  { id: 'blur-light', label: 'Blur (lighter)' },
  { id: 'edge', label: 'Edge colour' },
  { id: 'black', label: 'Solid black' },
  { id: 'white', label: 'Solid white' },
];

const FOCUSABLE = 'button:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Crop & Fit overlay: Fill & Crop (pan/zoom locked to the placement ratio) or Fit (whole image on a filled canvas). */
export function BannerCropEditor({ image, imageUrl, ratio, initial, onApply, onCancel }: Props) {
  const uid = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const [mode, setMode] = useState<'fill' | 'fit'>(initial.mode);
  const [bg, setBg] = useState<FitBackground>(initial.mode === 'fit' ? initial.background : 'blur-dark');
  const [crop, setCrop] = useState<Point>({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(1);
  const [pixels, setPixels] = useState<CropRect | null>(initial.mode === 'fill' ? initial.crop : null);
  const [frameW, setFrameW] = useState(0);
  const [badge, setBadge] = useState('');
  const [fitPreview, setFitPreview] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { w: outW, h: outH } = CANONICAL[ratio];
  const initialArea = pixels ?? undefined;

  // Focus in, restore focus out, Escape cancels (without closing the ad modal beneath), Tab stays inside.
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    dialogRef.current?.focus();
    return () => prev?.focus?.();
  }, []);
  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, []);

  useEffect(() => {
    const el = frameRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setFrameW(el.clientWidth));
    ro.observe(el);
    setFrameW(el.clientWidth);
    return () => ro.disconnect();
  }, [mode]);

  const settings = useCallback((): RenderSettings => {
    if (mode === 'fit') return { mode: 'fit', background: bg };
    return { mode: 'fill', crop: pixels ?? centeredCrop(image.width, image.height, ratio) };
  }, [mode, bg, pixels, image, ratio]);

  // Live output badge (real encoded size), debounced; also the preview for Fit mode.
  useEffect(() => {
    let dead = false;
    let url: string | null = null;
    const t = window.setTimeout(() => {
      renderBanner(image, ratio, settings())
        .then((b) => {
          if (dead) return;
          setBadge(`${outW} × ${outH} px · ${blobLabel(b)} · ${formatBytes(b.size)}`);
          if (mode === 'fit') {
            url = URL.createObjectURL(b);
            setFitPreview(url);
          }
        })
        .catch(() => !dead && setBadge('Preview unavailable'));
    }, 250);
    return () => {
      dead = true;
      window.clearTimeout(t);
      if (url) window.setTimeout(() => URL.revokeObjectURL(url!), 0);
    };
  }, [image, ratio, settings, mode, outW, outH]);

  function reset() {
    setCrop({ x: 0, y: 0 });
    setZoom(1);
  }

  function apply() {
    setBusy(true);
    onApply(settings());
  }

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      onCancel();
      return;
    }
    if (e.key !== 'Tab') return;
    const items = Array.from(dialogRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? []);
    if (items.length === 0) return;
    const first = items[0]!;
    const last = items[items.length - 1]!;
    const active = document.activeElement;
    if (e.shiftKey && (active === first || active === dialogRef.current)) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && active === last) {
      e.preventDefault();
      first.focus();
    }
  };

  const tab = (m: 'fill' | 'fit', label: string) => (
    <button
      type="button"
      role="radio"
      aria-checked={mode === m}
      onClick={() => setMode(m)}
      className={`min-h-11 flex-1 rounded-lg border px-3 text-sm font-medium ${
        mode === m ? 'border-[var(--prila-purple)] bg-[var(--prila-purple)]/5 text-[var(--prila-purple)]' : 'border-[var(--prila-border)] text-slate-700'
      }`}
    >
      {label}
    </button>
  );

  return createPortal(
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center overscroll-contain bg-black/60 p-3"
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
      onKeyDown={onKeyDown}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${uid}-t`}
        className="flex max-h-[95dvh] w-full max-w-3xl flex-col rounded-xl border border-[var(--prila-border)] bg-white shadow-[var(--prila-shadow-pop)] outline-none"
      >
        <div className="border-b border-[var(--prila-border)] px-5 py-3">
          <h2 id={`${uid}-t`} className="text-base font-semibold text-[var(--prila-ink)]">Crop &amp; Fit · {ratio}</h2>
          <p className="text-xs text-slate-500">Frame the banner. The saved image is always exactly {outW} × {outH} px.</p>
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
          <div role="radiogroup" aria-label="Mode" className="flex gap-2">
            {tab('fill', 'Fill & Crop')}
            {tab('fit', 'Fit (Smart Blur)')}
          </div>

          <div
            ref={frameRef}
            className="relative mx-auto w-full overflow-hidden rounded-lg bg-slate-900"
            style={{ aspectRatio: `${outW} / ${outH}`, maxWidth: ratio === '16:9' ? '38rem' : '100%' }}
          >
            {mode === 'fill' && frameW > 0 ? (
              <Cropper
                image={imageUrl}
                crop={crop}
                zoom={zoom}
                minZoom={1}
                maxZoom={3}
                aspect={outW / outH}
                cropSize={{ width: frameW, height: (frameW * outH) / outW }}
                showGrid={false}
                zoomWithScroll
                initialCroppedAreaPixels={initialArea}
                onCropChange={setCrop}
                onZoomChange={setZoom}
                onCropComplete={(_a: Area, px: Area) =>
                  setPixels({ x: Math.round(px.x), y: Math.round(px.y), width: Math.round(px.width), height: Math.round(px.height) })
                }
                style={{ cropAreaStyle: { border: 'none', boxShadow: 'none', color: 'transparent' } }}
              />
            ) : null}
            {mode === 'fit' ? (
              fitPreview ? <img src={fitPreview} alt="Fit preview" className="absolute inset-0 h-full w-full" /> : (
                <div className="absolute inset-0 flex items-center justify-center text-sm text-slate-300" role="status">Rendering…</div>
              )
            ) : null}
            {/* Text-safe margin: keep logos and text inside the dashed line; the app rounds the outer corners. */}
            <div aria-hidden="true" className="pointer-events-none absolute inset-0 rounded-xl ring-1 ring-white/40" />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute rounded-md border border-dashed border-white/80"
              style={{ inset: '6% 3.5%' }}
            />
            {/* Where the app's "Sponsored" tag sits (top-right, 6dp in, on a ~328dp-wide banner): keep key text out from under it. */}
            {frameW > 0 ? (
              <span
                aria-hidden="true"
                className="pointer-events-none absolute rounded-full border border-white/50 bg-white/60 font-medium leading-none text-slate-600"
                style={{
                  top: (6 * frameW) / 328,
                  right: (6 * frameW) / 328,
                  fontSize: (11 * frameW) / 328,
                  padding: `${(3 * frameW) / 328}px ${(6 * frameW) / 328}px`,
                }}
              >
                Sponsored
              </span>
            ) : null}
          </div>
          <p className="text-center text-xs text-slate-500">Dashed line = text-safe margin (rounded corners in the app). Keep text clear of the “Sponsored” tag. <span className="font-mono">{badge || '…'}</span></p>

          {mode === 'fill' ? (
            <div className="flex flex-wrap items-center gap-3">
              <label htmlFor={`${uid}-z`} className="text-sm font-medium text-slate-700">Zoom {zoom.toFixed(1)}×</label>
              <input
                id={`${uid}-z`}
                type="range"
                min={1}
                max={3}
                step={0.01}
                value={zoom}
                onChange={(e) => setZoom(Number(e.target.value))}
                className="h-11 min-w-40 flex-1"
              />
              <button type="button" className="btn btn-secondary min-h-11" onClick={reset}>Reset / Center</button>
            </div>
          ) : (
            <div>
              <label htmlFor={`${uid}-bg`} className="text-sm font-medium text-slate-700">Empty space is filled with</label>
              <select id={`${uid}-bg`} className="field mt-1 min-h-11 w-full sm:w-64" value={bg} onChange={(e) => setBg(e.target.value as FitBackground)}>
                {BACKGROUNDS.map((b) => <option key={b.id} value={b.id}>{b.label}</option>)}
              </select>
              <p className="mt-1 text-xs text-slate-500">The whole image is kept, so nothing is cut off.</p>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--prila-border)] px-5 py-3">
          <span className="badge font-mono">{badge || '…'}</span>
          <div className="flex gap-2">
            <button type="button" className="btn btn-secondary min-h-11" onClick={onCancel}>Cancel</button>
            <button type="button" className="btn btn-primary min-h-11" disabled={busy} onClick={apply}>Apply crop</button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
