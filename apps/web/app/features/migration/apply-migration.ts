import type { LocalDataHandle } from '@/data/local-data-handle';
import type { MigrationApplyReport, MigrationTargetSelection } from '@/data/migration-repository';

export async function applyMigration(
  db: LocalDataHandle,
  input: {
    readonly sourceProviderId: string;
    readonly targetProviderId: string;
    readonly selections: readonly MigrationTargetSelection[];
  },
) {
  const { applyProviderMigration } = await import('@/data/migration-repository');
  return applyProviderMigration(db, input);
}

export type { MigrationApplyReport };
