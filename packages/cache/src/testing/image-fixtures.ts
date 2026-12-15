/**
 * Minimal magic-number fixtures for cache tests. A valid header is enough for
 * the admission gate; the tests never decode these bytes.
 */
export function jpegBytes(length = 3): ArrayBuffer {
  const bytes = new Uint8Array(Math.max(3, length));
  bytes[0] = 0xff;
  bytes[1] = 0xd8;
  bytes[2] = 0xff;
  return bytes.buffer;
}

export function pngBytes(length = 8): ArrayBuffer {
  const bytes = new Uint8Array(Math.max(8, length));
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return bytes.buffer;
}
