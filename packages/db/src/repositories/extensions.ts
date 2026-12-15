import { eq } from 'drizzle-orm';
import type { AppResult } from '@app/shared';
import {
  createAppError,
  err,
  ok,
  providerSettingSyncPolicy,
  storedProviderContentSelection,
  validateProviderManifest,
  toExtensionInstallId,
  type ExtensionInstallMetadata,
  type ExtensionRegistryEntry,
} from '@app/shared';
import type { AppDrizzleDb } from '../adapter.js';
import { extensionRegistries, installedExtensions, providerSettings } from '../schema.js';
import { withTransaction } from '../transactions.js';
import { enqueueProviderSettingField } from '../sync/local-state.js';

function newId(): string {
  return crypto.randomUUID();
}

type InstallRow = typeof installedExtensions.$inferSelect;

function readInstallRow(row: InstallRow): ExtensionInstallMetadata | undefined {
  const manifestResult = validateProviderManifest(row.manifestJson);
  if (!manifestResult.ok) return undefined;
  const { approvedForWeb: _legacyApproval, ...recipeManifest } = manifestResult.value;
  const manifest = recipeManifest.recipe === undefined ? manifestResult.value : recipeManifest;
  return {
    id: toExtensionInstallId(row.id),
    manifest,
    sourceUrl: row.sourceUrl,
    ...(row.manifestUrl ? { manifestUrl: row.manifestUrl } : {}),
    ...(row.registryUrl ? { registryUrl: row.registryUrl } : {}),
    ...(row.checksum ? { checksum: row.checksum } : {}),
    installedVersion: row.installedVersion,
    enabled: row.enabled,
    installedAt: row.installedAt,
    ...(row.updatedAt ? { updatedAt: row.updatedAt } : {}),
    state: row.state as ExtensionInstallMetadata['state'],
    health: row.health as ExtensionInstallMetadata['health'],
    warnings: row.warningsJson as ExtensionInstallMetadata['warnings'],
  };
}

export async function listInstalledExtensions(
  db: AppDrizzleDb,
): Promise<ExtensionInstallMetadata[]> {
  const rows = db.select().from(installedExtensions).all();
  const out: ExtensionInstallMetadata[] = [];
  for (const row of rows) {
    const metadata = readInstallRow(row);
    if (metadata !== undefined) out.push(metadata);
  }
  return out;
}

export async function upsertInstalledExtension(
  db: AppDrizzleDb,
  metadata: ExtensionInstallMetadata & {
    /** Compare inside the data-host transaction; null requires no existing row. */
    readonly ifUnchanged?: ExtensionInstallMetadata | null;
  },
): Promise<AppResult<void>> {
  const manifestResult = validateProviderManifest(metadata.manifest);
  if (!manifestResult.ok) {
    return err(
      createAppError({
        code: 'db.extensions.manifest_invalid',
        message: 'Extension manifest is invalid.',
        details: { causeCode: manifestResult.error.code },
      }),
    );
  }

  const now = new Date().toISOString();
  const values = {
    id: metadata.id,
    manifestJson: manifestResult.value as unknown as Record<string, unknown>,
    sourceUrl: metadata.sourceUrl,
    manifestUrl: metadata.manifestUrl ?? null,
    registryUrl: metadata.registryUrl ?? null,
    checksum: metadata.checksum ?? null,
    installedVersion: metadata.installedVersion,
    enabled: metadata.enabled,
    installedAt: metadata.installedAt,
    updatedAt: metadata.updatedAt ?? now,
    state: metadata.state,
    health: metadata.health,
    warningsJson: [...metadata.warnings],
  };
  const { id: _id, installedAt: _installedAt, ...changes } = values;
  const write = (tx: AppDrizzleDb) =>
    tx
      .insert(installedExtensions)
      .values(values)
      .onConflictDoUpdate({
        target: installedExtensions.id,
        set: changes,
      })
      .run();
  const expected = metadata.ifUnchanged;
  if (expected === undefined) {
    write(db);
    return ok(undefined);
  }

  return withTransaction(db, (tx) => {
    const row = tx
      .select()
      .from(installedExtensions)
      .where(eq(installedExtensions.id, metadata.id))
      .get();
    const matches =
      expected === null
        ? row === undefined
        : row !== undefined && JSON.stringify(readInstallRow(row)) === JSON.stringify(expected);
    if (!matches) {
      return err(
        createAppError({
          code: 'db.extensions.stale_review',
          message: 'The installed provider changed. Review it again before continuing.',
        }),
      );
    }
    write(tx);
    return ok(undefined);
  });
}

/**
 * Updates only the health column. A health check must never rewrite install
 * state such as `enabled` from a snapshot it read before a user toggle.
 */
export async function updateInstalledExtensionHealth(
  db: AppDrizzleDb,
  id: string,
  health: ExtensionInstallMetadata['health'],
): Promise<void> {
  await db
    .update(installedExtensions)
    .set({ health, updatedAt: new Date().toISOString() })
    .where(eq(installedExtensions.id, id));
}

export async function listExtensionRegistries(db: AppDrizzleDb): Promise<ExtensionRegistryEntry[]> {
  const rows = db.select().from(extensionRegistries).all();
  return rows.map((r) => ({
    name: r.name,
    registryUrl: r.registryUrl,
    ...(r.description !== null && r.description !== undefined && r.description !== ''
      ? { description: r.description }
      : {}),
  }));
}

export async function upsertExtensionRegistry(
  db: AppDrizzleDb,
  input: ExtensionRegistryEntry & { readonly id?: string },
): Promise<void> {
  // Re-importing the same registry URL must update that row, not add a duplicate.
  const existingId =
    input.id ??
    db
      .select({ id: extensionRegistries.id })
      .from(extensionRegistries)
      .where(eq(extensionRegistries.registryUrl, input.registryUrl))
      .all()[0]?.id;
  const id = existingId ?? newId();
  const now = new Date().toISOString();
  await db
    .insert(extensionRegistries)
    .values({
      id,
      name: input.name,
      registryUrl: input.registryUrl,
      description: input.description,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: extensionRegistries.id,
      set: {
        name: input.name,
        registryUrl: input.registryUrl,
        description: input.description,
        updatedAt: now,
      },
    });
}

/**
 * Uninstall: the install row and its saved settings go together, or neither does.
 * Shareable provider fields (only the host-owned content selection) get a per-field
 * tombstone in the same transaction, so the removal propagates to other devices
 * instead of leaving a stale override that would resurrect if the source is
 * installed again. Local downloads, library data and other devices' own installed
 * rows are untouched: a synced setting tombstone never installs or removes a source.
 */
export async function deleteInstalledExtension(db: AppDrizzleDb, id: string): Promise<void> {
  withTransaction(db, (tx) => {
    const existing = tx
      .select()
      .from(providerSettings)
      .where(eq(providerSettings.providerId, id))
      .get();
    tx.delete(installedExtensions).where(eq(installedExtensions.id, id)).run();
    tx.delete(providerSettings).where(eq(providerSettings.providerId, id)).run();
    if (existing === undefined) return;
    const sharedKeys = new Set<string>();
    const settings = existing.settingsJson;
    if (settings !== null && typeof settings === 'object' && !Array.isArray(settings)) {
      for (const [key, value] of Object.entries(settings)) {
        if (value === null) continue;
        if (providerSettingSyncPolicy(id, key) === 'share') sharedKeys.add(key);
      }
      if (storedProviderContentSelection(settings) !== undefined) {
        sharedKeys.add('contentSelection');
      }
    }
    for (const key of sharedKeys) {
      enqueueProviderSettingField(tx, id, key, null);
    }
  });
}
