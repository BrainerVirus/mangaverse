/**
 * @vitest-environment jsdom
 */
import { describe, expect, it } from 'vitest';
import { paintReaderPage } from './reader-page-color.js';

describe('the page around the reader (#901)', () => {
  it('Given a theme colour, When the reader paints and leaves, Then its colour leads and then goes', () => {
    document.head.innerHTML = '<meta name="theme-color" content="#fff6e5">';
    const first = () => document.querySelector('meta[name="theme-color"]')!.getAttribute('content');
    const restore = paintReaderPage('#000000');
    expect(first()).toBe('#000000');
    expect(document.body.style.backgroundColor).toBe('rgb(0, 0, 0)');
    restore();
    expect(first()).toBe('#fff6e5');
    expect(document.body.style.backgroundColor).toBe('');
    expect(document.documentElement.style.backgroundColor).toBe('');
  });
});
