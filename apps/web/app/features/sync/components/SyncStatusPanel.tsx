import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  DividedList,
  DividedRow,
} from '@app/design-system';
import type { SyncOverview } from '../status.js';
import { formatLastSync, pendingLabel } from '../format.js';

export interface SyncStatusPanelProps {
  readonly overview: SyncOverview;
  readonly syncMessage: string | null;
  readonly syncFailed: boolean;
  readonly isSyncing: boolean;
  readonly isUploadingAgain: boolean;
  onSyncNow: () => void;
  onSignOut: () => void;
  onDelete: () => void;
  onRemove: () => void;
  onUploadAgain: () => void;
}

/** The signed-in body of the Sync settings section. */
export function SyncStatusPanel({
  overview,
  syncMessage,
  syncFailed,
  isSyncing,
  isUploadingAgain,
  onSyncNow,
  onSignOut,
  onDelete,
  onRemove,
  onUploadAgain,
}: SyncStatusPanelProps) {
  return (
    <div className="flex flex-col gap-4">
      <DividedList as="dl" aria-label="Sync status">
        <DividedRow as="div">
          <dt className="text-muted-foreground">Account</dt>
          <dd className="text-foreground">{overview.email}</dd>
        </DividedRow>
        <DividedRow as="div">
          <dt className="text-muted-foreground">Last synced</dt>
          <dd className="text-foreground">{formatLastSync(overview.lastSyncedAt)}</dd>
        </DividedRow>
        <DividedRow as="div">
          <dt className="text-muted-foreground">Waiting to upload</dt>
          <dd className="text-foreground">{pendingLabel(overview.pending)}</dd>
        </DividedRow>
      </DividedList>

      {overview.generationStopped ? (
        <Alert>
          <AlertTitle>Sync stopped</AlertTitle>
          <AlertDescription className="flex flex-col gap-3">
            <p>
              Your sync data was deleted from another device. Nothing is uploaded unless you choose
              to send this device’s library again.
            </p>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" disabled={isUploadingAgain} onClick={onUploadAgain}>
                {isUploadingAgain ? 'Uploading…' : 'Upload this device’s library'}
              </Button>
              <Button variant="outline" onClick={onRemove}>
                Remove local data
              </Button>
            </div>
          </AlertDescription>
        </Alert>
      ) : null}

      {!overview.uploadLocalData ? (
        <p className="type-body text-muted-foreground">
          This device’s existing library was kept out of the account. Changes made while signed in
          still sync.
        </p>
      ) : null}

      <p className="type-body text-muted-foreground">
        Page images and reading history stay on this device. The project owner can read what syncs.
      </p>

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
          {isSyncing ? 'Syncing…' : 'Sync now'}
        </Button>
        <Button variant="outline" onClick={onSignOut}>
          Sign out
        </Button>
      </div>

      <div className="flex flex-wrap gap-2">
        <Button variant="outline" onClick={onDelete}>
          Delete my sync data…
        </Button>
        <Button variant="outline" onClick={onRemove}>
          Remove local data…
        </Button>
      </div>
    </div>
  );
}
