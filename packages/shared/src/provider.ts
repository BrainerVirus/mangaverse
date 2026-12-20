import { z } from 'zod';

import {
  providerContentSelectionSchema,
  type ProviderContentSelection,
} from './content-selection.js';
import { utf8ByteLength } from './bounded-json.js';
import type { AppResult } from './result.js';
import { createAppError, err, ok } from './result.js';
import type { ContentRating, ProviderId } from './manga.js';
import { toProviderId } from './manga.js';

export type ProviderPermission =
  | 'network.http'
  | 'network.websocket'
  | 'storage.local'
  | 'storage.read'
  | 'storage.write';

/**
 * Hosts a provider may reach, declared in its manifest. Each entry is a bare
 * hostname (`api.example.org`) or a leading wildcard (`*.example.org`) that
 * matches any subdomain but not the apex. No scheme, port or path is allowed.
 * A manifest without this field gets no network access at all (fail closed).
 */
export interface ProviderNetwork {
  readonly domains: readonly string[];
}

export interface ProviderCompatibility {
  readonly minAppVersion?: string;
  readonly maxAppVersion?: string;
  readonly platforms: readonly ('web' | 'desktop' | 'mobile')[];
}

/** Hard bounds for a provider's declarative clearance declaration. */
export const PROVIDER_CLEARANCE_LIMITS = {
  maxStatuses: 12,
  minStatus: 300,
  maxStatus: 599,
  maxPhrases: 12,
  maxPhraseBytes: 128,
} as const;

/**
 * How an anti-bot challenge is recognized in a provider response. Both fields
 * are optional, but at least one must be declared. A response is a challenge
 * when its status matches any declared status OR its decoded body contains any
 * declared phrase case-insensitively.
 */
export interface ProviderClearanceChallenge {
  readonly statuses?: readonly number[];
  readonly bodyIncludesAny?: readonly string[];
}

/**
 * A provider's declared anti-bot clearance requirement. `browser-session` is a
 * solve-once clearance step per declared provider domain: desktop may solve it
 * in an embedded browser window or an optional user-configured desktop helper,
 * storing only the clearance cookies and user agent in the main-process sealed
 * partition and retrying once. Web surfaces report a typed unavailable and
 * never fake clearance; no hidden retry loop is part of the contract.
 */
export interface ProviderClearanceRequirement {
  readonly kind: 'browser-session';
  readonly challenge: ProviderClearanceChallenge;
}

export type ProviderCapabilityKey =
  /** Discovery */
  | 'discovery.search'
  | 'discovery.advancedSearch'
  | 'discovery.latest'
  | 'discovery.popular'
  | 'discovery.browse'
  /** Metadata */
  | 'metadata.details'
  | 'metadata.chapters'
  | 'metadata.pages'
  | 'metadata.recommendations'
  | 'metadata.relatedTitles'
  | 'metadata.tags'
  | 'metadata.languages'
  /** Auth */
  | 'auth.login'
  | 'auth.logout'
  | 'auth.library'
  /** Content */
  | 'content.nsfw'
  | 'content.ratingFilter'
  | 'content.tagFilter'
  /** Download */
  | 'download.chapters'
  | 'download.pages'
  /** Tracking */
  | 'tracking.sync'
  | 'tracking.link'
  /** Operational */
  | 'ops.officialApi'
  | 'ops.scraping'
  | 'ops.antiBot';

/**
 * Structured capability flags (single object, not ad-hoc booleans on the manifest).
 */
export type ProviderCapabilityMap = Partial<Record<ProviderCapabilityKey, boolean>>;

/** Describes capability-level constraints (rate limits, availability, known restrictions). */
export interface ProviderCapabilityDetail {
  readonly key: ProviderCapabilityKey;
  readonly supported: boolean;
  readonly rateLimitRpm?: number;
  readonly requiresAuth?: boolean;
  readonly knownRestrictions?: string[];
}

export interface ProviderContentFlags {
  readonly nsfw: boolean;
  readonly suggestive: boolean;
  readonly violence: boolean;
}

export interface ProviderSourceInfo {
  readonly url: string;
  readonly homepageUrl?: string;
  readonly manifestUrl?: string;
  readonly publisher?: string;
}

/**
 * Which optional provider settings the provider actually consumes. Settings
 * without an entry here must not be offered in the UI.
 */
export interface ProviderSettingsSupport {
  readonly regionLocales?: readonly string[];
  readonly defaultSorts?: readonly string[];
  readonly providerOptionKeys?: readonly string[];
}

export interface ProviderManifest {
  readonly id: ProviderId;
  readonly name: string;
  readonly version: string;
  readonly description?: string;
  readonly source: ProviderSourceInfo;
  readonly compatibility: ProviderCompatibility;
  readonly network?: ProviderNetwork;
  readonly clearance?: ProviderClearanceRequirement;
  readonly capabilities: ProviderCapabilityMap;
  readonly capabilityDetails?: readonly ProviderCapabilityDetail[];
  readonly settingsSupport?: ProviderSettingsSupport;
  readonly permissions: readonly ProviderPermission[];
  readonly languages: readonly string[];
  readonly contentFlags: ProviderContentFlags;
  readonly checksum?: string;
  readonly signature?: string;
  /**
   * The validated recipe document for a recipe-backed provider (#218). A code
   * provider never carries one. Stored with the install record so the app can
   * rebuild the runtime binding from local data; the recipe schema itself lives
   * in `@app/extensions-sdk` and is re-validated before any request.
   */
  readonly recipe?: Readonly<Record<string, unknown>>;
  /**
   * Owner approval to use the web gateway; absent means false. Bundled
   * providers may declare approval in their shipped manifest. Recipes still
   * require explicit approval on web; Electron runs any installed recipe.
   * This is local metadata, not a signature.
   */
  readonly approvedForWeb?: boolean;
}

export interface ProviderSettingsValues {
  readonly enabled?: boolean;
  /**
   * What content languages this provider should request. `inherit` follows the
   * app choice; there is no separate array to fall out of step with it. A
   * legacy stored `preferredLanguages` array is read as an `only` override.
   */
  readonly contentSelection?: ProviderContentSelection;
  readonly nsfwAllowed?: boolean;
  readonly includedTags?: readonly string[];
  readonly excludedTags?: readonly string[];
  readonly contentRatingFilters?: readonly ContentRating[];
  readonly regionLocale?: string;
  readonly authStatePlaceholder?: 'anonymous' | 'session' | 'unknown';
  readonly providerOptions?: Readonly<Record<string, unknown>>;
  readonly rateLimitOverrideRpm?: number;
  readonly defaultSort?: string;
}

/**
 * The provider's approval revision: its reviewed manifest revision (checksum,
 * which changes on any recipe update) plus its web-approval state. Provider
 * query keys include it so an updated or re-approved install never reuses an
 * answer computed under the previous approval.
 */
export function providerApprovalRevision(
  manifest: Pick<ProviderManifest, 'version' | 'checksum' | 'approvedForWeb'>,
): string {
  return `${manifest.version}|${manifest.checksum ?? ''}|${manifest.approvedForWeb === true ? 'web' : 'local'}`;
}

export function hasProviderCapability(
  manifest: ProviderManifest,
  capability: ProviderCapabilityKey,
): boolean {
  return manifest.capabilities[capability] === true;
}

const CAPABILITY_KEYS = [
  'discovery.search',
  'discovery.advancedSearch',
  'discovery.latest',
  'discovery.popular',
  'discovery.browse',
  'metadata.details',
  'metadata.chapters',
  'metadata.pages',
  'metadata.recommendations',
  'metadata.relatedTitles',
  'metadata.tags',
  'metadata.languages',
  'auth.login',
  'auth.logout',
  'auth.library',
  'content.nsfw',
  'content.ratingFilter',
  'content.tagFilter',
  'download.chapters',
  'download.pages',
  'tracking.sync',
  'tracking.link',
  'ops.officialApi',
  'ops.scraping',
  'ops.antiBot',
] as const satisfies readonly ProviderCapabilityKey[];

const PERMISSION_KEYS = [
  'network.http',
  'network.websocket',
  'storage.local',
  'storage.read',
  'storage.write',
] as const satisfies readonly ProviderPermission[];

const CAPABILITIES_MESSAGE =
  'Manifest capabilities must be a non-empty object of known boolean flags.';
const LANGUAGES_MESSAGE = 'Manifest languages must be a non-empty array of non-empty strings.';

const nonEmptyString = (message: string) =>
  z.string({ error: message }).refine((value) => value.trim().length > 0, { error: message });

const httpUrl = (message: string) => z.url({ protocol: /^https?$/, error: message });

// Optional metadata keeps the old tolerance: a non-string value is dropped, not rejected.
const optionalText = z
  .unknown()
  .transform((value) => (typeof value === 'string' ? value : undefined))
  .exactOptional();
const optionalNonEmptyText = z
  .unknown()
  .transform((value) => (typeof value === 'string' && value.trim().length > 0 ? value : undefined))
  .exactOptional();

const capabilityDetailSchema = z.object(
  {
    key: z.enum(CAPABILITY_KEYS, { error: 'Capability detail key is invalid.' }),
    supported: z.boolean({ error: 'Capability detail supported must be boolean.' }),
    rateLimitRpm: z
      .number({ error: 'Capability detail rateLimitRpm must be non-negative.' })
      .min(0, { error: 'Capability detail rateLimitRpm must be non-negative.' })
      .exactOptional(),
    requiresAuth: z
      .boolean({ error: 'Capability detail requiresAuth must be boolean.' })
      .exactOptional(),
    knownRestrictions: z
      .array(nonEmptyString('Capability detail knownRestrictions must be non-empty strings.'), {
        error: 'Capability detail knownRestrictions must be non-empty strings.',
      })
      .exactOptional(),
  },
  { error: 'Each capability detail must be an object.' },
);

const providerSettingsSupportSchema = z
  .object(
    {
      regionLocales: z
        .array(nonEmptyString('settingsSupport.regionLocales must be non-empty strings.'))
        .min(1, { error: 'settingsSupport.regionLocales must be a non-empty array.' })
        .exactOptional(),
      defaultSorts: z
        .array(nonEmptyString('settingsSupport.defaultSorts must be non-empty strings.'))
        .min(1, { error: 'settingsSupport.defaultSorts must be a non-empty array.' })
        .exactOptional(),
      providerOptionKeys: z
        .array(nonEmptyString('settingsSupport.providerOptionKeys must be non-empty strings.'))
        .min(1, { error: 'settingsSupport.providerOptionKeys must be a non-empty array.' })
        .exactOptional(),
    },
    { error: 'Manifest settingsSupport must be an object.' },
  )
  .exactOptional();

const DOMAIN_PATTERN = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/;

/** Whether `value` is a bare hostname or a leading wildcard such as `*.example.org`. */
export function isProviderDomainPattern(value: string): boolean {
  const host = value.startsWith('*.') ? value.slice(2) : value;
  return DOMAIN_PATTERN.test(host);
}

const providerDomainPatternSchema = z
  .string({ error: 'Manifest network.domains entries must be strings.' })
  .trim()
  .toLowerCase()
  .refine(isProviderDomainPattern, {
    error:
      'Manifest network.domains entries must be bare hostnames or a leading wildcard such as *.example.org.',
  });

function hasControlCharacter(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

const clearancePhraseSchema = z
  .string({ error: 'clearance.challenge.bodyIncludesAny entries must be strings.' })
  .refine((value) => value.trim().length > 0, {
    error: 'clearance.challenge.bodyIncludesAny entries must not be empty.',
  })
  .refine((value) => !hasControlCharacter(value), {
    error: 'clearance.challenge.bodyIncludesAny entries must not contain control characters.',
  })
  .refine((value) => utf8ByteLength(value) <= PROVIDER_CLEARANCE_LIMITS.maxPhraseBytes, {
    error: `clearance.challenge.bodyIncludesAny entries must be at most ${PROVIDER_CLEARANCE_LIMITS.maxPhraseBytes} bytes.`,
  });

const providerClearanceChallengeSchema = z
  .strictObject(
    {
      statuses: z
        .array(
          z
            .number({ error: 'clearance.challenge.statuses entries must be numbers.' })
            .refine(Number.isInteger, {
              error: 'clearance.challenge.statuses entries must be integers.',
            })
            .refine(
              (value) =>
                value >= PROVIDER_CLEARANCE_LIMITS.minStatus &&
                value <= PROVIDER_CLEARANCE_LIMITS.maxStatus,
              {
                error: `clearance.challenge.statuses entries must be between ${PROVIDER_CLEARANCE_LIMITS.minStatus} and ${PROVIDER_CLEARANCE_LIMITS.maxStatus}.`,
              },
            ),
          { error: 'clearance.challenge.statuses must be an array.' },
        )
        .min(1, { error: 'clearance.challenge.statuses must not be empty.' })
        .max(PROVIDER_CLEARANCE_LIMITS.maxStatuses, {
          error: `clearance.challenge.statuses allows at most ${PROVIDER_CLEARANCE_LIMITS.maxStatuses} entries.`,
        })
        .refine((values) => new Set(values).size === values.length, {
          error: 'clearance.challenge.statuses must not contain duplicates.',
        })
        .optional(),
      bodyIncludesAny: z
        .array(clearancePhraseSchema, {
          error: 'clearance.challenge.bodyIncludesAny must be an array.',
        })
        .min(1, { error: 'clearance.challenge.bodyIncludesAny must not be empty.' })
        .max(PROVIDER_CLEARANCE_LIMITS.maxPhrases, {
          error: `clearance.challenge.bodyIncludesAny allows at most ${PROVIDER_CLEARANCE_LIMITS.maxPhrases} phrases.`,
        })
        .refine(
          (values) => new Set(values.map((value) => value.toLowerCase())).size === values.length,
          {
            error: 'clearance.challenge.bodyIncludesAny must not repeat phrases.',
          },
        )
        .optional(),
    },
    { error: 'clearance.challenge must be an object.' },
  )
  .refine(
    (challenge) => challenge.statuses !== undefined || challenge.bodyIncludesAny !== undefined,
    { error: 'clearance.challenge must declare statuses, bodyIncludesAny, or both.' },
  );

export const providerClearanceRequirementSchema = z
  .strictObject(
    {
      kind: z.literal('browser-session', {
        error: "clearance.kind must be 'browser-session'.",
      }),
      challenge: providerClearanceChallengeSchema,
    },
    { error: 'clearance must be an object.' },
  )
  .transform((value) => ({
    kind: value.kind,
    challenge: {
      ...(value.challenge.statuses !== undefined ? { statuses: value.challenge.statuses } : {}),
      ...(value.challenge.bodyIncludesAny !== undefined
        ? { bodyIncludesAny: value.challenge.bodyIncludesAny }
        : {}),
    },
  }));

export interface ProviderClearanceResponse {
  readonly status: number;
  /** Decoded response text; phrases are matched case-insensitively. */
  readonly bodyText?: string;
}

/**
 * Whether a response matches a provider's declared clearance challenge. Status
 * matching alone triggers; body phrase matching is case-insensitive so it still
 * catches an HTTP 200 challenge HTML page. Never mutates, retries or reads
 * secrets.
 */
export function detectProviderClearanceChallenge(
  requirement: ProviderClearanceRequirement,
  response: ProviderClearanceResponse,
): boolean {
  if (requirement.challenge.statuses?.includes(response.status) === true) return true;
  const bodyText = response.bodyText;
  const phrases = requirement.challenge.bodyIncludesAny;
  if (bodyText === undefined || bodyText.length === 0 || phrases === undefined) return false;
  const lowered = bodyText.toLowerCase();
  return phrases.some((phrase) => phrase.length > 0 && lowered.includes(phrase.toLowerCase()));
}

const providerManifestSchema = z.object(
  {
    id: nonEmptyString('Manifest id is required.'),
    name: nonEmptyString('Manifest name is required.'),
    version: nonEmptyString('Manifest version is required.'),
    source: z.object(
      {
        url: httpUrl('Manifest source.url must be a valid http/https URL.'),
        homepageUrl: httpUrl(
          'Manifest source.homepageUrl must be a valid http/https URL.',
        ).exactOptional(),
        manifestUrl: httpUrl(
          'Manifest source.manifestUrl must be a valid http/https URL.',
        ).exactOptional(),
        publisher: optionalNonEmptyText,
      },
      { error: 'Manifest source.url must be a valid http/https URL.' },
    ),
    compatibility: z.object(
      {
        minAppVersion: optionalNonEmptyText,
        maxAppVersion: optionalNonEmptyText,
        platforms: z
          .array(
            z.enum(['web', 'desktop', 'mobile'], {
              error: 'Manifest compatibility.platforms has invalid entry.',
            }),
            { error: 'Manifest compatibility.platforms must be a non-empty array.' },
          )
          .min(1, { error: 'Manifest compatibility.platforms must be a non-empty array.' }),
      },
      { error: 'Manifest compatibility is required.' },
    ),
    network: z
      .object(
        {
          domains: z
            .array(providerDomainPatternSchema, {
              error: 'Manifest network.domains must be an array.',
            })
            .min(1, { error: 'Manifest network.domains must be a non-empty array.' })
            .max(32, { error: 'Manifest network.domains has too many entries.' }),
        },
        { error: 'Manifest network must be an object.' },
      )
      .exactOptional(),
    clearance: providerClearanceRequirementSchema.exactOptional(),
    capabilities: z
      .partialRecord(
        z.enum(CAPABILITY_KEYS, { error: CAPABILITIES_MESSAGE }),
        z.boolean({ error: CAPABILITIES_MESSAGE }),
        { error: CAPABILITIES_MESSAGE },
      )
      .refine((value) => Object.keys(value).length > 0, { error: CAPABILITIES_MESSAGE }),
    capabilityDetails: z
      .array(capabilityDetailSchema, { error: 'Manifest capabilityDetails must be an array.' })
      .exactOptional(),
    settingsSupport: providerSettingsSupportSchema,
    permissions: z
      .array(
        z.enum(PERMISSION_KEYS, { error: 'Manifest permissions contains unknown permission.' }),
        {
          error: 'Manifest permissions must be a non-empty array.',
        },
      )
      .min(1, { error: 'Manifest permissions must be a non-empty array.' }),
    languages: z
      .array(nonEmptyString(LANGUAGES_MESSAGE), { error: LANGUAGES_MESSAGE })
      .min(1, { error: LANGUAGES_MESSAGE }),
    contentFlags: z.object(
      {
        nsfw: z.boolean({ error: 'Manifest contentFlags.nsfw must be boolean.' }),
        suggestive: z.boolean({ error: 'Manifest contentFlags.suggestive must be boolean.' }),
        violence: z.boolean({ error: 'Manifest contentFlags.violence must be boolean.' }),
      },
      { error: 'Manifest contentFlags is required.' },
    ),
    description: optionalText,
    checksum: optionalNonEmptyText,
    signature: optionalNonEmptyText,
    recipe: z.record(z.string(), z.unknown()).exactOptional(),
    approvedForWeb: z.boolean().exactOptional(),
  },
  { error: 'Manifest must be an object.' },
);

export const providerSettingsSchema = z.object({
  enabled: z.boolean().exactOptional(),
  contentSelection: providerContentSelectionSchema.exactOptional(),
  /**
   * Legacy input only. `validateProviderSettings` reads it as an `only`
   * override and never writes it back; the stored key is `contentSelection`.
   */
  preferredLanguages: z.array(z.string()).exactOptional(),
  nsfwAllowed: z.boolean().exactOptional(),
  includedTags: z.array(z.string()).exactOptional(),
  excludedTags: z.array(z.string()).exactOptional(),
  contentRatingFilters: z
    .array(
      z.enum(['unknown', 'safe', 'suggestive', 'mature', 'explicit'] satisfies ContentRating[]),
    )
    .exactOptional(),
  regionLocale: z.string().exactOptional(),
  authStatePlaceholder: z.enum(['anonymous', 'session', 'unknown']).exactOptional(),
  providerOptions: z.record(z.string(), z.unknown()).exactOptional(),
  rateLimitOverrideRpm: z.number().exactOptional(),
  defaultSort: z.string().exactOptional(),
});

export function validateProviderManifest(input: unknown): AppResult<ProviderManifest> {
  const parsed = providerManifestSchema.safeParse(input);
  if (!parsed.success) {
    return err(
      createAppError({
        code: 'provider.manifest.invalid',
        message: parsed.error.issues[0]?.message ?? 'Manifest is invalid.',
      }),
    );
  }

  const data = parsed.data;
  return ok({
    id: toProviderId(data.id),
    name: data.name,
    version: data.version,
    ...(data.description !== undefined ? { description: data.description } : {}),
    source: {
      url: data.source.url,
      ...(data.source.homepageUrl !== undefined ? { homepageUrl: data.source.homepageUrl } : {}),
      ...(data.source.manifestUrl !== undefined ? { manifestUrl: data.source.manifestUrl } : {}),
      ...(data.source.publisher !== undefined ? { publisher: data.source.publisher } : {}),
    },
    compatibility: {
      ...(data.compatibility.minAppVersion !== undefined
        ? { minAppVersion: data.compatibility.minAppVersion }
        : {}),
      ...(data.compatibility.maxAppVersion !== undefined
        ? { maxAppVersion: data.compatibility.maxAppVersion }
        : {}),
      platforms: data.compatibility.platforms,
    },
    ...(data.network !== undefined ? { network: { domains: data.network.domains } } : {}),
    ...(data.clearance !== undefined ? { clearance: data.clearance } : {}),
    capabilities: data.capabilities,
    ...(data.capabilityDetails !== undefined ? { capabilityDetails: data.capabilityDetails } : {}),
    ...(data.settingsSupport !== undefined ? { settingsSupport: data.settingsSupport } : {}),
    permissions: data.permissions,
    languages: data.languages,
    contentFlags: data.contentFlags,
    ...(data.checksum !== undefined ? { checksum: data.checksum } : {}),
    ...(data.signature !== undefined ? { signature: data.signature } : {}),
    ...(data.recipe !== undefined ? { recipe: data.recipe } : {}),
    ...(data.approvedForWeb !== undefined ? { approvedForWeb: data.approvedForWeb } : {}),
  });
}

/**
 * A manifest as fetched from a URL, with recipe fields removed. Recipe fields
 * are only ever written by the local recipe install path; a remote manifest
 * must not smuggle a recipe or self-approve itself for the web.
 */
export function withoutRecipeFields(manifest: ProviderManifest): ProviderManifest {
  if (manifest.recipe === undefined && manifest.approvedForWeb === undefined) return manifest;
  const { recipe, approvedForWeb, ...rest } = manifest;
  return rest;
}

/** Domains a provider declares; empty means it may not use the network (fail closed). */
export function providerNetworkDomains(manifest: ProviderManifest): readonly string[] {
  return manifest.network?.domains ?? [];
}

/** Whether `host` is declared by the manifest. Wildcards match subdomains, never the apex. */
export function providerAllowsHost(manifest: ProviderManifest, host: string): boolean {
  return providerDomainsAllowHost(providerNetworkDomains(manifest), host);
}

/**
 * Whether `host` matches one of `domains`. Main keeps only the declared domains
 * (never a per-request list), so this is the single check both renderer and main use.
 */
export function providerDomainsAllowHost(domains: readonly string[], host: string): boolean {
  const normalized = host.trim().toLowerCase().replace(/\.$/, '');
  if (
    normalized.length === 0 ||
    normalized.includes('/') ||
    normalized.includes(':') ||
    normalized.includes('@') ||
    /\s/.test(normalized)
  ) {
    return false;
  }
  return domains.some((pattern) => {
    if (!pattern.startsWith('*.')) return normalized === pattern;
    const suffix = pattern.slice(1);
    return normalized.endsWith(suffix) && normalized !== suffix.slice(1);
  });
}
