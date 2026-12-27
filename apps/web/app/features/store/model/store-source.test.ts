// @vitest-environment node
import { createAppError } from '@app/shared';
import { describe, expect, it } from 'vitest';

import {
  BROKEN,
  build,
  buildOne,
  install,
  lifecycle,
  listing,
  NOW,
  update,
} from './store-fixtures.js';

const ids = (sources: readonly { readonly id: string }[]) => sources.map((source) => source.id);
const heldByDefault = lifecycle('kumo', { trustClass: 'unsigned', heldByDefault: true });

describe('buildStoreSources', () => {
  it('always has MangaDex, even without a catalogue and with adult content off', () => {
    expect(build({ listings: null })).toMatchObject([
      {
        id: 'mangadex',
        origin: 'bundled',
        kind: 'manga',
        platforms: ['desktop', 'web'],
        state: { kind: 'available' },
      },
    ]);
    expect(buildOne('mangadex', { installed: [install('mangadex')] })?.state.kind).toBe(
      'installed',
    );
  });

  it('derives resolved platforms for dual-platform, desktop-only, and local sources', () => {
    expect(buildOne('kumo', { listings: [listing('kumo')] })?.platforms).toEqual([
      'desktop',
      'web',
    ]);
    expect(
      buildOne('volga', { listings: [listing('volga', { webReleases: [] })] })?.platforms,
    ).toEqual(['desktop']);
    expect(
      buildOne('mine', { installed: [install('mine', { publisher: null })] })?.platforms,
    ).toBeNull();
  });

  it('describes a listed source in the reader language', () => {
    const source = buildOne('kumo', {
      listings: [
        listing('kumo', { name: 'Kumo Scans', kind: 'manhwa', languages: ['ES', 'pt-br'] }),
      ],
    });
    expect(source).toMatchObject({
      name: 'Kumo Scans',
      kind: 'manhwa',
      origin: 'catalog',
      languages: ['es', 'pt-BR'],
      pitch: 'Lema',
      version: '1.0.0',
      installedVersion: null,
      palette: null,
    });
  });

  it.each([
    ['es-MX', 'Lema'],
    ['pt-BR', 'Lema pt'],
    ['de', 'Pitch'],
  ])('picks text for %s, then its base language, then English', (locale, expected) => {
    const pitch = { en: 'Pitch', es: 'Lema', 'pt-BR': 'Lema pt' };
    expect(buildOne('kumo', { locale, listings: [listing('kumo', { pitch })] })?.pitch).toBe(
      expected,
    );
  });

  it('hides a status this app does not know', () => {
    const unknown = listing('kumo');
    Object.assign(unknown, { status: 'retired' });
    expect(ids(build({ listings: [unknown] }))).toEqual(['mangadex']);
  });

  describe('adult content', () => {
    const listings = [listing('kumo', { nsfw: true })];

    it('is absent unless the reader turned it on, installed or not', () => {
      expect(buildOne('kumo', { listings })).toBeUndefined();
      expect(buildOne('kumo', { listings, installed: [install('kumo')] })).toBeUndefined();
      expect(buildOne('kumo', { listings, explicitContent: true })?.adult).toBe(true);
    });

    it('counts the flag of the installed version too', () => {
      expect(
        buildOne('kumo', {
          listings: [listing('kumo')],
          installed: [install('kumo', { nsfw: true })],
        }),
      ).toBeUndefined();
    });
  });

  describe('drafts', () => {
    const listings = [listing('kumo', { draft: true })];

    it('show in developer mode, or once installed', () => {
      expect(buildOne('kumo', { listings })).toBeUndefined();
      expect(buildOne('kumo', { listings, showDrafts: true })).toMatchObject({
        draft: true,
        state: { kind: 'available' },
      });
      expect(buildOne('kumo', { listings, installed: [install('kumo')] })?.draft).toBe(true);
    });
  });

  describe('a source that is not installed', () => {
    it('says why it is paused before anything else', () => {
      const pausedReason = { en: 'Site is moving', es: 'El sitio se muda' };
      expect(
        buildOne('kumo', {
          runtime: 'web',
          listings: [listing('kumo', { pausedReason, platforms: ['desktop'], webReleases: [] })],
        })?.state,
      ).toEqual({ kind: 'paused', reason: 'El sitio se muda' });
    });

    it('is desktop only on web without an approval for the current release', () => {
      const older = { recipeDigest: 'b'.repeat(64), gatewayVersion: '1', gatewayDigest: 'c' };
      for (const webReleases of [[], [older]]) {
        const listings = [listing('kumo', { webReleases })];
        expect(buildOne('kumo', { runtime: 'web', listings })?.state.kind).toBe('desktop-only');
        expect(buildOne('kumo', { runtime: 'desktop', listings })?.state.kind).toBe('available');
      }
      expect(buildOne('kumo', { runtime: 'web', listings: [listing('kumo')] })?.state.kind).toBe(
        'available',
      );
    });

    it.each([
      ['1.2.0', 'available'],
      ['1.3.0', 'needs-app-update'],
    ])('compares the app with minimum version %s', (minHostVersion, expected) => {
      const listings = [listing('kumo', { minHostVersion })];
      expect(buildOne('kumo', { listings })?.state.kind).toBe(expected);
      expect(buildOne('kumo', { listings, appVersion: '1.2.0-nightly.1' })?.state.kind).toBe(
        expected,
      );
    });

    it('is new for 30 days', () => {
      const at = (days: number) => new Date(NOW - days * 86_400_000).toISOString();
      const isNew = (days: number) =>
        buildOne('kumo', { listings: [listing('kumo', { publishedAt: at(days) })] })?.isNew;
      expect([isNew(0), isNew(29), isNew(30)]).toEqual([true, true, false]);
    });
  });

  describe('an installed source', () => {
    const listings = [listing('kumo')];
    const installed = [install('kumo')];
    const state = (overrides: Parameters<typeof build>[0]) =>
      buildOne('kumo', { listings, installed, ...overrides })?.state;

    it('keeps the catalogue details and its own version', () => {
      expect(buildOne('kumo', { listings, installed, updates: [update('kumo')] })).toMatchObject({
        name: 'kumo',
        origin: 'catalog',
        installedVersion: '1.0.0',
        isNew: false,
      });
    });

    it('offers an update and says when it must be read first', () => {
      expect(state({ updates: [update('kumo')] })).toEqual({
        kind: 'update',
        version: '1.1.0',
        needsReview: false,
      });
      expect(state({ updates: [update('kumo', { requiresConfirmation: true })] })).toMatchObject({
        needsReview: true,
      });
    });

    it('asks for a review when the check does not say', () => {
      const { requiresConfirmation: _unknown, ...check } = update('kumo');
      expect(state({ updates: [check] })).toMatchObject({ needsReview: true });
    });

    it('ignores a check for another installed version, or without a newer one', () => {
      expect(state({ updates: [update('kumo', { currentVersion: '0.9.0' })] })?.kind).toBe(
        'installed',
      );
      expect(state({ updates: [update('kumo', { status: 'up-to-date' })] })?.kind).toBe(
        'installed',
      );
    });

    it('shows since when it does not respond, and offers the update first', () => {
      const statuses = { kumo: BROKEN };
      expect(buildOne('kumo', { listings, installed, statuses })).toMatchObject({
        state: { kind: 'not-responding' },
        notRespondingSince: BROKEN.firstFailureAt,
      });
      expect(
        buildOne('kumo', { listings, installed, statuses, updates: [update('kumo')] }),
      ).toMatchObject({
        state: { kind: 'update' },
        notRespondingSince: BROKEN.firstFailureAt,
      });
      expect(state({ statuses: { kumo: { ...BROKEN, failureCount: 2 } } })?.kind).toBe('installed');
    });

    it('is paused by the owner even with an update waiting', () => {
      const paused = [listing('kumo', { pausedReason: { en: 'Why', es: 'Motivo' } })];
      expect(state({ listings: paused, updates: [update('kumo')] })).toEqual({
        kind: 'paused',
        reason: 'Motivo',
      });
    });

    it('is stopped when revoked, on hold or turned off', () => {
      const stopped = (item: ReturnType<typeof lifecycle>) => state({ lifecycles: [item] });
      expect(stopped(lifecycle('kumo', { revokedBy: 'key' }))).toEqual({
        kind: 'stopped',
        reason: 'revoked',
      });
      expect(stopped(lifecycle('kumo', { decision: 'held' }))).toEqual({
        kind: 'stopped',
        reason: 'held',
      });
      expect(stopped(heldByDefault)).toEqual({ kind: 'stopped', reason: 'held' });
      expect(state({ installed: [install('kumo', { enabled: false })] })).toEqual({
        kind: 'stopped',
        reason: 'disabled',
      });
    });

    it('is desktop only on web without an approval, unless the update has one', () => {
      const web = { runtime: 'web', lifecycles: [lifecycle('kumo')] } as const;
      const updates = [update('kumo')];
      expect(state(web)?.kind).toBe('desktop-only');
      expect(state({ ...web, updates })?.kind).toBe('update');
      expect(
        state({ ...web, updates, listings: [listing('kumo', { webReleases: [] })] })?.kind,
      ).toBe('desktop-only');
      const webGateway = { required: true, version: '1.0.0', digest: 'plan' } as const;
      expect(state({ runtime: 'web', lifecycles: [lifecycle('kumo', { webGateway })] })?.kind).toBe(
        'installed',
      );
    });
  });

  describe('an installed source the catalogue does not describe', () => {
    it('keeps a known family source without a catalogue', () => {
      const installed = [install('asura', { publisher: 'brainervirus' })];
      expect(buildOne('asura', { listings: null, installed })).toMatchObject({
        origin: 'catalog',
        name: 'asura installed',
        kind: null,
        pitch: null,
        state: { kind: 'installed' },
      });
    });

    it('marks another publisher and never offers it an update', () => {
      const source = buildOne('kumo', {
        listings: [listing('kumo')],
        installed: [install('kumo', { publisher: 'someone-else' })],
        updates: [update('kumo')],
      });
      expect(source).toMatchObject({
        origin: 'external',
        name: 'kumo installed',
        state: { kind: 'installed' },
      });
    });

    it('marks an unsigned recipe as local and lists each id once', () => {
      const sources = build({
        listings: [listing('kumo')],
        installed: [install('kumo', { publisher: null })],
      });
      expect(ids(sources)).toEqual(['mangadex', 'kumo']);
      expect(sources[1]?.origin).toBe('local');
    });
  });

  it('keeps MangaDex installed on web, where it needs no approval', () => {
    const mangadex = buildOne('mangadex', {
      runtime: 'web',
      installed: [install('mangadex', { publisher: null })],
      lifecycles: [lifecycle('mangadex', { trustClass: 'official-bundled' })],
    });
    expect(mangadex).toMatchObject({ origin: 'bundled', state: { kind: 'installed' } });
  });

  it('does not mix an installed source with the same id from another family', () => {
    const [, source, ...rest] = build({
      listings: [listing('kumo', { name: 'Kumo Scans', pausedReason: { en: 'W', es: 'M' } })],
      installed: [install('kumo', { publisher: 'brainervirus' })],
      updates: [],
    });
    expect(rest).toEqual([]);
    expect(source).toMatchObject({
      origin: 'catalog',
      name: 'kumo installed',
      kind: null,
      pitch: null,
      state: { kind: 'installed' },
    });
  });

  it('says revoked before paused, and paused before turned off', () => {
    const listings = [listing('kumo', { pausedReason: { en: 'Why', es: 'Motivo' } })];
    const installed = [install('kumo', { enabled: false })];
    const state = (item: ReturnType<typeof lifecycle>) =>
      buildOne('kumo', { listings, installed, lifecycles: [item] })?.state;
    expect(state(lifecycle('kumo', { revokedBy: 'key' }))).toMatchObject({ reason: 'revoked' });
    expect(state(lifecycle('kumo'))).toEqual({ kind: 'paused', reason: 'Motivo' });
    expect(buildOne('kumo', { installed })?.state).toEqual({ kind: 'stopped', reason: 'disabled' });
  });

  it('is paused when only the lifecycle can tell, with or without a reason', () => {
    const state = (reason: { en: string; es: string } | null) =>
      buildOne('kumo', {
        listings: null,
        installed: [install('kumo')],
        lifecycles: [lifecycle('kumo', { pause: { reason } })],
      })?.state;
    expect(state({ en: 'Why', es: 'Motivo' })).toEqual({ kind: 'paused', reason: 'Motivo' });
    expect(state(null)).toEqual({ kind: 'paused', reason: null });
  });

  it('blames an expired catalogue, not the platform, on web', () => {
    const refused = (code: string) =>
      buildOne('kumo', {
        runtime: 'web',
        listings: null,
        installed: [install('kumo')],
        lifecycles: [lifecycle('kumo', { webRefusal: createAppError({ code, message: code }) })],
      })?.state.kind;
    expect(refused('extensions.source.catalog_expired')).toBe('needs-refresh');
    expect(refused('extensions.recipe.desktop_only')).toBe('desktop-only');
  });

  it('still knows its families from an expired catalogue, but offers nothing from it', () => {
    const trustRoot = {
      formatVersion: 1 as const,
      keys: [listing('any').publisherKey],
      revokedKeys: [],
      revokedDigests: [],
    };
    const installed = [install('kumo')];
    expect(buildOne('kumo', { listings: null, installed })?.origin).toBe('external');
    expect(buildOne('kumo', { listings: null, installed, expired: { trustRoot } })).toMatchObject({
      origin: 'catalog',
      kind: null,
    });
    expect(ids(build({ listings: null, expired: { trustRoot } }))).toEqual(['mangadex']);
  });

  it('does not offer a source when the app version cannot be read', () => {
    const listings = [listing('kumo', { minHostVersion: '1.0.0' })];
    expect(buildOne('kumo', { listings, appVersion: 'unknown' })?.state.kind).toBe(
      'needs-app-update',
    );
  });

  it('carries every catalogue text, the colours and the offered version', () => {
    const palette = {
      sky: '#111111',
      glow: '#222222',
      light: '#333333',
      mid: '#444444',
      ink: '#555555',
    };
    const base = listing('kumo');
    const item = { ...base, palette, descriptor: { ...base.descriptor, version: '1.1.0' } };
    expect(buildOne('kumo', { listings: [item], installed: [install('kumo')] })).toMatchObject({
      description: 'Descripción',
      releaseNotes: 'Notas',
      palette,
      version: '1.1.0',
      installedVersion: '1.0.0',
    });
  });
});
