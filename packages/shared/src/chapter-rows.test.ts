import { describe, expect, it } from 'vitest';
import { chapterTitleParts } from './chapter-rows.js';

describe('chapterTitleParts', () => {
  it.each([
    ['Chapter 12', { number: '12' }],
    ['Ch. 10.5 - The Door', { number: '10.5', name: 'The Door' }],
    ['Vol. 2 Ch. 12: The Door', { number: '12', name: 'The Door' }],
    ['Capítulo 7: La puerta', { number: '7', name: 'La puerta' }],
    ['Chapter 5 - Chapter 5', { number: '5' }],
    ['Oneshot', { name: 'Oneshot' }],
    ['Chapter 1-2', { name: 'Chapter 1-2' }],
    ['Chapters of a life', { name: 'Chapters of a life' }],
  ])('reads %j', (title, parts) => {
    expect(chapterTitleParts(title)).toEqual(parts);
  });
});
