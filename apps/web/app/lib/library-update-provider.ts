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
  resolveChapterLanguage,
  singleDeclaredLanguage,
  toProviderMangaId,
  type ExtensionInstallMetadata,
  type ProviderManifest,
} from '@app/shared';
import { trackAnswerDate } from './answer-date.js';
import { coreErrorMessage } from './core-error-copy.js';
import { currentProviderRefusal, getProviderBinding } from './provider-registry.js';
import { loadProviderCallSelection } from './provider-selection.js';
import { reportBackgroundProviderFailure } from './provider-failure-report.js';
import { noteProviderFailure, noteProviderSuccess } from './provider-source-status.js';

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

  return async (providerId, mangaId) => {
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
    const title =
      mangaId === undefined ? undefined : (await getMangaIdentity(db, mangaId))?.chapterSelection;
    const selection = await loadProviderCallSelection({
      db,
      manifestLanguages: entry.manifest.languages,
      settings,
      title,
    });
    // Only a title can say no: its own languages may match where the settings do not.
    if (mangaId !== undefined && selection.resolution.noMatch) {
      return {
        status: 'unavailable',
        reason: 'No chapters match the selected content languages for this provider.',
      };
    }

    const updateProvider: LibraryUpdateProvider = {
      requestIntervalMs: Math.ceil(60_000 / rpm),
      listChapters: async (providerMangaId, { signal }) => {
        try {
          const answer = trackAnswerDate();
          const chapters = await getChapters(
            {
              manifest: entry.manifest,
              providerId: String(providerId),
              settings,
              contentSelection: selection.contentSelection,
              contentSelectionResolution: selection.resolution,
              signal,
              onAnswerAge: answer.onAnswerAge,
            },
            toProviderMangaId(providerMangaId),
          );
          noteProviderSuccess(db, String(providerId), answer);
          const fallbackLanguage = singleDeclaredLanguage(entry.manifest.languages);
          return chapters.map((chapter) => {
            const language =
              chapter.language !== undefined
                ? resolveChapterLanguage(chapter.language, {
                    declaredLanguages: entry.manifest.languages,
                  })
                : fallbackLanguage;
            return {
              id: chapter.id,
              ...(chapter.releaseId === undefined ? {} : { releaseId: chapter.releaseId }),
              // Without it a new chapter is stored as unknown and hidden by a language choice.
              ...(language === undefined ? {} : { language }),
              // Keep the binding's app chapter id so a chapter first discovered by an
              // update check opens in the reader like one listed on the title page.
              appChapterId: binding.toChapter(providerMangaId, chapter).id,
              title: chapter.title,
              index: chapter.index,
              ...(chapter.publishedAt === undefined ? {} : { publishedAt: chapter.publishedAt }),
            };
          });
        } catch (error) {
          const failure = {
            providerId: String(providerId),
            operation: 'chapters',
            error,
            ...(signal !== undefined ? { signal } : {}),
          } as const;
          noteProviderFailure(db, failure);
          await recordProviderFailure(db, failure);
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
