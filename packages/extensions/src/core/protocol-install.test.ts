import { describe, expect, it, vi } from 'vitest';
import { ok, type AppResult } from '@app/shared';
import { createSqlJsHarness } from '@app/db/testing';
import { listExtensionLogs, listInstalledExtensions, type AppDrizzleDb } from '@app/db';
import { validateRecipeDocument } from '@app/extensions-sdk';
import {
  createSignedTestKey,
  buildSignedDescriptor,
  recipeEdgeDocument,
  type SignedTestKey,
} from './__tests__/signed-fixture.js';
import { publisherKeyFingerprint, displayPublisherKeyFingerprint } from './registry-signatures.js';
import { loadCatalogTrustState, CATALOG_TRUST_STATE_SETTING_KEY } from './catalog-trust-store.js';
import { confirmRecipeInstall, prepareRecipeInstall } from './recipe-install.js';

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

async function prepareLinkReview(
  db: AppDrizzleDb,
  key: SignedTestKey,
  fp: string,
  recipe: Record<string, unknown>,
  revision: number,
) {
  const parsed = validateRecipeDocument(recipe);
  if (!parsed.ok) throw new Error(parsed.error.message);
  const descriptor = await buildSignedDescriptor(key, parsed.value, { revision });
  const envelope = { descriptor, recipe, publisherKeys: [key.keyRecord] };
  const deps = {
    db,
    policy: { runtime: 'desktop' as const },
    addLink: { fp },
    now: () => Date.parse('2026-05-01T00:00:00Z'),
  };
  const review = await prepareRecipeInstall({ kind: 'document', document: envelope }, deps);
  if (!review.ok) throw new Error(review.error.message);
  return { review: review.value, deps };
}

describe('prepareProtocolExtensionInstall', () => {
  it.each([
    ['desktop', { ok: true }, 1],
    ['web', { ok: false, error: { code: 'extensions.recipe.desktop_only' } }, 0],
  ] as const)(
    'Given a pinned %s link, rejects tampering and pins only on a confirm it allows',
    async (runtime, outcome, installs) => {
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
      expect(await confirmRecipeInstall(result.value, deps)).toMatchObject(outcome);
      const after = await loadCatalogTrustState(db);
      const pins = [{ fingerprint: hash.value, trusted: false }].slice(0, installs);
      expect(after.ok && Object.values(after.value.pinnedKeys)).toMatchObject(pins);
      expect(await listInstalledExtensions(db)).toHaveLength(installs);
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

  it('Given the trust save fails after the install write, confirm reports success and a retry establishes the pin idempotently', async () => {
    const { db, raw } = await createSqlJsHarness();
    const key = await createSignedTestKey();
    const hash = await publisherKeyFingerprint(key.keyRecord);
    if (!hash.ok) throw new Error(hash.error.message);
    const fp = displayPublisherKeyFingerprint(hash.value);
    const { review, deps } = await prepareLinkReview(db, key, fp, recipeEdgeDocument(), 1);
    raw.run(
      `CREATE TRIGGER fail_trust_save BEFORE INSERT ON app_settings ` +
        `WHEN NEW.key = '${CATALOG_TRUST_STATE_SETTING_KEY}' ` +
        `BEGIN SELECT RAISE(ABORT, 'forced trust-save failure'); END`,
    );

    expect(await confirmRecipeInstall(review, deps)).toMatchObject({ ok: true });
    expect(await listInstalledExtensions(db)).toHaveLength(1);
    const unpinned = await loadCatalogTrustState(db);
    expect(unpinned.ok && unpinned.value.pinnedKeys).toEqual({});
    const warnings = await listExtensionLogs(db, { providerId: 'edge-recipe', level: 'warn' });
    expect(warnings).toMatchObject([{ code: 'extensions.recipe.install.trust_save_failed' }]);

    raw.run('DROP TRIGGER fail_trust_save');
    expect(await confirmRecipeInstall(review, deps)).toMatchObject({ ok: true });
    expect(await listInstalledExtensions(db)).toHaveLength(1);
    const pinned = await loadCatalogTrustState(db);
    expect(pinned.ok && Object.values(pinned.value.pinnedKeys)).toMatchObject([
      { fingerprint: hash.value, trusted: false },
    ]);
  });

  it('Given a different recipe was installed after review, a stale confirm is still refused', async () => {
    const { db } = await createSqlJsHarness();
    const key = await createSignedTestKey();
    const hash = await publisherKeyFingerprint(key.keyRecord);
    if (!hash.ok) throw new Error(hash.error.message);
    const fp = displayPublisherKeyFingerprint(hash.value);
    const first = await prepareLinkReview(db, key, fp, recipeEdgeDocument(), 1);
    const second = await prepareLinkReview(
      db,
      key,
      fp,
      recipeEdgeDocument({ name: 'Edge Recipe Two', version: '1.1.0' }),
      2,
    );

    expect(await confirmRecipeInstall(first.review, first.deps)).toMatchObject({ ok: true });
    expect(await confirmRecipeInstall(second.review, second.deps)).toMatchObject({
      ok: false,
      error: { code: 'db.extensions.stale_review' },
    });
    const installed = await listInstalledExtensions(db);
    expect(installed).toHaveLength(1);
    expect(installed[0]?.installedVersion).toBe('1.0.0');
  });
});
