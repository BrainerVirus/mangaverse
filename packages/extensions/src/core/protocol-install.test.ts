import { describe, expect, it, vi } from 'vitest';
import { ok, type AppResult } from '@app/shared';
import { createSqlJsHarness } from '@app/db/testing';
import { listInstalledExtensions } from '@app/db';
import { validateRecipeDocument } from '@app/extensions-sdk';
import {
  createSignedTestKey,
  buildSignedDescriptor,
  recipeEdgeDocument,
} from './__tests__/signed-fixture.js';
import { publisherKeyFingerprint, displayPublisherKeyFingerprint } from './registry-signatures.js';
import { loadCatalogTrustState } from './catalog-trust-store.js';
import { confirmRecipeInstall } from './recipe-install.js';

import { prepareProtocolExtensionInstall } from './prepare-install';

const validJson = {
  id: 'demo',
  name: 'Demo Provider',
  version: '1.0.0',
  source: { url: 'https://example.com' },
  compatibility: { platforms: ['web', 'desktop'] },
  capabilities: { 'discovery.search': true, 'metadata.details': true },
  permissions: ['network.http'],
  languages: ['en'],
  contentFlags: { nsfw: false, suggestive: false, violence: false },
};

describe('prepareProtocolExtensionInstall', () => {
  it.each(['desktop', 'web'] as const)(
    'Given a pinned %s link, rejects tampering and pins only the confirmed publisher',
    async (runtime) => {
      const { db } = await createSqlJsHarness();
      const key = await createSignedTestKey();
      const hash = await publisherKeyFingerprint(key.keyRecord);
      if (!hash.ok) throw new Error(hash.error.message);
      const fp = displayPublisherKeyFingerprint(hash.value);
      const recipe = recipeEdgeDocument();
      const parsed = validateRecipeDocument(recipe);
      if (!parsed.ok) throw new Error(parsed.error.message);
      const descriptor = await buildSignedDescriptor(key, parsed.value);
      const envelope = { descriptor, recipe, publisherKeys: [key.keyRecord] };
      const deps = { db, policy: { runtime }, now: () => Date.parse('2026-05-01T00:00:00Z') };
      const url = 'https://example.com/bundle.json';
      const review = (fingerprint: string, body: unknown) => {
        const raw = `mangaverse://install-extension?${new URLSearchParams({ url, fp: fingerprint })}`;
        const input =
          runtime === 'web'
            ? { recipe: url, fp: fingerprint }
            : { protocol: { getPendingInstallUrl: async () => ok(raw) } };
        return prepareProtocolExtensionInstall(
          input,
          { fetch: async () => new Response(JSON.stringify(body)) },
          deps,
        );
      };
      expect(await review('a'.repeat(43), envelope)).toMatchObject({
        ok: false,
        error: { code: 'extensions.catalog.key_fingerprint_mismatch' },
      });
      expect(await review(fp, recipe)).toMatchObject({
        ok: false,
        error: { code: 'extensions.catalog.key_fingerprint_mismatch' },
      });
      expect(
        await review(fp, { ...envelope, recipe: { ...recipe, name: 'modified' } }),
      ).toMatchObject({
        ok: false,
        error: { code: 'extensions.catalog.artifact_digest_mismatch' },
      });
      const result = await review(fp, envelope);
      if (!result.ok) throw new Error(result.error.message);
      expect(result.value).toMatchObject({
        domains: ['api.example.com'],
        languages: ['en'],
        permissions: ['network.http', 'storage.local'],
        contentFlags: { nsfw: false },
        authenticity: { status: 'verified' },
      });
      expect(await listInstalledExtensions(db)).toHaveLength(0);
      const before = await loadCatalogTrustState(db);
      expect(before.ok && before.value.pinnedKeys).toEqual({});
      expect(await confirmRecipeInstall(result.value, deps)).toMatchObject({ ok: true });
      const after = await loadCatalogTrustState(db);
      expect(after.ok && Object.values(after.value.pinnedKeys)).toMatchObject([
        { fingerprint: hash.value, trusted: false },
      ]);
      expect(await listInstalledExtensions(db)).toHaveLength(1);
    },
  );
  it('parses mangaverse handoff url', async () => {
    const fetch = vi.fn<(...args: unknown[]) => Promise<Response>>(
      async () => new Response(JSON.stringify(validJson), { status: 200 }),
    );
    const platformAdapter = {
      protocol: {
        getPendingInstallUrl: vi.fn<() => Promise<AppResult<string>>>(async () =>
          ok(
            'mangaverse://install-extension?url=' +
              encodeURIComponent('https://example.com/m.json'),
          ),
        ),
        canHandleInstallLinks: vi.fn<() => Promise<AppResult<boolean>>>(async () => ok(true)),
      },
    };
    const r = await prepareProtocolExtensionInstall(platformAdapter, { fetch });
    expect(r.ok).toBe(true);
    if (!r.ok) {
      throw new Error('expected r.ok to be true');
    }
    expect(r.value.step).toBe('awaitingConfirmation');
  });
});
