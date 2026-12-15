import { canonicalDocumentText, recipeDocumentDigest, type Recipe } from '@app/extensions-sdk';
import {
  descriptorSigningText,
  type CatalogTrustRoot,
  type PublisherKeyRecord,
  type SignedRecipeDescriptor,
} from '../registry-signatures.js';

export interface SignedTestKey {
  readonly keyId: string;
  readonly publisherId: string;
  readonly privateKey: CryptoKey;
  readonly keyRecord: PublisherKeyRecord;
}

export async function createSignedTestKey(
  keyId = 'edge-key-2026',
  publisherId = 'edge-publisher',
): Promise<SignedTestKey> {
  const pair = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']);
  const raw = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  return {
    keyId,
    publisherId,
    privateKey: pair.privateKey,
    keyRecord: {
      keyId,
      publisherId,
      algorithm: 'Ed25519',
      publicKey: Buffer.from(raw).toString('base64url'),
      status: 'active',
    },
  };
}

export function rootForSignedKeys(
  keys: readonly SignedTestKey[],
  extra: Partial<CatalogTrustRoot> = {},
): CatalogTrustRoot {
  return {
    formatVersion: 1,
    keys: keys.map((key) => key.keyRecord),
    ...extra,
  };
}

export async function buildSignedDescriptor(
  key: SignedTestKey,
  recipe: Recipe,
  overrides: Record<string, unknown> = {},
): Promise<SignedRecipeDescriptor> {
  const digest = await recipeDocumentDigest(recipe);
  const payload: Record<string, unknown> = {
    formatVersion: 2,
    descriptorType: 'recipe',
    registryId: 'official',
    publisherId: key.publisherId,
    providerId: recipe.id,
    version: recipe.version,
    revision: 1,
    keyId: key.keyId,
    digest,
    artifactLocator: 'https://catalog.example/recipes/edge.json',
    validFrom: '2020-01-01T00:00:00.000Z',
    validUntil: '2030-01-01T00:00:00.000Z',
    declaredDomains: [...recipe.domains],
    permissions: ['network.http', 'storage.local'],
    operations: [...recipe.capabilities],
    languages: [...recipe.languages],
    contentFlags: { ...recipe.contentFlags },
    ...overrides,
  };
  const signedPayload = { ...payload, signature: '' };
  if (
    canonicalDocumentText(payload) !==
    descriptorSigningText(signedPayload).split('\n').slice(1).join('\n')
  ) {
    throw new Error('descriptor signing fixture drifted');
  }
  const signature = await crypto.subtle.sign(
    { name: 'Ed25519' },
    key.privateKey,
    new TextEncoder().encode(descriptorSigningText(signedPayload)),
  );
  return {
    ...payload,
    signature: Buffer.from(new Uint8Array(signature)).toString('base64url'),
  } as SignedRecipeDescriptor;
}

export function recipeEdgeDocument(
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    schemaVersion: 1,
    id: 'edge-recipe',
    name: 'Edge Recipe',
    version: '1.0.0',
    source: 'https://example.com',
    domains: ['api.example.com'],
    languages: ['en'],
    contentFlags: { nsfw: false, suggestive: false, violence: false },
    capabilities: ['search'],
    operations: {
      search: {
        response: 'json',
        request: {
          method: 'GET',
          url: 'https://api.example.com/search?q={query}',
          params: { query: { type: 'string', required: false, default: '' } },
        },
        items: 'json.data[]',
        map: { mangaId: 'id', title: 'title' },
      },
    },
    ...overrides,
  };
}
