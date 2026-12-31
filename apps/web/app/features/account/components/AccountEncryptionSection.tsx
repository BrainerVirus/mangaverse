import {
  CircleAlert,
  KeyRound,
  Laptop,
  LoaderCircle,
  RefreshCw,
  Shield,
  ShieldCheck,
} from '@app/design-system/icons';
import { useLingui } from '@lingui/react/macro';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, AlertDescription, AlertTitle, Button, useStateReducer } from '@app/design-system';
import type { LocalDataHandle } from '@/data/local-data-handle';
import { LocaleScope } from '@/i18n/LocaleScope';
import type { SyncConfig } from '../../sync/config.js';
import { syncQueryKeys } from '../../sync/query-keys.js';
import {
  changeAccountEncryptionKey,
  copySecretToClipboard,
  createAccountTransferCode,
  loadAccountKeyOverview,
  revokeAccountTransferCode,
  setUpAccountEncryption,
  type SyncWaitingCopy,
} from '../actions.js';
import {
  AddDeviceDialog,
  KeyActionConfirmDialog,
  type ActiveTransferCode,
} from './AccountEncryptionDialogs.js';
import { CancelStartOverBanner } from './CancelStartOverBanner.js';
import { OpenAccountDataPanel } from './OpenAccountDataPanel.js';
import { RecoveryCodeDialog } from './RecoveryCodeGate.js';

export interface AccountEncryptionSectionProps {
  readonly db: LocalDataHandle;
  readonly config: SyncConfig;
  readonly keyNeededLocally: boolean;
}

interface RecoveryModalState {
  readonly code: string;
  readonly kind: 'setup' | 'renew' | 'change';
  readonly syncError: string | null;
}

interface EncryptionUiState {
  readonly addDeviceOpen: boolean;
  readonly activeTransfer: ActiveTransferCode | null;
  readonly transferCopied: boolean;
  readonly confirmChangeKey: boolean;
  readonly recoveryModal: RecoveryModalState | null;
}

type EncryptionUiAction =
  | { readonly type: 'openAddDevice' }
  | { readonly type: 'closeAddDevice' }
  | { readonly type: 'transferReady'; readonly transfer: ActiveTransferCode }
  | { readonly type: 'transferRevoked' }
  | { readonly type: 'transferCopied' }
  | { readonly type: 'confirmChangeKey'; readonly open: boolean }
  | { readonly type: 'showRecovery'; readonly modal: RecoveryModalState }
  | { readonly type: 'closeRecovery' };

function uiReducer(state: EncryptionUiState, action: EncryptionUiAction): EncryptionUiState {
  switch (action.type) {
    case 'openAddDevice':
      return { ...state, addDeviceOpen: true, transferCopied: false };
    case 'closeAddDevice':
      return { ...state, addDeviceOpen: false, activeTransfer: null, transferCopied: false };
    case 'transferReady':
      return { ...state, activeTransfer: action.transfer, transferCopied: false };
    case 'transferRevoked':
      return { ...state, activeTransfer: null, transferCopied: false };
    case 'transferCopied':
      return { ...state, transferCopied: true };
    case 'confirmChangeKey':
      return { ...state, confirmChangeKey: action.open };
    case 'showRecovery':
      return { ...state, confirmChangeKey: false, recoveryModal: action.modal };
    case 'closeRecovery':
      return { ...state, recoveryModal: null };
  }
}

function ProtectAccountCallout({
  hasReadableData,
  isPending,
  error,
  onProtect,
}: {
  readonly hasReadableData: boolean;
  readonly isPending: boolean;
  readonly error: string | null;
  readonly onProtect: () => void;
}) {
  const { t } = useLingui();
  return (
    <Alert>
      <Shield aria-hidden="true" />
      <AlertTitle>{t({ id: 'account.protect.title', message: `Protect your account` })}</AlertTitle>
      <AlertDescription className="flex flex-col gap-3">
        <p>
          {hasReadableData
            ? t({
                id: 'account.protect.migrateBody',
                message: `Nobody else can read your library, history, or settings once you set up your encryption key and save a recovery code. Your existing synced data will be encrypted and moved automatically.`,
              })
            : t({
                id: 'account.protect.settingsBody',
                message: `Nobody else can read your library, history, or settings once you set up your encryption key and save a recovery code.`,
              })}
        </p>
        {error !== null ? (
          <p className="text-sm text-destructive" role="alert">
            {error}
          </p>
        ) : null}
        <div className="flex flex-wrap gap-2">
          <Button type="button" disabled={isPending} onClick={onProtect}>
            {isPending ? (
              <LoaderCircle
                aria-hidden="true"
                className="animate-spin motion-reduce:animate-none"
              />
            ) : (
              <Shield aria-hidden="true" />
            )}
            {isPending
              ? t({ id: 'account.protect.creating', message: `Creating encryption key…` })
              : t({ id: 'account.protect.action', message: `Create recovery code` })}
          </Button>
        </div>
      </AlertDescription>
    </Alert>
  );
}

function ProtectedAccountControls({
  isRenewing,
  error,
  onAddDevice,
  onRenewCode,
  onChangeKey,
}: {
  readonly isRenewing: boolean;
  readonly error: string | null;
  readonly onAddDevice: () => void;
  readonly onRenewCode: () => void;
  readonly onChangeKey: () => void;
}) {
  const { t } = useLingui();
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2">
        <ShieldCheck aria-hidden="true" className="size-4 text-foreground" />
        <h3 className="type-heading text-foreground">
          {t({ id: 'account.encryption.title', message: `Account encryption` })}
        </h3>
      </div>
      <p className="type-body text-muted-foreground">
        {t({
          id: 'account.encryption.summary',
          message: `Nobody else can read your library, history, or settings.`,
        })}
      </p>

      {error !== null ? (
        <Alert variant="destructive" density="compact" role="alert">
          <CircleAlert aria-hidden="true" />
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}

      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" onClick={onAddDevice}>
          <Laptop aria-hidden="true" />
          {t({ id: 'account.addDevice.action', message: `Add a device` })}
        </Button>
        <Button type="button" variant="outline" disabled={isRenewing} onClick={onRenewCode}>
          <KeyRound aria-hidden="true" />
          {isRenewing
            ? t({ id: 'account.renew.generating', message: `Creating code…` })
            : t({ id: 'account.renew.action', message: `New recovery code` })}
        </Button>
        <Button type="button" variant="outline" onClick={onChangeKey}>
          <RefreshCw aria-hidden="true" />
          {t({ id: 'account.changeKey.action', message: `Change encryption key…` })}
        </Button>
      </div>
    </div>
  );
}

function AccountEncryptionBody({
  db,
  config,
  keyNeeded,
  waitingCopies,
  canSetUpKey,
  hasReadableData,
  hasKey,
  supported,
  isMutatingCode,
  actionError,
  onRefresh,
  onProtect,
  onAddDevice,
  onRenewCode,
  onChangeKey,
}: {
  readonly db: LocalDataHandle;
  readonly config: SyncConfig;
  readonly keyNeeded: boolean;
  readonly waitingCopies: readonly SyncWaitingCopy[];
  readonly canSetUpKey: boolean;
  readonly hasReadableData: boolean;
  readonly hasKey: boolean;
  readonly supported: boolean;
  readonly isMutatingCode: boolean;
  readonly actionError: string | null;
  readonly onRefresh: () => void;
  readonly onProtect: () => void;
  readonly onAddDevice: () => void;
  readonly onRenewCode: () => void;
  readonly onChangeKey: () => void;
}) {
  if (keyNeeded) {
    return (
      <OpenAccountDataPanel
        db={db}
        config={config}
        waitingCopies={waitingCopies}
        onOpened={onRefresh}
      />
    );
  }
  if (!supported) return null;
  const cancellableCopy = waitingCopies.find((copy) => copy.canCancel);
  return (
    <>
      {cancellableCopy !== undefined ? (
        <CancelStartOverBanner
          db={db}
          config={config}
          waitingCopy={cancellableCopy}
          onRestored={onRefresh}
        />
      ) : null}
      {canSetUpKey ? (
        <ProtectAccountCallout
          hasReadableData={hasReadableData}
          isPending={isMutatingCode}
          error={actionError}
          onProtect={onProtect}
        />
      ) : null}
      {hasKey ? (
        <ProtectedAccountControls
          isRenewing={isMutatingCode}
          error={actionError}
          onAddDevice={onAddDevice}
          onRenewCode={onRenewCode}
          onChangeKey={onChangeKey}
        />
      ) : null}
    </>
  );
}

function useAccountEncryptionState(
  db: LocalDataHandle,
  config: SyncConfig,
  keyNeededLocally: boolean,
) {
  const queryClient = useQueryClient();
  const [ui, dispatch] = useStateReducer(uiReducer, {
    addDeviceOpen: false,
    activeTransfer: null,
    transferCopied: false,
    confirmChangeKey: false,
    recoveryModal: null,
  });
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: syncQueryKeys.all });
  };
  const keyOverviewQuery = useQuery({
    queryKey: syncQueryKeys.keyOverview(),
    queryFn: () => loadAccountKeyOverview(db, config),
  });
  const setupOrRenewMutation = useMutation({
    mutationFn: (kind: 'setup' | 'renew') =>
      setUpAccountEncryption(db, config).then((result) => ({ kind, result })),
    onSuccess: ({ kind, result }) => {
      if (result.kind === 'ready') {
        dispatch({
          type: 'showRecovery',
          modal: { code: result.recoveryCode, kind, syncError: result.syncError ?? null },
        });
      }
      refresh();
    },
  });
  const createTransferMutation = useMutation({
    mutationFn: () => createAccountTransferCode(db, config),
    onSuccess: (result) => {
      if (result.kind === 'ready') {
        dispatch({
          type: 'transferReady',
          transfer: { code: result.code, slotId: result.slotId, expiresAt: result.expiresAt },
        });
      } else if (result.kind === 'key-needed') {
        dispatch({ type: 'closeAddDevice' });
        refresh();
      }
    },
  });
  const revokeTransferMutation = useMutation({
    mutationFn: (slotId: string) => revokeAccountTransferCode(db, config, slotId),
    onSuccess: (result) => {
      if (result.kind === 'revoked') dispatch({ type: 'transferRevoked' });
      else if (result.kind === 'key-needed') {
        dispatch({ type: 'closeAddDevice' });
        refresh();
      }
    },
  });
  const changeKeyMutation = useMutation({
    mutationFn: () => changeAccountEncryptionKey(db, config),
    onSuccess: (result) => {
      if (result.kind === 'ready') {
        dispatch({
          type: 'showRecovery',
          modal: { code: result.recoveryCode, kind: 'change', syncError: result.syncError ?? null },
        });
      }
      refresh();
    },
  });

  const keyOverview =
    keyOverviewQuery.data?.kind === 'ready' ? keyOverviewQuery.data.overview : undefined;
  const openAddDeviceDialog = () => {
    createTransferMutation.reset();
    revokeTransferMutation.reset();
    dispatch({ type: 'openAddDevice' });
    createTransferMutation.mutate();
  };
  const closeAddDeviceDialog = () => {
    // Keep the one-time transfer slot alive until used or its 5-minute TTL expires; only the
    // explicit "Cancel code" button revokes it so closing via "Done" never breaks a copied code.
    dispatch({ type: 'closeAddDevice' });
  };

  return {
    ui,
    dispatch,
    refresh,
    keyOverview,
    keyNeeded: keyNeededLocally || keyOverview?.keyNeeded === true,
    setupOrRenewMutation,
    createTransferMutation,
    revokeTransferMutation,
    changeKeyMutation,
    openAddDeviceDialog,
    closeAddDeviceDialog,
  };
}

/**
 * Settings → Sync encryption controls (#764 E4). Passkeys stay completely out until E7.
 */
export function AccountEncryptionSection(props: AccountEncryptionSectionProps) {
  return (
    <LocaleScope>
      <LocalizedAccountEncryptionSection {...props} />
    </LocaleScope>
  );
}

function errorOf(result: { readonly kind: string; readonly message?: string } | undefined) {
  return result?.kind === 'error' ? (result.message ?? null) : null;
}

function deriveEncryptionView(state: ReturnType<typeof useAccountEncryptionState>) {
  const { ui, keyOverview } = state;
  const waitingCopies = keyOverview?.waitingCopies ?? [];
  const canSetUpKey = keyOverview?.canSetUpKey === true;
  const hasReadableData = keyOverview?.hasReadableData === true;
  const hasKey = keyOverview?.hasKey === true;
  const supported = keyOverview?.supported === true;
  const hasVisibleBody =
    state.keyNeeded ||
    (supported && (waitingCopies.some((copy) => copy.canCancel) || canSetUpKey || hasKey));
  const hasOpenDialog = ui.addDeviceOpen || ui.confirmChangeKey || ui.recoveryModal !== null;
  const setupError = errorOf(state.setupOrRenewMutation.data?.result);
  const changeError = errorOf(state.changeKeyMutation.data);
  const transferError =
    errorOf(state.createTransferMutation.data) ?? errorOf(state.revokeTransferMutation.data);
  return {
    waitingCopies,
    canSetUpKey,
    hasReadableData,
    hasKey,
    supported,
    hasVisibleBody,
    shouldRender: hasVisibleBody || hasOpenDialog,
    actionError: setupError ?? changeError,
    changeError,
    transferError,
  };
}

function LocalizedAccountEncryptionSection({
  db,
  config,
  keyNeededLocally,
}: AccountEncryptionSectionProps) {
  const { t } = useLingui();
  const state = useAccountEncryptionState(db, config, keyNeededLocally);
  const { ui, dispatch } = state;
  const view = deriveEncryptionView(state);

  const recoveryTitles = {
    change: t({ id: 'account.changeKey.newCodeTitle', message: `Save your new recovery code` }),
    renew: t({ id: 'account.renew.title', message: `Your new recovery code` }),
    setup: t({ id: 'account.protect.saveTitle', message: `Save your recovery code` }),
  };
  const recoveryTitle = recoveryTitles[ui.recoveryModal?.kind ?? 'setup'];

  if (!view.shouldRender) return null;

  return (
    <>
      {view.hasVisibleBody ? (
        <div className="flex flex-col gap-3" data-slot="account-encryption-section">
          <AccountEncryptionBody
            db={db}
            config={config}
            keyNeeded={state.keyNeeded}
            waitingCopies={view.waitingCopies}
            canSetUpKey={view.canSetUpKey}
            hasReadableData={view.hasReadableData}
            hasKey={view.hasKey}
            supported={view.supported}
            isMutatingCode={state.setupOrRenewMutation.isPending}
            actionError={view.actionError}
            onRefresh={state.refresh}
            onProtect={() => state.setupOrRenewMutation.mutate('setup')}
            onAddDevice={state.openAddDeviceDialog}
            onRenewCode={() => state.setupOrRenewMutation.mutate('renew')}
            onChangeKey={() => {
              state.changeKeyMutation.reset();
              dispatch({ type: 'confirmChangeKey', open: true });
            }}
          />
        </div>
      ) : null}

      <AddDeviceDialog
        open={ui.addDeviceOpen}
        isCreating={state.createTransferMutation.isPending}
        isRevoking={state.revokeTransferMutation.isPending}
        activeTransfer={ui.activeTransfer}
        copied={ui.transferCopied}
        error={view.transferError}
        onCopy={() => {
          if (ui.activeTransfer === null) return;
          void copySecretToClipboard(ui.activeTransfer.code).then((ok) => {
            if (ok) dispatch({ type: 'transferCopied' });
          });
        }}
        onRevoke={() => {
          if (ui.activeTransfer !== null) {
            state.revokeTransferMutation.mutate(ui.activeTransfer.slotId);
          }
        }}
        onRegenerate={() => state.createTransferMutation.mutate()}
        onClose={state.closeAddDeviceDialog}
      />

      <KeyActionConfirmDialog
        open={ui.confirmChangeKey}
        isPending={state.changeKeyMutation.isPending}
        title={t({ id: 'account.changeKey.title', message: `Change encryption key?` })}
        description={t({
          id: 'account.changeKey.body',
          message: `Use this if you lost a device that still holds your key. Your library will be re-encrypted under a new key, the old server copy will be deleted immediately, and your other devices will need to open your data again.`,
        })}
        confirmLabel={t({ id: 'account.changeKey.confirm', message: `Change encryption key` })}
        pendingLabel={t({ id: 'account.changeKey.changing', message: `Changing key…` })}
        error={view.changeError}
        onCancel={() => dispatch({ type: 'confirmChangeKey', open: false })}
        onConfirm={() => state.changeKeyMutation.mutate()}
      />

      <RecoveryCodeDialog
        key={ui.recoveryModal?.code ?? 'closed'}
        recoveryCode={ui.recoveryModal?.code ?? null}
        title={recoveryTitle}
        syncError={ui.recoveryModal?.syncError ?? null}
        onContinue={() => {
          dispatch({ type: 'closeRecovery' });
          state.refresh();
        }}
      />
    </>
  );
}
