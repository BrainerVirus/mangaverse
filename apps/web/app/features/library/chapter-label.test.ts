import { afterEach, describe, expect, it } from 'vitest';
import { activateLocale, i18n } from '@/i18n/runtime';
import { chapterAgeLabel, chapterLabel } from './chapter-label.js';

const NOW = Date.parse('2026-12-24T12:00:00Z');
const ago = (hours: number) => new Date(NOW - hours * 3_600_000).toISOString();

afterEach(() => activateLocale('en'));

describe('chapter labels', () => {
  it('names a stored English title in the app language and keeps its own name', async () => {
    await activateLocale('es');
    expect(chapterLabel('Chapter 140', i18n)).toBe('Capítulo 140');
    expect(chapterLabel('Ch. 1 - The Summoner', i18n)).toBe('Capítulo 1 · The Summoner');
    expect(chapterLabel('Oneshot', i18n)).toBe('Oneshot');
  });

  it('counts hours and days, then gives the date', async () => {
    await activateLocale('es');
    expect(chapterAgeLabel(ago(0.2), NOW)).toBe('1 h');
    expect(chapterAgeLabel(ago(23), NOW)).toBe('23 h');
    expect(chapterAgeLabel(ago(75), NOW)).toBe('3 d');
    expect(chapterAgeLabel(ago(24 * 40), NOW)).toBe('14 nov 2026');
    expect(chapterAgeLabel(ago(-5), NOW)).toBe('24 dic 2026');
  });
});
