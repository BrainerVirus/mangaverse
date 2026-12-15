import { BASE_IMAGE_DECODE_CAPABILITIES, type ImageDecodeCapabilities } from '@app/shared';

/**
 * Runtime image decode capability (proposal S14c / §A.6).
 *
 * JPEG, PNG, GIF and WebP are baseline everywhere we ship. AVIF is probed with
 * a real 4x4 AVIF fixture and the decoded dimensions must match; a browser
 * without an AVIF decoder therefore gets the typed unsupported-format gate
 * instead of a broken image. JXL is deliberately not probed as supported: no
 * decoder is bundled (A6), and the shipped Electron 45.6.2 / Chromium
 * 156.0.8078.129 build was measured on 2026-12-15 to reject both raw (FF 0A)
 * and boxed (`JXL ` signature box) JXL bytes via createImageBitmap and Image.
 * A future target with measured native JXL support must add a verified fixture
 * here before the gate can admit it.
 */

/** 4x4 synthetic AVIF (avifenc, self-generated; no third-party content). */
const AVIF_PROBE_BASE64 =
  'AAAAIGZ0eXBhdmlmAAAAAGF2aWZtaWYxbWlhZk1BMUEAAADrbWV0YQAAAAAAAAAhaGRscgAAAAAAAAAAcGljdAAAAAAAAAAAAAAAAAAAAAAOcGl0bQAAAAAAAQAAAB5pbG9jAAAAAEQAAAEAAQAAAAEAAAETAAAAJQAAAChpaW5mAAAAAAABAAAAGmluZmUCAAAAAAEAAGF2MDFDb2xvcgAAAABqaXBycAAAAEtpcGNvAAAAFGlzcGUAAAAAAAAABAAAAAQAAAAQcGl4aQAAAAADCAgIAAAADGF2MUOBIAAAAAAAE2NvbHJuY2x4AAEADQAGgAAAABdpcG1hAAAAAAAAAAEAAQQBAoMEAAAALW1kYXQSAAoIOAR9pAQ0GkAyFxeCYwTCSSSTKAAAAEhUNmEldEkseAWB';

const AVIF_PROBE_SIZE = { width: 4, height: 4 } as const;
/** A hung image decode probe must not stall the first image admission. */
const PROBE_TIMEOUT_MS = 1_500;

function copyBytes(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(new ArrayBuffer(bytes.byteLength));
  out.set(bytes);
  return out;
}

function decodeBase64(value: string): Uint8Array<ArrayBuffer> | undefined {
  if (typeof globalThis.atob !== 'function') return undefined;
  const binary = globalThis.atob(value);
  const out = new Uint8Array(new ArrayBuffer(binary.length));
  for (let index = 0; index < binary.length; index += 1) {
    out[index] = binary.charCodeAt(index);
  }
  return out;
}

export interface ImageDecodeProbeSize {
  readonly width: number;
  readonly height: number;
}

export type ImageDecodeProbe = (
  bytes: Uint8Array,
  mimeType: string,
) => Promise<ImageDecodeProbeSize | undefined>;

function decodeWithImageElement(
  bytes: Uint8Array,
  mimeType: string,
): Promise<ImageDecodeProbeSize | undefined> {
  if (
    typeof Image === 'undefined' ||
    typeof URL === 'undefined' ||
    typeof URL.createObjectURL !== 'function' ||
    typeof Blob === 'undefined'
  ) {
    return Promise.resolve(undefined);
  }
  const url = URL.createObjectURL(new Blob([copyBytes(bytes)], { type: mimeType }));
  return new Promise((resolve) => {
    const image = new Image();
    let settled = false;
    const finish = (size: ImageDecodeProbeSize | undefined) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      URL.revokeObjectURL(url);
      resolve(size);
    };
    const timer = setTimeout(() => finish(undefined), PROBE_TIMEOUT_MS);
    image.onload = () =>
      finish(
        image.naturalWidth > 0 && image.naturalHeight > 0
          ? { width: image.naturalWidth, height: image.naturalHeight }
          : undefined,
      );
    image.onerror = () => finish(undefined);
    image.src = url;
  });
}

/** Production probe: createImageBitmap first, HTMLImageElement as fallback. */
export async function probeImageDecode(
  bytes: Uint8Array,
  mimeType: string,
): Promise<ImageDecodeProbeSize | undefined> {
  // Every browser with a real chance of decoding AVIF also has
  // createImageBitmap. Without it (Node, jsdom, legacy engines) report no AVIF
  // decode immediately instead of waiting on an image-element event that a
  // non-rendering DOM never fires.
  if (typeof createImageBitmap !== 'function' || typeof Blob !== 'function') {
    return undefined;
  }
  const blob = new Blob([copyBytes(bytes)], { type: mimeType });
  const decodeAttempt = createImageBitmap(blob).then(
    (bitmap) => {
      const size = { width: bitmap.width, height: bitmap.height };
      bitmap.close();
      return size.width > 0 && size.height > 0 ? size : undefined;
    },
    () => undefined,
  );
  const timeout = new Promise<undefined>((resolve) =>
    setTimeout(() => resolve(undefined), PROBE_TIMEOUT_MS),
  );
  const fromBitmap = await Promise.race([decodeAttempt, timeout]);
  if (fromBitmap !== undefined) return fromBitmap;
  return decodeWithImageElement(bytes, mimeType);
}

/**
 * Shipped desktop profile: Electron 45.6.2 embeds Chromium 156.0.8078.129.
 * Runtime probe on 2026-12-15 decoded the AVIF fixture at 4x4 through both
 * createImageBitmap and HTMLImageElement; raw and boxed JXL failed to decode.
 * Electron's nativeImage decoded PNG but not AVIF, so desktop display downscale
 * keeps serving the original AVIF (existing resize fallback).
 */
export const DESKTOP_IMAGE_DECODE_CAPABILITIES: ImageDecodeCapabilities = {
  ...BASE_IMAGE_DECODE_CAPABILITIES,
  avif: true,
  jxl: false,
};

/**
 * Measures the current browser runtime's decode profile. Node/jsdom without
 * image decoding APIs returns baseline true for JPEG/PNG/GIF/WebP and false
 * for AVIF and JXL, which is the honest conservative default.
 */
export async function detectImageDecodeCapabilities(
  options: {
    readonly probe?: ImageDecodeProbe;
  } = {},
): Promise<ImageDecodeCapabilities> {
  const probe = options.probe ?? probeImageDecode;
  const bytes = decodeBase64(AVIF_PROBE_BASE64);
  if (bytes === undefined) return { ...BASE_IMAGE_DECODE_CAPABILITIES };
  const avif = await probe(bytes, 'image/avif').catch(() => undefined);
  const decodesAvif =
    avif !== undefined &&
    avif.width === AVIF_PROBE_SIZE.width &&
    avif.height === AVIF_PROBE_SIZE.height;
  return {
    ...BASE_IMAGE_DECODE_CAPABILITIES,
    avif: decodesAvif,
    jxl: false,
  };
}
