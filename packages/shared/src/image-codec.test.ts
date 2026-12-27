import { describe, expect, it } from 'vitest';

import {
  BASE_IMAGE_DECODE_CAPABILITIES,
  gateDeclaredImageMimeType,
  gateImageBytes,
  IMAGE_FORMAT_ERROR_CODES,
  IMAGE_FORMAT_ERROR_MESSAGES,
  IMAGE_HEADER_SNIFF_BYTES,
  ImageGateError,
  imageGateError,
  imageGateFailureFromError,
  type ImageDecodeCapabilities,
  type ImageFormat,
  normalizeImageMimeType,
  sniffImageFormat,
} from './image-codec.js';

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 1, 2, 3]);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);
const GIF = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0, 0]);
const WEBP = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x10, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0, 0]);
const AVIF = new Uint8Array([
  0x00, 0x00, 0x00, 0x1c, 0x66, 0x74, 0x79, 0x70, 0x61, 0x76, 0x69, 0x66, 0x00, 0x00, 0x00, 0x00,
  0x61, 0x76, 0x69, 0x66,
]);
const AVIF_COMPATIBLE = new Uint8Array([
  0x00, 0x00, 0x00, 0x1c, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x69, 0x66, 0x31, 0x00, 0x00, 0x00, 0x00,
  0x61, 0x76, 0x69, 0x66,
]);
const JXL_RAW = new Uint8Array([0xff, 0x0a, 0x00, 0x01, 0x02]);
const JXL_BOXED = new Uint8Array([
  0x00, 0x00, 0x00, 0x0c, 0x4a, 0x58, 0x4c, 0x20, 0x0d, 0x0a, 0x87, 0x0a,
]);

const DESKTOP: ImageDecodeCapabilities = {
  ...BASE_IMAGE_DECODE_CAPABILITIES,
  avif: true,
};
const NO_AVIF: ImageDecodeCapabilities = BASE_IMAGE_DECODE_CAPABILITIES;
const WITH_JXL: ImageDecodeCapabilities = { ...DESKTOP, jxl: true };

const fixtureFor: Readonly<Record<ImageFormat, Uint8Array>> = {
  jpeg: JPEG,
  png: PNG,
  gif: GIF,
  webp: WEBP,
  avif: AVIF,
  jxl: JXL_RAW,
};

const MIME_FOR: Readonly<Record<ImageFormat, string>> = {
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  jxl: 'image/jxl',
};

describe('sniffImageFormat', () => {
  it('recognizes each supported magic number from its header bytes only', () => {
    expect(sniffImageFormat(JPEG)).toBe('jpeg');
    expect(sniffImageFormat(PNG)).toBe('png');
    expect(sniffImageFormat(GIF)).toBe('gif');
    expect(sniffImageFormat(WEBP)).toBe('webp');
    expect(sniffImageFormat(AVIF)).toBe('avif');
    expect(sniffImageFormat(AVIF_COMPATIBLE)).toBe('avif');
    expect(sniffImageFormat(JXL_RAW)).toBe('jxl');
    expect(sniffImageFormat(JXL_BOXED)).toBe('jxl');
  });

  it('reads only a bounded header window and never needs the body', () => {
    const huge = new Uint8Array(1024 * 1024);
    huge.set(PNG, 0);
    expect(sniffImageFormat(huge)).toBe('png');
    // A cap shorter than the signature treats the header as truncated.
    expect(sniffImageFormat(huge, { maxBytes: 7 })).toBeUndefined();
    expect(IMAGE_HEADER_SNIFF_BYTES).toBe(64);
  });

  it('returns undefined for every truncated signature and corrupt header', () => {
    expect(sniffImageFormat(JPEG.subarray(0, 2))).toBeUndefined();
    expect(sniffImageFormat(PNG.subarray(0, 7))).toBeUndefined();
    expect(sniffImageFormat(GIF.subarray(0, 5))).toBeUndefined();
    expect(sniffImageFormat(WEBP.subarray(0, 11))).toBeUndefined();
    expect(sniffImageFormat(AVIF.subarray(0, 11))).toBeUndefined();
    expect(sniffImageFormat(JXL_RAW.subarray(0, 1))).toBeUndefined();
    expect(sniffImageFormat(JXL_BOXED.subarray(0, 11))).toBeUndefined();
    expect(sniffImageFormat(new Uint8Array())).toBeUndefined();
    expect(sniffImageFormat(new TextEncoder().encode('<html><body>'))).toBeUndefined();
    expect(sniffImageFormat(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0]))).toBeUndefined();
  });

  it('does not confuse HEIC ftyp brands with AVIF', () => {
    const heic = new Uint8Array([
      0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63, 0x00, 0x00, 0x00,
      0x00, 0x6d, 0x69, 0x66, 0x31,
    ]);
    expect(sniffImageFormat(heic)).toBeUndefined();
  });
});

describe('gateImageBytes', () => {
  it('admits each supported format on a surface that decodes it', () => {
    for (const format of ['jpeg', 'png', 'gif', 'webp', 'avif'] as const) {
      const result = gateImageBytes({
        bytes: fixtureFor[format],
        declaredMimeType: MIME_FOR[format],
        capabilities: DESKTOP,
      });
      expect(result).toEqual({
        ok: true,
        format,
        mimeType: MIME_FOR[format],
      });
    }
  });

  it('gates the declared format against the actual runtime profile per surface', () => {
    const avifDesktop = gateImageBytes({
      bytes: AVIF,
      declaredMimeType: 'image/avif',
      capabilities: DESKTOP,
    });
    expect(avifDesktop.ok).toBe(true);

    const avifNoProfile = gateImageBytes({
      bytes: AVIF,
      declaredMimeType: 'image/avif',
      capabilities: NO_AVIF,
    });
    expect(avifNoProfile).toMatchObject({
      ok: false,
      failure: { code: IMAGE_FORMAT_ERROR_CODES.unsupported, format: 'avif' },
    });

    for (const fixture of [JXL_RAW, JXL_BOXED]) {
      const jxl = gateImageBytes({
        bytes: fixture,
        declaredMimeType: 'image/jxl',
        capabilities: DESKTOP,
      });
      expect(jxl).toMatchObject({
        ok: false,
        failure: { code: IMAGE_FORMAT_ERROR_CODES.unsupported, format: 'jxl' },
      });
    }
    const jxlNative = gateImageBytes({
      bytes: JXL_RAW,
      declaredMimeType: 'image/jxl',
      capabilities: WITH_JXL,
    });
    expect(jxlNative.ok).toBe(true);
  });

  it('accepts benign raster MIME aliases when the sniffed format is supported, normalizing to the sniffed MIME', () => {
    expect(
      gateImageBytes({
        bytes: WEBP,
        declaredMimeType: 'image/jpeg',
        capabilities: DESKTOP,
      }),
    ).toEqual({
      ok: true,
      format: 'webp',
      mimeType: 'image/webp',
    });
    expect(
      gateImageBytes({
        bytes: PNG,
        declaredMimeType: 'image/jpeg',
        capabilities: DESKTOP,
      }),
    ).toEqual({
      ok: true,
      format: 'png',
      mimeType: 'image/png',
    });
    expect(
      gateImageBytes({
        bytes: JPEG,
        declaredMimeType: 'image/jpg',
        capabilities: DESKTOP,
      }),
    ).toEqual({
      ok: true,
      format: 'jpeg',
      mimeType: 'image/jpeg',
    });
    expect(
      gateImageBytes({
        bytes: AVIF,
        declaredMimeType: 'image/png',
        capabilities: DESKTOP,
      }),
    ).toEqual({
      ok: true,
      format: 'avif',
      mimeType: 'image/avif',
    });
    expect(
      gateImageBytes({
        bytes: GIF,
        declaredMimeType: 'image/webp',
        capabilities: NO_AVIF,
      }),
    ).toEqual({
      ok: true,
      format: 'gif',
      mimeType: 'image/gif',
    });
  });

  it('refuses unsupported sniffed formats and non-raster declared types as mime-mismatch', () => {
    expect(
      gateImageBytes({
        bytes: JXL_RAW,
        declaredMimeType: 'image/jpeg',
        capabilities: DESKTOP,
      }),
    ).toMatchObject({
      ok: false,
      failure: {
        code: IMAGE_FORMAT_ERROR_CODES.mismatch,
        format: 'jxl',
        declaredMimeType: 'image/jpeg',
      },
    });
    expect(
      gateImageBytes({
        bytes: JXL_RAW,
        declaredMimeType: 'image/jpeg',
        capabilities: WITH_JXL,
      }),
    ).toMatchObject({
      ok: false,
      failure: {
        code: IMAGE_FORMAT_ERROR_CODES.mismatch,
        format: 'jxl',
        declaredMimeType: 'image/jpeg',
      },
    });
    expect(
      gateImageBytes({
        bytes: AVIF,
        declaredMimeType: 'image/png',
        capabilities: NO_AVIF,
      }),
    ).toMatchObject({
      ok: false,
      failure: {
        code: IMAGE_FORMAT_ERROR_CODES.mismatch,
        format: 'avif',
        declaredMimeType: 'image/png',
      },
    });
    expect(
      gateImageBytes({
        bytes: PNG,
        declaredMimeType: 'image/svg+xml',
        capabilities: DESKTOP,
      }),
    ).toMatchObject({
      ok: false,
      failure: { code: IMAGE_FORMAT_ERROR_CODES.mismatch, format: 'png' },
    });
    expect(
      gateImageBytes({
        bytes: WEBP,
        declaredMimeType: 'image/x-icon',
        capabilities: DESKTOP,
      }),
    ).toMatchObject({
      ok: false,
      failure: { code: IMAGE_FORMAT_ERROR_CODES.mismatch, format: 'webp' },
    });
    expect(
      gateImageBytes({
        bytes: PNG,
        declaredMimeType: 'image/jxl',
        capabilities: DESKTOP,
      }),
    ).toMatchObject({
      ok: false,
      failure: {
        code: IMAGE_FORMAT_ERROR_CODES.mismatch,
        format: 'png',
        declaredMimeType: 'image/jxl',
      },
    });
  });

  it('accepts a generic or non-image declaration when the bytes are a supported image', () => {
    for (const declared of ['application/octet-stream', 'text/plain', '', undefined, null]) {
      expect(
        gateImageBytes({ bytes: JPEG, declaredMimeType: declared, capabilities: DESKTOP }),
      ).toMatchObject({ ok: true, format: 'jpeg', mimeType: 'image/jpeg' });
    }
  });

  it('refuses unrecognized, truncated and non-image bytes typed without guessing', () => {
    for (const bytes of [
      new TextEncoder().encode('<html>'),
      PNG.subarray(0, 7),
      new Uint8Array(),
    ]) {
      expect(
        gateImageBytes({ bytes, declaredMimeType: 'image/png', capabilities: DESKTOP }),
      ).toMatchObject({
        ok: false,
        failure: { code: IMAGE_FORMAT_ERROR_CODES.unrecognized },
      });
    }
  });

  it('keeps details redacted to allowlisted format names and normalized media types', () => {
    const error = imageGateError({
      code: IMAGE_FORMAT_ERROR_CODES.mismatch,
      message: IMAGE_FORMAT_ERROR_MESSAGES.mismatch,
      format: 'jxl',
      declaredMimeType: 'image/jpeg',
    });
    expect(error).toEqual({
      code: 'image.mime-mismatch',
      message: IMAGE_FORMAT_ERROR_MESSAGES.mismatch,
      retryable: false,
      details: { format: 'jxl', declaredMimeType: 'image/jpeg' },
    });
    expect(imageGateFailureFromError(error)).toEqual({
      code: IMAGE_FORMAT_ERROR_CODES.mismatch,
      message: IMAGE_FORMAT_ERROR_MESSAGES.mismatch,
      format: 'jxl',
      declaredMimeType: 'image/jpeg',
    });
    expect(imageGateFailureFromError({ code: 'network.failed', message: 'x' })).toBeUndefined();
    const thrown = new ImageGateError({
      code: IMAGE_FORMAT_ERROR_CODES.unsupported,
      message: IMAGE_FORMAT_ERROR_MESSAGES.unsupported,
      format: 'jxl',
    });
    expect(thrown).toMatchObject({ code: 'image.unsupported-format', details: { format: 'jxl' } });
  });

  it('normalizes content-type parameters and rejects malformed media types', () => {
    expect(normalizeImageMimeType(' Image/AVIF; charset=binary')).toBe('image/avif');
    expect(normalizeImageMimeType('image/png;')).toBe('image/png');
    expect(normalizeImageMimeType('')).toBeUndefined();
    expect(normalizeImageMimeType(null)).toBeUndefined();
    expect(normalizeImageMimeType('not a type')).toBeUndefined();
  });
});

describe('gateDeclaredImageMimeType', () => {
  it('gates a cached/recorded type without bytes and leaves generic labels to sniffing', () => {
    expect(gateDeclaredImageMimeType('image/avif', DESKTOP)).toMatchObject({ ok: true });
    expect(gateDeclaredImageMimeType('image/avif', NO_AVIF)).toMatchObject({
      ok: false,
      failure: { code: IMAGE_FORMAT_ERROR_CODES.unsupported, format: 'avif' },
    });
    expect(gateDeclaredImageMimeType('image/jxl', DESKTOP)).toMatchObject({
      ok: false,
      failure: { code: IMAGE_FORMAT_ERROR_CODES.unsupported, format: 'jxl' },
    });
    expect(gateDeclaredImageMimeType('application/octet-stream', DESKTOP)).toBeUndefined();
    expect(gateDeclaredImageMimeType(undefined, DESKTOP)).toBeUndefined();
  });
});
