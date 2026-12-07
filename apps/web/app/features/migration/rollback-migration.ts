import type { LocalDataHandle } from '@/data/local-data-handle';

/** Undo the mapping pointers one applied batch changed. */
export async function rollbackMigration(
  db: LocalDataHandle,
  input: {
    readonly batchId: string;
  },
) {
  const { rollbackProviderMigration } = await import('@/data/migration-repository');
  return rollbackProviderMigration(db, input);
}
