import { createLazyFileRoute, useNavigate } from '@tanstack/react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { msg } from '@lingui/core/macro';
import { i18n } from '@/i18n/runtime';
import type { RestorePreviewReport } from '@/data/backup-repository';
import { UserFacingError, type BackupDocumentV1 } from '@app/shared';
import {
  applyBackupImport,
  BackupPage,
  createBackupExport,
  downloadBackupDocument,
  parseBackupFileContent,
  previewBackupImport,
} from '@/features/backup/index.js';
import { extensionsQueryKeys } from '@app/extensions';
import { libraryQueryKeys } from '@/features/library';
import { migrationQueryKeys } from '@/features/migration/index.js';
import { readerQueryKeys } from '@app/reader/core';
import { discoverQueryKeys, searchQueryKeys } from '@/features/search';
import { loadDesktopDns, settingsQueryKeys } from '@/features/settings';
import { loadSyncOverview, readSyncConfig, syncQueryKeys } from '@/features/sync';
import { themeQueryKeys } from '@/features/theme';

import { failureMessage } from '../lib/app-feedback.js';
import { invalidateProviderDetailQueries } from '../lib/provider-content-invalidation.js';
import { useLocalDb, useLocalDbRetry, useLocalDbStatus } from '../providers/local-db-provider.js';

export const Route = createLazyFileRoute('/backup')({
  component: BackupRoute,
});

function BackupRoute() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const db = useLocalDb();
  const dbStatus = useLocalDbStatus();
  const retryLocalDb = useLocalDbRetry();
  const syncConfig = readSyncConfig();
  const syncOverviewQuery = useQuery({
    queryKey: syncQueryKeys.overview(),
    queryFn: () => loadSyncOverview(db, syncConfig !== null),
    enabled: dbStatus === 'ready' && db !== null,
  });
  const [lastExport, setLastExport] = useState<BackupDocumentV1 | null>(null);
  const [pendingDocument, setPendingDocument] = useState<unknown>(null);
  const [preview, setPreview] = useState<RestorePreviewReport | null>(null);
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const [restoreSuccess, setRestoreSuccess] = useState(false);

  const exportMutation = useMutation({
    mutationFn: async () => {
      if (db === null) {
        throw new Error(
          i18n._(
            msg({ id: 'backup.error.dbUnavailable', message: 'Local database is not ready.' }),
          ),
        );
      }
      const doc = await createBackupExport(db);
      downloadBackupDocument(doc);
      return doc;
    },
    onSuccess: (doc) => {
      setLastExport(doc);
      setRestoreSuccess(false);
      setRestoreError(null);
    },
  });

  const previewMutation = useMutation({
    mutationFn: async (content: string) => {
      const parsed = parseBackupFileContent(content);
      if (!parsed.ok) {
        // Says what is wrong with the file, in words written for the user.
        throw new UserFacingError(parsed.error.message);
      }
      const sourceDocument = parsed.sourceDocument ?? parsed.value;
      const report = await previewBackupImport(db!, sourceDocument);
      return { document: sourceDocument, report };
    },
    onSuccess: ({ document, report }) => {
      setPendingDocument(document);
      setPreview(report);
      setRestoreSuccess(false);
      setRestoreError(null);
    },
    onError: (error) => {
      setPendingDocument(null);
      setPreview(null);
      setRestoreError(
        failureMessage(
          error,
          i18n._(msg({ id: 'backup.error.read', message: 'Could not read backup file.' })),
        ),
      );
    },
  });

  const restoreMutation = useMutation({
    mutationFn: async () => {
      if (pendingDocument === null) {
        throw new Error('No backup selected.');
      }
      const result = await applyBackupImport(db!, pendingDocument);
      if (!result.ok) {
        throw new Error(result.error.message);
      }
      await loadDesktopDns(db!);
      return result.value;
    },
    onSuccess: () => {
      setRestoreSuccess(true);
      setRestoreError(null);
      setPreview(null);
      setPendingDocument(null);
      void queryClient.invalidateQueries({ queryKey: libraryQueryKeys.all });
      // Restore rewrites reader settings, app settings, chapter read state and
      // migration history. Mounted bridges and the reader hold the pre-restore
      // rows for the stale window, so every affected surface refetches.
      void queryClient.invalidateQueries({ queryKey: settingsQueryKeys.all });
      void queryClient.invalidateQueries({ queryKey: themeQueryKeys.all });
      void queryClient.invalidateQueries({ queryKey: migrationQueryKeys.all });
      void queryClient.invalidateQueries({ queryKey: readerQueryKeys.all });
      // Restore leaves local installed-extension rows in place and restores only
      // the whitelisted provider content selection; invalidate provider pickers
      // and search fan-out so they drop pre-restore rows.
      void queryClient.invalidateQueries({ queryKey: extensionsQueryKeys.all });
      void queryClient.invalidateQueries({ queryKey: searchQueryKeys.providers() });
      // Search pages read restored local identities; discover feeds read the
      // restored extension/provider rows.
      void queryClient.invalidateQueries({ queryKey: searchQueryKeys.pages() });
      void queryClient.invalidateQueries({ queryKey: discoverQueryKeys.all });
      invalidateProviderDetailQueries(queryClient);
    },
    onError: (error) => {
      setRestoreSuccess(false);
      setRestoreError(
        failureMessage(
          error,
          i18n._(msg({ id: 'backup.error.restore', message: 'Restore failed.' })),
        ),
      );
    },
  });

  return (
    <BackupPage
      isLoading={dbStatus === 'loading'}
      isError={dbStatus === 'error'}
      onRetryLoad={() => {
        if (dbStatus === 'error') retryLocalDb();
      }}
      isExporting={exportMutation.isPending}
      exportError={
        exportMutation.isError
          ? failureMessage(
              exportMutation.error,
              i18n._(msg({ id: 'backup.error.export', message: 'Could not create backup.' })),
            )
          : null
      }
      isRestoring={restoreMutation.isPending || previewMutation.isPending}
      lastExport={lastExport}
      preview={preview}
      restoreError={restoreError}
      restoreSuccess={restoreSuccess}
      syncOverview={syncOverviewQuery.data ?? null}
      onOpenSyncSettings={() => void navigate({ to: '/settings/app' })}
      onExport={() => exportMutation.mutate()}
      onSelectFile={(content) => previewMutation.mutate(content)}
      onRestore={(handlers) => restoreMutation.mutate(undefined, handlers)}
      onClearPreview={() => {
        setPreview(null);
        setPendingDocument(null);
        setRestoreError(null);
      }}
      onDismissRestoreStatus={() => {
        setRestoreSuccess(false);
        setRestoreError(null);
      }}
    />
  );
}
