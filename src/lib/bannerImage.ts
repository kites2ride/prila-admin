/**
 * Pure helpers for ad banner sizing (no DOM). The canvas work lives in bannerRender.ts.
 * Server contract (prila-backend ads/service.ts): ratio within ±3% of the slot's ratio, PNG/JPG/WEBP,
 * upload <= 5 MB; the server downsizes to <= 1280 px wide and re-encodes WebP <= 250 KB.
 */
export type BannerRatio = '16:5' | '16:9';
export type CropRect = { x: number; y: number; width: number; height: number };

export const CANONICAL: Record<BannerRatio, { w: number; h: number }> = {
  '16:5': { w: 1280, h: 400 },
  '16:9': { w: 1280, h: 720 },
};
export const RATIO_VALUE: Record<BannerRatio, number> = { '16:5': 16 / 5, '16:9': 16 / 9 };
export const RATIO_TOLERANCE = 0.03;
export const MIN_SOURCE_W = 320;
export const MIN_SOURCE_H = 120;
export const MAX_SOURCE_BYTES = 30 * 1024 * 1024;
export const WEBP_QUALITY = 0.86;
export const ACCEPTED_TYPES = ['image/png', 'image/jpeg', 'image/webp'];

export const withinRatio = (w: number, h: number, ratio: BannerRatio, tol = RATIO_TOLERANCE): boolean => {
  if (!(w > 0) || !(h > 0)) return false;
  const want = RATIO_VALUE[ratio];
  return Math.abs(w / h - want) / want <= tol;
};

/** Null when usable, otherwise a message. Only truly tiny images are refused. */
export function sourceSizeError(w: number, h: number): string | null {
  if (w < MIN_SOURCE_W || h < MIN_SOURCE_H) {
    return `This image is only ${w} × ${h} px. Use an image at least ${MIN_SOURCE_W} px wide and ${MIN_SOURCE_H} px tall.`;
  }
  return null;
}

/** Largest crop of the requested ratio, centred, in source pixels (rounded to whole pixels). */
export function centeredCrop(imgW: number, imgH: number, ratio: BannerRatio): CropRect {
  const want = RATIO_VALUE[ratio];
  let width = imgW;
  let height = imgW / want;
  if (height > imgH) {
    height = imgH;
    width = imgH * want;
  }
  width = Math.round(width);
  height = Math.round(height);
  return { x: Math.round((imgW - width) / 2), y: Math.round((imgH - height) / 2), width, height };
}

/** True when the pixels used are fewer than the canonical output (2% slack), so the result may look soft. */
export const belowRecommended = (cropW: number, ratio: BannerRatio): boolean => cropW < CANONICAL[ratio].w * 0.98;

export function lowResNotice(srcW: number, srcH: number, ratio: BannerRatio): string {
  return `Source image is smaller than recommended (${srcW}×${srcH} px) — auto-adjusted to ${ratio}; may appear slightly soft on large screens`;
}

/** Whole image contained inside the canvas (letterbox / pillarbox), in destination pixels. */
export function containRect(imgW: number, imgH: number, destW: number, destH: number): CropRect {
  const s = Math.min(destW / imgW, destH / imgH);
  const width = imgW * s;
  const height = imgH * s;
  return { x: (destW - width) / 2, y: (destH - height) / 2, width, height };
}

export const formatBytes = (n: number): string => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
