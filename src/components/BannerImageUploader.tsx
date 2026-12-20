import { useCallback, useEffect, useId, useRef, useState, type DragEvent } from 'react';
import { Copy, Crop, ImagePlus, Loader2, Trash2 } from 'lucide-react';
import { AdminApiError, adminFetch } from '../lib/adminFetch';
import {
  ACCEPTED_TYPES, CANONICAL, MAX_SOURCE_BYTES, belowRecommended, centeredCrop, lowResNotice, sourceSizeError, withinRatio,
  type BannerRatio,
} from '../lib/bannerImage';
import { blobExt, loadImage, renderBanner, type LoadedImage, type RenderSettings } from '../lib/bannerRender';
import { toast } from '../lib/toast';
import { BannerCropEditor } from './BannerCropEditor';
import { inputCls } from './formKit';

type UploadResult = { imageUrl: string };
type Original = { image: LoadedImage; url: string; objectUrl: string | null; settings: RenderSettings };

type Props = {
  label: string;
  required?: boolean;
  /** Placement slot sent to the upload API. */
  slot: string;
  ratio: BannerRatio;
  /** Hosted image URL ('' when none). */
  url: string;
  onChange: (url: string) => void;
};

/**
 * One banner picker (used for both English and Telugu). Any jpg/png/webp is adjusted to the placement ratio:
 * close-enough images are scaled automatically, others open the Crop & Fit editor. The exact-ratio blob is then
 * uploaded through the existing POST /admin/ads/upload flow (the server re-validates ratio and re-encodes).
 */
export function BannerImageUploader({ label, required, slot, ratio, url, onChange }: Props) {
  const uid = useId();
  const fileRef = useRef<HTMLInputElement>(null);
  const [orig, setOrig] = useState<Original | null>(null);
  const origRef = useRef<Original | null>(null);
  const [editing, setEditing] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [drag, setDrag] = useState(false);
  const [remoteOk, setRemoteOk] = useState(false);
  const job = useRef(0);
  const prevRatio = useRef(ratio);
  const urlRef = useRef(url);
  urlRef.current = url;

  const setOriginal = useCallback((next: Original | null) => {
    const old = origRef.current;
    if (old) {
      old.image.close();
      if (old.objectUrl) URL.revokeObjectURL(old.objectUrl);
    }
    origRef.current = next;
    setOrig(next);
  }, []);
  useEffect(() => () => setOriginal(null), [setOriginal]);

  /** Render the original with these settings and upload the exact-ratio blob. */
  const generate = useCallback(
    async (o: Original, settings: RenderSettings, r: BannerRatio) => {
      const my = ++job.current;
      setUploading(true);
      setErr(null);
      try {
        const blob = await renderBanner(o.image, r, settings);
        const file = new File([blob], `banner.${blobExt(blob)}`, { type: blob.type });
        const fd = new FormData();
        fd.append('slot', slot); // before the file so the server sees it first
        fd.append('file', file);
        const res = await adminFetch<UploadResult>('/admin/ads/upload', { method: 'POST', body: fd });
        if (my !== job.current) return;
        onChange(res.imageUrl);
        const px = settings.mode === 'fill' ? settings.crop.width : Math.min(o.image.width, CANONICAL[r].w);
        setNotice(
          settings.mode === 'fill' && belowRecommended(px, r) ? lowResNotice(o.image.width, o.image.height, r)
            : settings.mode === 'fit' && o.image.width < CANONICAL[r].w * 0.98 && o.image.height < CANONICAL[r].h * 0.98 ? lowResNotice(o.image.width, o.image.height, r)
            : null,
        );
      } catch (ex) {
        if (my !== job.current) return;
        setErr(ex instanceof AdminApiError || ex instanceof Error ? ex.message : 'Upload failed');
      } finally {
        if (my === job.current) setUploading(false);
      }
    },
    [slot, onChange],
  );

  async function ingest(file: File | undefined) {
    if (!file) return;
    setErr(null);
    setNotice(null);
    if (!ACCEPTED_TYPES.includes(file.type)) return setErr('Use a PNG, JPG or WEBP image.');
    if (file.size > MAX_SOURCE_BYTES) return setErr('Image is larger than 30 MB. Pick a smaller file.');
    let image: LoadedImage;
    try {
      image = await loadImage(file);
    } catch {
      return setErr('This file could not be read as an image. It may be corrupt.');
    }
    const small = sourceSizeError(image.width, image.height);
    if (small) {
      image.close();
      return setErr(small);
    }
    const objectUrl = URL.createObjectURL(file);
    const o: Original = {
      image,
      url: objectUrl,
      objectUrl,
      settings: { mode: 'fill', crop: centeredCrop(image.width, image.height, ratio) },
    };
    setOriginal(o);
    setRemoteOk(false);
    if (withinRatio(image.width, image.height, ratio)) void generate(o, o.settings, ratio);
    else setEditing(true);
  }

  // Placement ratio changed: rebuild from the ORIGINAL (or the hosted image if it can still be read).
  useEffect(() => {
    if (prevRatio.current === ratio) return;
    prevRatio.current = ratio;
    void (async () => {
      let o = origRef.current;
      if (!o && urlRef.current) {
        try {
          const image = await loadImage(urlRef.current);
          o = { image, url: urlRef.current, objectUrl: null, settings: { mode: 'fill', crop: centeredCrop(image.width, image.height, ratio) } };
          setOriginal(o);
        } catch {
          onChange('');
          toast(`Image removed: it can't be re-framed for a ${ratio} placement. Upload a new one.`, 'info');
          return;
        }
      }
      if (!o) return;
      const next: Original = { ...o, settings: { mode: 'fill', crop: centeredCrop(o.image.width, o.image.height, ratio) } };
      origRef.current = next;
      setOrig(next);
      void generate(next, next.settings, ratio);
    })();
  }, [ratio, generate, onChange, setOriginal]);

  // Existing hosted banner (edit mode): can it be read back onto a canvas? If not, "Adjust crop" stays hidden.
  useEffect(() => {
    if (orig || !url) {
      setRemoteOk(false);
      return;
    }
    let dead = false;
    loadImage(url)
      .then((image) => {
        try {
          const c = document.createElement('canvas');
          c.width = c.height = 1;
          const g = c.getContext('2d')!;
          g.drawImage(image.source, 0, 0, 1, 1);
          g.getImageData(0, 0, 1, 1); // throws when the canvas is tainted by CORS
          if (!dead) setRemoteOk(true);
        } catch {
          if (!dead) setRemoteOk(false);
        }
        image.close();
      })
      .catch(() => !dead && setRemoteOk(false));
    return () => {
      dead = true;
    };
  }, [url, orig]);

  async function openRemoteEditor() {
    try {
      const image = await loadImage(url);
      setOriginal({
        image, url, objectUrl: null,
        settings: { mode: 'fill', crop: centeredCrop(image.width, image.height, ratio) },
      });
      setEditing(true);
    } catch {
      setRemoteOk(false);
    }
  }

  function remove() {
    job.current++;
    setUploading(false);
    setOriginal(null);
    setNotice(null);
    setErr(null);
    onChange('');
  }

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDrag(false);
    if (!uploading) void ingest(e.dataTransfer.files?.[0]);
  };

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      toast('Image URL copied');
    } catch {
      toast('Could not copy', 'danger');
    }
  }

  const canAdjust = Boolean(orig) || (Boolean(url) && remoteOk);
  const css = `${CANONICAL[ratio].w} / ${CANONICAL[ratio].h}`;

  return (
    <div className="space-y-2">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-sm font-medium text-slate-700">{label}{required ? ' *' : ' (optional)'}</span>
        <span className="badge font-mono">{ratio}</span>
      </div>

      <div
        className={`relative max-w-md overflow-hidden rounded-lg border bg-slate-100 ${drag ? 'border-[var(--prila-purple)] ring-2 ring-[var(--prila-purple)]/30' : 'border-[var(--prila-border)]'}`}
        style={{ aspectRatio: css }}
        onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
        onDragLeave={() => setDrag(false)}
        onDrop={onDrop}
      >
        {url ? <img src={url} alt={`${label} preview`} className="h-full w-full object-cover" /> : (
          <button
            type="button"
            disabled={uploading}
            onClick={() => fileRef.current?.click()}
            className="absolute inset-0 flex min-h-11 flex-col items-center justify-center gap-1 px-3 text-center text-xs text-slate-500 hover:bg-slate-200/60"
          >
            <ImagePlus size={20} aria-hidden={true} />
            <span>Click to choose or drop an image here</span>
            <span className="text-slate-400">Auto-fitted to {ratio} ({CANONICAL[ratio].w} × {CANONICAL[ratio].h} px)</span>
          </button>
        )}
        {drag ? <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-white/70 text-sm font-medium text-[var(--prila-purple)]">Drop to use this image</div> : null}
        {uploading ? (
          <div className="absolute inset-0 flex items-center justify-center gap-2 bg-white/70 text-sm text-slate-700" role="status">
            <Loader2 size={18} className="animate-spin" aria-hidden={true} /> Adjusting &amp; uploading…
          </div>
        ) : null}
      </div>

      <input
        ref={fileRef}
        id={uid}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="sr-only"
        aria-label={`${label} file`}
        onChange={(e) => {
          void ingest(e.target.files?.[0]);
          e.target.value = '';
        }}
      />

      {url ? (
        <div className="flex flex-wrap gap-2">
          {canAdjust ? (
            <button
              type="button"
              className="btn btn-secondary btn-sm min-h-11"
              disabled={uploading}
              onClick={() => (orig ? setEditing(true) : void openRemoteEditor())}
            >
              <Crop size={15} aria-hidden={true} /> Adjust crop
            </button>
          ) : null}
          <button type="button" className="btn btn-secondary btn-sm min-h-11" disabled={uploading} onClick={() => fileRef.current?.click()}>
            <ImagePlus size={15} aria-hidden={true} /> Replace
          </button>
          <button type="button" className="btn btn-secondary btn-sm min-h-11" disabled={uploading} onClick={remove}>
            <Trash2 size={15} aria-hidden={true} /> Remove
          </button>
        </div>
      ) : (
        <button type="button" className="btn btn-secondary btn-sm min-h-11" disabled={uploading} onClick={() => fileRef.current?.click()}>
          <ImagePlus size={15} aria-hidden={true} /> Choose image
        </button>
      )}

      {url ? (
        <div className="flex max-w-md items-center gap-2">
          <input readOnly aria-label={`${label} hosted URL`} className={`${inputCls()} text-xs`} value={url} onFocus={(e) => e.currentTarget.select()} />
          <button type="button" className="btn btn-secondary btn-sm min-h-11" aria-label="Copy URL" onClick={() => void copy()}><Copy size={15} aria-hidden={true} /></button>
        </div>
      ) : null}

      {notice ? <p className="alert alert-warn max-w-md text-xs" role="status">{notice}</p> : null}
      {err ? <p className="text-xs text-red-600" role="alert">{err}</p> : null}

      {editing && orig ? (
        <BannerCropEditor
          image={orig.image}
          imageUrl={orig.url}
          ratio={ratio}
          initial={orig.settings}
          onCancel={() => {
            setEditing(false);
            if (!url) setOriginal(null); // nothing was saved yet: forget the picked file
          }}
          onApply={(s) => {
            setEditing(false);
            const next = { ...orig, settings: s };
            origRef.current = next;
            setOrig(next);
            void generate(next, s, ratio);
          }}
        />
      ) : null}
    </div>
  );
}
