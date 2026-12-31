import { RotateCcw, ShieldAlert } from '@app/design-system/icons';
import { useLingui } from '@lingui/react/macro';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Alert, AlertDescription, AlertTitle, Button } from '@app/design-system';
import type { LocalDataHandle } from '@/data/local-data-handle';
import { formatters } from '@/i18n/formatters';
import { LocaleScope } from '@/i18n/LocaleScope';
import type { SyncConfig } from '../../sync/config.js';
import { syncQueryKeys } from '../../sync/query-keys.js';
import { cancelAccountStartOver, type SyncWaitingCopy } from '../actions.js';

export interface CancelStartOverBannerProps {
  readonly db: LocalDataHandle;
  readonly config: SyncConfig;
  readonly waitingCopy: SyncWaitingCopy;
  readonly onRestored?: (() => void) | undefined;
}

/**
 * Shown on an open device that still holds the key to a waiting encrypted copy set aside by
 * `start_over` on another device within the 7-day grace window (#764 E4).
 */
export function CancelStartOverBanner(props: CancelStartOverBannerProps) {
  return (
    <LocaleScope>
      <LocalizedCancelStartOverBanner {...props} />
    </LocaleScope>
  );
}

function LocalizedCancelStartOverBanner({
  db,
  config,
  waitingCopy,
  onRestored,
}: CancelStartOverBannerProps) {
  const { t } = useLingui();
  const queryClient = useQueryClient();

  const cancelMutation = useMutation({
    mutationFn: () => cancelAccountStartOver(db, config),
    onSuccess: (result) => {
      if (result.kind === 'restored') {
        void queryClient.invalidateQueries({ queryKey: syncQueryKeys.all });
        onRestored?.();
      }
    },
  });

  const deleteDay = formatters().day.format(new Date(waitingCopy.deleteAfter));
  const errorMessage =
    cancelMutation.data?.kind === 'error'
      ? cancelMutation.data.message
      : cancelMutation.data?.kind === 'refused'
        ? t({
            id: 'account.cancelStartOver.refused',
            message: `That waiting copy could no longer be restored.`,
          })
        : null;

  return (
    <Alert>
      <ShieldAlert aria-hidden="true" />
      <AlertTitle>
        {t({
          id: 'account.cancelStartOver.title',
          message: `Another device started your account over`,
        })}
      </AlertTitle>
      <AlertDescription className="flex flex-col gap-3">
        <p>
          {t({
            id: 'account.cancelStartOver.body',
            message: `This device still holds the key for your previous encrypted copy. You can cancel starting over and restore it until ${deleteDay}.`,
          })}
        </p>
        {errorMessage !== null ? (
          <p className="text-sm text-destructive" role="alert">
            {errorMessage}
          </p>
        ) : null}
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            disabled={cancelMutation.isPending}
            onClick={() => cancelMutation.mutate()}
          >
            <RotateCcw aria-hidden="true" />
            {cancelMutation.isPending
              ? t({ id: 'account.cancelStartOver.restoring', message: `Restoring…` })
              : t({ id: 'account.cancelStartOver.action', message: `Restore previous data` })}
          </Button>
        </div>
      </AlertDescription>
    </Alert>
  );
}
