import { createAppError, type AppError } from './result.js';

/**
 * Image codec gate (proposal S14c / §A.6): the bytes decide the format, and the
 * runtime's measured decode capability decides whether those bytes may reach a
 * decoder. No decoder ships with the gate; JXL is refused typed until a target
 * with measured native support is added to the capability profile.
 */

export const IMAGE_FORMATS = ['jpeg', 'png', 'gif', 'webp', 'avif', 'jxl'] as const;
export type ImageFormat = (typeof IMAGE_FORMATS)[number];

export const IMAGE_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/gif',
  'image/webp',
  'image/avif',
  'image/jxl',
] as const;
export type ImageMimeType = (typeof IMAGE_MIME_TYPES)[number];

export const IMAGE_FORMAT_MIME: Readonly<Record<ImageFormat, ImageMimeType>> = {
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  jxl: 'image/jxl',
};

export interface ImageDecodeCapabilities {
  readonly jpeg: boolean;
  readonly png: boolean;
  readonly gif: boolean;
  readonly webp: boolean;
  readonly avif: boolean;
  readonly jxl: boolean;
}

/**
 * Formats every supported browser/Chromium builds for decades. AVIF and JXL are
 * never assumed: they must be measured and supplied by the surface profile.
 */
export const BASE_IMAGE_DECODE_CAPABILITIES: ImageDecodeCapabilities = {
  jpeg: true,
  png: true,
  gif: true,
  webp: true,
  avif: false,
  jxl: false,
};

/** Typed failure codes for image admission. Never includes server text or URLs. */
export const IMAGE_FORMAT_ERROR_CODES = {
  unsupported: 'image.unsupported-format',
  unrecognized: 'image.unrecognized-format',
  mismatch: 'image.mime-mismatch',
} as const;
export type ImageFormatErrorCode =
  (typeof IMAGE_FORMAT_ERROR_CODES)[keyof typeof IMAGE_FORMAT_ERROR_CODES];

export const IMAGE_FORMAT_ERROR_MESSAGES = {
  unsupported: "This image uses a format this device can't display.",
  unrecognized: "This image isn't in a format MangaVerse can display.",
  mismatch: "This image doesn't match the type its source declared.",
} as const;

export interface ImageGateFailure {
  readonly code: ImageFormatErrorCode;
  readonly message: string;
  /** The sniffed format when the header was recognizable. */
  readonly format?: ImageFormat;
  /** The normalized declared type, only when it is one of the known image MIME types. */
  readonly declaredMimeType?: ImageMimeType;
}

export type ImageGateResult =
  | {
      readonly ok: true;
      readonly format: ImageFormat;
      readonly mimeType: ImageMimeType;
    }
  | { readonly ok: false; readonly failure: ImageGateFailure };

export interface ImageGateInput {
  readonly bytes: ArrayBuffer | ArrayBufferView;
  /** Content-Type header value, or a stored blob's recorded MIME. */
  readonly declaredMimeType?: string | null | undefined;
  readonly capabilities: ImageDecodeCapabilities;
}

/** Header bytes inspected by the magic-number sniff; the rest is never read. */
export const IMAGE_HEADER_SNIFF_BYTES = 64;

/** Normalizes a Content-Type-like value to its bare lowercase media type. */
export function normalizeImageMimeType(value: string | null | undefined): string | undefined {
  if (typeof value !== 'string') return undefined;
  const raw = value.split(';')[0]?.trim().toLowerCase();
  if (raw === undefined || raw.length === 0) return undefined;
  if (!/^[a-z0-9*]+\/[a-z0-9.*+-]+$/.test(raw)) return undefined;
  return raw;
}

export function isKnownImageMimeType(value: string | undefined): value is ImageMimeType {
  return value !== undefined && (IMAGE_MIME_TYPES as readonly string[]).includes(value);
}

function asciiAt(bytes: Uint8Array, offset: number, text: string): boolean {
  if (offset + text.length > bytes.length) return false;
  for (let index = 0; index < text.length; index += 1) {
    if (bytes[offset + index] !== text.charCodeAt(index)) return false;
  }
  return true;
}

function hasBytesAt(bytes: Uint8Array, offset: number, values: readonly number[]): boolean {
  if (offset + values.length > bytes.length) return false;
  for (let index = 0; index < values.length; index += 1) {
    if (bytes[offset + index] !== values[index]) return false;
  }
  return true;
}

function headerBytes(bytes: ArrayBuffer | ArrayBufferView): Uint8Array {
  if (ArrayBuffer.isView(bytes)) {
    const length = Math.min(bytes.byteLength, IMAGE_HEADER_SNIFF_BYTES);
    return new Uint8Array(bytes.buffer, bytes.byteOffset, length);
  }
  const length = Math.min(bytes.byteLength, IMAGE_HEADER_SNIFF_BYTES);
  return new Uint8Array(bytes, 0, length);
}

const JXL_BOX_SIGNATURE = [0x0d, 0x0a, 0x87, 0x0a] as const;

function avifBrand(bytes: Uint8Array): boolean {
  if (asciiAt(bytes, 8, 'avif') || asciiAt(bytes, 8, 'avis')) return true;
  if (bytes.length < 16) return false;
  // Box size is big-endian at offset 0; compatible brands start at offset 16.
  const boxSize = ((bytes[0]! << 24) | (bytes[1]! << 16) | (bytes[2]! << 8) | bytes[3]!) >>> 0;
  const end = Math.min(bytes.length, boxSize >= 16 ? boxSize : bytes.length);
  for (let offset = 16; offset + 4 <= end; offset += 4) {
    if (asciiAt(bytes, offset, 'avif') || asciiAt(bytes, offset, 'avis')) return true;
  }
  return false;
}

/**
 * Identifies an image format from magic bytes only, reading at most the first
 * 64 bytes. Truncated or corrupt headers never guess: they return `undefined`.
 */
export function sniffImageFormat(
  bytes: ArrayBuffer | ArrayBufferView,
  options: { readonly maxBytes?: number } = {},
): ImageFormat | undefined {
  const header = headerBytes(bytes);
  const limit =
    options.maxBytes === undefined
      ? header.length
      : Math.min(header.length, Math.max(0, options.maxBytes));
  const head = header.subarray(0, limit);
  const length = head.length;

  if (length >= 8 && hasBytesAt(head, 0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return 'png';
  }
  if (length >= 3 && hasBytesAt(head, 0, [0xff, 0xd8, 0xff])) return 'jpeg';
  if (length >= 6 && (asciiAt(head, 0, 'GIF87a') || asciiAt(head, 0, 'GIF89a'))) return 'gif';
  if (length >= 12 && asciiAt(head, 0, 'RIFF') && asciiAt(head, 8, 'WEBP')) return 'webp';
  if (length >= 2 && head[0] === 0xff && head[1] === 0x0a) return 'jxl';
  if (length >= 12 && asciiAt(head, 4, 'JXL ') && hasBytesAt(head, 8, JXL_BOX_SIGNATURE)) {
    return 'jxl';
  }
  if (length >= 12 && asciiAt(head, 4, 'ftyp') && avifBrand(head)) return 'avif';
  return undefined;
}

function failure(
  code: ImageFormatErrorCode,
  message: string,
  extra: { readonly format?: ImageFormat; readonly declaredMimeType?: ImageMimeType } = {},
): ImageGateResult {
  return {
    ok: false,
    failure: {
      code,
      message,
      ...(extra.format !== undefined ? { format: extra.format } : {}),
      ...(extra.declaredMimeType !== undefined ? { declaredMimeType: extra.declaredMimeType } : {}),
    },
  };
}

/**
 * The admission gate: sniff the actual bytes, refuse a specific declared image
 * MIME that disagrees with them, then intersect the sniffed format with the
 * runtime profile. A generic or non-image declaration (octet-stream, empty,
 * text/plain) still passes when the bytes are a supported image; a lying image
 * declaration is a typed mismatch.
 */
export function gateImageBytes(input: ImageGateInput): ImageGateResult {
  const declaredRaw = normalizeImageMimeType(input.declaredMimeType);
  const specificImageDeclared =
    declaredRaw !== undefined && declaredRaw.startsWith('image/') && declaredRaw !== 'image/*';

  const format = sniffImageFormat(input.bytes);
  if (format === undefined) {
    return failure(IMAGE_FORMAT_ERROR_CODES.unrecognized, IMAGE_FORMAT_ERROR_MESSAGES.unrecognized);
  }
  const actualMime = IMAGE_FORMAT_MIME[format];
  if (specificImageDeclared && declaredRaw !== actualMime) {
    return failure(IMAGE_FORMAT_ERROR_CODES.mismatch, IMAGE_FORMAT_ERROR_MESSAGES.mismatch, {
      format,
      ...(isKnownImageMimeType(declaredRaw) ? { declaredMimeType: declaredRaw } : {}),
    });
  }
  if (!input.capabilities[format]) {
    return failure(IMAGE_FORMAT_ERROR_CODES.unsupported, IMAGE_FORMAT_ERROR_MESSAGES.unsupported, {
      format,
    });
  }
  return { ok: true, format, mimeType: actualMime };
}

/**
 * Whether a recorded/declared image type may be shown without bytes in hand
 * (desktop cached page URLs). Unknown non-image labels are left to sniffing at
 * the admission boundary; a recognized unsupported image type is refused here.
 */
export function gateDeclaredImageMimeType(
  declaredMimeType: string | null | undefined,
  capabilities: ImageDecodeCapabilities,
): ImageGateResult | undefined {
  const declared = normalizeImageMimeType(declaredMimeType);
  if (!isKnownImageMimeType(declared)) return undefined;
  const format = IMAGE_FORMATS.find((candidate) => IMAGE_FORMAT_MIME[candidate] === declared);
  if (format === undefined) return undefined;
  if (capabilities[format]) return { ok: true, format, mimeType: declared };
  return failure(IMAGE_FORMAT_ERROR_CODES.unsupported, IMAGE_FORMAT_ERROR_MESSAGES.unsupported, {
    format,
  });
}

function patternMatchesImage(pattern: string, image: ImageMimeType): boolean {
  const normalized = pattern.trim().toLowerCase();
  if (normalized === '*/*' || normalized === 'image/*') return true;
  return normalized === image;
}

/**
 * Compiles the intersection of declared image content types (a gateway plan's
 * resource `contentTypes`, or a recipe/descriptor's declared image list) with
 * the runtime's measured decode profile. Used as the gate-matrix surface check
 * and for host capability reporting; admission still checks actual bytes.
 */
export function declaredImageMimeTypes(
  declaredPatterns: readonly string[],
  capabilities: ImageDecodeCapabilities,
): readonly ImageMimeType[] {
  return IMAGE_MIME_TYPES.filter((mime) => {
    const format = IMAGE_FORMATS.find((candidate) => IMAGE_FORMAT_MIME[candidate] === mime);
    if (format === undefined || !capabilities[format]) return false;
    return declaredPatterns.some((pattern) => patternMatchesImage(pattern, mime));
  });
}

/** Thrown at storage boundaries that only have an exception channel for refusal. */
export class ImageGateError extends Error {
  override readonly name = 'ImageGateError';
  readonly code: ImageFormatErrorCode;
  readonly retryable = false;
  readonly details?: Readonly<Record<string, string>>;
  readonly failure: ImageGateFailure;

  constructor(failure: ImageGateFailure) {
    super(failure.message);
    this.code = failure.code;
    this.failure = failure;
    const details: Record<string, string> = {};
    if (failure.format !== undefined) details['format'] = failure.format;
    if (failure.declaredMimeType !== undefined) {
      details['declaredMimeType'] = failure.declaredMimeType;
    }
    if (Object.keys(details).length > 0) this.details = details;
  }
}

/** Converts a gate failure into the app's typed, redacted AppError shape. */
export function imageGateError(failure: ImageGateFailure): AppError {
  const details: Record<string, string> = {};
  if (failure.format !== undefined) details['format'] = failure.format;
  if (failure.declaredMimeType !== undefined) {
    details['declaredMimeType'] = failure.declaredMimeType;
  }
  return createAppError({
    code: failure.code,
    message: failure.message,
    retryable: false,
    ...(Object.keys(details).length > 0 ? { details } : {}),
  });
}

export function isImageFormatErrorCode(code: string): code is ImageFormatErrorCode {
  return (
    code === IMAGE_FORMAT_ERROR_CODES.unsupported ||
    code === IMAGE_FORMAT_ERROR_CODES.unrecognized ||
    code === IMAGE_FORMAT_ERROR_CODES.mismatch
  );
}

/** Recovers a gate failure from a serialized/typed AppError, if it is one. */
export function imageGateFailureFromError(error: AppError): ImageGateFailure | undefined {
  if (!isImageFormatErrorCode(error.code)) return undefined;
  const formatRaw = error.details?.['format'];
  const format =
    typeof formatRaw === 'string' && (IMAGE_FORMATS as readonly string[]).includes(formatRaw)
      ? (formatRaw as ImageFormat)
      : undefined;
  const declaredRaw = error.details?.['declaredMimeType'];
  const declaredMimeType =
    typeof declaredRaw === 'string' && isKnownImageMimeType(declaredRaw) ? declaredRaw : undefined;
  return {
    code: error.code,
    message: error.message,
    ...(format !== undefined ? { format } : {}),
    ...(declaredMimeType !== undefined ? { declaredMimeType } : {}),
  };
}
