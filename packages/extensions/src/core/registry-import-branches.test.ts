import { describe, expect, it, vi } from 'vitest';
import type { AppResult } from '@app/shared';

import {
  confirmExtensionImport,
  fetchExtensionImportDocumentFromUrl,
  fetchExtensionRegistryDocumentFromUrl,
  parseExtensionImportDocument,
  parseExtensionRegistryDocument,
  prepareExtensionImport,
} from './registry-import.js';
import type { ExtensionImportPreview } from './registry-import.js';

const manifestJson = {
  id: 'demo',
  name: 'Demo Provider',
  version: '1.0.0',
  source: { url: 'https://example.com' },
  compatibility: { platforms: ['web', 'desktop'] },
  capabilities: { 'discovery.search': true },
  permissions: ['network.http'],
  languages: ['en'],
  contentFlags: { nsfw: false, suggestive: false, violence: false },
};

type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

async function expectError(result: AppResult<unknown>, code: string): Promise<void> {
  expect(result.ok).toBe(false);
  if (result.ok) throw new Error('expected failure');
  expect(result.error.code).toBe(code);
}

describe('registry document validation branches', () => {
  it('rejects malformed registry documents and origins', async () => {
    expect(parseExtensionRegistryDocument('text').ok).toBe(false);
    for (const doc of [null, [], 'text', 7]) {
      await expectError(parseExtensionRegistryDocument(doc), 'extensions.core.registry.invalid');
    }
    await expectError(
      parseExtensionRegistryDocument({
        name: ' ',
        registryUrl: 'https://reg.example/i.json',
        entries: [],
      }),
      'extensions.core.registry.invalid',
    );
    await expectError(
      parseExtensionRegistryDocument({ name: 'Main', registryUrl: ' ', entries: [] }),
      'extensions.core.registry.invalid',
    );
    await expectError(
      parseExtensionRegistryDocument({
        name: 'Main',
        registryUrl: 'https://reg.example/i.json',
        entries: {},
      }),
      'extensions.core.registry.invalid',
    );
  });

  it('normalizes entry metadata and warns per malformed entry', () => {
    const result = parseExtensionRegistryDocument({
      name: 'Main',
      registryUrl: 'https://reg.example/index.json',
      description: 'Registry description',
      entries: [
        'not-an-object',
        { manifestUrl: 'https://a.example/m.json' },
        { name: 'No URL' },
        { name: 'Bad URL', manifestUrl: 'file:///tmp/m.json' },
        {
          name: 'Full',
          manifestUrl: 'https://a.example/m.json',
          description: 'Provider description',
          publisher: 'Publisher',
          languages: ['en', 'es'],
          contentFlags: { nsfw: true, suggestive: false, violence: true },
        },
        {
          name: 'Partial flags',
          manifestUrl: 'https://b.example/m.json',
          languages: ['en', ''],
          contentFlags: { nsfw: true },
        },
      ],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.registry).toEqual({
      name: 'Main',
      registryUrl: 'https://reg.example/index.json',
      description: 'Registry description',
    });
    expect(result.value.entries).toEqual([
      {
        name: 'Full',
        manifestUrl: 'https://a.example/m.json',
        description: 'Provider description',
        publisher: 'Publisher',
        languages: ['en', 'es'],
        contentFlags: { nsfw: true, suggestive: false, violence: true },
      },
      { name: 'Partial flags', manifestUrl: 'https://b.example/m.json' },
    ]);
    expect(result.value.warnings).toHaveLength(4);
    expect(
      result.value.warnings.every(
        (warning) => warning.code === 'extensions.core.registry.bad_entry',
      ),
    ).toBe(true);
    expect(result.value.warnings.map((warning) => warning.message)).toEqual([
      'Entry 0 is not an object.',
      'Entry 1 is missing a provider name.',
      'Entry 2 is missing a manifest URL.',
      expect.stringContaining('Entry 3 has invalid manifest URL:'),
    ]);
  });

  it('rejects non-object imports and documents with neither shape', async () => {
    expect(parseExtensionImportDocument(null).ok).toBe(false);
    for (const input of [null, [], 'x', 5]) {
      await expectError(parseExtensionImportDocument(input), 'extensions.core.import.invalid');
    }
    await expectError(
      parseExtensionImportDocument({ version: 2 }),
      'extensions.core.import.invalid',
    );
    await expectError(
      parseExtensionImportDocument({
        version: 2,
        providers: [],
        registries: 'not-an-array',
      }),
      'extensions.core.import.invalid',
    );
    await expectError(
      parseExtensionImportDocument({ version: 3, providers: [] }),
      'extensions.core.import.unsupported_version',
    );
    await expectError(
      parseExtensionImportDocument({ version: 2, providers: {} }),
      'extensions.core.import.invalid',
    );
    const badRegistry = parseExtensionImportDocument({
      name: 'Bad',
      registryUrl: 'file:///tmp/index.json',
      entries: [],
    });
    await expectError(badRegistry, 'extensions.sdk.manifest.unsafe_scheme');
  });

  it('normalizes extension-list registries and providers with warnings', () => {
    const parsed = parseExtensionImportDocument({
      version: 2,
      registries: [
        null,
        { name: 'Missing URL' },
        { name: 'Bad URL', registryUrl: 'file:///tmp/index.json' },
        {
          name: 'Good Registry',
          registryUrl: 'https://reg.example/index.json',
          description: 'Desc',
        },
      ],
      providers: [
        null,
        { manifestUrl: 'https://a.example/m.json' },
        { name: 'No Manifest' },
        { name: 'Bad Manifest', manifestUrl: 'file:///tmp/m.json' },
        {
          name: 'Valid',
          manifestUrl: 'https://a.example/m.json',
          installedVersion: '2.0.0',
          enabled: false,
          registryUrl: 'https://reg.example/index.json',
        },
        {
          name: 'Bad Registry URL',
          manifestUrl: 'https://b.example/m.json',
          installedVersion: 5,
          registryUrl: 'file:///tmp/index.json',
        },
      ],
    });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.registries).toEqual([
      {
        name: 'Good Registry',
        registryUrl: 'https://reg.example/index.json',
        description: 'Desc',
      },
    ]);
    expect(parsed.value.providers).toEqual([
      { name: 'No Manifest', enabled: true },
      { name: 'Bad Manifest', enabled: true },
      {
        name: 'Valid',
        manifestUrl: 'https://a.example/m.json',
        installedVersion: '2.0.0',
        enabled: false,
        registryUrl: 'https://reg.example/index.json',
      },
      { name: 'Bad Registry URL', manifestUrl: 'https://b.example/m.json', enabled: true },
    ]);
    expect(parsed.value.warnings.map((warning) => warning.code)).toEqual([
      'extensions.core.import.bad_registry',
      'extensions.core.import.bad_registry',
      'extensions.core.import.bad_registry',
      'extensions.core.import.bad_provider',
      'extensions.core.import.bad_provider',
      'extensions.core.import.missing_manifest_url',
      'extensions.core.import.bad_manifest_url',
    ]);
  });
});

describe('registry/import fetch and confirm branches', () => {
  it('returns fetch and parse failures from the fetch helpers', async () => {
    const failingFetch = vi.fn<FetchLike>(async () => new Response('nope', { status: 500 }));
    await expectError(
      await fetchExtensionRegistryDocumentFromUrl('https://reg.example/index.json', {
        fetch: failingFetch,
      }),
      'extensions.core.fetch.http_error',
    );
    await expectError(
      await fetchExtensionImportDocumentFromUrl('https://reg.example/index.json', {
        fetch: failingFetch,
      }),
      'extensions.core.fetch.http_error',
    );
    const badDocFetch = vi.fn<FetchLike>(
      async () => new Response(JSON.stringify({ version: 2, providers: 'nope' })),
    );
    await expectError(
      await fetchExtensionImportDocumentFromUrl('https://reg.example/index.json', {
        fetch: badDocFetch,
      }),
      'extensions.core.import.invalid',
    );
    const goodFetch = vi.fn<FetchLike>(
      async () =>
        new Response(
          JSON.stringify({
            name: 'Main',
            registryUrl: 'https://reg.example/index.json',
            entries: [],
          }),
        ),
    );
    const fetched = await fetchExtensionRegistryDocumentFromUrl('https://reg.example/index.json', {
      fetch: goodFetch,
    });
    expect(fetched.ok).toBe(true);
  });

  it('rejects preparing a registry preview and turns preparation failures into warnings', async () => {
    const registryPreview = parseExtensionImportDocument({
      name: 'Main',
      registryUrl: 'https://reg.example/index.json',
      entries: [],
    });
    if (!registryPreview.ok) throw new Error('expected preview');
    await expectError(
      await prepareExtensionImport(registryPreview.value, { fetch: vi.fn<FetchLike>() }),
      'extensions.core.import.not_extension_list',
    );

    const preview: ExtensionImportPreview = {
      kind: 'extension-list',
      registries: [],
      entries: [],
      providers: [
        { name: 'Unsafe', manifestUrl: 'https://example.com:bad/m.json', enabled: true },
        { name: 'Broken Manifest', manifestUrl: 'https://example.com/m.json', enabled: true },
        { name: 'No URL', enabled: true },
      ],
      warnings: [],
    };
    const fetch = vi.fn<FetchLike>(async (input) => {
      const url = String(input);
      if (url.includes('example.com/m.json')) {
        return new Response(JSON.stringify({}), { status: 200 });
      }
      return new Response('{}', { status: 200 });
    });
    const prepared = await prepareExtensionImport(preview, { fetch });
    expect(prepared.ok).toBe(true);
    if (!prepared.ok) return;
    expect(prepared.value.sessions).toEqual([]);
    expect(prepared.value.warnings.map((warning) => warning.code)).toEqual([
      expect.stringMatching(/^extensions\./),
      'provider.manifest.invalid',
    ]);
  });

  it('prepares registry-sourced entries and returns registry-source sessions', async () => {
    const preview: ExtensionImportPreview = {
      kind: 'extension-list',
      registries: [],
      entries: [],
      providers: [
        {
          name: 'Registry Provider',
          manifestUrl: 'https://example.com/m.json',
          registryUrl: 'https://reg.example/index.json',
          enabled: true,
        },
      ],
      warnings: [],
    };
    const fetch = vi.fn<FetchLike>(
      async () => new Response(JSON.stringify(manifestJson), { status: 200 }),
    );
    const prepared = await prepareExtensionImport(preview, { fetch });
    expect(prepared.ok).toBe(true);
    if (!prepared.ok) return;
    expect(prepared.value.sessions).toHaveLength(1);
    expect(prepared.value.sessions[0]?.session.source).toEqual({
      kind: 'registry',
      registryUrl: 'https://reg.example/index.json',
      entryName: 'Registry Provider',
      manifestUrl: 'https://example.com/m.json',
    });
  });

  it('reports a database failure during confirm as a typed import error', async () => {
    const failingDb = {
      select() {
        throw new Error('db offline');
      },
    } as never;
    const confirmed = await confirmExtensionImport(
      {
        registries: [{ name: 'Main', registryUrl: 'https://reg.example/index.json' }],
        sessions: [],
        warnings: [],
      },
      { db: failingDb },
    );
    expect(confirmed.ok).toBe(false);
    await expectError(confirmed, 'extensions.core.import.failed');
  });
});
