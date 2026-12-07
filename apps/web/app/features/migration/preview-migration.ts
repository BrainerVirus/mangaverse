import type { LocalDataHandle } from '@/data/local-data-handle';
import type { MigrationPreviewReport, MigrationTargetSelection } from '@/data/migration-repository';

export async function previewMigration(
  db: LocalDataHandle,
  input: {
    readonly sourceProviderId: string;
    readonly targetProviderId: string;
    readonly selections: readonly MigrationTargetSelection[];
  },
): Promise<MigrationPreviewReport> {
  const { previewProviderMigration } = await import('@/data/migration-repository');
  return previewProviderMigration(db, input);
}
