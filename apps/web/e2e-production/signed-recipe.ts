// Local mirrors of the SDK canonicalization and signature helpers
// (packages/extensions-sdk/src/recipe/canonical.ts and
// packages/extensions/src/core/registry-signatures.ts). Inlined because the
// production E2E shards run against the built web artifact without package
// dists; any drift from the SDK fails this install loudly, never silently.
const DESCRIPTOR_SIGNING_DOMAIN = 'mangaverse.descriptor.v2';
const PUBLISHER_KEY_FINGERPRINT_DOMAIN = 'mangaverse.publisher-key.v1';

export function canonicalText(value: unknown): string {
  const sorted = (entry: unknown): unknown => {
    if (Array.isArray(entry)) return entry.map(sorted);
    if (entry === null || typeof entry !== 'object') return entry;
    return Object.fromEntries(
      Object.entries(entry)
        .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
        .map(([key, item]) => [key, sorted(item)]),
    );
  };
  return JSON.stringify(sorted(value));
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function publisherFingerprint(key: {
  readonly algorithm: string;
  readonly keyId: string;
  readonly publicKey: string;
  readonly publisherId: string;
}): Promise<string> {
  const text = `${PUBLISHER_KEY_FINGERPRINT_DOMAIN}\n${canonicalText({
    algorithm: key.algorithm,
    keyId: key.keyId,
    publicKey: key.publicKey,
    publisherId: key.publisherId,
  })}`;
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Buffer.from(digest).toString('base64url');
}

function displayFingerprint(fingerprint: string): string {
  const display = Buffer.from(fingerprint, 'base64url').subarray(0, 16).toString('base64url');
  return (display.match(/.{1,4}/g) ?? []).join(' ');
}

/** A fresh Ed25519 key that signs text the way the app verifies it. */
export async function createPublisherKey(publisherId: string, keyId = 'fixture-key') {
  const { privateKey, publicKey } = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, [
    'sign',
    'verify',
  ]);
  return {
    key: {
      publisherId,
      keyId,
      algorithm: 'Ed25519',
      status: 'active',
      publicKey: Buffer.from(await crypto.subtle.exportKey('raw', publicKey)).toString('base64url'),
    },
    sign: async (text: string) =>
      Buffer.from(
        await crypto.subtle.sign('Ed25519', privateKey, new TextEncoder().encode(text)),
      ).toString('base64url'),
  } as const;
}

type PublisherKey = Awaited<ReturnType<typeof createPublisherKey>>;

/** A bundle as a source family publishes it: the signed descriptor, the recipe and its key. */
export async function signedBundle(
  url: string,
  document: string,
  { key, sign }: PublisherKey,
  overrides: Readonly<Record<string, unknown>> = {},
) {
  const recipe = JSON.parse(document) as {
    readonly id: string;
    readonly version: string;
    readonly domains: readonly string[];
    readonly capabilities: readonly string[];
    readonly languages: readonly string[];
    readonly contentFlags: Record<string, boolean>;
  };
  const descriptor = {
    formatVersion: 2,
    descriptorType: 'recipe',
    registryId: 'fixture',
    publisherId: key.publisherId,
    keyId: key.keyId,
    providerId: recipe.id,
    version: recipe.version,
    revision: 1,
    digest: await sha256Hex(canonicalText(recipe)),
    artifactLocator: url,
    validFrom: '2020-01-01T00:00:00.000Z',
    validUntil: '2099-01-01T00:00:00.000Z',
    declaredDomains: recipe.domains,
    permissions: ['network.http', 'storage.local'],
    operations: recipe.capabilities,
    languages: recipe.languages,
    contentFlags: recipe.contentFlags,
    ...overrides,
  };
  const payload = `${DESCRIPTOR_SIGNING_DOMAIN}\n${canonicalText(descriptor)}`;
  const signed = { ...descriptor, signature: await sign(payload) };
  return {
    fp: displayFingerprint(await publisherFingerprint(key)),
    descriptor: signed,
    body: JSON.stringify({
      descriptor: signed,
      recipe,
      publisherKeys: [key],
    }),
  };
}
