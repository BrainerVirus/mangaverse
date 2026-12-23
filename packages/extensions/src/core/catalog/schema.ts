/**
 * Source catalogue document, format 1 (docs/source-catalog.md).
 *
 * Objects defined here drop unknown fields instead of refusing them, so an
 * added optional field does not break older apps. A field that restricts
 * something needs a new format version instead. These schemas only ever run on a
 * document whose signature was already checked over every field, known or not.
 * The nested publisher keys and descriptors keep their strict schemas.
 */
import * as z from 'zod';

import {
  catalogTrustRootSchema,
  digestSchema,
  httpsLocatorSchema,
  signatureSchema,
  signedRecipeDescriptorSchema,
  timestampSchema,
  versionSchema,
  identifierSchema,
} from '../registry-signatures.js';

export const SOURCE_CATALOG_FORMAT_VERSION = 1 as const;
export const SOURCE_CATALOG_ID = 'mangaverse' as const;
export const SOURCE_CATALOG_MAX_BYTES = 512 * 1024;
const MAX_SOURCES = 256;
const MAX_WEB_RELEASES = 32;

/** Refuses control and text-direction characters; `\n` is allowed in long text. */
function plainText(maxLength: number, multiline = false) {
  const forbidden = multiline ? /(?!\n)[\p{Cc}\p{Bidi_Control}]/u : /[\p{Cc}\p{Bidi_Control}]/u;
  return z
    .string()
    .max(maxLength)
    .refine((value) => value.trim().length > 0 && !forbidden.test(value), {
      error: 'must be non-empty plain text',
    });
}

/** Text by locale. `en` and `es` are required; readers fall back to `en`. */
function localizedText(maxLength: number, multiline = false) {
  const text = plainText(maxLength, multiline);
  return z.object({ en: text, es: text }).catchall(text);
}

const hexColorSchema = z.string().regex(/^#[0-9a-f]{6}$/i, { error: 'must be a #rrggbb colour' });

const webReleaseSchema = z.object({
  recipeDigest: digestSchema,
  gatewayVersion: versionSchema,
  gatewayDigest: digestSchema,
});

const sourceFields = z.object({
  id: identifierSchema,
  name: plainText(80),
  kind: z.enum(['manga', 'manhwa', 'webtoon', 'comic']),
  pitch: localizedText(160),
  description: localizedText(2000, true),
  releaseNotes: localizedText(2000, true),
  /** When absent, the app derives a palette from `id`. */
  palette: z
    .object({
      sky: hexColorSchema,
      glow: hexColorSchema,
      light: hexColorSchema,
      mid: hexColorSchema,
      ink: hexColorSchema,
    })
    .optional(),
  publishedAt: timestampSchema,
  updatedAt: timestampSchema,
  platforms: z
    .array(z.enum(['desktop', 'web']))
    .max(2)
    .refine((value) => value.includes('desktop') && new Set(value).size === value.length, {
      error: 'must be desktop, or desktop and web',
    }),
  bundleUrl: httpsLocatorSchema,
  descriptor: signedRecipeDescriptorSchema,
  /** Releases approved for web: the current one and older ones still allowed. */
  webReleases: z
    .array(webReleaseSchema)
    .max(MAX_WEB_RELEASES)
    .refine((value) => new Set(value.map((item) => item.recipeDigest)).size === value.length, {
      error: 'must list each recipe digest once',
    }),
});

/** Why a source is paused, by locale. */
export const pausedReasonSchema = localizedText(300);

export const catalogSourceSchema = z
  .discriminatedUnion('status', [
    sourceFields.extend({ status: z.literal('available') }),
    sourceFields.extend({ status: z.literal('paused'), pausedReason: pausedReasonSchema }),
    sourceFields.extend({ status: z.literal('draft') }),
  ])
  .refine((source) => source.webReleases.length === 0 || source.platforms.includes('web'), {
    path: ['webReleases'],
    error: 'must be empty for a desktop-only source',
  });

const channelSchema = z.enum(['stable', 'nightly']);

/** The fields that must be readable in every format version. */
export const signedCatalogHeadSchema = z.object({
  formatVersion: z.number().int().min(1),
  keyId: identifierSchema,
  signature: signatureSchema,
});

/** The last accepted catalogue, as read back from storage. */
export const sourceCatalogFloorSchema = z.object({
  revision: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  digest: z.string().regex(/^[\w-]{43}$/, { error: 'must be a base64url SHA-256 digest' }),
  keyId: identifierSchema,
});

export const catalogEnvelopeSchema = z.object({
  catalogId: z.literal(SOURCE_CATALOG_ID),
  channel: channelSchema,
  revision: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  issuedAt: timestampSchema,
  /** Optional: after this moment the catalogue is refused, cached or not. */
  expiresAt: timestampSchema.optional(),
  publisherKeys: catalogTrustRootSchema.shape.keys,
  revokedKeys: catalogTrustRootSchema.shape.revokedKeys.unwrap(),
  revokedDigests: catalogTrustRootSchema.shape.revokedDigests.unwrap(),
  /** Entries are parsed one by one, so a bad one hides only itself. */
  sources: z.array(z.unknown()).max(MAX_SOURCES),
});

export type SourceCatalogChannel = z.output<typeof channelSchema>;
export type SourceWebRelease = z.output<typeof webReleaseSchema>;
export type LocalizedText = z.output<ReturnType<typeof localizedText>>;
export type CatalogSource = z.output<typeof catalogSourceSchema>;
