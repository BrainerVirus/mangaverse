import {
  cancelSyncStartOver,
  changeSyncKey,
  createSyncTransferCode,
  isLocalSyncHandle,
  openSyncKey,
  openSyncKeyWithTransferCode,
  readSyncKeyOverview,
  revokeSyncTransferCode,
  setUpSyncKey,
  startOverSyncKey,
  type SyncCancelStartOverResult,
  type SyncChangeKeyResult,
  type SyncCreateTransferCodeResult,
  type SyncKeyOverviewResult,
  type SyncOpenKeyResult,
  type SyncOpenTransferKeyResult,
  type SyncRevokeTransferCodeResult,
  type SyncServiceConfig,
  type SyncSetUpKeyResult,
  type SyncStartOverKeyResult,
  type SyncWaitingCopy,
} from '@/data/sync-repository';
import type { SyncConfig } from '../sync/config.js';

export type { SyncWaitingCopy };

function operationConfig(db: unknown, config: SyncConfig): SyncServiceConfig {
  if (isLocalSyncHandle(db)) return config;
  return { url: config.url, anonKey: config.anonKey };
}

export function loadAccountKeyOverview(
  db: unknown,
  config: SyncConfig,
): Promise<SyncKeyOverviewResult> {
  return readSyncKeyOverview(
    db as Parameters<typeof readSyncKeyOverview>[0],
    operationConfig(db, config),
  );
}

export function setUpAccountEncryption(
  db: unknown,
  config: SyncConfig,
): Promise<SyncSetUpKeyResult> {
  return setUpSyncKey(db as Parameters<typeof setUpSyncKey>[0], operationConfig(db, config));
}

export function openAccountWithRecoveryCode(
  db: unknown,
  config: SyncConfig,
  recoveryCode: string,
): Promise<SyncOpenKeyResult> {
  return openSyncKey(
    db as Parameters<typeof openSyncKey>[0],
    operationConfig(db, config),
    recoveryCode,
  );
}

export function createAccountTransferCode(
  db: unknown,
  config: SyncConfig,
): Promise<SyncCreateTransferCodeResult> {
  return createSyncTransferCode(
    db as Parameters<typeof createSyncTransferCode>[0],
    operationConfig(db, config),
  );
}

export function revokeAccountTransferCode(
  db: unknown,
  config: SyncConfig,
  slotId: string,
): Promise<SyncRevokeTransferCodeResult> {
  return revokeSyncTransferCode(
    db as Parameters<typeof revokeSyncTransferCode>[0],
    operationConfig(db, config),
    slotId,
  );
}

export function openAccountWithTransferCode(
  db: unknown,
  config: SyncConfig,
  transferCode: string,
): Promise<SyncOpenTransferKeyResult> {
  return openSyncKeyWithTransferCode(
    db as Parameters<typeof openSyncKeyWithTransferCode>[0],
    operationConfig(db, config),
    transferCode,
  );
}

export function startOverAccountEncryption(
  db: unknown,
  config: SyncConfig,
): Promise<SyncStartOverKeyResult> {
  return startOverSyncKey(
    db as Parameters<typeof startOverSyncKey>[0],
    operationConfig(db, config),
  );
}

export function cancelAccountStartOver(
  db: unknown,
  config: SyncConfig,
): Promise<SyncCancelStartOverResult> {
  return cancelSyncStartOver(
    db as Parameters<typeof cancelSyncStartOver>[0],
    operationConfig(db, config),
  );
}

export function changeAccountEncryptionKey(
  db: unknown,
  config: SyncConfig,
): Promise<SyncChangeKeyResult> {
  return changeSyncKey(db as Parameters<typeof changeSyncKey>[0], operationConfig(db, config));
}

/** Copies a one-time secret to the clipboard without logging or persisting it. */
export function copySecretToClipboard(secret: string): Promise<boolean> {
  if (typeof navigator === 'undefined' || navigator.clipboard === undefined) {
    return Promise.resolve(false);
  }
  return navigator.clipboard.writeText(secret).then(
    () => true,
    () => false,
  );
}

/** Downloads the recovery code as a plain text file on the user's device. */
export function downloadRecoveryCodeFile(recoveryCode: string, note: string): boolean {
  if (typeof document === 'undefined' || typeof URL.createObjectURL !== 'function') {
    return false;
  }
  const contents = `${note}\n\n${recoveryCode}\n`;
  const blob = new Blob([contents], { type: 'text/plain;charset=utf-8' });
  const href = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = href;
  link.download = 'mangaverse-recovery-code.txt';
  link.rel = 'noopener';
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(href);
  return true;
}
