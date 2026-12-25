import { useLingui } from '@lingui/react/macro';
import { Alert, AlertDescription, AlertTitle, Button } from '@app/design-system';
import { LocaleScope } from '../i18n/LocaleScope.js';

import {
  useLocalDbError,
  useLocalDbRetry,
  useLocalDbStatus,
  usePersistenceError,
  useRetryPersistence,
} from '../providers/local-db-provider.js';

interface ErrorBannerProps {
  readonly title: string;
  readonly description: string;
  readonly actionLabel: string;
  readonly onRetry: () => void;
}

/** Both storage failures read the same: a destructive notice with one retry. */
function ErrorBanner({ title, description, actionLabel, onRetry }: ErrorBannerProps) {
  return (
    <div className="px-3 pt-3">
      <Alert variant="destructive" role="alert" className="mx-auto max-w-3xl">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <AlertTitle>{title}</AlertTitle>
            <AlertDescription>{description}</AlertDescription>
          </div>
          <Button size="sm" variant="outline" onClick={onRetry}>
            {actionLabel}
          </Button>
        </div>
      </Alert>
    </div>
  );
}

/**
 * Surfaces durable-write failures (quota, denied storage) with a retry so the
 * app never reports a save as durable when it is not.
 */
export function PersistenceErrorBanner() {
  return (
    <LocaleScope>
      <LocalizedPersistenceErrorBanner />
    </LocaleScope>
  );
}

function LocalizedPersistenceErrorBanner() {
  const { t } = useLingui();
  const message = usePersistenceError();
  const retry = useRetryPersistence();

  if (message === null) {
    return null;
  }

  return (
    <ErrorBanner
      title={t({ id: 'notices.persistence.title', message: 'Saving locally failed' })}
      description={t({
        id: 'notices.persistence.description',
        message: `Recent changes are not stored on this device yet: ${message}`,
      })}
      actionLabel={t({ id: 'notices.persistence.retry', message: 'Retry' })}
      onRetry={retry}
    />
  );
}

/**
 * Surfaces a failure to open the local database. Mounted once per layout in
 * `AppNotices`, above the outlet, so it takes layout space instead of covering
 * the page header.
 */
export function LocalDbErrorBanner() {
  return (
    <LocaleScope>
      <LocalizedLocalDbErrorBanner />
    </LocaleScope>
  );
}

function LocalizedLocalDbErrorBanner() {
  const { t } = useLingui();
  const status = useLocalDbStatus();
  const message = useLocalDbError();
  const retry = useLocalDbRetry();

  if (status !== 'error' || message === null) {
    return null;
  }

  return (
    <ErrorBanner
      title={t({ id: 'notices.localDb.title', message: 'Could not open the local library' })}
      description={t({
        id: 'notices.localDb.description',
        message: `Reading and saving are unavailable: ${message}`,
      })}
      actionLabel={t({ id: 'notices.localDb.reopen', message: 'Reopen database' })}
      onRetry={retry}
    />
  );
}
