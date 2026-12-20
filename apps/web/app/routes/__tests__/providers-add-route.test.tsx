import { describe, it, expect } from 'vitest';
import { ZodError } from 'zod';
import { Route } from '../providers.add.js';

describe('Add to MangaVerse link', () => {
  const validate = Route.options.validateSearch!;
  const recipe = 'https://example.com/recipe.json?version=1';
  it('retains the publisher pin and recipe URL but cannot request automatic confirmation', () => {
    const fp = 'abcd 1234 efgh 5678 ABCD xg';
    expect(validate({ recipe, fp, confirm: true })).toEqual({ recipe, fp });
    expect(validate({ recipe })).toEqual({ recipe });
  });
  it.each([
    { recipe: 'http://example.com' },
    { recipe: 'file:///recipe.json' },
    { recipe, fp: '' },
    { recipe, fp: 'invalid' },
    { recipe, fp: ['a', 'b'] },
    {},
  ])('rejects invalid search without dropping a bad pin: %j', (search) => {
    expect(() => validate(search)).toThrow(ZodError);
  });
});
