import { describe, expect, it } from 'vitest';

import { readableOn } from './readable-on.js';

describe('readableOn', () => {
  it('picks the light label on a dark or saturated red chip', () => {
    expect(readableOn('#c8281c', '#fff8ec', '#1a1410')).toBe('#fff8ec');
    expect(readableOn('#101010', '#ffffff', '#000000')).toBe('#ffffff');
  });

  it('picks the dark label on an amber or pale chip', () => {
    expect(readableOn('#ffb000', '#fff8ec', '#1a1410')).toBe('#1a1410');
    expect(readableOn('#fff', '#ffffff', '#000')).toBe('#000');
  });

  it('falls back to the light label for notations it cannot read', () => {
    expect(readableOn('oklch(0.6 0.2 30)', '#fff', '#000')).toBe('#fff');
  });
});
