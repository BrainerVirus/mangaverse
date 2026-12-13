import { describe, expect, it } from 'vitest';

import { clampDisplayMaxEdge, displayDownscaleTarget, readImageSize } from './display-downscale.js';

const opaque = () => new Uint8Array([0xff, 0xd8, 0xff]).buffer;

function writeAscii(view: DataView, offset: number, text: string): void {
  for (let index = 0; index < text.length; index += 1) {
    view.setUint8(offset + index, text.charCodeAt(index));
  }
}

function png(width: number, height: number): ArrayBuffer {
  const view = new DataView(new ArrayBuffer(33));
  view.setUint32(0, 0x89504e47);
  view.setUint32(4, 0x0d0a1a0a);
  view.setUint32(8, 13);
  writeAscii(view, 12, 'IHDR');
  view.setUint32(16, width);
  view.setUint32(20, height);
  return view.buffer;
}

/** SOI, an empty APP0 segment, then a baseline SOF0 frame. */
function jpeg(width: number, height: number): ArrayBuffer {
  const view = new DataView(new ArrayBuffer(24));
  view.setUint16(0, 0xffd8);
  view.setUint16(2, 0xffe0);
  view.setUint16(4, 4);
  view.setUint16(8, 0xffc0);
  view.setUint16(10, 17);
  view.setUint8(12, 8);
  view.setUint16(13, height);
  view.setUint16(15, width);
  return view.buffer;
}

function gif(width: number, height: number): ArrayBuffer {
  const view = new DataView(new ArrayBuffer(13));
  writeAscii(view, 0, 'GIF89a');
  view.setUint16(6, width, true);
  view.setUint16(8, height, true);
  return view.buffer;
}

function webpExtended(width: number, height: number): ArrayBuffer {
  const view = new DataView(new ArrayBuffer(30));
  writeAscii(view, 0, 'RIFF');
  writeAscii(view, 8, 'WEBP');
  writeAscii(view, 12, 'VP8X');
  const uint24 = (offset: number, value: number) => {
    view.setUint16(offset, value & 0xffff, true);
    view.setUint8(offset + 2, value >> 16);
  };
  uint24(24, width - 1);
  uint24(27, height - 1);
  return view.buffer;
}

describe('readImageSize', () => {
  it('Given PNG, JPEG, GIF and WebP headers, When read, Then the declared size comes back', () => {
    expect(readImageSize(png(4000, 6000))).toEqual({ width: 4000, height: 6000 });
    expect(readImageSize(jpeg(1600, 2400))).toEqual({ width: 1600, height: 2400 });
    expect(readImageSize(gif(300, 200))).toEqual({ width: 300, height: 200 });
    expect(readImageSize(webpExtended(5000, 3000))).toEqual({ width: 5000, height: 3000 });
  });

  it('Given an unknown or truncated file, When read, Then no size is claimed', () => {
    expect(readImageSize(opaque())).toBeUndefined();
    expect(readImageSize(new TextEncoder().encode('<svg width="9000"/>').buffer)).toBeUndefined();
    expect(readImageSize(new ArrayBuffer(0))).toBeUndefined();
    expect(readImageSize(png(4000, 6000).slice(0, 20))).toBeUndefined();
  });
});

describe('displayDownscaleTarget', () => {
  it('Given a page larger than the cap, When planned, Then its long edge is capped with the aspect ratio kept', () => {
    expect(displayDownscaleTarget(4000, 6000, 2048)).toEqual({ width: 1365, height: 2048 });
    expect(displayDownscaleTarget(6000, 4000, 2048)).toEqual({ width: 2048, height: 1365 });
    expect(displayDownscaleTarget(3000, 3000, 2048)).toEqual({ width: 2048, height: 2048 });
  });

  it('Given a page at most the cap on both edges, When planned, Then it is shown as is', () => {
    expect(displayDownscaleTarget(2048, 2048, 2048)).toBeUndefined();
    expect(displayDownscaleTarget(1200, 1800, 2048)).toBeUndefined();
    expect(displayDownscaleTarget(1, 1, 2048)).toBeUndefined();
  });

  it('Given a webtoon strip, When planned, Then its width is never narrowed below half the cap', () => {
    // An 800px-wide strip keeps every pixel: capping its 12000px length would leave it 136px wide.
    expect(displayDownscaleTarget(800, 12_000, 2048)).toBeUndefined();
    // An oversized strip shrinks only to the 1024px floor.
    expect(displayDownscaleTarget(3000, 12_000, 2048)).toEqual({ width: 1024, height: 4096 });
  });

  it('Given an unknown size or no cap, When planned, Then nothing is resized', () => {
    expect(displayDownscaleTarget(0, 6000, 2048)).toBeUndefined();
    expect(displayDownscaleTarget(4000, 6000, 0)).toBeUndefined();
    expect(displayDownscaleTarget(Number.NaN, 6000, 2048)).toBeUndefined();
  });
});

describe('readImageSize on a view', () => {
  it('Given bytes inside a larger buffer (a Node Buffer slice), When read, Then the view offset is honoured', () => {
    const padded = new Uint8Array(3 + 33);
    padded.set(new Uint8Array(png(2400, 3600)), 3);

    expect(readImageSize(padded.subarray(3))).toEqual({ width: 2400, height: 3600 });
  });
});

function webpLossy(width: number, height: number): ArrayBuffer {
  const view = new DataView(new ArrayBuffer(30));
  writeAscii(view, 0, 'RIFF');
  writeAscii(view, 8, 'WEBP');
  writeAscii(view, 12, 'VP8 ');
  // The top two bits are a scale field the reader masks off with 0x3fff.
  view.setUint16(26, width | (2 << 14), true);
  view.setUint16(28, height | (1 << 14), true);
  return view.buffer;
}

function webpLossless(width: number, height: number): ArrayBuffer {
  const view = new DataView(new ArrayBuffer(30));
  writeAscii(view, 0, 'RIFF');
  writeAscii(view, 8, 'WEBP');
  writeAscii(view, 12, 'VP8L');
  // VP8L stores (dimension - 1) in successive 14-bit fields from byte 21.
  view.setUint32(21, (width - 1) | ((height - 1) << 14), true);
  return view.buffer;
}

function webpWithChunk(chunk: string): ArrayBuffer {
  const view = new DataView(new ArrayBuffer(30));
  writeAscii(view, 0, 'RIFF');
  writeAscii(view, 8, 'WEBP');
  writeAscii(view, 12, chunk);
  return view.buffer;
}

/** A JPEG assembled from raw segments so marker walking can be exercised. */
function jpegSegments(segments: readonly Uint8Array[], size = 64): ArrayBuffer {
  const view = new DataView(new ArrayBuffer(size));
  view.setUint16(0, 0xffd8);
  let offset = 2;
  for (const segment of segments) {
    new Uint8Array(view.buffer, offset).set(segment);
    offset += segment.length;
  }
  return view.buffer;
}

function sofSegment(marker: number, width: number, height: number): Uint8Array {
  const segment = new Uint8Array(19);
  const view = new DataView(segment.buffer);
  view.setUint8(0, 0xff);
  view.setUint8(1, marker);
  view.setUint16(2, 17);
  view.setUint8(4, 8);
  view.setUint16(5, height);
  view.setUint16(7, width);
  return segment;
}

function dataSegment(marker: number, payload: readonly number[]): Uint8Array {
  const segment = new Uint8Array(4 + payload.length);
  const view = new DataView(segment.buffer);
  view.setUint8(0, 0xff);
  view.setUint8(1, marker);
  view.setUint16(2, 2 + payload.length);
  segment.set(payload, 4);
  return segment;
}

describe('readImageSize more formats', () => {
  it('reads VP8 lossy and VP8L lossless WebP headers, masking the scale bits', () => {
    expect(readImageSize(webpLossy(1920, 1080))).toEqual({ width: 1920, height: 1080 });
    expect(readImageSize(webpLossless(641, 481))).toEqual({ width: 641, height: 481 });
    expect(readImageSize(webpLossless(1, 1))).toEqual({ width: 1, height: 1 });
  });

  it('claims no size for a WebP chunk it does not know, or a truncated WebP', () => {
    expect(readImageSize(webpWithChunk('VP8Z'))).toBeUndefined();
    expect(readImageSize(webpLossy(10, 10).slice(0, 20))).toBeUndefined();
  });

  it('reads the GIF87a spelling through the shared GIF8 prefix', () => {
    const view = new DataView(new ArrayBuffer(13));
    writeAscii(view, 0, 'GIF87a');
    view.setUint16(6, 320, true);
    view.setUint16(8, 200, true);
    expect(readImageSize(view.buffer)).toEqual({ width: 320, height: 200 });
  });

  it.each([
    ['PNG with a zero width', png(0, 100)],
    ['PNG with a zero height', png(100, 0)],
    ['GIF with a zero height', gif(10, 0)],
  ])('claims no size for %s', (_label, data) => {
    expect(readImageSize(data)).toBeUndefined();
  });

  it('claims no size for a PNG whose first chunk is not IHDR', () => {
    const view = new DataView(png(100, 100));
    writeAscii(view, 12, 'XXXX');
    expect(readImageSize(view.buffer)).toBeUndefined();
  });
});

describe('readImageSize JPEG marker walking', () => {
  it('skips padding FF bytes and standalone TEM/RST markers before the frame', () => {
    const data = jpegSegments([
      new Uint8Array([0xff, 0xff]),
      new Uint8Array([0xff, 0x01]),
      new Uint8Array([0xff, 0xd0]),
      sofSegment(0xc0, 800, 1200),
    ]);
    expect(readImageSize(data)).toEqual({ width: 800, height: 1200 });
  });

  it('skips DHT-shaped segments by length instead of treating them as a frame', () => {
    // 0xc4 (DHT), 0xc8 and 0xcc share the 0xc0-0xcf range but carry no frame size.
    const data = jpegSegments([
      dataSegment(0xc4, [0, 1, 2, 3]),
      dataSegment(0xe0, [0x4a, 0x46]),
      sofSegment(0xc2, 1024, 768),
    ]);
    expect(readImageSize(data)).toEqual({ width: 1024, height: 768 });
  });

  it.each([
    [
      'a scan before any frame',
      jpegSegments([new Uint8Array([0xff, 0xda, 0, 8, 1, 1]), sofSegment(0xc0, 10, 10)]),
    ],
    ['the end-of-image marker before any frame', jpegSegments([new Uint8Array([0xff, 0xd9])])],
    [
      'a segment that does not start with FF',
      jpegSegments([new Uint8Array([0x00, 0xe0, 0, 4]), sofSegment(0xc0, 10, 10)]),
    ],
    ['a frame declaring a zero width', jpegSegments([sofSegment(0xc0, 0, 10)])],
    ['a frame declaring a zero height', jpegSegments([sofSegment(0xc0, 10, 0)])],
    [
      'a truncated stream that runs out of bytes',
      jpegSegments([new Uint8Array([0xff, 0xff, 0xff])]),
    ],
  ])('claims no size for %s', (_label, data) => {
    expect(readImageSize(data)).toBeUndefined();
  });
});

describe('displayDownscaleTarget edges', () => {
  it.each([
    [4000, 0, 2048],
    [4000, -10, 2048],
    [4000, 6000, -1],
    [4000, 6000, Number.NaN],
  ])('resizes nothing for non-positive or NaN inputs (%s, %s, %s)', (width, height, maxEdge) => {
    expect(displayDownscaleTarget(width, height, maxEdge)).toBeUndefined();
  });

  it('keeps a strip whose short edge is exactly half the cap untouched', () => {
    expect(displayDownscaleTarget(1024, 12_000, 2048)).toBeUndefined();
    // One pixel wider and the floor itself becomes the scale: 1024/1025.
    expect(displayDownscaleTarget(1025, 12_000, 2048)).toEqual({ width: 1024, height: 11_988 });
    // The same floor in landscape orientation.
    expect(displayDownscaleTarget(12_000, 1024, 2048)).toBeUndefined();
    expect(displayDownscaleTarget(12_000, 3000, 2048)).toEqual({ width: 4096, height: 1024 });
  });

  it('rounds a tiny capped dimension up to one pixel rather than zero', () => {
    expect(displayDownscaleTarget(3, 10_000, 1)).toEqual({ width: 1, height: 1667 });
  });
});

describe('clampDisplayMaxEdge more', () => {
  it('sends any non-finite request to the maximum, and negatives to the minimum', () => {
    expect(clampDisplayMaxEdge(Number.POSITIVE_INFINITY)).toBe(4096);
    expect(clampDisplayMaxEdge(Number.NEGATIVE_INFINITY)).toBe(4096);
    expect(clampDisplayMaxEdge(-5000)).toBe(256);
    expect(clampDisplayMaxEdge(255.4)).toBe(256);
    expect(clampDisplayMaxEdge(256.5)).toBe(257);
  });
});

describe('clampDisplayMaxEdge', () => {
  it('Given a cap outside 256-4096 or fractional, When clamped, Then it lands in range as whole pixels', () => {
    expect(clampDisplayMaxEdge(2048)).toBe(2048);
    expect(clampDisplayMaxEdge(1)).toBe(256);
    expect(clampDisplayMaxEdge(99_999)).toBe(4096);
    expect(clampDisplayMaxEdge(2047.6)).toBe(2048);
    expect(clampDisplayMaxEdge(Number.NaN)).toBe(4096);
  });
});
