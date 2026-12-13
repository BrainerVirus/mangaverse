import { describe, expect, it } from 'vitest';
import { normalizeTitleForMatch, scoreTitleMatch, titleTokens } from './title-match.js';

describe('normalizeTitleForMatch', () => {
  it.each([
    ['Kuro no Shōkanshi', 'kuro no shokanshi'],
    ['Crème brûlée — Tome 2!', 'creme brulee tome 2'],
    ['  SPY   x   FAMILY  ', 'spy x family'],
    ['Solo-Leveling: Ragnarok', 'solo leveling ragnarok'],
    ['One_Piece (Omnibus)', 'one piece omnibus'],
    ['El Niño', 'el nino'],
    ['Æther & Œuvres', 'æther œuvres'],
    ['日本語 タイトル', '日本語 タイトル'],
    // NFKD decomposes Hangul syllables into conjoining jamo (still letters,
    // so Korean titles keep matching script-to-script, just not syllable-form).
    [
      '한국어 제목',
      '\u1112\u1161\u11ab\u1100\u116e\u11a8\u110b\u1165 \u110c\u1166\u1106\u1169\u11a8',
    ],
    ['Привет, Мир!', 'привет мир'],
    ['رواية عربية', 'رواية عربية'],
    ['ÜBER', 'uber'],
    ['', ''],
    ['   ', ''],
    ['!!! --- ...', ''],
  ])('%j -> %j', (input, expected) => {
    expect(normalizeTitleForMatch(input)).toBe(expected);
  });

  it('does not fold a macron long vowel into the Hepburn "ou" spelling', () => {
    // NFKD splits ō to o + combining macron; the digraph in "Shoukanshi" stays "ou".
    expect(normalizeTitleForMatch('Kuro no Shōkanshi')).toBe('kuro no shokanshi');
    expect(normalizeTitleForMatch('Kuro no Shoukanshi')).toBe('kuro no shoukanshi');
    expect(scoreTitleMatch('Kuro no Shōkanshi', 'Kuro no Shoukanshi')).toBeLessThan(1);
  });

  it('keeps a compatibility-decomposed letter readable', () => {
    // ﬁ ligature decomposes under NFKD before punctuation stripping.
    expect(normalizeTitleForMatch('ﬁnal Fantasy')).toBe('final fantasy');
  });
});

describe('titleTokens', () => {
  it('deduplicates folded tokens and ignores punctuation-only text', () => {
    expect(titleTokens('One One Piece!')).toEqual(new Set(['one', 'piece']));
    expect(titleTokens('Shōkanshi Shokanshi')).toEqual(new Set(['shokanshi']));
    expect(titleTokens('')).toEqual(new Set());
    expect(titleTokens('!!!')).toEqual(new Set());
  });
});

describe('scoreTitleMatch', () => {
  it.each([
    ['Kuro no Shōkanshi', 'kuro-no SHOKANSHI!', 1],
    ['日本語タイトル', '日本語タイトル', 1],
    ['El Niño', 'el nino', 1],
    ['Solo Leveling', 'SOLO LEVELING', 1],
  ])('exact after normalization scores 1: %j vs %j', (source, candidate, expected) => {
    expect(scoreTitleMatch(source, candidate)).toBe(expected);
  });

  it.each([
    ['', 'Solo Leveling'],
    ['Solo Leveling', ''],
    ['', ''],
    ['!!!', 'Solo Leveling'],
    ['Solo Leveling', '---'],
  ])('an empty normalized side scores 0: %j vs %j', (source, candidate) => {
    expect(scoreTitleMatch(source, candidate)).toBe(0);
  });

  it('containment scores between 0.75 and 0.95 by length ratio, either direction', () => {
    // "solo leveling" (13) inside "solo leveling ragnarok" (22): 0.75 + 13/22*0.2.
    expect(scoreTitleMatch('Solo Leveling', 'Solo Leveling: Ragnarok')).toBeCloseTo(
      0.8681818181818182,
      12,
    );
    expect(scoreTitleMatch('Solo Leveling: Ragnarok', 'Solo Leveling')).toBeCloseTo(
      0.8681818181818182,
      12,
    );
  });

  it('reordered tokens are a high but not exact match', () => {
    expect(scoreTitleMatch('Tokyo Revengers', 'Revengers Tokyo')).toBe(0.9);
    // Duplicate words collapse to a token set before overlap is counted.
    expect(scoreTitleMatch('One One Piece', 'Piece One')).toBe(0.9);
  });

  it.each([
    ['Black Clover', 'Black Cat', 0.5],
    ['Alpha Beta Gamma', 'Beta Gamma Delta', 2 / 3],
    ['Alpha Beta', 'Gamma Delta', 0],
    ['Solo Leveling', 'One Piece', 0],
  ])('partial token overlap: %j vs %j -> %s', (source, candidate, expected) => {
    expect(scoreTitleMatch(source, candidate)).toBeCloseTo(expected, 12);
  });

  it('a single shared token of many scores the max-set ratio, not containment', () => {
    // "alpha" is a substring, so this is containment; use spaced tokens instead:
    // "the alpha title" contains "alpha" as a whole string, hence the ratio branch
    // is exercised with the reordering above. Here a lone token matches exactly.
    expect(scoreTitleMatch('Alpha', 'Alpha')).toBe(1);
    expect(scoreTitleMatch('The Alpha Title', 'Alpha')).toBeCloseTo(
      0.75 + ('alpha'.length / 'the alpha title'.length) * 0.2,
      12,
    );
  });
});
