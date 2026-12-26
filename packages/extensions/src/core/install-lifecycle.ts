/**
 * Install lifecycle for the S15 cutover (proposal §S15 L180–181, §6 runbook
 * steps 5–6): which installed rows are legacy or unverified, the user's
 * explicit decision on each (decline or hold), the signed-install provenance a
 * later revocation is checked against, and the typed refusal the provider seam
 * raises for a held or revoked row.
 *
 * Stored in `app_settings` under one unmarked key: the shared sync policy keeps
 * unmarked keys on the device, and backup export only writes the normalized
 * `AppSettings` fields, so decisions and provenance never leave the device and
 * restore can never promote them. Nothing here installs, trusts, migrates or
 * deletes a row on its own: every write is one of the explicit flows below.
 */
import type { AppDrizzleDb } from '@app/db';
import { getAppSetting, listInstalledExtensions, upsertAppSetting } from '@app/db';
import type { AppError, AppResult, ExtensionInstallMetadata } from '@app/shared';
import { createAppError, err, ok } from '@app/shared';
import { z } from 'zod';

import { loadCatalogTrustState } from './catalog-trust-store.js';
import { OFFICIAL_CATALOG_TRUST_ROOT } from './catalog-trust.js';
import { recordExtensionLog } from './extension-logs.js';
import {
  findPause,
  isOfficialKey,
  loadSourceTrust,
  sourcePausedError,
  type SourceTrust,
  type SourceTrustDependencies,
} from './catalog/trust.js';
import type { SourcePause } from './catalog/verify.js';
import { officialWebGateway, webRefusal, type WebGateway } from './official-web.js';
import {
  catalogKeyPinId,
  type CatalogTrustRoot,
  type CatalogTrustState,
  type PublisherKeyTrustInfo,
} from './registry-signatures.js';
import type { RecipeInstallReview } from './recipe-install.js';

export const INSTALL_LIFECYCLE_SETTING_KEY = 'extensions.install.lifecycle' as const;

/** First-party code providers that ship inside the app (retirement is a blocked S15 residual). */
const BUNDLED_CODE_PROVIDER_IDS: ReadonlySet<string> = new Set(['mangadex']);

/**
 * - `official-bundled`: a first-party code provider shipped with the app.
 * - `signed-trusted`: a signed recipe whose recorded publisher key is official
 *   or explicitly trusted out of band.
 * - `signed-unverified`: a signed recipe whose key is a first-use or unverified
 *   pin, or whose key binding was never recorded (installed before provenance).
 * - `unsigned`: no publisher signature: a pre-S13 install or a manual unsigned
 *   desktop recipe (identical shapes), or a non-bundled code manifest.
 * - `revoked`: the stored digest or the recorded key is on a revocation list.
 *   Revocation wins over every other class.
 */
export type InstallTrustClass =
  | 'official-bundled'
  | 'signed-trusted'
  | 'signed-unverified'
  | 'unsigned'
  | 'revoked';

type InstallRevocationReason = 'digest' | 'key';

const timestampSchema = z.iso.datetime();
const digestSchema = z.string().min(1).max(128);
const identifierSchema = z.string().min(1).max(256);

const decisionSchema = z.strictObject({
  kind: z.enum(['declined', 'held']),
  /** The digest the user decided on; a changed row asks again. */
  checksum: digestSchema.nullable(),
  decidedAt: timestampSchema,
});

const provenanceSchema = z.strictObject({
  publisherId: identifierSchema,
  keyId: identifierSchema,
  fingerprint: identifierSchema,
  digest: digestSchema,
  verifiedAt: timestampSchema,
});

/**
 * Explicit removal of a bundled first-party provider. Keyed only by provider id:
 * the intent survives app and manifest upgrades for the same provider identity,
 * while a new provider id seeds normally. Schema-defaulted so lifecycle states
 * written before intents existed still load.
 */
const uninstallIntentSchema = z.strictObject({
  uninstalledAt: timestampSchema,
});

const lifecycleStateSchema = z.strictObject({
  formatVersion: z.literal(1),
  decisions: z.record(identifierSchema, decisionSchema),
  provenance: z.record(identifierSchema, provenanceSchema),
  uninstallIntents: z.record(identifierSchema, uninstallIntentSchema).default({}),
});

type InstallDecision = z.output<typeof decisionSchema>;
type InstallProvenance = z.output<typeof provenanceSchema>;
export type InstallLifecycleState = z.output<typeof lifecycleStateSchema>;

export interface InstallLifecycle {
  readonly webGateway?: WebGateway;
  /** Why web may not run this recipe; null when it may, and for the bundled provider. */
  readonly webRefusal: AppError | null;
  readonly providerId: string;
  readonly trustClass: InstallTrustClass;
  /** Whether the verified signing key is an active official MangaVerse publisher key. */
  readonly officialKey: boolean;
  readonly revokedBy: InstallRevocationReason | null;
  /** The user's current explicit decision; a decision on a different digest is ignored. */
  readonly decision: InstallDecision['kind'] | null;
  /** Unverified and undecided: the row shows the reinstall/decline/hold choice. */
  readonly needsDecision: boolean;
  /**
   * An unsigned row nobody has decided on is held by default (proposal §6
   * runbook step 5: "non-runnable pending migration"). Keep or a verified
   * reinstall lifts it; a confirmed unsigned install records Keep itself.
   */
  readonly heldByDefault: boolean;
  /** Set while MangaVerse pauses this source in the catalogue. */
  readonly pause: SourcePause | null;
  /** Typed refusal for new provider calls (held, revoked or paused); null when calls may start. */
  readonly refusal: AppError | null;
  readonly canReinstall: boolean;
  readonly canDecline: boolean;
  readonly canHold: boolean;
}

export interface InstallLifecycleContext {
  readonly trustState: CatalogTrustState;
  /** Ignored when `sources` is given, which already contains it. */
  readonly trustRoot?: CatalogTrustRoot;
  readonly sources?: SourceTrust;
  readonly lifecycle: InstallLifecycleState;
}

export function emptyInstallLifecycleState(): InstallLifecycleState {
  return { formatVersion: 1, decisions: {}, provenance: {}, uninstallIntents: {} };
}

function lifecycleError(
  code: string,
  message: string,
  details?: Readonly<Record<string, string | number | boolean | null>>,
) {
  return createAppError({ code, message, ...(details !== undefined ? { details } : {}) });
}

export function isBundledCodeInstall(entry: ExtensionInstallMetadata): boolean {
  return entry.manifest.recipe === undefined && BUNDLED_CODE_PROVIDER_IDS.has(String(entry.id));
}

function entryDigest(entry: ExtensionInstallMetadata): string | null {
  return entry.checksum ?? entry.manifest.checksum ?? null;
}

function revocationFor(
  entry: ExtensionInstallMetadata,
  provenance: InstallProvenance | undefined,
  trustState: CatalogTrustState,
  trustRoot: CatalogTrustRoot,
): InstallRevocationReason | null {
  const digests = new Set([...(trustRoot.revokedDigests ?? []), ...trustState.revokedDigests]);
  const digest = entryDigest(entry);
  if (digest !== null && digests.has(digest)) return 'digest';
  if (provenance === undefined) return null;
  if (provenance.digest !== digest) return null;
  const keyIds = new Set([...(trustRoot.revokedKeys ?? []), ...trustState.revokedKeyIds]);
  if (keyIds.has(provenance.keyId)) return 'key';
  if (trustState.revokedKeyFingerprints.includes(provenance.fingerprint)) return 'key';
  const pin = trustState.pinnedKeys[catalogKeyPinId(provenance.publisherId, provenance.keyId)];
  if (pin?.record.status === 'revoked') return 'key';
  const official = trustRoot.keys.find(
    (key) => key.keyId === provenance.keyId && key.publisherId === provenance.publisherId,
  );
  if (official?.status === 'revoked') return 'key';
  return null;
}

type OfficialKeys = Pick<SourceTrust, 'trustRoot' | 'catalogFingerprints'>;

function signedKeyTrusted(
  provenance: InstallProvenance,
  trustState: CatalogTrustState,
  sources: OfficialKeys,
): boolean {
  if (isOfficialKey(provenance, sources)) return true;
  const custom = trustState.customKeys.some(
    (key) =>
      key.keyId === provenance.keyId &&
      key.publisherId === provenance.publisherId &&
      key.status === 'active',
  );
  if (custom) return true;
  const pin = trustState.pinnedKeys[catalogKeyPinId(provenance.publisherId, provenance.keyId)];
  return pin?.trusted === true && pin.fingerprint === provenance.fingerprint;
}

function baseTrustClass(
  entry: ExtensionInstallMetadata,
  provenance: InstallProvenance | undefined,
  trustState: CatalogTrustState,
  sources: OfficialKeys,
): Exclude<InstallTrustClass, 'revoked'> {
  if (isBundledCodeInstall(entry)) return 'official-bundled';
  const signed =
    entry.manifest.recipe !== undefined &&
    entry.manifest.signature !== undefined &&
    entry.manifest.source.publisher !== undefined;
  if (!signed) return 'unsigned';
  if (
    provenance === undefined ||
    provenance.digest !== entryDigest(entry) ||
    provenance.publisherId !== entry.manifest.source.publisher
  ) {
    return 'signed-unverified';
  }
  return signedKeyTrusted(provenance, trustState, sources) ? 'signed-trusted' : 'signed-unverified';
}

function refusalFor(
  providerId: string,
  revokedBy: InstallRevocationReason | null,
  held: 'explicit' | 'default' | null,
  paused: boolean,
  isRecipe: boolean,
): AppError | null {
  if (revokedBy !== null) {
    return lifecycleError(
      'extensions.install.revoked',
      revokedBy === 'digest'
        ? 'This provider version has been revoked. Stored chapters stay readable; new provider calls are refused.'
        : 'This provider publisher key has been revoked. Stored chapters stay readable; new provider calls are refused.',
      { providerId, revokedBy },
    );
  }
  if (held !== null) {
    return lifecycleError(
      'extensions.install.held',
      `This ${held === 'default' ? 'unsigned ' : ''}provider is on hold until you keep it${
        isRecipe ? ' or reinstall it from a verified source' : ''
      }. Stored chapters stay readable.`,
      { providerId, heldBy: held },
    );
  }
  return paused ? sourcePausedError(providerId) : null;
}

/** Pure classification of one installed row; revocation wins over every other state. */
export function classifyInstall(
  entry: ExtensionInstallMetadata,
  context: InstallLifecycleContext,
): InstallLifecycle {
  const providerId = String(entry.id);
  const official: OfficialKeys = context.sources ?? {
    trustRoot: context.trustRoot ?? OFFICIAL_CATALOG_TRUST_ROOT,
    catalogFingerprints: new Map(),
  };
  const provenance = context.lifecycle.provenance[providerId];
  const revokedBy = revocationFor(entry, provenance, context.trustState, official.trustRoot);
  const base = baseTrustClass(entry, provenance, context.trustState, official);
  const trustClass: InstallTrustClass = revokedBy !== null ? 'revoked' : base;
  const officialKey =
    trustClass === 'signed-trusted' &&
    provenance !== undefined &&
    isOfficialKey(provenance, official);
  const stored = context.lifecycle.decisions[providerId];
  // A hold lasts until a verified reinstall or uninstall, whatever the digest;
  // a decline covers only the digest the user saw, so a changed row asks again.
  const decision =
    stored !== undefined &&
    base !== 'official-bundled' &&
    (stored.kind === 'held' || stored.checksum === entryDigest(entry))
      ? stored.kind
      : null;
  const unverified = trustClass === 'unsigned' || trustClass === 'signed-unverified';
  const isRecipe = entry.manifest.recipe !== undefined;
  // Signed rows (first-use pins, or signed before key bindings were recorded)
  // keep S13 semantics and run until held; only unsigned rows default to held.
  const heldByDefault = trustClass === 'unsigned' && decision === null;
  const held = decision === 'held' ? 'explicit' : heldByDefault ? 'default' : null;
  const webGateway =
    held === null && revokedBy === null
      ? officialWebGateway(entry, provenance, context.sources)
      : undefined;
  const pause =
    isRecipe && context.sources !== undefined
      ? findPause(context.sources, {
          providerId,
          publisherId: entry.manifest.source.publisher,
          digest: entryDigest(entry) ?? undefined,
        })
      : null;
  return {
    ...(webGateway ? { webGateway } : {}),
    webRefusal: isRecipe && webGateway === undefined ? webRefusal(entry, context.sources) : null,
    providerId,
    trustClass,
    officialKey,
    revokedBy,
    decision,
    needsDecision: unverified && decision === null,
    heldByDefault,
    pause,
    refusal: refusalFor(providerId, revokedBy, held, pause !== null, isRecipe),
    // Reinstall replaces a recipe row through full current verification; a
    // non-bundled code manifest has no recipe to re-verify. A recorded hold
    // keeps both exits whatever the row's trust is now: trusting its key later
    // never lifts the hold silently, so Keep and Reinstall must stay reachable.
    canReinstall:
      isRecipe &&
      trustClass !== 'official-bundled' &&
      (trustClass !== 'signed-trusted' || decision === 'held'),
    // Keep is digest-scoped and never lifts a revocation.
    canDecline:
      trustClass !== 'revoked' && (decision === 'held' || (unverified && decision !== 'declined')),
    canHold: unverified && decision !== 'held' && !heldByDefault,
  };
}

function loadInstallLifecycleState(db: AppDrizzleDb): Promise<AppResult<InstallLifecycleState>> {
  return getAppSetting(db, INSTALL_LIFECYCLE_SETTING_KEY).then(
    (stored): AppResult<InstallLifecycleState> => {
      if (stored === undefined || stored === null) return ok(emptyInstallLifecycleState());
      const parsed = lifecycleStateSchema.safeParse(stored);
      if (parsed.success) return ok(parsed.data);
      return err(
        lifecycleError(
          'extensions.install.lifecycle_store_invalid',
          'The device install decisions are unreadable.',
        ),
      );
    },
    (cause): AppResult<InstallLifecycleState> =>
      err(
        createAppError({
          code: 'extensions.install.lifecycle_store_failed',
          message: 'Could not read the device install decisions.',
          cause,
        }),
      ),
  );
}

function saveInstallLifecycleState(
  db: AppDrizzleDb,
  state: InstallLifecycleState,
): Promise<AppResult<void>> {
  const parsed = lifecycleStateSchema.safeParse(state);
  if (!parsed.success) {
    return Promise.resolve(
      err(
        lifecycleError(
          'extensions.install.lifecycle_store_invalid',
          'The device install decisions are invalid.',
        ),
      ),
    );
  }
  return upsertAppSetting(db, INSTALL_LIFECYCLE_SETTING_KEY, parsed.data).then(
    (): AppResult<void> => ok(undefined),
    (cause): AppResult<void> =>
      err(
        createAppError({
          code: 'extensions.install.lifecycle_store_failed',
          message: 'Could not save the device install decisions.',
          cause,
        }),
      ),
  );
}

/**
 * Provider ids with a recorded uninstall intent. Startup first-party seeding
 * skips these; an unreadable lifecycle store is surfaced to the caller so the
 * seed can keep its existing fail-open posture for the bundled provider.
 */
export async function loadUninstallIntentProviderIds(
  db: AppDrizzleDb,
): Promise<AppResult<ReadonlySet<string>>> {
  const state = await loadInstallLifecycleState(db);
  if (!state.ok) return state;
  return ok(new Set(Object.keys(state.value.uninstallIntents)));
}

/** Clears uninstall intent after a provider is installed again through a real install flow. */
export async function clearUninstallIntent(
  db: AppDrizzleDb,
  providerId: string,
): Promise<AppResult<void>> {
  const state = await loadInstallLifecycleState(db);
  if (!state.ok) return state;
  if (state.value.uninstallIntents[providerId] === undefined) return ok(undefined);
  const { [providerId]: _intent, ...uninstallIntents } = state.value.uninstallIntents;
  return saveInstallLifecycleState(db, { ...state.value, uninstallIntents });
}

export interface InstallLifecycleDependencies extends SourceTrustDependencies {
  readonly db: AppDrizzleDb;
}

/** Fingerprint of the publisher key recorded at the last confirmed install, or null. */
export async function loadRecordedKeyFingerprint(
  db: AppDrizzleDb,
  providerId: string,
): Promise<AppResult<string | null>> {
  const state = await loadInstallLifecycleState(db);
  if (!state.ok) return state;
  return ok(state.value.provenance[providerId]?.fingerprint ?? null);
}

/** Classifies every given row against the current device trust state and decisions. */
export async function loadInstallLifecycles(
  deps: InstallLifecycleDependencies,
  installed: readonly ExtensionInstallMetadata[],
): Promise<AppResult<ReadonlyMap<string, InstallLifecycle>>> {
  const [trustState, lifecycle] = await Promise.all([
    loadCatalogTrustState(deps.db),
    loadInstallLifecycleState(deps.db),
  ]);
  if (!trustState.ok) return trustState;
  if (!lifecycle.ok) return lifecycle;
  const sources = await loadSourceTrust(deps, trustState.value);
  if (!sources.ok) return sources;
  const context: InstallLifecycleContext = {
    trustState: trustState.value,
    lifecycle: lifecycle.value,
    sources: sources.value,
  };
  return ok(new Map(installed.map((entry) => [String(entry.id), classifyInstall(entry, context)])));
}

async function decide(
  kind: InstallDecision['kind'],
  providerId: string,
  deps: InstallLifecycleDependencies,
): Promise<AppResult<InstallLifecycle>> {
  const installed = await listInstalledExtensions(deps.db);
  const entry = installed.find((item) => String(item.id) === providerId);
  if (entry === undefined) {
    return err(
      lifecycleError('extensions.core.providers.not_found', 'Provider is not installed.', {
        providerId,
      }),
    );
  }
  const lifecycles = await loadInstallLifecycles(deps, [entry]);
  if (!lifecycles.ok) return lifecycles;
  const current = lifecycles.value.get(providerId)!;
  if (current.trustClass === 'revoked') {
    return err(
      lifecycleError(
        'extensions.install.revoked',
        'A revoked provider cannot be kept; reinstall a verified version or uninstall it.',
        { providerId },
      ),
    );
  }
  const allowed = kind === 'declined' ? current.canDecline : current.canHold;
  if (!allowed) {
    return err(
      lifecycleError(
        'extensions.install.decision_not_applicable',
        'This provider is verified or already has this decision.',
        { providerId, trustClass: current.trustClass, decision: current.decision },
      ),
    );
  }
  const state = await loadInstallLifecycleState(deps.db);
  if (!state.ok) return state;
  const decidedAt = new Date((deps.now ?? Date.now)()).toISOString();
  const next: InstallLifecycleState = {
    ...state.value,
    decisions: {
      ...state.value.decisions,
      [providerId]: { kind, checksum: entryDigest(entry), decidedAt },
    },
  };
  const saved = await saveInstallLifecycleState(deps.db, next);
  if (!saved.ok) return saved;
  await recordExtensionLog(deps.db, {
    providerId,
    level: 'info',
    code: kind === 'declined' ? 'extensions.ops.legacy_declined' : 'extensions.ops.legacy_held',
    message:
      kind === 'declined'
        ? 'Kept this unverified provider by explicit choice.'
        : 'Put this unverified provider on hold until it is reinstalled.',
  });
  const decided = await loadInstallLifecycles(deps, [entry]);
  return decided.ok ? ok(decided.value.get(providerId)!) : decided;
}

/**
 * Decline: keep this unverified row as it is, recorded as an explicit choice
 * for its current digest. Decline is not delete and does not trust anything.
 */
export function declineUnverifiedInstall(
  providerId: string,
  deps: InstallLifecycleDependencies,
): Promise<AppResult<InstallLifecycle>> {
  return decide('declined', providerId, deps);
}

/**
 * Hold: the row stays installed but new provider calls are refused typed until
 * a verified reinstall (or uninstall). The enable switch cannot lift a hold.
 */
export function holdUnverifiedInstall(
  providerId: string,
  deps: InstallLifecycleDependencies,
): Promise<AppResult<InstallLifecycle>> {
  return decide('held', providerId, deps);
}

/**
 * Reinstall guard: the review must be for the same provider id as the row it
 * replaces (no substitution), and it must have passed full current publisher
 * verification. An unsigned review cannot re-verify anything; decline keeps it.
 */
export function checkReinstallReview(
  review: RecipeInstallReview,
  providerId: string,
): AppResult<void> {
  if (review.providerId !== providerId || review.state !== 'update') {
    return err(
      lifecycleError(
        'extensions.install.reinstall_substitution',
        'This recipe is for a different provider. Reinstall must replace the same provider.',
        { providerId, reviewed: review.providerId },
      ),
    );
  }
  if (review.authenticity.status !== 'verified') {
    return err(
      lifecycleError(
        'extensions.install.reinstall_unsigned',
        'Reinstall needs a signed recipe that passes publisher verification.',
        { providerId },
      ),
    );
  }
  return ok(undefined);
}

/**
 * Records the outcome of a confirmed recipe install. A verified install stores
 * its key binding and clears any decision for that provider (the reinstall
 * flow's success path). Confirming an unsigned review is the explicit consent
 * for that digest, so it records Keep (the row is not held by default), except
 * that an explicit hold stays until Keep or a verified reinstall.
 */
export async function recordConfirmedInstall(
  db: AppDrizzleDb,
  input: {
    readonly providerId: string;
    readonly digest: string;
    readonly keyTrust: PublisherKeyTrustInfo | null;
    readonly now?: () => number;
  },
): Promise<AppResult<void>> {
  const state = await loadInstallLifecycleState(db);
  if (!state.ok) return state;
  const { [input.providerId]: _previousProvenance, ...provenance } = state.value.provenance;
  const { [input.providerId]: previousDecision, ...decisions } = state.value.decisions;
  // Any confirmed install clears the provider's uninstall intent: a legitimate
  // reinstall of the same provider id makes it eligible to be seeded/used again.
  const { [input.providerId]: _intent, ...uninstallIntents } = state.value.uninstallIntents;
  if (input.keyTrust === null) {
    const kept: InstallDecision =
      previousDecision?.kind === 'held'
        ? previousDecision
        : {
            kind: 'declined',
            checksum: input.digest,
            decidedAt: new Date((input.now ?? Date.now)()).toISOString(),
          };
    return saveInstallLifecycleState(db, {
      formatVersion: 1,
      provenance,
      decisions: { ...decisions, [input.providerId]: kept },
      uninstallIntents,
    });
  }
  return saveInstallLifecycleState(db, {
    formatVersion: 1,
    decisions,
    provenance: {
      ...provenance,
      [input.providerId]: {
        publisherId: input.keyTrust.publisherId,
        keyId: input.keyTrust.keyId,
        fingerprint: input.keyTrust.fingerprint,
        digest: input.digest,
        verifiedAt: new Date((input.now ?? Date.now)()).toISOString(),
      },
    },
    uninstallIntents,
  });
}

/**
 * Uninstall forgets the row's decision and provenance with the row itself. A
 * bundled first-party provider also records durable uninstall intent so the
 * startup seed cannot resurrect it; non-bundled providers keep no intent.
 */
export async function forgetInstallLifecycle(
  db: AppDrizzleDb,
  providerId: string,
  options: { readonly bundled?: boolean; readonly now?: () => number } = {},
): Promise<AppResult<void>> {
  const state = await loadInstallLifecycleState(db);
  if (!state.ok) return state;
  if (
    options.bundled !== true &&
    state.value.decisions[providerId] === undefined &&
    state.value.provenance[providerId] === undefined
  ) {
    return ok(undefined);
  }
  const { [providerId]: _decision, ...decisions } = state.value.decisions;
  const { [providerId]: _provenance, ...provenance } = state.value.provenance;
  const uninstallIntents =
    options.bundled === true
      ? {
          ...state.value.uninstallIntents,
          [providerId]: {
            uninstalledAt: new Date((options.now ?? Date.now)()).toISOString(),
          },
        }
      : state.value.uninstallIntents;
  return saveInstallLifecycleState(db, {
    formatVersion: 1,
    decisions,
    provenance,
    uninstallIntents,
  });
}

/** The serializable UI projection of a lifecycle (see `ProviderTrustSummary`). */
export function toProviderTrustSummary(lifecycle: InstallLifecycle) {
  return {
    trustClass: lifecycle.trustClass,
    decision: lifecycle.decision,
    needsDecision: lifecycle.needsDecision,
    refused:
      lifecycle.revokedBy !== null
        ? ('revoked' as const)
        : lifecycle.decision === 'held' || lifecycle.heldByDefault
          ? ('held' as const)
          : lifecycle.pause !== null
            ? ('paused' as const)
            : null,
    pausedReason: lifecycle.pause?.reason ?? null,
    heldByDefault: lifecycle.heldByDefault,
    canReinstall: lifecycle.canReinstall,
    canDecline: lifecycle.canDecline,
    canHold: lifecycle.canHold,
  };
}
