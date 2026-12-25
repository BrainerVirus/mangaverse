import { describe, expect, it } from 'vitest';

import { readImageHeader } from './image-header.js';

/**
 * Real 90×70 pictures from sips, cwebp and avifenc: their first and last bytes, and their length.
 * The bytes in between are left out, because the reader does not look at them.
 */
const PICTURES = [
  {
    name: 'jpeg',
    format: 'jpeg',
    length: 635,
    edges:
      '/9j/4AAQSkZJRgABAQAASABIAAD/wAARCABGAFoDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9sAQwAcHBwcHBwwHBwwRDAwMERcRERERFx0XFxcXFx0i3R0dHR0dIuLi4uLi4uLp6enp6enw8PDw8Pb29vb29vb29vb/9sAQwEiJCQ4NDhgNDRg5Zt/m+Xl5eXl5eXl5eXl5eXl5eXl5eXl5eXl5eXl5eXl5eXl5eXl5eXl5eXl5eXl5eXl5eXl/90ABAAG/9oADAMBAAIRAxEAPwAUUUAf/9k=',
  },
  {
    name: 'gif',
    format: 'gif',
    length: 2207,
    edges: 'R0lGODdhWgBGAPcAAAAAABwDAjMGBAgHBwQLCwwMDCQNDBEODgsPEDAPDUMPDE4PF8jAjwQEADs=',
  },
  {
    name: 'webp lossy',
    format: 'webp',
    length: 248,
    edges: 'UklGRvAAAABXRUJQVlA4IOQAAAAwCQCdASpaAEYAP83g7W8/tbIqpXZp6/A5iUAaxsJfEAAAAAA=',
  },
  {
    name: 'webp extended',
    format: 'webp',
    length: 248,
    edges: 'UklGRvAAAABXRUJQVlA4IOQAAAAwCQCdASpaAEYAP83g7W8/tbIqpXZp6/A5iUAaxsJfEAAAAAA=',
  },
  {
    name: 'webp lossless',
    format: 'webp',
    length: 1692,
    edges: 'UklGRpQGAABXRUJQVlA4TIcGAAAvWUARAPVQo7btkBzFTqp6rLb+rm3btm3btu1f7Mu/MZfyAQA=',
  },
  {
    name: 'avif',
    format: 'avif',
    length: 557,
    edges:
      'AAAAIGZ0eXBhdmlmAAAAAGF2aWZtaWYxbWlhZk1BMUEAAAEsbWV0YQAAAAAAAAAhaGRscgAAAAAAAAAAcGljdAAAAAAAAAAAAAAAAAAAAAAOcGl0bQAAAAAAAQAAACxpbG9jAAAAAEQAAAIAAQAAAAEAAAGcAAAAkQACAAAAAQAAAVQAAABIAAAAQWlpbmYAAAAAAAIAAAAaaW5mZQIAAAAAAQAAYXYwMUNvbG9yAAAAABlpbmZlAgAAAAACAABFeGlmRXhpZgAAAAAaaXJlZgAAAAAAAAAOY2RzYwACAAEAAQAAAGppcHJwAAAAS2lwY28AAAAUaXNwZQAAAAAAAABaAAAARgAAABBwaXhpAAAAAAMICAgAAAAMYXYxQ4EgAAAAAAATY29scm5jbHgAAQANAAaAAAAAF2lwbWEAAAAAAAAAAQABBAECgwQAAADhbWRhdAAAAABNTQAqAAAACAABh2kABAAAAAEAAAAaAAAAAAADoAEAAwAAAAEAAQAAoAIABAAAAAEAAABaoAMABA==',
  },
] as const;

function build({ edges, length }: (typeof PICTURES)[number]): Uint8Array {
  const kept = Uint8Array.from(Buffer.from(edges, 'base64'));
  if (kept.length >= length) return kept;
  const bytes = new Uint8Array(length);
  bytes.set(kept.subarray(0, -8));
  bytes.set(kept.subarray(-8), length - 8);
  return bytes;
}

describe('readImageHeader', () => {
  it.each(PICTURES)('reads the size of a $name picture', (picture) => {
    expect(readImageHeader(build(picture))).toEqual({
      format: picture.format,
      width: 90,
      height: 70,
      isComplete: true,
    });
  });

  it.each(PICTURES.filter(({ format }) => format !== 'avif'))(
    'sees that the end of a $name picture is missing',
    (picture) => {
      expect(readImageHeader(build(picture).slice(0, -8))?.isComplete).toBe(false);
    },
  );

  it('refuses anything else', () => {
    expect(readImageHeader(new Uint8Array())).toBeNull();
    expect(
      readImageHeader(new TextEncoder().encode(`<!doctype html>${' '.repeat(40)}`)),
    ).toBeNull();
    // A start mark with no picture behind it.
    expect(readImageHeader(new Uint8Array(64).fill(0xff))).toBeNull();
  });
});
