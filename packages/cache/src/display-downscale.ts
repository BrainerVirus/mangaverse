import { displayDownscaleTarget, readImageSize } from '@app/shared';

/** Types the canvas can encode; anything else (GIF, AVIF) is shown as PNG. */
const ENCODABLE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

const LOSSY_QUALITY = 0.92;
const THUMBNAIL_MAX_EDGE_THRESHOLD = 512;
const THUMBNAIL_LOSSY_QUALITY = 0.8;
const MAX_CONCURRENT_PAGE_DOWNSCALES = 2;

interface DownscaleJob {
  readonly thumbnail: boolean;
  readonly run: () => Promise<Blob | undefined>;
  readonly resolve: (value: Blob | undefined) => void;
}

const pendingJobs: DownscaleJob[] = [];
let activePageJobs = 0;
let activeThumbnailJobs = 0;

function yieldFrame(): Promise<void> {
  const raf = (globalThis as { readonly requestAnimationFrame?: (callback: () => void) => number })
    .requestAnimationFrame;
  if (typeof raf === 'function') {
    return new Promise((resolve) => {
      raf(() => resolve());
    });
  }
  return Promise.resolve();
}

function pumpDownscaleQueue(): void {
  while (pendingJobs.length > 0) {
    // Full display pages always preempt queued preview thumbnails so reading never stalls.
    const nextPageIndex = pendingJobs.findIndex((job) => !job.thumbnail);
    if (nextPageIndex >= 0 && activePageJobs < MAX_CONCURRENT_PAGE_DOWNSCALES) {
      const [job] = pendingJobs.splice(nextPageIndex, 1);
      if (job === undefined) break;
      activePageJobs += 1;
      void job
        .run()
        .then(
          (result) => job.resolve(result),
          () => job.resolve(undefined),
        )
        .finally(() => {
          activePageJobs -= 1;
          pumpDownscaleQueue();
        });
      continue;
    }

    // Preview thumbnails run strictly one at a time and yield a frame between jobs so opening
    // the reader with a populated filmstrip never drops frames on mobile Safari.
    if (activeThumbnailJobs === 0 && activePageJobs === 0) {
      const nextThumbIndex = pendingJobs.findIndex((job) => job.thumbnail);
      if (nextThumbIndex < 0) break;
      const [job] = pendingJobs.splice(nextThumbIndex, 1);
      if (job === undefined) break;
      activeThumbnailJobs += 1;
      void job
        .run()
        .then(
          (result) => job.resolve(result),
          () => job.resolve(undefined),
        )
        .finally(() => {
          void yieldFrame().then(() => {
            activeThumbnailJobs -= 1;
            pumpDownscaleQueue();
          });
        });
      continue;
    }
    break;
  }
}

function enqueueDownscale(
  thumbnail: boolean,
  run: () => Promise<Blob | undefined>,
): Promise<Blob | undefined> {
  return new Promise((resolve) => {
    pendingJobs.push({ thumbnail, run, resolve });
    pumpDownscaleQueue();
  });
}

async function runDownscaleForDisplay(
  data: ArrayBuffer,
  mimeType: string,
  maxEdge: number,
  thumbnail: boolean,
): Promise<Blob | undefined> {
  const decoded = await createImageBitmap(new Blob([data], { type: mimeType })).catch(
    () => undefined,
  );
  if (decoded === undefined) return undefined;
  const target = displayDownscaleTarget(decoded.width, decoded.height, maxEdge);
  if (target === undefined) {
    decoded.close();
    return undefined;
  }
  const resized = await createImageBitmap(decoded, {
    resizeWidth: target.width,
    resizeHeight: target.height,
    resizeQuality: thumbnail ? 'medium' : 'high',
  }).catch(() => undefined);
  // The full-size bitmap is the memory this exists to save: free it before encoding.
  decoded.close();
  if (resized === undefined) return undefined;
  const encoded = await encodeBitmap(resized, mimeType, thumbnail).catch(() => undefined);
  resized.close();
  return encoded;
}

/**
 * A smaller copy of a page for display, or `undefined` when the page is shown as
 * is: it already fits, or the browser cannot decode, resize or encode it. A page
 * whose header shows it fits is not decoded at all. `data` is only read. Never
 * rejects: every failure shows the original instead.
 */
export async function downscaleForDisplay(
  data: ArrayBuffer,
  mimeType: string,
  maxEdge: number,
): Promise<Blob | undefined> {
  if (typeof createImageBitmap !== 'function' || typeof OffscreenCanvas === 'undefined') {
    return undefined;
  }
  const declared = readImageSize(data);
  if (
    declared !== undefined &&
    displayDownscaleTarget(declared.width, declared.height, maxEdge) === undefined
  ) {
    return undefined;
  }
  const thumbnail = maxEdge <= THUMBNAIL_MAX_EDGE_THRESHOLD;
  return enqueueDownscale(thumbnail, () =>
    runDownscaleForDisplay(data, mimeType, maxEdge, thumbnail),
  );
}

/** Encodes `bitmap` in the source's type where the canvas can, PNG otherwise. */
async function encodeBitmap(
  bitmap: ImageBitmap,
  mimeType: string,
  thumbnail: boolean,
): Promise<Blob | undefined> {
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const context = canvas.getContext('2d');
  if (context === null) return undefined;
  context.drawImage(bitmap, 0, 0);
  const type = ENCODABLE_TYPES.has(mimeType) ? mimeType : 'image/png';
  const quality = thumbnail ? THUMBNAIL_LOSSY_QUALITY : LOSSY_QUALITY;
  return canvas.convertToBlob(type === 'image/png' ? { type } : { type, quality });
}
