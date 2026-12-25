// @vitest-environment node
import { recipeCapabilityKey } from '@app/extensions/core';
import { describe, expect, it } from 'vitest';

import { SHOP_STATES } from '../components/shop/shop-fixtures.js';
import { BROKEN, build, buildOne, install, lifecycle, listing, update } from './store-fixtures.js';
import {
  filterSources,
  selectFilterOptions,
  findLinkedSource,
  selectSourceFacts,
  selectStorePage,
  selectWaiting,
  splitHidden,
  visibleWhenSignedOut,
  type StorePageInput,
} from './store-page.js';
import type { StoreSource } from './store-source.js';

const ids = (sources: readonly { readonly id: string }[]) => sources.map((source) => source.id);
const page = (overrides: Partial<StorePageInput> = {}) =>
  selectStorePage({
    ready: true,
    signedIn: true,
    online: true,
    hasCatalog: true,
    needsAppUpdate: false,
    firstRefresh: undefined,
    ...overrides,
  });

describe('selectStorePage', () => {
  it.each<[string, Partial<StorePageInput>, ReturnType<typeof selectStorePage>]>([
    ['has a catalogue', {}, 'open'],
    ['is still reading the device', { ready: false }, 'loading'],
    ['has no session, whatever is saved', { signedIn: false }, 'signed-out'],
    ['has a saved catalogue offline', { online: false }, 'open'],
    ['has nothing saved offline', { online: false, hasCatalog: false }, 'offline'],
    ['asks for the first time', { hasCatalog: false }, 'loading'],
    ['got nothing', { hasCatalog: false, firstRefresh: 'failed' }, 'failed'],
    ['got a refused list', { hasCatalog: false, firstRefresh: 'refused' }, 'failed'],
    [
      'learns that its session ended',
      { hasCatalog: false, firstRefresh: 'signed-out' },
      'signed-out',
    ],
    ['learns that nothing is published', { hasCatalog: false, firstRefresh: 'empty' }, 'empty'],
    ['reads what just arrived', { hasCatalog: false, firstRefresh: 'updated' }, 'loading'],
    ['is too old', { hasCatalog: false, needsAppUpdate: true }, 'needs-app-update'],
    ['is too old but has an earlier list', { needsAppUpdate: true }, 'needs-app-update'],
  ])('%s', (_name, input, expected) => {
    expect(page(input)).toBe(expected);
  });
});

describe('signed out', () => {
  it('leaves MangaDex and what is installed', () => {
    const sources = build({
      listings: [listing('kumo'), listing('mine')],
      installed: [install('mine')],
    });
    expect(ids(visibleWhenSignedOut(sources))).toEqual(['mangadex', 'mine']);
  });
});

describe('finding a source', () => {
  const sources = build({
    listings: [
      listing('kumo', { name: 'Kumo Scans', kind: 'manhwa', languages: ['es-419', 'en'] }),
      listing('tinta', { name: 'Librería Tinta', languages: ['es'] }),
      listing('faro', { name: 'Faro', kind: 'comic', languages: ['en'] }),
    ],
  });
  const find = (filter: Partial<Parameters<typeof filterSources>[1]>) =>
    ids(filterSources(sources, { text: '', language: null, kind: null, ...filter }));

  it('ignores case and accents, and reads the short text too', () => {
    expect(find({ text: ' LIBRERIA ' })).toEqual(['tinta']);
    expect(find({ text: 'lema' })).toEqual(['kumo', 'tinta', 'faro']);
    expect(find({ text: 'nothing' })).toEqual([]);
  });

  it('joins regional languages and combines both filters', () => {
    expect(find({ language: 'es' })).toContain('kumo');
    expect(find({ language: 'en', kind: 'comic' })).toEqual(['faro']);
  });

  it('offers only the languages and types there are', () => {
    const options = selectFilterOptions(
      build({ listings: [listing('kumo', { languages: ['es'] })] }),
    );
    expect(options.kinds).toEqual(['manga']);
    expect(options.languages).toEqual(['es']);
  });
});

describe('selectSourceFacts', () => {
  const catalog = { sources: [listing('kumo')] };

  it('reads a listed source from its signed description', () => {
    expect(
      selectSourceFacts(buildOne('kumo', { listings: catalog.sources })!, catalog, []),
    ).toEqual({
      address: 'https://family.example/signed/kumo.json',
      publisher: 'family',
      verified: true,
      permissions: ['network.http'],
      domains: ['site.example'],
      capabilities: catalog.sources[0]!.descriptor.operations.map(recipeCapabilityKey),
      contentFlags: { nsfw: false, suggestive: false, violence: false },
      checksum: 'a'.repeat(64),
      publishedAt: catalog.sources[0]!.publishedAt,
      platforms: catalog.sources[0]!.platforms,
    });
  });

  it('calls a publisher verified only when MangaVerse vouches for its signature', () => {
    const verified = (source: StoreSource) => selectSourceFacts(source, null, [])?.verified;
    // MangaDex comes with the app: there is no signature to check.
    expect(verified(build()[0]!)).toBe(false);
    const facts = (publisher: string | null) => {
      const installed = [install('kumo', { publisher })];
      return selectSourceFacts(buildOne('kumo', { installed })!, null, installed);
    };
    expect(facts(null)?.verified).toBe(false);
    expect(facts('someone-else')?.verified).toBe(false);
    // Claiming an official publisher without an official verified lifecycle is never verified.
    const installed = [install('kumo', { publisher: 'family' })];
    const withLifecycle = (overrides: Parameters<typeof lifecycle>[1]) =>
      selectSourceFacts(
        buildOne('kumo', {
          listings: catalog.sources,
          installed,
          lifecycles: [lifecycle('kumo', overrides)],
        })!,
        catalog,
        installed,
      )?.verified;
    expect(withLifecycle({ trustClass: 'signed-unverified' })).toBe(false);
    expect(withLifecycle({ trustClass: 'signed-trusted', decision: 'held' })).toBe(false);
    expect(withLifecycle({ trustClass: 'signed-trusted', officialKey: false })).toBe(false);
    expect(withLifecycle({ trustClass: 'signed-trusted', officialKey: true })).toBe(true);
    const listed = buildOne('kumo', { listings: catalog.sources })!;
    const withdrawn = { ...listed, state: { kind: 'stopped', reason: 'revoked' } } as const;
    expect(selectSourceFacts(withdrawn, catalog, [])?.verified).toBe(false);
  });

  it('reads anything else from what is installed', () => {
    const installed = [install('kumo', { publisher: null })];
    const source = buildOne('kumo', { listings: catalog.sources, installed })!;
    expect(selectSourceFacts(source, catalog, installed)).toMatchObject({
      address: 'https://site.example',
      publisher: null,
      checksum: null,
    });
  });

  it('knows MangaDex before it is installed', () => {
    expect(selectSourceFacts(build()[0]!, null, [])).toMatchObject({
      publisher: 'MangaVerse',
      checksum: null,
    });
  });

  it('keeps the installed description while the catalogue has another publisher', () => {
    const installed = [install('kumo', { publisher: 'brainervirus' })];
    const source = buildOne('kumo', {
      listings: catalog.sources,
      installed,
      statuses: { kumo: BROKEN },
      updates: [update('kumo')],
    })!;
    expect(selectSourceFacts(source, catalog, installed)?.publisher).toBe('brainervirus');
  });
});

describe('selectWaiting', () => {
  it('has the installed sources with an update or a problem, and no others', () => {
    const { installed, available, paused, update: updated, notResponding } = SHOP_STATES;
    const waiting = selectWaiting([installed, updated, available, paused, notResponding]);
    expect(ids(waiting)).toEqual([updated.id, notResponding.id]);
  });
});

describe('splitHidden', () => {
  it('hides what the reader asked for, and never a source they use', () => {
    const { installed, available, bundled } = SHOP_STATES;
    const sources = [bundled, installed, available];
    const { shown, hiddenCount } = splitHidden(sources, ids(sources));
    expect(ids(shown)).toEqual([bundled.id, installed.id]);
    expect(hiddenCount).toBe(1);
  });
});

describe('findLinkedSource', () => {
  const kumo = listing('kumo');
  const own = { ...install('mine'), manifestUrl: 'https://own.example/mine.json' };
  const find = (url: string) => findLinkedSource(url, { sources: [kumo] }, [own]);

  it('knows a source by the exact address of the store or of what is installed', () => {
    expect(find(kumo.bundleUrl)).toBe('kumo');
    expect(find('https://own.example/mine.json')).toBe('mine');
    expect(findLinkedSource(kumo.bundleUrl, null, [])).toBeNull();
  });

  it('takes no other address for a known one', () => {
    for (const url of [
      `${kumo.bundleUrl}?v=2`,
      'https://evil.example/signed/kumo.json',
      'https://family.example/signed/other.json',
    ]) {
      expect(find(url)).toBeNull();
    }
  });
});
