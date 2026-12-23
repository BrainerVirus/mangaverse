// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { selectReviewStanding } from './review-standing.js';
import { build, install, listing } from './store-fixtures.js';

const kumo = listing('kumo');
const reviewed = { id: 'kumo', digest: kumo.descriptor.digest };
const standing = (listings: ReturnType<typeof listing>[], installed = [] as never[]) =>
  selectReviewStanding(reviewed, build({ listings, installed }), { sources: listings });

describe('selectReviewStanding', () => {
  it('is current while the list offers the release on screen, installed or not', () => {
    expect(standing([kumo])).toBe('current');
    expect(standing([kumo], [install('kumo')] as never[])).toBe('current');
  });

  it('has changed when the list offers another release', () => {
    const next = { ...kumo, descriptor: { ...kumo.descriptor, digest: 'b'.repeat(64) } };
    expect(standing([next])).toBe('changed');
  });

  it.each([
    ['withdrawn', []],
    ['paused', [listing('kumo', { pausedReason: { en: 'Why', es: 'Motivo' } })]],
    ['too new for this app', [listing('kumo', { minHostVersion: '99.0.0' })]],
    ['hidden as adult content', [listing('kumo', { nsfw: true })]],
  ])('is gone when the source is %s', (_name, listings) => {
    expect(standing(listings)).toBe('gone');
  });

  it('never changes for the source that comes with the app', () => {
    expect(selectReviewStanding({ id: 'mangadex', digest: null }, [], null)).toBe('current');
  });
});
