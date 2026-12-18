import type { LocalDataHandle } from '@/data/local-data-handle';
import type { ProviderAffectedTitle } from '@/data/library-repository';
import type { LibraryUpdateReport } from '@/features/library';

export type ProviderAffectedTitleStatus = 'failed' | 'skipped';

export interface ProviderAffectedTitleRow extends ProviderAffectedTitle {
  readonly status?: ProviderAffectedTitleStatus;
  readonly reason?: string;
}

export interface ProviderAffectedTitlesSummary {
  readonly titles: readonly ProviderAffectedTitleRow[];
  /** True when the last update report recorded a failed or skipped title on this provider. */
  readonly hasRecentFailures: boolean;
}

/**
 * Joins the library titles reading from a provider with the last update report,
 * annotating each title that failed or was skipped. Report titles removed from
 * the library (or moved to another source) no longer appear as affected, while a
 * failure still marks the provider as recently failing.
 */
export function affectedTitlesForProvider(
  titles: readonly ProviderAffectedTitle[],
  report: LibraryUpdateReport | null | undefined,
  providerId: string,
): ProviderAffectedTitlesSummary {
  const failures = new Map<string, { status: ProviderAffectedTitleStatus; reason?: string }>();
  let hasRecentFailures = false;
  for (const item of report?.items ?? []) {
    if (item.providerId === undefined || String(item.providerId) !== String(providerId)) continue;
    if (item.status !== 'failed' && item.status !== 'skipped') continue;
    hasRecentFailures = true;
    failures.set(String(item.entryId), {
      status: item.status,
      ...(item.reason === undefined ? {} : { reason: item.reason }),
    });
  }
  const merged = titles.map((title): ProviderAffectedTitleRow => {
    const failure = failures.get(String(title.entryId));
    return failure === undefined ? title : { ...title, ...failure };
  });
  return { titles: merged, hasRecentFailures };
}

export async function fetchProviderAffectedTitles(
  db: LocalDataHandle,
  providerId: string,
): Promise<ProviderAffectedTitle[]> {
  const { listProviderAffectedTitles } = await import('@/data/library-repository');
  return listProviderAffectedTitles(db, providerId);
}
