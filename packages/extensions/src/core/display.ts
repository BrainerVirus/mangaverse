import type { ProviderCapabilityKey, ProviderManifest, ProviderPermission } from '@app/shared';

/**
 * Capability and permission display rows carry only their stable enum keys.
 * The English label/description tables moved to the package component defaults
 * and the web descriptor tables, so core never emits display prose.
 */
export interface CapabilityDisplayRow {
  readonly key: ProviderCapabilityKey;
  readonly enabled: boolean;
}

export interface PermissionDisplayRow {
  readonly key: ProviderPermission;
}

export function buildCapabilityDisplay(
  manifest: ProviderManifest,
): readonly CapabilityDisplayRow[] {
  const rows: CapabilityDisplayRow[] = [];
  for (const key of Object.keys(manifest.capabilities) as ProviderCapabilityKey[]) {
    rows.push({ key, enabled: manifest.capabilities[key] === true });
  }
  return rows;
}

export function buildPermissionDisplay(
  manifest: ProviderManifest,
): readonly PermissionDisplayRow[] {
  return manifest.permissions.map((key) => ({ key }));
}
