// Only tsconfig.core.json reads this file. The core entry is typechecked against
// Node's globals, without the DOM lib; these are the only browser APIs it touches,
// each feature-detected at call time (`typeof X === 'undefined'` returns early).
// A new DOM name in core fails that typecheck until it is added here on purpose.

interface ImageBitmap {
  readonly width: number;
  readonly height: number;
  close(): void;
}

interface ImageBitmapOptions {
  resizeWidth?: number;
  resizeHeight?: number;
  resizeQuality?: 'pixelated' | 'low' | 'medium' | 'high';
}

declare function createImageBitmap(
  image: Blob | ImageBitmap,
  options?: ImageBitmapOptions,
): Promise<ImageBitmap>;

interface OffscreenCanvasRenderingContext2D {
  drawImage(image: ImageBitmap, dx: number, dy: number): void;
}

declare class OffscreenCanvas {
  constructor(width: number, height: number);
  getContext(contextId: '2d'): OffscreenCanvasRenderingContext2D | null;
  convertToBlob(options?: { type?: string; quality?: number }): Promise<Blob>;
}

declare class Image {
  decoding: 'async' | 'sync' | 'auto';
  src: string;
  onload: (() => void) | null;
  onerror: (() => void) | null;
  decode(): Promise<void>;
}
