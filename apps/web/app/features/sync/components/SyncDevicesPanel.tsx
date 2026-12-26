import type { FormEvent } from 'react';
import { useLingui } from '@lingui/react/macro';
import { LocaleScope } from '@/i18n/LocaleScope';
import { Button, DividedList, DividedRow, Input, Label, useStateReducer } from '@app/design-system';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { LocalDataHandle } from '@/data/local-data-handle';
import {
  readSyncSessions,
  renameCurrentSyncSession,
  revokeSyncSession,
  type SessionInfo,
} from '../actions.js';
import type { SyncConfig } from '../config.js';
import { formatLastSeenDay } from '../format.js';
import { syncQueryKeys } from '../query-keys.js';

export interface SyncDevicesPanelProps {
  readonly db: LocalDataHandle;
  readonly config: SyncConfig;
}

/** Product names, the same in every language. Anything else is not shown. */
const PLATFORM_NAMES: Readonly<Record<string, string>> = {
  ios: 'iOS',
  android: 'Android',
  windows: 'Windows',
  macos: 'macOS',
  linux: 'Linux',
};

function sessionName(session: SessionInfo, unnamed: string, thisDevice: string): string {
  if (session.label !== null && session.label.length > 0) return session.label;
  return session.current ? thisDevice : unnamed;
}

function groupByDevice(sessions: readonly SessionInfo[]): readonly (readonly SessionInfo[])[] {
  const groups = new Map<string, SessionInfo[]>();
  for (const session of sessions) {
    const group = groups.get(session.deviceId);
    if (group === undefined) groups.set(session.deviceId, [session]);
    else group.push(session);
  }
  return [...groups.values()];
}

/**
 * Signed-in sessions of this account (Astra S5). Revoking blocks that session —
 * with its current or a refreshed token — from MangaVerse services. It does
 * not erase downloads on that device or touch the email account.
 */
export function SyncDevicesPanel(props: SyncDevicesPanelProps) {
  return (
    <LocaleScope>
      <LocalizedSyncDevicesPanel {...props} />
    </LocaleScope>
  );
}

function LocalizedSyncDevicesPanel({ db, config }: SyncDevicesPanelProps) {
  const { t } = useLingui();
  // Listing sessions is an explicit settings action, not a mount side effect:
  // this section also renders on the landing, and an automatic query would
  // spend a token refresh (and a server round-trip) on every paint of a
  // signed-in visitor whose token is near expiry. The query lives in the
  // child below, which mounts only after the user asks to see the list.
  const [shown, dispatchShown] = useStateReducer(
    (_previous: boolean, _next: boolean) => true,
    false,
  );

  return (
    <div className="flex flex-col gap-3">
      <h3 className="type-heading text-foreground">
        {t({ id: 'sync.devices.title', message: `Signed-in devices` })}
      </h3>
      <p className="type-body text-muted-foreground">
        {t({
          id: 'sync.devices.hint',
          message: `Revoking a session blocks it from MangaVerse sync and services with its current or a refreshed sign-in. It does not erase downloads on that device, revoke your email, or delete your account. If an email inbox is compromised, disable the account instead.`,
        })}
      </p>
      {!shown ? (
        <div className="flex">
          <Button variant="outline" onClick={() => dispatchShown(true)}>
            {t({ id: 'sync.devices.show', message: `Show signed-in devices` })}
          </Button>
        </div>
      ) : (
        <ShownSyncDevicesPanel db={db} config={config} />
      )}
    </div>
  );
}

function ShownSyncDevicesPanel({ db, config }: SyncDevicesPanelProps) {
  const { t } = useLingui();
  const queryClient = useQueryClient();
  const [confirmRef, dispatchConfirm] = useStateReducer(
    (_previous: string | null, next: string | null) => next,
    null as string | null,
  );

  const sessionsQuery = useQuery({
    queryKey: [...syncQueryKeys.all, 'sessions'] as const,
    queryFn: () => readSyncSessions(db, config),
  });
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: syncQueryKeys.all });
  };
  const revokeMutation = useMutation({
    mutationFn: (sessionRef: string) => revokeSyncSession(db, config, sessionRef),
    onSuccess: (result) => {
      if (result.kind === 'done') dispatchConfirm(null);
      refresh();
    },
    onSettled: refresh,
  });
  const renameMutation = useMutation({
    mutationFn: (label: string) => renameCurrentSyncSession(db, config, label),
    onSettled: refresh,
  });

  const result = sessionsQuery.data;
  const sessions = result?.kind === 'ready' ? result.sessions : [];
  const current = sessions.find((session) => session.current);
  const actionError =
    revokeMutation.data?.kind === 'error'
      ? revokeMutation.data.message
      : renameMutation.data?.kind === 'error'
        ? renameMutation.data.message
        : null;

  const onRename = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const value = new FormData(event.currentTarget).get('sync-device-label');
    if (typeof value === 'string' && value.trim().length > 0) {
      renameMutation.mutate(value);
    }
  };

  return (
    <>
      {sessionsQuery.isLoading ? (
        <p className="type-body text-muted-foreground">
          {t({ id: 'sync.devices.loading', message: `Loading signed-in devices…` })}
        </p>
      ) : result?.kind === 'error' ? (
        <p className="type-body text-muted-foreground" role="alert">
          {result.message}
        </p>
      ) : sessions.length === 0 ? (
        <p className="type-body text-muted-foreground">
          {t({
            id: 'sync.devices.empty',
            message: `No registered sessions yet. This device registers on its next successful sync.`,
          })}
        </p>
      ) : (
        <div className="flex flex-col gap-4">
          {groupByDevice(sessions).map((group) => (
            <DividedList
              key={group[0]?.deviceId}
              aria-label={t({ id: 'sync.devices.group', message: `Sessions on one device` })}
            >
              {group.map((session) => (
                <DividedRow key={session.sessionRef} as="div">
                  <div className="flex min-w-0 flex-col gap-1">
                    <span className="text-foreground">
                      {sessionName(
                        session,
                        t({ id: 'sync.devices.unnamed', message: `Unnamed device` }),
                        t({ id: 'sync.devices.this', message: `This device` }),
                      )}
                      {session.current
                        ? ` · ${t({ id: 'sync.devices.current', message: `this session` })}`
                        : ''}
                    </span>
                    <span className="text-sm text-muted-foreground">
                      {[PLATFORM_NAMES[session.platform], formatLastSeenDay(session.lastSeenAt)]
                        .filter(Boolean)
                        .join(' · ')}{' '}
                      ·{' '}
                      {session.status === 'active'
                        ? t({ id: 'sync.devices.active', message: `Active` })
                        : t({ id: 'sync.devices.revoked', message: `Revoked` })}
                    </span>
                  </div>
                  {session.status === 'active' && !session.current ? (
                    <div className="flex flex-wrap gap-2">
                      {confirmRef === session.sessionRef ? (
                        <>
                          <Button
                            variant="destructive"
                            disabled={revokeMutation.isPending}
                            onClick={() => revokeMutation.mutate(session.sessionRef)}
                          >
                            {t({ id: 'sync.devices.confirm', message: `Confirm revoke` })}
                          </Button>
                          <Button variant="outline" onClick={() => dispatchConfirm(null)}>
                            {t({ id: 'sync.devices.cancel', message: `Cancel` })}
                          </Button>
                        </>
                      ) : (
                        <Button
                          variant="outline"
                          onClick={() => dispatchConfirm(session.sessionRef)}
                        >
                          {t({ id: 'sync.devices.revoke', message: `Revoke` })}
                        </Button>
                      )}
                    </div>
                  ) : null}
                </DividedRow>
              ))}
            </DividedList>
          ))}
        </div>
      )}

      {actionError !== null ? (
        <p className="text-sm text-destructive" role="alert">
          {actionError}
        </p>
      ) : null}

      {current !== undefined ? (
        <form onSubmit={onRename} className="flex flex-wrap items-end gap-2">
          <div className="grid min-w-48 flex-1 gap-2">
            <Label htmlFor="sync-device-label">
              {t({ id: 'sync.devices.rename', message: `Name this device` })}
            </Label>
            <Input
              id="sync-device-label"
              name="sync-device-label"
              maxLength={80}
              defaultValue={current.label ?? ''}
              placeholder={t({
                id: 'sync.devices.placeholder',
                message: `e.g. Living-room laptop`,
              })}
            />
          </div>
          <Button type="submit" variant="outline" disabled={renameMutation.isPending}>
            {t({ id: 'sync.devices.save', message: `Save name` })}
          </Button>
        </form>
      ) : null}
    </>
  );
}
