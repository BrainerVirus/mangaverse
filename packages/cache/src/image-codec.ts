import { detectImageDecodeCapabilities } from '@app/platform';
import {
  gateDeclaredImageMimeType,
  gateImageBytes,
  imageGateFailureFromError,
  type AppError,
  type ImageDecodeCapabilities,
  type ImageFormat,
  type ImageGateFailure,
} from '@app/shared';

import { rateLimitRetryAfterMs } from './byte-fetch-scheduler.js';

/**
 * Typed image-cache failures. The gate codes are distinct from network/storage
 * failures so the reader and cover surfaces can show the honest format state
 * without offering a retry that will fetch the same bytes again.
 */
export type ImageCacheFailureCode =
  | 'storage-full'
  | 'storage'
  | 'network'
  | 'unknown'
  | 'unsupported-format'
  | 'unrecognized-format'
  | 'mime-mismatch';

export interface ImageCacheFailure {
  readonly code: ImageCacheFailureCode;
  readonly message: string;
  readonly format?: ImageFormat;
  /**
   * The failure was a rate-limit refusal with its retry horizon; callers must
   * not hop straight into another pass, and a prefetch sweep stops queueing
   * more pages until the host park expires.
   */
  readonly rateLimited?: boolean;
  readonly retryAfterMs?: number;
  /** The source answered that it does not have this image (404 or 410). */
  readonly gone?: boolean;
  /** Nobody waited for the image any more, so it was never asked for. */
  readonly cancelled?: boolean;
}

/** Existing name kept for page-cache consumers. */
export type PageCacheFailureCode = ImageCacheFailureCode;
export type PageCacheFailure = ImageCacheFailure;
export type CoverCacheFailure = ImageCacheFailure;

export function isImageFormatFailureCode(
  code: ImageCacheFailureCode,
): code is 'unsupported-format' | 'unrecognized-format' | 'mime-mismatch' {
  return (
    code === 'unsupported-format' || code === 'unrecognized-format' || code === 'mime-mismatch'
  );
}

function codeForGateFailure(failure: ImageGateFailure): ImageCacheFailureCode {
  if (failure.code === 'image.mime-mismatch') return 'mime-mismatch';
  if (failure.code === 'image.unrecognized-format') return 'unrecognized-format';
  return 'unsupported-format';
}

function imageCacheFailureFromGate(failure: ImageGateFailure): ImageCacheFailure {
  return {
    code: codeForGateFailure(failure),
    message: failure.message,
    ...(failure.format !== undefined ? { format: failure.format } : {}),
  };
}

/**
 * Recovers a typed image gate failure from a platform/main error without
 * classifying other transport failures.
 */
export function imageCacheFailureFromGateError(error: AppError): ImageCacheFailure | undefined {
  const gateFailure = imageGateFailureFromError(error);
  return gateFailure === undefined ? undefined : imageCacheFailureFromGate(gateFailure);
}

/**
 * Preserves a main-process gate error across IPC and maps other platform
 * failures to the existing cache failure classes.
 */
export function imageCacheFailureFromError(
  error: AppError | undefined,
  fallback: 'network' | 'storage',
): ImageCacheFailure {
  if (error !== undefined) {
    const gateFailure = imageGateFailureFromError(error);
    if (gateFailure !== undefined) return imageCacheFailureFromGate(gateFailure);
    const parkMs = rateLimitRetryAfterMs(error);
    if (parkMs !== undefined) {
      return {
        code: 'network',
        message: error.message,
        rateLimited: true,
        retryAfterMs: parkMs,
      };
    }
    if (error.code === 'platform.storage-full' || error.code === 'storage-full') {
      return { code: 'storage-full', message: error.message };
    }
    if (error.code.startsWith('platform.') || error.code.startsWith('blob.')) {
      return { code: 'storage', message: error.message };
    }
    const status = Number(error.details?.status);
    return {
      code: fallback,
      message: error.message,
      ...(status === 404 || status === 410 ? { gone: true } : {}),
      ...(error.code === 'network.cancelled' ? { cancelled: true } : {}),
    };
  }
  return {
    code: fallback,
    message:
      fallback === 'network'
        ? 'The page could not be downloaded.'
        : 'The page could not be stored.',
  };
}

let capabilitiesPromise: Promise<ImageDecodeCapabilities> | undefined;

/**
 * Memoized measured runtime profile for the current surface. Tests and callers
 * that already hold a profile may pass it explicitly.
 */
export function imageDecodeCapabilities(
  explicit?: ImageDecodeCapabilities,
): Promise<ImageDecodeCapabilities> {
  if (explicit !== undefined) return Promise.resolve(explicit);
  capabilitiesPromise ??= detectImageDecodeCapabilities();
  return capabilitiesPromise;
}

export type GatedImage =
  | { readonly ok: true; readonly mimeType: string }
  | { readonly ok: false; readonly failure: ImageCacheFailure };

/** Gate bytes before they are stored or decoded. */
export function gateCachedImageBytes(
  data: ArrayBuffer | ArrayBufferView,
  declaredMimeType: string,
  capabilities: ImageDecodeCapabilities,
): GatedImage {
  const result = gateImageBytes({ bytes: data, declaredMimeType, capabilities });
  if (!result.ok) {
    return { ok: false, failure: imageCacheFailureFromGate(result.failure) };
  }
  return { ok: true, mimeType: result.mimeType };
}

/** Gate a cached row's recorded MIME when its bytes are not in this process. */
export function gateCachedImageMetadata(
  declaredMimeType: string | undefined,
  capabilities: ImageDecodeCapabilities,
): ImageCacheFailure | undefined {
  const result = gateDeclaredImageMimeType(declaredMimeType, capabilities);
  if (result === undefined || result.ok) return undefined;
  return imageCacheFailureFromGate(result.failure);
}
