import { CircleAlert, LoaderCircle, Shield } from '@app/design-system/icons';
import { useLingui } from '@lingui/react/macro';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Alert, AlertDescription, Button, useStateReducer } from '@app/design-system';
import type { LocalDataHandle } from '@/data/local-data-handle';
import { LocaleScope } from '@/i18n/LocaleScope';
import type { SyncConfig } from '../../sync/config.js';
import { syncQueryKeys } from '../../sync/query-keys.js';
import { setUpAccountEncryption } from '../actions.js';
import { RecoveryCodeGate } from './RecoveryCodeGate.js';

export interface ProtectAccountStepProps {
  readonly db: LocalDataHandle;
  readonly config: SyncConfig;
  readonly hasReadableData?: boolean;
  readonly onComplete: () => void;
  readonly onKeyExists?: () => void;
}

/**
 * First-time encryption setup step for a signed-in account with no key yet (#764 E4).
 * Generates the account key + recovery code and requires explicit confirmation before continuing.
 * Passkeys stay completely out until E7.
 */
export function ProtectAccountStep(props: ProtectAccountStepProps) {
  return (
    <LocaleScope>
      <LocalizedProtectAccountStep {...props} />
    </LocaleScope>
  );
}

function LocalizedProtectAccountStep({
  db,
  config,
  hasReadableData = false,
  onComplete,
  onKeyExists,
}: ProtectAccountStepProps) {
  const { t } = useLingui();
  const queryClient = useQueryClient();
  const [created, setCreated] = useStateReducer(
    (
      _previous: { readonly code: string; readonly syncError: string | null } | null,
      next: { readonly code: string; readonly syncError: string | null } | null,
    ) => next,
    null as { readonly code: string; readonly syncError: string | null } | null,
  );

  const setupMutation = useMutation({
    mutationFn: () => setUpAccountEncryption(db, config),
    onSuccess: (result) => {
      if (result.kind === 'ready') {
        setCreated({ code: result.recoveryCode, syncError: result.syncError ?? null });
      } else if (result.kind === 'key-exists') {
        void queryClient.invalidateQueries({ queryKey: syncQueryKeys.all });
        onKeyExists?.();
      }
    },
  });

  if (created !== null) {
    return (
      <RecoveryCodeGate
        recoveryCode={created.code}
        heading={t({ id: 'account.protect.saveTitle', message: `Save your recovery code` })}
        syncError={created.syncError}
        onContinue={() => {
          setCreated(null);
          void queryClient.invalidateQueries({ queryKey: syncQueryKeys.all });
          onComplete();
        }}
      />
    );
  }

  const errorMessage = setupMutation.data?.kind === 'error' ? setupMutation.data.message : null;

  return (
    <div className="flex flex-col gap-4" data-slot="protect-account-step">
      <header className="flex flex-col gap-1.5">
        <h2 className="type-title text-foreground">
          {t({ id: 'account.protect.title', message: `Protect your account` })}
        </h2>
        <p className="type-body text-muted-foreground">
          {hasReadableData
            ? t({
                id: 'account.protect.migrateBody',
                message: `Nobody else can read your library, history, or settings once you set up your encryption key and save a recovery code. Your existing synced data will be encrypted and moved automatically.`,
              })
            : t({
                id: 'account.protect.body',
                message: `Nobody else can read your library, history, or settings. Create your encryption key and save a recovery code so you can open your data on other devices.`,
              })}
        </p>
      </header>

      {errorMessage !== null ? (
        <Alert variant="destructive" density="compact" role="alert">
          <CircleAlert aria-hidden="true" />
          <AlertDescription>{errorMessage}</AlertDescription>
        </Alert>
      ) : null}

      <div className="flex">
        <Button
          type="button"
          size="lg"
          disabled={setupMutation.isPending}
          onClick={() => setupMutation.mutate()}
        >
          {setupMutation.isPending ? (
            <LoaderCircle aria-hidden="true" className="animate-spin motion-reduce:animate-none" />
          ) : (
            <Shield aria-hidden="true" />
          )}
          {setupMutation.isPending
            ? t({ id: 'account.protect.creating', message: `Creating encryption key…` })
            : t({ id: 'account.protect.action', message: `Create recovery code` })}
        </Button>
      </div>
    </div>
  );
}
