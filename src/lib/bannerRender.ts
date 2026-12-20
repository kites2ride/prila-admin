import { CANONICAL, WEBP_QUALITY, containRect, type BannerRatio, type CropRect } from './bannerImage';

export type FitBackground = 'blur-dark' | 'blur-light' | 'black' | 'white' | 'edge';
export type RenderSettings =
  | { mode: 'fill'; crop: CropRect }
  | { mode: 'fit'; background: FitBackground };

export type LoadedImage = {
  source: ImageBitmap | HTMLImageElement;
  width: number;
  height: number;
  close: () => void;
};

/** Decodes a File (EXIF orientation applied) or a CORS-enabled URL. Rejects if undecodable. */
export async function loadImage(input: File | string): Promise<LoadedImage> {
  if (typeof input !== 'string' && typeof createImageBitmap === 'function') {
    try {
      const bmp = await createImageBitmap(input, { imageOrientation: 'from-image' });
      return { source: bmp, width: bmp.width, height: bmp.height, close: () => bmp.close() };
    } catch {
      /* fall through to <img> decoding */
    }
  }
  const url = typeof input === 'string' ? input : URL.createObjectURL(input);
  try {
    const img = new Image();
    if (typeof input === 'string') img.crossOrigin = 'anonymous';
    img.src = url;
    await img.decode();
    if (!img.naturalWidth || !img.naturalHeight) throw new Error('empty image');
    return { source: img, width: img.naturalWidth, height: img.naturalHeight, close: () => undefined };
  } finally {
    if (typeof input !== 'string') URL.revokeObjectURL(url);
  }
}

const canvasOf = (w: number, h: number) => {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
};

/** Draws src[sx,sy,sw,sh] into ctx at (dx,dy,dw,dh), halving step by step for big downscales (sharper than one jump). */
function drawScaled(
  ctx: CanvasRenderingContext2D,
  src: CanvasImageSource,
  sx: number, sy: number, sw: number, sh: number,
  dx: number, dy: number, dw: number, dh: number,
) {
  let cur: CanvasImageSource = src;
  let cx = sx, cy = sy, cw = sw, ch = sh;
  while (cw / 2 > dw && ch / 2 > dh) {
    const tmp = canvasOf(cw / 2, ch / 2);
    const t = tmp.getContext('2d')!;
    t.imageSmoothingQuality = 'high';
    t.drawImage(cur, cx, cy, cw, ch, 0, 0, tmp.width, tmp.height);
    cur = tmp; cx = 0; cy = 0; cw = tmp.width; ch = tmp.height;
  }
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(cur, cx, cy, cw, ch, dx, dy, dw, dh);
}

/** Average colour of the image's outer border (sampled on a tiny copy). */
function edgeColour(img: LoadedImage): string {
  const s = 32;
  const c = canvasOf(s, s);
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(img.source, 0, 0, s, s);
  const d = g.getImageData(0, 0, s, s).data;
  let r = 0, gr = 0, b = 0, n = 0;
  for (let y = 0; y < s; y++) {
    for (let x = 0; x < s; x++) {
      if (x > 1 && y > 1 && x < s - 2 && y < s - 2) continue;
      const i = (y * s + x) * 4;
      r += d[i]!; gr += d[i + 1]!; b += d[i + 2]!; n++;
    }
  }
  return `rgb(${Math.round(r / n)},${Math.round(gr / n)},${Math.round(b / n)})`;
}

/** Paints a cover-scaled, blurred copy of the image (works without ctx.filter by up-scaling a tiny copy). */
function paintBlur(ctx: CanvasRenderingContext2D, img: LoadedImage, w: number, h: number, light: boolean) {
  const cover = Math.max(w / img.width, h / img.height) * 1.1; // overscan hides blurred edge fade
  const dw = img.width * cover;
  const dh = img.height * cover;
  const dx = (w - dw) / 2;
  const dy = (h - dh) / 2;
  if ('filter' in CanvasRenderingContext2D.prototype) {
    ctx.save();
    ctx.filter = 'blur(24px)';
    ctx.drawImage(img.source, dx, dy, dw, dh);
    ctx.restore();
  } else {
    const small = canvasOf(w / 24, h / 24);
    small.getContext('2d')!.drawImage(img.source, dx / 24, dy / 24, dw / 24, dh / 24);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(small, 0, 0, w, h);
  }
  ctx.fillStyle = light ? 'rgba(255,255,255,0.28)' : 'rgba(0,0,0,0.38)';
  ctx.fillRect(0, 0, w, h);
}

/** Renders the banner at the exact canonical size for the ratio. */
export function renderCanvas(img: LoadedImage, ratio: BannerRatio, s: RenderSettings): HTMLCanvasElement {
  const { w, h } = CANONICAL[ratio];
  const out = canvasOf(w, h);
  const ctx = out.getContext('2d')!;
  if (s.mode === 'fill') {
    const c = s.crop;
    drawScaled(ctx, img.source, c.x, c.y, c.width, c.height, 0, 0, w, h);
    return out;
  }
  if (s.background === 'black') {
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, w, h);
  } else if (s.background === 'white') {
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, w, h);
  } else if (s.background === 'edge') {
    ctx.fillStyle = edgeColour(img);
    ctx.fillRect(0, 0, w, h);
  } else {
    paintBlur(ctx, img, w, h, s.background === 'blur-light');
  }
  const r = containRect(img.width, img.height, w, h);
  drawScaled(ctx, img.source, 0, 0, img.width, img.height, r.x, r.y, r.width, r.height);
  return out;
}

const toBlob = (c: HTMLCanvasElement, type: string, q: number) =>
  new Promise<Blob | null>((res) => c.toBlob((b) => res(b), type, q));

/** WebP at 0.86; falls back to JPEG when the browser can't encode WebP. Throws if the canvas is tainted. */
export async function renderBanner(img: LoadedImage, ratio: BannerRatio, s: RenderSettings): Promise<Blob> {
  const canvas = renderCanvas(img, ratio, s);
  const webp = await toBlob(canvas, 'image/webp', WEBP_QUALITY);
  if (webp && webp.type === 'image/webp') return webp;
  const jpg = await toBlob(canvas, 'image/jpeg', WEBP_QUALITY);
  if (!jpg) throw new Error('Could not export the image');
  return jpg;
}

export const blobExt = (b: Blob) => (b.type === 'image/webp' ? 'webp' : 'jpg');
export const blobLabel = (b: Blob) => (b.type === 'image/webp' ? 'WebP' : 'JPEG');
