import type { AppDrizzleDb } from '@app/db';
import type { AppResult } from '@app/shared';
import { ok } from '@app/shared';

export async function setProviderEnabled(
  db: AppDrizzleDb,
  providerId: string,
  enabled: boolean,
): Promise<AppResult<void>> {
  const { disableInstalledProvider, enableInstalledProvider } = await import('./core/index.js');
  if (enabled) {
    return enableInstalledProvider(providerId, { db });
  }
  return disableInstalledProvider(providerId, { db });
}

export async function removeProvider(
  db: AppDrizzleDb,
  providerId: string,
): Promise<AppResult<void>> {
  const { uninstallInstalledProvider } = await import('./core/index.js');
  return uninstallInstalledProvider(providerId, { db });
}

/** Keep an unverified provider as it is, as an explicit recorded choice (not delete). */
export async function declineUnverifiedProvider(
  db: AppDrizzleDb,
  providerId: string,
): Promise<AppResult<void>> {
  const { declineUnverifiedInstall } = await import('./core/index.js');
  const result = await declineUnverifiedInstall(providerId, { db });
  return result.ok ? ok(undefined) : result;
}

/** Hold an unverified provider: new provider calls are refused until a verified reinstall. */
export async function holdUnverifiedProvider(
  db: AppDrizzleDb,
  providerId: string,
): Promise<AppResult<void>> {
  const { holdUnverifiedInstall } = await import('./core/index.js');
  const result = await holdUnverifiedInstall(providerId, { db });
  return result.ok ? ok(undefined) : result;
}
