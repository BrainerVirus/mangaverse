import { describe, expect, it } from 'vitest';
import { defaultContentLanguage } from '../locale.js';

describe('the chapter language a new profile starts with', () => {
  it.each([
    ['system', ['es-419', 'en-US'], 'es'],
    ['system', ['pt-BR'], 'pt'],
    ['system', ['sw', 'fr-CA'], 'fr'],
    ['system', ['sw'], 'en'],
    ['es', ['en-US'], 'es'],
  ])('Given %s and %j, Then %s', (selection, languages, expected) => {
    expect(defaultContentLanguage(selection, languages)).toBe(expected);
  });
});
