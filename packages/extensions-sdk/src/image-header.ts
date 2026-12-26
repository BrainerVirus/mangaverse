/**
 * Reads the format and size of a picture from its first bytes, and whether its end is there.
 * It does not decode pixels: a page with its pieces shuffled still looks like a good picture.
 */
export interface ImageHeader {
  readonly format: 'jpeg' | 'png' | 'gif' | 'webp' | 'avif';
  readonly width: number;
  readonly height: number;
  readonly isComplete: boolean;
}

const ascii = (bytes: Uint8Array, start: number, end: number): string =>
  String.fromCharCode(...bytes.subarray(start, end));

/** Start-of-frame markers, which carry the size; C4, C8 and CC mean something else. */
const isFrameMarker = (marker: number): boolean =>
  marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker);

function readJpeg(bytes: Uint8Array, view: DataView): ImageHeader | null {
  let at = 2;
  while (at + 9 < bytes.length) {
    if (bytes[at] !== 0xff) return null;
    const marker = bytes[at + 1] ?? 0;
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    if (isFrameMarker(marker)) {
      return {
        format: 'jpeg',
        height: view.getUint16(at + 5),
        width: view.getUint16(at + 7),
        // Some servers add bytes after the end mark, so it is looked for near the end.
        isComplete: bytes.subarray(-64).some((byte, index, tail) => {
          return byte === 0xff && tail[index + 1] === 0xd9;
        }),
      };
    }
    at += 2 + view.getUint16(at + 2);
  }
  return null;
}

function readWebp(bytes: Uint8Array, view: DataView): ImageHeader | null {
  const isComplete = bytes.length >= view.getUint32(4, true) + 8;
  const base = { format: 'webp', isComplete } as const;
  const kind = ascii(bytes, 12, 16);
  if (kind === 'VP8 ') {
    return {
      ...base,
      width: view.getUint16(26, true) & 0x3fff,
      height: view.getUint16(28, true) & 0x3fff,
    };
  }
  if (kind === 'VP8L') {
    const bits = view.getUint32(21, true);
    return { ...base, width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
  }
  if (kind !== 'VP8X') return null;
  return {
    ...base,
    width: (view.getUint32(24, true) & 0xffffff) + 1,
    height: (view.getUint32(26, true) >>> 8) + 1,
  };
}

/** The size is in the first `ispe` box, always near the start. */
function readAvif(bytes: Uint8Array, view: DataView): ImageHeader | null {
  const at = ascii(bytes, 0, Math.min(bytes.length, 4_096)).indexOf('ispe');
  if (at === -1 || at + 16 > bytes.length) return null;
  return {
    format: 'avif',
    width: view.getUint32(at + 8),
    height: view.getUint32(at + 12),
    isComplete: true,
  };
}

/** Null when the bytes are not a picture the app can show. */
export function readImageHeader(bytes: Uint8Array): ImageHeader | null {
  if (bytes.length < 32) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return readJpeg(bytes, view);
  if (ascii(bytes, 1, 4) === 'PNG') {
    return {
      format: 'png',
      width: view.getUint32(16),
      height: view.getUint32(20),
      isComplete: ascii(bytes.subarray(-8), 0, 4) === 'IEND',
    };
  }
  if (ascii(bytes, 0, 3) === 'GIF') {
    return {
      format: 'gif',
      width: view.getUint16(6, true),
      height: view.getUint16(8, true),
      isComplete: bytes.at(-1) === 0x3b,
    };
  }
  if (ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 12) === 'WEBP') return readWebp(bytes, view);
  if (ascii(bytes, 4, 8) === 'ftyp' && /avi[fs]/.test(ascii(bytes, 8, 32))) {
    return readAvif(bytes, view);
  }
  return null;
}
