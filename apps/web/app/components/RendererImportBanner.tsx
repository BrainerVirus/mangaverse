import { useSyncExternalStore } from 'react';
import { msg } from '@lingui/core/macro';
import { useLingui } from '@lingui/react/macro';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  notify,
  useStateReducer,
} from '@app/design-system';

import { actionFailureMessage } from '../lib/app-feedback.js';
import {
  exportOldRendererData,
  getRendererImportState,
  resetRendererImportState,
  subscribeRendererImport,
} from '../lib/renderer-data-import.js';
import { LocaleScope } from '../i18n/LocaleScope.js';
import { useLocalDbRetry } from '../providers/local-db-provider.js';

const EXPORT_FAILED = msg({
  id: 'rendererImport.exportFailed',
  message: 'The old data could not be exported.',
});

/**
 * Surfaces the one-way move of an existing profile (#213). A failed import leaves the old
 * data in place and the app usable; Retry is user-initiated, and Export hands over the old
 * snapshot and blob inventory while the import is still failing.
 */
export function RendererImportBanner() {
  return (
    <LocaleScope>
      <LocalizedRendererImportBanner />
    </LocaleScope>
  );
}

function LocalizedRendererImportBanner() {
  const { t, i18n } = useLingui();
  const state = useSyncExternalStore(
    subscribeRendererImport,
    getRendererImportState,
    getRendererImportState,
  );
  const retry = useLocalDbRetry();
  const [exporting, setExporting] = useStateReducer(
    (_state: boolean, event: 'start' | 'stop') => event === 'start',
    false,
  );

  if (state.phase !== 'failed') {
    return null;
  }

  const handleRetry = () => {
    resetRendererImportState();
    retry();
  };

  const handleExport = () => {
    setExporting('start');
    void exportOldRendererData()
      .then((result) => {
        if (!result.ok) {
          notify.failure({
            key: 'renderer-import.export',
            message: actionFailureMessage(result.error, i18n._(EXPORT_FAILED)),
          });
          return;
        }
        if (result.value !== undefined) {
          notify.success(
            t({ id: 'rendererImport.exported', message: 'Exported the old local data.' }),
          );
        }
      })
      .catch((error: unknown) => {
        notify.failure({
          key: 'renderer-import.export',
          message: actionFailureMessage(error, i18n._(EXPORT_FAILED)),
        });
      })
      .finally(() => setExporting('stop'));
  };

  return (
    <div className="px-3 pt-3">
      <Alert variant="destructive" role="alert" className="mx-auto max-w-3xl">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <AlertTitle>
              {t({ id: 'rendererImport.title', message: 'Could not import your existing data' })}
            </AlertTitle>
            <AlertDescription>
              {t({
                id: 'rendererImport.body',
                message: 'Your old data is untouched and the app is still usable.',
              })}{' '}
              {state.errorMessage}
            </AlertDescription>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={handleExport} disabled={exporting}>
              {exporting
                ? t({ id: 'rendererImport.exporting', message: 'Exporting…' })
                : t({ id: 'rendererImport.export', message: 'Export old data' })}
            </Button>
            <Button size="sm" onClick={handleRetry}>
              {t({ id: 'rendererImport.retry', message: 'Retry import' })}
            </Button>
          </div>
        </div>
      </Alert>
    </div>
  );
}
