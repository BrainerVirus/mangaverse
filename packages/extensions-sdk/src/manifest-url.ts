import type { AppResult } from '@app/shared';
import { createAppError, err, ok } from '@app/shared';

const CODE_URL_PATH = /\.(mjs|cjs|js|wasm)(\?|#|$)/i;

/**
 * Validates that a URL is safe to fetch as a JSON manifest (https only, not a
 * direct code asset URL). A cleartext `http:` manifest can be swapped by a
 * network attacker between the install review and confirm, so it is refused
 * even on loopback: there is no local-dev manifest-fetch seam that needs it.
 */
export function validateRemoteManifestUrlForFetch(raw: string): AppResult<string> {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return err(
      createAppError({
        code: 'extensions.sdk.manifest.bad_url',
        message: 'Manifest URL is not a valid URL.',
      }),
    );
  }

  if (parsed.protocol !== 'https:') {
    return err(
      createAppError({
        code: 'extensions.sdk.manifest.unsafe_scheme',
        message: 'Manifest URL must use https.',
      }),
    );
  }

  if (CODE_URL_PATH.test(parsed.pathname)) {
    return err(
      createAppError({
        code: 'extensions.sdk.manifest.code_url',
        message: 'Executable code URLs cannot be used as manifest installs in this phase.',
      }),
    );
  }

  return ok(parsed.toString());
}
