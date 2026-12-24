import { describe, expect, it } from 'vitest';
import { coverInitial } from '../cover-initial.js';

describe('coverInitial', () => {
  it.each([
    ['Cloudtop Gardeners', 'C'],
    ['The Black Summoner', 'B'],
    ['A Silent Voice', 'S'],
    ['A', 'A'],
    ['Theory of Ink', 'T'],
    ['“Oshi no Ko”', 'O'],
    ['élan', 'É'],
    ['86—Eighty-Six', '8'],
    ['黒の召喚士', '黒'],
    ['  ...?!', '.'],
    ['', ''],
  ])('Given %j, Then the card shows %j', (title, initial) => {
    expect(coverInitial(title)).toBe(initial);
  });
});
