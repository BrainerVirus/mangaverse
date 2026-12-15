import { describe, expect, it, vi } from 'vitest';
import { createSqlJsHarness } from '@app/db/testing';
import { validateRecipeDocument, type Recipe } from '@app/extensions-sdk';

import {
  buildSignedDescriptor,
  createSignedTestKey,
  recipeEdgeDocument,
  rootForSignedKeys,
} from './__tests__/signed-fixture.js';
import {
  fetchExtensionImportDocumentFromUrl,
  fetchExtensionRegistryDocumentFromUrl,
  importExtensionRegistry,
  parseExtensionImportDocument,
  parseExtensionRegistryDocument,
  verifyExtensionImportPreview,
  verifyExtensionRegistryEntries,
} from './registry-import.js';

type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

function recipe(): Recipe {
  const result = validateRecipeDocument(recipeEdgeDocument());
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
}

function jsonFetch(value: unknown) {
  return vi.fn<FetchLike>(
    async () =>
      new Response(JSON.stringify(value), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
  );
}

describe('registry import signed entry branches', () => {
  async function signedDocs() {
    const key = await createSignedTestKey();
    const recipeValue = recipe();
    const descriptor = await buildSignedDescriptor(key, recipeValue);
    return { key, recipeValue, descriptor, trustRoot: rootForSignedKeys([key]) };
  }

  it('normalizes signed entry metadata and rejects invalid names, locators and manifest URLs', async () => {
    const { descriptor } = await signedDocs();
    const signed = {
      name: 'Signed',
      descriptor,
      manifestUrl: descriptor.artifactLocator,
      description: 'Signed provider',
    };
    const parsed = parseExtensionRegistryDocument({
      name: 'Registry',
      registryUrl: 'https://reg.example/index.json',
      entries: [signed],
    });
    expect(parsed).toMatchObject({
      ok: true,
      value: {
        entries: [
          {
            name: 'Signed',
            manifestUrl: descriptor.artifactLocator,
            description: 'Signed provider',
            publisher: 'edge-publisher',
          },
        ],
      },
    });

    expect(
      parseExtensionRegistryDocument({
        name: 'Registry',
        registryUrl: 'https://reg.example/index.json',
        entries: [{ descriptor }],
      }),
    ).toMatchObject({
      ok: false,
      error: { code: 'extensions.catalog.descriptor_invalid' },
    });

    expect(
      parseExtensionRegistryDocument({
        name: 'Registry',
        registryUrl: 'https://reg.example/index.json',
        entries: [{ name: 'BadUrl', descriptor, manifestUrl: 'file:///tmp/r.json' }],
      }),
    ).toMatchObject({ ok: false });

    expect(
      parseExtensionRegistryDocument({
        name: 'Registry',
        registryUrl: 'https://reg.example/index.json',
        entries: [{ name: 'Mismatch', descriptor, manifestUrl: 'https://other.example/r.json' }],
      }),
    ).toMatchObject({
      ok: false,
      error: { code: 'extensions.catalog.artifact_mismatch' },
    });

    const key = await createSignedTestKey();
    const unsafeDescriptor = await buildSignedDescriptor(key, recipe(), {
      artifactLocator: 'https://127.0.0.1/recipe.json',
    });
    expect(
      parseExtensionRegistryDocument({
        name: 'Registry',
        registryUrl: 'https://reg.example/index.json',
        entries: [{ name: 'Unsafe', descriptor: unsafeDescriptor }],
      }),
    ).toMatchObject({ ok: false });

    expect(
      parseExtensionRegistryDocument({
        name: 'Registry',
        registryUrl: 'https://reg.example/index.json',
        entries: [
          { name: 'BadSigned', descriptor: {} },
          { name: 'GoodSigned', descriptor },
        ],
      }),
    ).toMatchObject({ ok: false });
  });

  it('verifies mixed signed/unsigned entries and skips non-registry previews', async () => {
    const { descriptor, trustRoot } = await signedDocs();
    const parsed = parseExtensionImportDocument({
      name: 'Registry',
      registryUrl: 'https://reg.example/index.json',
      entries: [
        { name: 'Plain', manifestUrl: 'https://plain.example/m.json' },
        { name: 'Signed', descriptor },
      ],
    });
    if (!parsed.ok) throw new Error(parsed.error.message);
    expect(parsed.value.kind).toBe('registry');

    const verified = await verifyExtensionImportPreview(parsed.value, {
      trustRoot,
      now: () => Date.parse('2026-06-01T00:00:00.000Z'),
    });
    expect(verified).toMatchObject({ ok: true });
    if (!verified.ok) throw new Error('expected verification');
    const entries = verified.value.kind === 'registry' ? verified.value.entries : [];
    expect(entries).toHaveLength(2);
    expect(entries[1]?.verification).toMatchObject({ publisherId: 'edge-publisher' });

    const list = parseExtensionImportDocument({ version: 2, providers: [] });
    if (!list.ok) throw new Error(list.error.message);
    expect(await verifyExtensionImportPreview(list.value)).toEqual({ ok: true, value: list.value });

    const none = await verifyExtensionRegistryEntries(
      entries.filter((entry) => entry.descriptor === undefined),
    );
    expect(none).toMatchObject({ ok: true, value: { trustState: undefined } });

    const failingDb = {
      select() {
        throw new Error('db offline');
      },
    } as never;
    expect(await verifyExtensionRegistryEntries([entries[1]!], { db: failingDb })).toMatchObject({
      ok: false,
      error: { code: 'extensions.catalog.trust_store_failed' },
    });
  });

  it('fetches registry and import documents through parse/verify failures and extension-list success', async () => {
    const { descriptor, trustRoot } = await signedDocs();
    const validDoc = {
      name: 'Registry',
      registryUrl: 'https://reg.example/index.json',
      entries: [{ name: 'Signed', descriptor }],
    };
    const fetched = await fetchExtensionRegistryDocumentFromUrl(
      'https://reg.example/index.json',
      { fetch: jsonFetch(validDoc) },
      { trustRoot, now: () => Date.parse('2026-06-01T00:00:00.000Z') },
    );
    expect(fetched).toMatchObject({ ok: true });

    expect(
      await fetchExtensionRegistryDocumentFromUrl('https://reg.example/index.json', {
        fetch: jsonFetch({ version: 2, providers: [] }),
      }),
    ).toMatchObject({ ok: false });

    const tamperedDoc = {
      ...validDoc,
      entries: [
        { name: 'Signed', descriptor: { ...descriptor, declaredDomains: ['evil.example'] } },
      ],
    };
    expect(
      await fetchExtensionRegistryDocumentFromUrl(
        'https://reg.example/index.json',
        { fetch: jsonFetch(tamperedDoc) },
        { trustRoot, now: () => Date.parse('2026-06-01T00:00:00.000Z') },
      ),
    ).toMatchObject({ ok: false, error: { code: 'extensions.catalog.signature_invalid' } });

    const extensionList = {
      version: 2,
      registries: [],
      providers: [{ name: 'Demo', manifestUrl: 'https://example.com/m.json' }],
    };
    const imported = await fetchExtensionImportDocumentFromUrl('https://reg.example/index.json', {
      fetch: jsonFetch(extensionList),
    });
    expect(imported).toMatchObject({
      ok: true,
      value: { document: extensionList, preview: { kind: 'extension-list' } },
    });

    expect(
      await fetchExtensionImportDocumentFromUrl('https://reg.example/index.json', {
        fetch: jsonFetch({ ...validDoc, entries: [{ name: 'Bad', descriptor: {} }] }),
      }),
    ).toMatchObject({ ok: false });

    expect(
      await fetchExtensionImportDocumentFromUrl(
        'https://reg.example/index.json',
        { fetch: jsonFetch(tamperedDoc) },
        { trustRoot, now: () => Date.parse('2026-06-01T00:00:00.000Z') },
      ),
    ).toMatchObject({ ok: false, error: { code: 'extensions.catalog.signature_invalid' } });
  });

  it('reports a trust-state save failure during signed registry import', async () => {
    const { descriptor, trustRoot } = await signedDocs();
    const { db } = await createSqlJsHarness();
    const proxyDb = new Proxy(db, {
      get(target, property) {
        if (property === 'transaction') {
          return () => {
            throw new Error('write blocked');
          };
        }
        const value: unknown = Reflect.get(target, property, target);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    }) as never;
    const result = await importExtensionRegistry(
      {
        document: {
          name: 'Registry',
          registryUrl: 'https://reg.example/index.json',
          entries: [{ name: 'Signed', descriptor }],
        },
      },
      { db: proxyDb },
      { trustRoot, now: () => Date.parse('2026-06-01T00:00:00.000Z') },
    );
    expect(result).toMatchObject({
      ok: false,
      error: { code: 'extensions.catalog.trust_store_failed' },
    });
  });
});
