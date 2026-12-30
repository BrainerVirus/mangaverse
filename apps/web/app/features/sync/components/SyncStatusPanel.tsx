import { Plural, useLingui } from '@lingui/react/macro';
import { LocaleScope } from '@/i18n/LocaleScope';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  DividedList,
  DividedRow,
} from '@app/design-system';
import type { SyncOverview } from '../status.js';
import { formatLastSync } from '../format.js';
import { hasDesktopBridge } from '../../diagnostics/create-app-platform-adapter.js';

export interface SyncStatusPanelProps {
  readonly overview: SyncOverview;
  readonly syncMessage: string | null;
  readonly syncFailed: boolean;
  readonly isSyncing: boolean;
  readonly isUploadingAgain: boolean;
  /** Explanatory sync notices are desktop-only; on web an account and syncing are assumed. */
  readonly isDesktop?: boolean;
  onSyncNow: () => void;
  onSignOut: () => void;
  onDelete: () => void;
  onRemove: () => void;
  onUploadAgain: () => void;
}

/** The signed-in body of the Sync settings section. */
export function SyncStatusPanel(props: SyncStatusPanelProps) {
  return (
    <LocaleScope>
      <LocalizedSyncStatusPanel {...props} />
    </LocaleScope>
  );
}

function LocalizedSyncStatusPanel({
  overview,
  syncMessage,
  syncFailed,
  isSyncing,
  isUploadingAgain,
  isDesktop = hasDesktopBridge(),
  onSyncNow,
  onSignOut,
  onDelete,
  onRemove,
  onUploadAgain,
}: SyncStatusPanelProps) {
  const { t } = useLingui();

  return (
    <div className="flex flex-col gap-3">
      <DividedList as="dl" aria-label={t({ id: 'sync.status', message: `Sync status` })}>
        <DividedRow as="div">
          <dt className="text-muted-foreground">{t({ id: 'sync.account', message: `Account` })}</dt>
          {/* A long address wraps inside the row instead of pushing it wider than the card. */}
          <dd className="min-w-0 text-foreground wrap-anywhere">{overview.email}</dd>
        </DividedRow>
        <DividedRow as="div">
          <dt className="text-muted-foreground">
            {t({ id: 'sync.last', message: `Last synced` })}
          </dt>
          <dd className="text-foreground">
            {formatLastSync(overview.lastSyncedAt, undefined, {
              never: t({ id: 'sync.never', message: 'Never' }),
              justNow: t({ id: 'sync.justNow', message: 'Just now' }),
            })}
          </dd>
        </DividedRow>
        <DividedRow as="div">
          <dt className="text-muted-foreground">
            {t({ id: 'sync.waiting', message: `Waiting to upload` })}
          </dt>
          <dd className="text-foreground">
            <Plural
              id="sync.pending"
              value={overview.pending}
              _0="Nothing waiting"
              one="# change waiting"
              other="# changes waiting"
            />
          </dd>
        </DividedRow>
      </DividedList>
      {overview.generationStopped ? (
        <Alert>
          <AlertTitle>{t({ id: 'sync.stopped', message: `Sync stopped` })}</AlertTitle>
          <AlertDescription className="flex flex-col gap-3">
            <p>
              {t({
                id: 'sync.deleted',
                message: `Your sync data was deleted from another device. Nothing is uploaded unless you choose to send this device’s library again.`,
              })}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" disabled={isUploadingAgain} onClick={onUploadAgain}>
                {isUploadingAgain
                  ? t({ id: 'sync.uploading', message: `Uploading…` })
                  : t({ id: 'sync.upload', message: `Upload this device’s library` })}
              </Button>
              <Button variant="outline" onClick={onRemove}>
                {t({ id: 'sync.remove', message: `Remove local data` })}
              </Button>
            </div>
          </AlertDescription>
        </Alert>
      ) : null}

      {isDesktop && !overview.uploadLocalData ? (
        <p className="type-body text-muted-foreground">
          {t({
            id: 'sync.local',
            message: `This device’s existing library was kept out of the account. Changes made while signed in still sync.`,
          })}
        </p>
      ) : null}

      {isDesktop ? (
        <p className="type-body text-muted-foreground">
          {overview.encrypted
            ? t({
                id: 'sync.privacy.encrypted',
                message: `Page images and reading history stay on this device. What syncs is encrypted and can only be read on your devices.`,
              })
            : t({
                id: 'sync.privacy',
                message: `Page images and reading history stay on this device. The project owner can read what syncs.`,
              })}
        </p>
      ) : null}

      {syncMessage !== null ? (
        <p
          className={syncFailed ? 'text-sm text-destructive' : 'type-body text-muted-foreground'}
          role={syncFailed ? 'alert' : 'status'}
        >
          {syncMessage}
        </p>
      ) : null}

      <div className="flex flex-wrap gap-2">
        <Button disabled={isSyncing || overview.generationStopped} onClick={onSyncNow}>
          {isSyncing
            ? t({ id: 'sync.syncing', message: `Syncing…` })
            : t({ id: 'sync.now', message: `Sync now` })}
        </Button>
        <Button variant="outline" onClick={onSignOut}>
          {t({ id: 'sync.out', message: `Sign out` })}
        </Button>
      </div>

      {/* Rare and hard to take back, so they do not compete with syncing. */}
      <div className="-mx-3 flex flex-wrap gap-x-1">
        <Button variant="ghost" size="sm" onClick={onDelete}>
          {t({ id: 'sync.delete', message: `Delete my sync data…` })}
        </Button>
        <Button variant="ghost" size="sm" onClick={onRemove}>
          {t({ id: 'sync.removeDialog', message: `Remove local data…` })}
        </Button>
      </div>
    </div>
  );
}
