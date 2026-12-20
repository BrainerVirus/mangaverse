import { describe, expect, it } from 'vitest';
import { validateProviderManifest } from '@app/shared';
import { validateRecipeDocument } from '@app/extensions-sdk';
import type { Recipe } from '@app/extensions-sdk';

import {
  buildRecipeUpdateDiff,
  canonicalRecipeJson,
  recipeChecksum,
  recipeToManifest,
} from './recipe-manifest.js';

function recipe(overrides: Record<string, unknown> = {}): Recipe {
  const parsed = validateRecipeDocument({
    schemaVersion: 1,
    id: 'comick-recipe',
    name: 'Comick (recipe)',
    version: '1.0.0',
    source: 'https://comick.dev',
    domains: ['api.comick.dev', 'meo.comick.pictures'],
    languages: ['en'],
    contentFlags: { nsfw: false, suggestive: true, violence: false },
    capabilities: ['search'],
    operations: {
      search: {
        response: 'json',
        request: {
          method: 'GET',
          url: 'https://api.comick.dev/v1.0/search?q={query}',
          params: {
            query: { type: 'string', required: false, default: '', maxLength: 200 },
          },
        },
        items: 'json.data[]',
        map: { mangaId: 'hid', title: 'title' },
      },
    },
    ...overrides,
  });
  if (!parsed.ok) throw new Error(parsed.error.message);
  return parsed.value;
}

describe('recipeToManifest', () => {
  it('maps operations to the app capability vocabulary and keeps the domains', () => {
    const manifest = recipeToManifest(recipe(), { checksum: 'abc' });
    expect(manifest.capabilities).toEqual({ 'discovery.search': true });
    expect(manifest.network?.domains).toEqual(['api.comick.dev', 'meo.comick.pictures']);
    expect(manifest.compatibility.platforms).toEqual(['desktop', 'web']);
    expect(manifest.checksum).toBe('abc');
    expect(manifest.approvedForWeb).toBeUndefined();
    expect(manifest.recipe).toBeDefined();
    expect(manifest.clearance).toBeUndefined();
  });

  it('maps a v2 clearance declaration onto the manifest and keeps v1 without it', () => {
    const clearance = {
      kind: 'browser-session' as const,
      challenge: {
        statuses: [403],
        bodyIncludesAny: ['Browser verification', 'Powered by POWBlock'],
      },
    };
    const parsed = validateRecipeDocument({
      schemaVersion: 2,
      id: 'clearance-recipe',
      name: 'Clearance recipe',
      version: '2.0.0',
      source: 'https://example.com',
      domains: ['api.example.com'],
      languages: ['en'],
      contentFlags: { nsfw: false, suggestive: false, violence: false },
      capabilities: ['search'],
      clearance,
      operations: {
        search: {
          response: 'json',
          request: {
            method: 'GET',
            url: 'https://api.example.com/search?q={query}',
            params: { query: { type: 'string', required: false, default: '' } },
          },
          language: { mode: 'none' },
          items: 'json.data[]',
          map: { mangaId: 'id', title: 'title' },
        },
      },
    });
    if (!parsed.ok) throw new Error(parsed.error.message);
    const manifest = recipeToManifest(parsed.value, { checksum: 'def' });
    expect(manifest.clearance).toEqual(clearance);
    expect(manifest.network?.domains).toEqual(['api.example.com']);
    expect(validateProviderManifest(manifest).ok).toBe(true);
  });
});

describe('recipeChecksum', () => {
  it('is stable across key order in the stored document', async () => {
    const left = recipe();
    const right = {
      operations: left.operations,
      capabilities: left.capabilities,
      contentFlags: left.contentFlags,
      languages: left.languages,
      domains: left.domains,
      source: left.source,
      version: left.version,
      name: left.name,
      id: left.id,
      schemaVersion: left.schemaVersion,
    } as Recipe;
    expect(canonicalRecipeJson(right)).toBe(canonicalRecipeJson(left));
    expect(await recipeChecksum(right)).toBe(await recipeChecksum(left));
  });

  it('changes when the document changes', async () => {
    const v1 = await recipeChecksum(recipe());
    const v2 = await recipeChecksum(recipe({ version: '1.0.1' }));
    expect(v2).not.toBe(v1);
  });
});

describe('buildRecipeUpdateDiff', () => {
  it('reports a version bump, added domain and capability as a domain change', () => {
    const previous = recipe();
    const next = recipe({
      version: '1.1.0',
      domains: ['api.comick.dev', 'meo.comick.pictures', 'cdn.comick.dev'],
      capabilities: ['search', 'detail'],
      operations: {
        ...previous.operations,
        detail: {
          response: 'json',
          request: {
            method: 'GET',
            url: 'https://api.comick.dev/comic/{mangaId}',
            params: { mangaId: { type: 'string', minLength: 1, maxLength: 128 } },
          },
          items: 'json.comic',
          map: { mangaId: 'hid', title: 'title' },
        },
      },
    });
    const diff = buildRecipeUpdateDiff(previous, next);
    expect(diff.changed).toBe(true);
    expect(diff.version).toEqual({ from: '1.0.0', to: '1.1.0' });
    expect(diff.domainsAdded).toEqual(['cdn.comick.dev']);
    expect(diff.domainsRemoved).toEqual([]);
    expect(diff.capabilitiesAdded).toEqual(['detail']);
    expect(diff.domainChange).toBe(true);
  });

  it('reports a removed domain and a content flag change', () => {
    const previous = recipe();
    const next = recipe({
      version: '2.0.0',
      domains: ['api.comick.dev'],
      contentFlags: { nsfw: true, suggestive: true, violence: false },
    });
    const diff = buildRecipeUpdateDiff(previous, next);
    expect(diff.domainsRemoved).toEqual(['meo.comick.pictures']);
    expect(diff.domainChange).toBe(true);
    expect(diff.contentFlagChanges).toEqual([{ flag: 'nsfw', from: false, to: true }]);
  });

  it('reports no change for an identical document', () => {
    const diff = buildRecipeUpdateDiff(recipe(), recipe());
    expect(diff.changed).toBe(false);
    expect(diff.domainChange).toBe(false);
  });
});
