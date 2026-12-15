import { describe, expect, it, vi } from 'vitest';

import { BASE_IMAGE_DECODE_CAPABILITIES, type ImageDecodeCapabilities } from '@app/shared';

import {
  DESKTOP_IMAGE_DECODE_CAPABILITIES,
  detectImageDecodeCapabilities,
  probeImageDecode,
} from './image-codecs.js';

describe('image decode capability profile', () => {
  it('reports the measured shipped desktop profile: AVIF yes, JXL no', () => {
    expect(DESKTOP_IMAGE_DECODE_CAPABILITIES).toEqual<ImageDecodeCapabilities>({
      ...BASE_IMAGE_DECODE_CAPABILITIES,
      avif: true,
      jxl: false,
    });
  });

  it('probes AVIF with a real fixture and requires the decoded 4x4 dimensions', async () => {
    const probe = vi.fn<() => Promise<{ width: number; height: number }>>(async () => ({
      width: 4,
      height: 4,
    }));
    const result = await detectImageDecodeCapabilities({ probe });

    expect(probe).toHaveBeenCalledTimes(1);
    const [bytes, mime] = probe.mock.calls[0] as unknown as [Uint8Array, string];
    expect(mime).toBe('image/avif');
    expect(bytes.byteLength).toBeGreaterThan(0);
    expect(result).toEqual({
      jpeg: true,
      png: true,
      gif: true,
      webp: true,
      avif: true,
      jxl: false,
    });
  });

  it('treats absent, failed or wrong-dimension probes as no AVIF decode', async () => {
    await expect(detectImageDecodeCapabilities({ probe: async () => undefined })).resolves.toEqual(
      BASE_IMAGE_DECODE_CAPABILITIES,
    );
    await expect(
      detectImageDecodeCapabilities({ probe: async () => ({ width: 0, height: 0 }) }),
    ).resolves.toEqual(BASE_IMAGE_DECODE_CAPABILITIES);
    await expect(
      detectImageDecodeCapabilities({ probe: async () => ({ width: 8, height: 8 }) }),
    ).resolves.toEqual(BASE_IMAGE_DECODE_CAPABILITIES);
    await expect(
      detectImageDecodeCapabilities({
        probe: async () => {
          throw new Error('decode failed');
        },
      }),
    ).resolves.toEqual(BASE_IMAGE_DECODE_CAPABILITIES);
  });

  it('never reports JXL as decodable even if a probe runs', async () => {
    const result = await detectImageDecodeCapabilities({
      probe: async () => ({ width: 4, height: 4 }),
    });
    expect(result.jxl).toBe(false);
  });

  it('returns no AVIF decode in a Node/jsdom environment without createImageBitmap', async () => {
    expect(await probeImageDecode(new Uint8Array([0]), 'image/avif')).toBeUndefined();
    expect(await detectImageDecodeCapabilities()).toEqual(BASE_IMAGE_DECODE_CAPABILITIES);
  });
});
