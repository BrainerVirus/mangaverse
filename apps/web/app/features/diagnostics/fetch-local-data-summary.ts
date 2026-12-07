import type { LocalDataHandle } from '@/data/local-data-handle';
import type { LocalDatabaseSummary } from '@/data/diagnostics-repository';

export type LocalDataSummary = LocalDatabaseSummary;

export async function fetchLocalDataSummary(db: LocalDataHandle): Promise<LocalDataSummary> {
  const { summarizeLocalDatabase } = await import('@/data/diagnostics-repository');
  return summarizeLocalDatabase(db);
}
