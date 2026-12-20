import type { AppResult, ProviderManifest } from '@app/shared';
import { createAppError, err, ok } from '@app/shared';
import type { DesktopPlatformBridge } from '@app/platform';
import { validateManifestOrigin } from './manifest-fetch.js';

export interface ExtensionInstallPolicy {
  readonly runtime: 'web' | 'desktop' | 'mobile';
  readonly appVersion?: string;
}

export function currentExtensionInstallPolicy(): ExtensionInstallPolicy {
  const bridge = (globalThis as { mangaversePlatform?: DesktopPlatformBridge }).mangaversePlatform;
  const desktop = typeof bridge?.getCapabilities === 'function';
  return {
    runtime: desktop ? 'desktop' : 'web',
    appVersion: desktop ? '0.0.3' : '0.0.1',
  };
}

export function validateRecipeRuntime(policy: ExtensionInstallPolicy): AppResult<void> {
  if (policy.runtime === 'desktop' || policy.runtime === 'web') return ok(undefined);
  return err(
    createAppError({
      code: 'extensions.core.policy.recipe_desktop_only',
      message: 'Community recipes require the desktop or web app.',
    }),
  );
}

const LOCAL_PERMISSIONS: ReadonlySet<string> = new Set(['network.http', 'storage.local']);

export function validateManifestInstallPolicy(
  manifest: ProviderManifest,
  policy: ExtensionInstallPolicy = currentExtensionInstallPolicy(),
  manifestUrl?: string,
): AppResult<void> {
  if (manifest.recipe !== undefined) {
    const runtime = validateRecipeRuntime(policy);
    if (!runtime.ok) return runtime;
    if (String(manifest.id) === 'mangadex') {
      return err(
        createAppError({
          code: 'extensions.recipe.install.id_conflict',
          message: 'A bundled provider already uses this recipe ID.',
        }),
      );
    }
  }
  if (!manifest.compatibility.platforms.includes(policy.runtime)) {
    return err(
      createAppError({
        code: 'extensions.core.policy.runtime_mismatch',
        message: `Extension does not support '${policy.runtime}' platform. Supported platforms: ${manifest.compatibility.platforms.join(', ')}.`,
      }),
    );
  }

  for (const permission of manifest.permissions) {
    if (!LOCAL_PERMISSIONS.has(permission)) {
      return err(
        createAppError({
          code: 'extensions.core.policy.unsupported_permission',
          message: `Extension requests an unsupported permission: ${permission}.`,
        }),
      );
    }
  }
  if (manifestUrl !== undefined) {
    const origin = validateManifestOrigin(manifestUrl);
    if (!origin.ok) return origin;
  }

  if (policy.appVersion !== undefined) {
    const parsedPolicyVersion = parseVersion(policy.appVersion);
    if (parsedPolicyVersion === undefined) {
      return err(
        createAppError({
          code: 'extensions.core.policy.invalid_version',
          message: 'Compatibility version must use numeric dot-separated segments.',
        }),
      );
    }

    if (manifest.compatibility.minAppVersion !== undefined) {
      const parsedMin = parseVersion(manifest.compatibility.minAppVersion);
      if (parsedMin === undefined) {
        return err(
          createAppError({
            code: 'extensions.core.policy.invalid_version',
            message: 'Compatibility version must use numeric dot-separated segments.',
          }),
        );
      }
      if (compareVersions(parsedPolicyVersion, parsedMin) < 0) {
        return err(
          createAppError({
            code: 'extensions.core.policy.app_version_too_low',
            message: `App version ${policy.appVersion} is below required minimum ${manifest.compatibility.minAppVersion}.`,
          }),
        );
      }
    }

    if (manifest.compatibility.maxAppVersion !== undefined) {
      const parsedMax = parseVersion(manifest.compatibility.maxAppVersion);
      if (parsedMax === undefined) {
        return err(
          createAppError({
            code: 'extensions.core.policy.invalid_version',
            message: 'Compatibility version must use numeric dot-separated segments.',
          }),
        );
      }
      if (compareVersions(parsedPolicyVersion, parsedMax) > 0) {
        return err(
          createAppError({
            code: 'extensions.core.policy.app_version_too_high',
            message: `App version ${policy.appVersion} exceeds maximum supported ${manifest.compatibility.maxAppVersion}.`,
          }),
        );
      }
    }
  } else {
    const { minAppVersion, maxAppVersion } = manifest.compatibility;
    if (
      [minAppVersion, maxAppVersion].some(
        (version) => version !== undefined && parseVersion(version) === undefined,
      )
    ) {
      return err(
        createAppError({
          code: 'extensions.core.policy.invalid_version',
          message: 'Compatibility version must use numeric dot-separated segments.',
        }),
      );
    }
  }

  return ok(undefined);
}

function parseVersion(version: string): readonly number[] | undefined {
  if (!/^\d+(?:\.\d+)*$/.test(version)) return undefined;
  const parts = version.split('.').map(Number);
  return parts.every(Number.isSafeInteger) ? parts : undefined;
}

function compareVersions(a: readonly number[], b: readonly number[]): number {
  const length = Math.max(a.length, b.length);

  for (let i = 0; i < length; i++) {
    const partA = a[i] ?? 0;
    const partB = b[i] ?? 0;
    if (partA < partB) return -1;
    if (partA > partB) return 1;
  }

  return 0;
}
