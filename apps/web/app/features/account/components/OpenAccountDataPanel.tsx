import type { FormEvent } from 'react';
import type { I18n } from '@lingui/core';
import { msg } from '@lingui/core/macro';
import { CircleAlert, KeyRound, Laptop, LoaderCircle } from '@app/design-system/icons';
import { useLingui } from '@lingui/react/macro';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  AlertDescription,
  Button,
  Input,
  Label,
  Tabs,
  TabsContent,
  TabsTrigger,
  useStateReducer,
} from '@app/design-system';
import { TabsList } from '@/components/LocalizedChrome';
import type { LocalDataHandle } from '@/data/local-data-handle';
import { LocaleScope } from '@/i18n/LocaleScope';
import type { SyncConfig } from '../../sync/config.js';
import { syncQueryKeys } from '../../sync/query-keys.js';
import {
  loadAccountKeyOverview,
  openAccountWithRecoveryCode,
  openAccountWithTransferCode,
  startOverAccountEncryption,
  type SyncWaitingCopy,
} from '../actions.js';
import { KeyActionConfirmDialog } from './AccountEncryptionDialogs.js';
import { CancelStartOverBanner } from './CancelStartOverBanner.js';
import { RecoveryCodeGate } from './RecoveryCodeGate.js';

export interface OpenAccountDataPanelProps {
  readonly db: LocalDataHandle;
  readonly config: SyncConfig;
  readonly waitingCopies?: readonly SyncWaitingCopy[];
  readonly onOpened?: () => void;
}

interface OpenPanelState {
  readonly tab: 'device' | 'recovery';
  readonly transferCode: string;
  readonly recoveryCode: string;
  readonly confirmStartOver: boolean;
  readonly newRecoveryCode: string | null;
  readonly newCodeSyncError: string | null;
}

type OpenPanelAction =
  | { readonly type: 'tab'; readonly value: 'device' | 'recovery' }
  | { readonly type: 'transferCode'; readonly value: string }
  | { readonly type: 'recoveryCode'; readonly value: string }
  | { readonly type: 'confirmStartOver'; readonly open: boolean }
  | {
      readonly type: 'startedOver';
      readonly recoveryCode: string;
      readonly syncError: string | null;
    }
  | { readonly type: 'clearNewCode' };

function panelReducer(state: OpenPanelState, action: OpenPanelAction): OpenPanelState {
  switch (action.type) {
    case 'tab':
      return { ...state, tab: action.value };
    case 'transferCode':
      return { ...state, transferCode: action.value };
    case 'recoveryCode':
      return { ...state, recoveryCode: action.value };
    case 'confirmStartOver':
      return { ...state, confirmStartOver: action.open };
    case 'startedOver':
      return {
        ...state,
        confirmStartOver: false,
        newRecoveryCode: action.recoveryCode,
        newCodeSyncError: action.syncError,
      };
    case 'clearNewCode':
      return { ...state, newRecoveryCode: null, newCodeSyncError: null };
  }
}

function transferErrorMessage(
  active: I18n,
  data: Awaited<ReturnType<typeof openAccountWithTransferCode>> | undefined,
): string | null {
  if (data === undefined || data.kind === 'opened') return null;
  if (data.kind === 'error') return data.message;
  if (data.reason === 'expired') {
    return active._(
      msg({
        id: 'account.open.transferExpired',
        message: `That device code has expired or was already used. Generate a new code on your open device.`,
      }),
    );
  }
  if (data.reason === 'update-needed') {
    return active._(
      msg({
        id: 'account.open.updateNeeded',
        message: `This version of MangaVerse is too old to open that key. Update the app and try again.`,
      }),
    );
  }
  return active._(
    msg({
      id: 'account.open.transferInvalid',
      message: `That device code does not match. Check that you copied the whole code and try again.`,
    }),
  );
}

function recoveryErrorMessage(
  active: I18n,
  data: Awaited<ReturnType<typeof openAccountWithRecoveryCode>> | undefined,
): string | null {
  if (data === undefined || data.kind === 'opened') return null;
  if (data.kind === 'error') return data.message;
  if (data.reason === 'update-needed') {
    return active._(
      msg({
        id: 'account.open.updateNeeded',
        message: `This version of MangaVerse is too old to open that key. Update the app and try again.`,
      }),
    );
  }
  if (data.reason === 'no-key') {
    return active._(
      msg({
        id: 'account.open.noKey',
        message: `This account does not have an encryption key yet.`,
      }),
    );
  }
  return active._(
    msg({
      id: 'account.open.recoveryInvalid',
      message: `That recovery code didn’t work. Check for typos and try again.`,
    }),
  );
}

function startOverErrorMessage(
  active: I18n,
  data: Awaited<ReturnType<typeof startOverAccountEncryption>> | undefined,
): string | null {
  if (data === undefined || data.kind === 'ready') return null;
  if (data.kind === 'error') return data.message;
  if (data.kind === 'too-many-waiting') {
    return active._(
      msg({
        id: 'account.startOver.tooManyWaiting',
        message: `Too many previous copies are already waiting to be deleted. Wait a few days before starting over again.`,
      }),
    );
  }
  return active._(
    msg({
      id: 'account.open.noKey',
      message: `This account does not have an encryption key yet.`,
    }),
  );
}

function OpenCodeForm({
  id,
  help,
  label,
  placeholder,
  submitLabel,
  value,
  isPending,
  error,
  onChange,
  onSubmit,
}: {
  readonly id: string;
  readonly help: string;
  readonly label: string;
  readonly placeholder: string;
  readonly submitLabel: string;
  readonly value: string;
  readonly isPending: boolean;
  readonly error: string | null;
  readonly onChange: (next: string) => void;
  readonly onSubmit: (event: FormEvent<HTMLFormElement>) => void;
}) {
  const { t } = useLingui();
  return (
    <form className="flex flex-col gap-3 pt-3" onSubmit={onSubmit}>
      <p className="type-body text-muted-foreground">{help}</p>
      <div className="grid gap-2">
        <Label htmlFor={id}>{label}</Label>
        <Input
          id={id}
          autoComplete="off"
          spellCheck={false}
          value={value}
          disabled={isPending}
          placeholder={placeholder}
          {...(error !== null ? { 'aria-invalid': true } : {})}
          onChange={(event) => onChange(event.target.value)}
        />
      </div>
      {error !== null ? (
        <Alert variant="destructive" density="compact" role="alert">
          <CircleAlert aria-hidden="true" />
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
      <div className="flex">
        <Button type="submit" disabled={value.trim().length === 0 || isPending}>
          {isPending ? (
            <LoaderCircle aria-hidden="true" className="animate-spin motion-reduce:animate-none" />
          ) : null}
          {isPending ? t({ id: 'account.open.opening', message: `Opening…` }) : submitLabel}
        </Button>
      </div>
    </form>
  );
}

/**
 * Guides a signed-in device in `keyNeeded` state to open its encrypted data (#764 E4):
 * 1. Another open device (one-time transfer code)
 * 2. Recovery code (7×4)
 * 3. Start over (destructive path behind confirmation; old copy waits 7 days)
 *
 * Passkeys stay completely out until E7 (after own domain D1).
 */
export function OpenAccountDataPanel(props: OpenAccountDataPanelProps) {
  return (
    <LocaleScope>
      <LocalizedOpenAccountDataPanel {...props} />
    </LocaleScope>
  );
}

function LocalizedOpenAccountDataPanel({
  db,
  config,
  waitingCopies,
  onOpened,
}: OpenAccountDataPanelProps) {
  const { t, i18n: active } = useLingui();
  const queryClient = useQueryClient();
  const [state, dispatch] = useStateReducer(panelReducer, {
    tab: 'device',
    transferCode: '',
    recoveryCode: '',
    confirmStartOver: false,
    newRecoveryCode: null,
    newCodeSyncError: null,
  });

  // Load waitingCopies when mounted from SignInGate/InvitePage so a device returning after
  // session expiry + start_over still sees the 7-day CancelStartOverBanner.
  const keyOverviewQuery = useQuery({
    queryKey: syncQueryKeys.keyOverview(),
    queryFn: () => loadAccountKeyOverview(db, config),
    enabled: waitingCopies === undefined,
    retry: false,
  });
  const resolvedWaitingCopies =
    waitingCopies ??
    (keyOverviewQuery.data?.kind === 'ready' ? keyOverviewQuery.data.overview.waitingCopies : []);

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: syncQueryKeys.all });
  };

  const transferMutation = useMutation({
    mutationFn: (code: string) => openAccountWithTransferCode(db, config, code),
    onSuccess: (result) => {
      if (result.kind === 'opened') {
        refresh();
        onOpened?.();
      }
    },
  });

  const recoveryMutation = useMutation({
    mutationFn: (code: string) => openAccountWithRecoveryCode(db, config, code),
    onSuccess: (result) => {
      if (result.kind === 'opened') {
        refresh();
        onOpened?.();
      }
    },
  });

  const startOverMutation = useMutation({
    mutationFn: () => startOverAccountEncryption(db, config),
    onSuccess: (result) => {
      if (result.kind === 'ready') {
        dispatch({
          type: 'startedOver',
          recoveryCode: result.recoveryCode,
          syncError: result.syncError ?? null,
        });
      }
      refresh();
    },
  });

  if (state.newRecoveryCode !== null) {
    return (
      <RecoveryCodeGate
        recoveryCode={state.newRecoveryCode}
        heading={t({
          id: 'account.startOver.newCodeTitle',
          message: `Save your new recovery code`,
        })}
        syncError={state.newCodeSyncError}
        onContinue={() => {
          dispatch({ type: 'clearNewCode' });
          refresh();
          onOpened?.();
        }}
      />
    );
  }

  const cancellableCopy = resolvedWaitingCopies.find((copy) => copy.canCancel);

  return (
    <div className="flex flex-col gap-4" data-slot="open-account-data">
      {cancellableCopy !== undefined ? (
        <CancelStartOverBanner
          db={db}
          config={config}
          waitingCopy={cancellableCopy}
          onRestored={onOpened}
        />
      ) : null}

      <header className="flex flex-col gap-1.5">
        <h2 className="type-title text-foreground">
          {t({ id: 'account.open.title', message: `Open your data` })}
        </h2>
        <p className="type-body text-muted-foreground">
          {t({
            id: 'account.open.body',
            message: `Nobody else can read your library, history, or settings. Open your data on this device with another open device or your recovery code.`,
          })}
        </p>
      </header>

      <Tabs
        value={state.tab}
        onValueChange={(value) => {
          if (value === 'device' || value === 'recovery') dispatch({ type: 'tab', value });
        }}
      >
        <TabsList>
          <TabsTrigger value="device">
            <Laptop aria-hidden="true" />
            {t({ id: 'account.open.tabDevice', message: `Another open device` })}
          </TabsTrigger>
          <TabsTrigger value="recovery">
            <KeyRound aria-hidden="true" />
            {t({ id: 'account.open.tabRecovery', message: `Recovery code` })}
          </TabsTrigger>
        </TabsList>

        <TabsContent value="device">
          <OpenCodeForm
            id="account-transfer-code"
            help={t({
              id: 'account.open.deviceHelp',
              message: `On a device where your data is already open, go to Settings → Sync → Add a device and paste the one-time code here.`,
            })}
            label={t({ id: 'account.open.deviceCodeLabel', message: `One-time device code` })}
            placeholder={t({ id: 'account.open.deviceCodePlaceholder', message: `mv1-…` })}
            submitLabel={t({
              id: 'account.open.submitDevice',
              message: `Open with device code`,
            })}
            value={state.transferCode}
            isPending={transferMutation.isPending}
            error={transferErrorMessage(active, transferMutation.data)}
            onChange={(value) => dispatch({ type: 'transferCode', value })}
            onSubmit={(event) => {
              event.preventDefault();
              const trimmed = state.transferCode.trim();
              if (trimmed.length > 0 && !transferMutation.isPending) {
                transferMutation.mutate(trimmed);
              }
            }}
          />
        </TabsContent>

        <TabsContent value="recovery">
          <OpenCodeForm
            id="account-recovery-code"
            help={t({
              id: 'account.open.recoveryHelp',
              message: `Enter the 7-group recovery code you saved when you protected your account.`,
            })}
            label={t({ id: 'account.recovery.codeLabel', message: `Recovery code` })}
            placeholder={t({
              id: 'account.open.recoveryPlaceholder',
              message: `XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX`,
            })}
            submitLabel={t({
              id: 'account.open.submitRecovery',
              message: `Open with recovery code`,
            })}
            value={state.recoveryCode}
            isPending={recoveryMutation.isPending}
            error={recoveryErrorMessage(active, recoveryMutation.data)}
            onChange={(value) => dispatch({ type: 'recoveryCode', value })}
            onSubmit={(event) => {
              event.preventDefault();
              const trimmed = state.recoveryCode.trim();
              if (trimmed.length > 0 && !recoveryMutation.isPending) {
                recoveryMutation.mutate(trimmed);
              }
            }}
          />
        </TabsContent>
      </Tabs>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
        <p className="type-meta text-muted-foreground">
          {t({
            id: 'account.startOver.prompt',
            message: `Lost every open device and your recovery code?`,
          })}
        </p>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => {
            startOverMutation.reset();
            dispatch({ type: 'confirmStartOver', open: true });
          }}
        >
          {t({ id: 'account.startOver.trigger', message: `Start over…` })}
        </Button>
      </div>

      <KeyActionConfirmDialog
        open={state.confirmStartOver}
        isPending={startOverMutation.isPending}
        title={t({ id: 'account.startOver.dialogTitle', message: `Start your account over?` })}
        description={t({
          id: 'account.startOver.dialogBody',
          message: `Your account will start empty under a new encryption key. If this device has a local library, it will upload under the new key. Your previous encrypted copy waits 7 days before permanent deletion, and any other open device can cancel starting over during that time.`,
        })}
        confirmLabel={t({ id: 'account.startOver.confirm', message: `Start over` })}
        pendingLabel={t({ id: 'account.startOver.starting', message: `Starting over…` })}
        error={startOverErrorMessage(active, startOverMutation.data)}
        onCancel={() => dispatch({ type: 'confirmStartOver', open: false })}
        onConfirm={() => startOverMutation.mutate()}
      />
    </div>
  );
}
