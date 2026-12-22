import type { AppDrizzleDb } from '@app/db/browser';
import { getMangaIdentity, listInstalledExtensions } from '@app/db/browser';
import {
  applyExplicitContentGate,
  loadProviderSettings,
  recordProviderFailure,
} from '@app/extensions';
import type { LibraryUpdateProvider, LibraryUpdateProviderResolver } from '@/features/library';
import {
  hasProviderCapability,
  toProviderMangaId,
  type ExtensionInstallMetadata,
  type ProviderManifest,
} from '@app/shared';
import { coreErrorMessage } from './core-error-copy.js';
import { currentProviderRefusal, getProviderBinding } from './provider-registry.js';
import { loadProviderCallSelection } from './provider-selection.js';
import { reportBackgroundProviderFailure } from './provider-failure-report.js';
import { markProviderReachable } from './provider-reachability.js';

/** The provider's declared chapter-call budget, then its network budget, then a calm default. */
function chapterRequestsPerMinute(manifest: ProviderManifest): number {
  const chapters = manifest.capabilityDetails?.find(
    (detail) => detail.key === 'metadata.chapters',
  )?.rateLimitRpm;
  const network = manifest.capabilityDetails?.find(
    (detail) => detail.key === 'ops.officialApi',
  )?.rateLimitRpm;
  return chapters ?? network ?? 60;
}

/**
 * Wires the library update queue to installed providers. Availability is
 * decided here — not installed, disabled, no chapter capability, no runtime —
 * so the queue only reports a reason and never calls a provider it must skip.
 */
export function createLibraryUpdateProviderResolver(
  db: AppDrizzleDb,
  explicitContent = false,
): LibraryUpdateProviderResolver {
  let installedOnce: Promise<ExtensionInstallMetadata[]> | undefined;
  const installed = () => (installedOnce ??= listInstalledExtensions(db));

  return async (providerId) => {
    const entry = (await installed()).find(
      (candidate) => String(candidate.manifest.id) === String(providerId),
    );
    if (entry === undefined) {
      return { status: 'unavailable', reason: 'Provider is not installed.' };
    }
    if (!entry.enabled) {
      return { status: 'unavailable', reason: 'Provider is disabled.' };
    }
    if (!hasProviderCapability(entry.manifest, 'metadata.chapters')) {
      return { status: 'unavailable', reason: 'Provider does not expose chapter lists.' };
    }

    // S15: a held or revoked provider makes no library-update call.
    const refusal = await currentProviderRefusal(db, String(providerId));
    if (refusal !== null) {
      return {
        status: 'unavailable',
        reason: coreErrorMessage(refusal.code, refusal.message, refusal.details),
      };
    }
    const binding = getProviderBinding(String(providerId));
    if (binding === null) {
      return { status: 'unavailable', reason: 'Provider runtime is not available.' };
    }
    const provider = binding.createProvider();
    const getChapters = provider.getChapters;
    if (getChapters === undefined) {
      return { status: 'unavailable', reason: 'Provider does not expose chapter lists.' };
    }

    const settings = applyExplicitContentGate(
      await loadProviderSettings(db, String(providerId)),
      explicitContent,
    );
    const rpm = settings.rateLimitOverrideRpm ?? chapterRequestsPerMinute(entry.manifest);
    if (!(rpm > 0)) {
      return { status: 'unavailable', reason: 'Provider rate limit is set to zero.' };
    }
    const selection = await loadProviderCallSelection({
      db,
      manifestLanguages: entry.manifest.languages,
      settings,
    });
    if (selection.resolution.noMatch) {
      return {
        status: 'unavailable',
        reason: 'No chapters match the selected content languages for this provider.',
      };
    }

    const updateProvider: LibraryUpdateProvider = {
      requestIntervalMs: Math.ceil(60_000 / rpm),
      listChapters: async (providerMangaId, { signal, mangaId }) => {
        try {
          const title = (await getMangaIdentity(db, mangaId))?.chapterSelection;
          const call =
            title === undefined
              ? selection
              : await loadProviderCallSelection({
                  db,
                  manifestLanguages: entry.manifest.languages,
                  settings,
                  title,
                });
          // The title is read in a language this source does not list: nothing to ask it for.
          if (call.resolution.noMatch) return [];
          const chapters = await getChapters(
            {
              manifest: entry.manifest,
              providerId: String(providerId),
              settings,
              contentSelection: call.contentSelection,
              contentSelectionResolution: call.resolution,
              signal,
            },
            toProviderMangaId(providerMangaId),
          );
          markProviderReachable(String(providerId));
          return chapters.map((chapter) => ({
            id: chapter.id,
            // Without it a new chapter is stored as unknown and hidden by a language choice.
            ...(chapter.language === undefined ? {} : { language: chapter.language }),
            // Keep the binding's app chapter id so a chapter first discovered by an
            // update check opens in the reader like one listed on the title page.
            appChapterId: binding.toChapter(providerMangaId, chapter).id,
            title: chapter.title,
            index: chapter.index,
            ...(chapter.publishedAt === undefined ? {} : { publishedAt: chapter.publishedAt }),
          }));
        } catch (error) {
          await recordProviderFailure(db, {
            providerId: String(providerId),
            operation: 'chapters',
            error,
            ...(signal !== undefined ? { signal } : {}),
          });
          // A library refresh is background work: often no provider surface is open,
          // so one throttled toast per provider is the only way to say it failed.
          reportBackgroundProviderFailure({
            providerId: String(providerId),
            providerName: entry.manifest.name,
            error,
          });
          throw error;
        }
      },
    };
    return { status: 'available', provider: updateProvider };
  };
}
