import { describe, expect, it } from 'vitest';

import { fitText } from './fit-text.js';

const box = { width: 200, height: 46, maxSize: 27, minSize: 15 };

describe('fitText', () => {
  it('keeps a short name on one line at full size', () => {
    expect(fitText('Kumo', box)).toMatchObject({ size: 27, lines: ['Kumo'] });
  });

  it('wraps between words and shrinks before it cuts anything', () => {
    const { size, lines } = fitText('Not from a known publisher', box);
    expect(lines.join(' ')).toBe('Not from a known publisher');
    expect(lines).toHaveLength(2);
    expect(size).toBeLessThan(27);
  });

  it('wraps scripts that have no spaces', () => {
    const { lines } = fitText('週刊少年漫画図書館オンライン', box);
    expect(lines).toHaveLength(2);
    expect(lines.join('')).toBe('週刊少年漫画図書館オンライン');
  });

  it('keeps Katakana and Korean words whole', () => {
    const sign = { width: 102, height: 54, maxSize: 18, minSize: 15 };
    expect(fitText('デスクトップ専用', sign).lines).toEqual(['デスクトップ', '専用']);
    expect(fitText('새 앱 버전 필요', { ...sign, width: 60 }).lines).toEqual([
      '새 앱',
      '버전',
      '필요',
    ]);
  });

  it('breaks a word that is too long and marks what it cuts', () => {
    const { size, lines } = fitText('Donaudampfschifffahrtsgesellschaftskapitänsmütze', box);
    expect(size).toBe(15);
    expect(lines).toHaveLength(2);
    expect(lines[1]).toMatch(/…$/);
  });

  it('fits a wide display face at a smaller size', () => {
    const plain = fitText('Librería Tinta', box);
    const wide = fitText('Librería Tinta', { ...box, height: 20, face: 1.25 });
    expect(wide.size).toBeLessThan(plain.size);
  });
});
