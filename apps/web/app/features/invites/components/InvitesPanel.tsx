import { useRef, type FormEvent } from 'react';
import type { I18n } from '@lingui/core';
import { msg } from '@lingui/core/macro';
import { useLingui } from '@lingui/react/macro';
import { useQueryClient } from '@tanstack/react-query';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  DividedList,
  DividedRow,
  EmptyNote,
  Fact,
  FactList,
  Input,
  Label,
  PageColumn,
  PageColumns,
  PageHeader,
  SegmentedControl,
  Skeleton,
  StateFrame,
  useStateReducer,
} from '@app/design-system';
import { ErrorState } from '@/components/LocalizedStates';
import {
  inviteErrorMessage,
  inviteSentMessage,
  inviteStatusLabel,
  normalizeEmail,
  resendMessage,
  type Invitee,
  type InviteeList,
  type InviteAdminErrorCode,
} from '../model.js';
import {
  useInviteList,
  useInviteListKey,
  withDisabled,
  withEnabled,
  withInvited,
  withRemoved,
} from '../invitee-list.js';
import type { InviteAdminResult, InviteAdminTransport } from '../transport.js';
import { RevokeDialog, type RevokeAction } from './RevokeDialog.js';
import { LocaleScope } from '@/i18n/LocaleScope';

export interface InvitesPanelProps {
  /** `null` while the local database (which holds the session) is still opening. */
  readonly transport: InviteAdminTransport | null;
}

type Busy =
  | null
  | { readonly kind: 'invite' }
  | { readonly kind: 'row'; readonly userId: string; readonly action: RowAction };

type RowAction = 'resend' | 'enable' | RevokeAction;

interface Notice {
  readonly tone: 'success' | 'error';
  readonly text: string;
}

interface DialogState {
  readonly action: RevokeAction;
  readonly userId: string;
  readonly email: string;
  readonly confirmText: string;
  readonly error: string | null;
}

interface PanelState {
  readonly busy: Busy;
  readonly notice: Notice | null;
  readonly dialog: DialogState | null;
}

type PanelEvent =
  | { readonly type: 'start'; readonly busy: Exclude<Busy, null> }
  | { readonly type: 'finish'; readonly notice: Notice | null }
  | { readonly type: 'open-dialog'; readonly dialog: DialogState }
  | { readonly type: 'confirm-text'; readonly value: string }
  | { readonly type: 'dialog-failed'; readonly error: string }
  | { readonly type: 'close-dialog' };

function panelReducer(state: PanelState, event: PanelEvent): PanelState {
  switch (event.type) {
    case 'start':
      return { ...state, busy: event.busy, notice: null };
    case 'finish':
      return { ...state, busy: null, notice: event.notice };
    case 'open-dialog':
      return { ...state, dialog: event.dialog, notice: null };
    case 'confirm-text':
      return state.dialog === null
        ? state
        : { ...state, dialog: { ...state.dialog, confirmText: event.value } };
    case 'dialog-failed':
      return state.dialog === null
        ? { ...state, busy: null }
        : { ...state, busy: null, dialog: { ...state.dialog, error: event.error } };
    case 'close-dialog':
      return { ...state, dialog: null };
  }
}

const INITIAL_STATE: PanelState = { busy: null, notice: null, dialog: null };

function failureText(code: InviteAdminErrorCode | 'unavailable', i18n: I18n): string {
  return code === 'unavailable'
    ? i18n._(
        msg({
          id: 'invites.sessionEnded',
          message: 'Your session ended. Sign in again, then reload this page.',
        }),
      )
    : inviteErrorMessage(code, i18n);
}

function revokedNotice(action: RevokeAction, email: string, i18n: I18n): string {
  return action === 'disable'
    ? i18n._(
        msg({
          id: 'invites.notice.disabled',
          message: `Disabled ${email}. Their synced library is kept.`,
        }),
      )
    : i18n._(
        msg({
          id: 'invites.notice.removed',
          message: `Removed ${email} and deleted their synced data.`,
        }),
      );
}

/**
 * The owner's Advanced > Invites page. Every visitor who is not the owner (signed out,
 * another account, a server without the endpoint) sees the same "not available" note and
 * no controls; the list endpoint answers them all with the same 404.
 */
export function InvitesPanel(props: InvitesPanelProps) {
  return (
    <LocaleScope>
      <LocalizedInvitesPanel {...props} />
    </LocaleScope>
  );
}

function LocalizedInvitesPanel({ transport }: InvitesPanelProps) {
  const { t, i18n } = useLingui();
  const queryClient = useQueryClient();
  const queryKey = useInviteListKey();
  const list = useInviteList(transport);
  const [state, dispatch] = useStateReducer(panelReducer, INITIAL_STATE);
  // A second click in the same frame, before `busy` renders, must not send twice.
  const inFlight = useRef(false);

  const result = list.data;
  const title = t({ id: 'invites.title', message: 'Invites' });
  const header = (
    <PageHeader
      title={title}
      description={t({
        id: 'invites.description',
        message: 'Invite people by email and manage their access.',
      })}
    />
  );

  if (transport === null || result === undefined) {
    return (
      <section aria-label={title} aria-busy="true" className="flex flex-col gap-6">
        {header}
        <InvitesSkeleton />
      </section>
    );
  }

  if (!result.ok && result.code === 'unavailable') {
    return (
      <section aria-label={title} className="flex flex-col gap-6">
        {header}
        <EmptyNote>
          {t({ id: 'invites.unavailable', message: 'This page isn’t available.' })}
        </EmptyNote>
      </section>
    );
  }

  if (!result.ok) {
    const reason = failureText(result.code, i18n);
    return (
      <section aria-label={title} className="flex flex-col gap-6">
        {header}
        <ErrorState
          title={t({ id: 'invites.loadFailedTitle', message: 'Couldn’t load the invite list' })}
          message={reason}
          onRetry={() => {
            void list.refetch();
          }}
          retryDisabled={list.isFetching}
          labels={{
            retry: list.isFetching
              ? t({ id: 'invites.retrying', message: 'Retrying…' })
              : t({ id: 'state.error.retry', message: 'Retry' }),
          }}
        />
      </section>
    );
  }

  const admin = transport;
  const { invitees, selfId } = result.value;
  const selfEmail = invitees.find((row) => row.userId === selfId)?.email ?? null;
  const busy = state.busy;

  function update(updater: (current: InviteAdminResult<InviteeList> | undefined) => unknown) {
    queryClient.setQueryData(queryKey, updater);
  }

  function begin(next: Exclude<Busy, null>): boolean {
    if (inFlight.current) return false;
    inFlight.current = true;
    dispatch({ type: 'start', busy: next });
    return true;
  }

  function submitInvite(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    // Checked before reading the form: a repeat submit while the first is in flight must
    // neither send again nor replace the pending state with a validation message.
    if (inFlight.current) return;
    const form = event.currentTarget;
    const raw = new FormData(form).get('email');
    const email = normalizeEmail(typeof raw === 'string' ? raw : '');
    if (email === null) {
      dispatch({
        type: 'finish',
        notice: { tone: 'error', text: inviteErrorMessage('invalid_email', i18n) },
      });
      return;
    }
    if (selfEmail !== null && email === selfEmail.toLowerCase()) {
      dispatch({
        type: 'finish',
        notice: {
          tone: 'error',
          text: t({
            id: 'invites.error.ownAccount',
            message: 'That’s your own account. It doesn’t need an invite.',
          }),
        },
      });
      return;
    }
    const existing = invitees.find((row) => row.email.toLowerCase() === email);
    if (existing !== undefined) {
      dispatch({
        type: 'finish',
        notice: {
          tone: 'error',
          text:
            existing.status === 'disabled'
              ? t({
                  id: 'invites.error.disabledExisting',
                  message: `${email} is disabled. Enable it before sending a code.`,
                })
              : t({
                  id: 'invites.error.alreadyInvited',
                  message: `${email} is already invited. Use Resend on its row to send a new code.`,
                }),
        },
      });
      return;
    }
    if (!begin({ kind: 'invite' })) return;
    void admin.invite(email).then((outcome) => {
      inFlight.current = false;
      if (!outcome.ok) {
        dispatch({
          type: 'finish',
          notice: { tone: 'error', text: failureText(outcome.code, i18n) },
        });
        return;
      }
      update((current) => withInvited(current, outcome.value.userId, email));
      form.reset();
      dispatch({
        type: 'finish',
        notice: {
          tone: 'success',
          text: inviteSentMessage(email, outcome.value.codeRequest, i18n),
        },
      });
    });
  }

  function resend(row: Invitee) {
    if (!begin({ kind: 'row', userId: row.userId, action: 'resend' })) return;
    void admin.resend(row.userId).then((outcome) => {
      inFlight.current = false;
      dispatch({
        type: 'finish',
        notice: outcome.ok
          ? {
              tone: outcome.value.codeRequest === 'sent' ? 'success' : 'error',
              text: resendMessage(row.email, outcome.value.codeRequest, i18n),
            }
          : { tone: 'error', text: failureText(outcome.code, i18n) },
      });
    });
  }

  function enable(row: Invitee) {
    if (!begin({ kind: 'row', userId: row.userId, action: 'enable' })) return;
    void admin.enable(row.userId).then((outcome) => {
      inFlight.current = false;
      if (outcome.ok)
        update((current) => withEnabled(current, row.userId, outcome.value.gatewayListed));
      dispatch({
        type: 'finish',
        notice: outcome.ok
          ? {
              tone: 'success',
              text: t({
                id: 'invites.notice.enabled',
                message: `Enabled ${row.email}. They can sign in and sync again.`,
              }),
            }
          : { tone: 'error', text: failureText(outcome.code, i18n) },
      });
    });
  }

  function confirmRevoke(dialog: DialogState) {
    if (!begin({ kind: 'row', userId: dialog.userId, action: dialog.action })) return;
    const done = (outcome: InviteAdminResult<unknown>, apply: () => void) => {
      inFlight.current = false;
      if (!outcome.ok) {
        dispatch({ type: 'dialog-failed', error: failureText(outcome.code, i18n) });
        return;
      }
      apply();
      dispatch({ type: 'close-dialog' });
      dispatch({
        type: 'finish',
        notice: { tone: 'success', text: revokedNotice(dialog.action, dialog.email, i18n) },
      });
    };
    if (dialog.action === 'disable') {
      void admin.disable(dialog.userId, dialog.confirmText.trim()).then((outcome) => {
        done(outcome, () => {
          if (outcome.ok) update((current) => withDisabled(current, dialog.userId, outcome.value));
        });
      });
    } else {
      void admin.remove(dialog.userId, dialog.confirmText.trim()).then((outcome) => {
        done(outcome, () => update((current) => withRemoved(current, dialog.userId)));
      });
    }
  }

  const openDialog = (action: RevokeAction, row: Invitee) =>
    dispatch({
      type: 'open-dialog',
      dialog: { action, userId: row.userId, email: row.email, confirmText: '', error: null },
    });

  const anyBusy = busy !== null;

  return (
    <section aria-label={title} className="flex flex-col gap-6">
      {header}
      <PageColumns>
        <PageColumn>
          <InviteCreateCard
            busy={busy}
            anyBusy={anyBusy}
            notice={state.notice}
            onSubmit={submitInvite}
          />
        </PageColumn>
        <PageColumn>
          <InvitedAccountsCard
            invitees={invitees}
            selfId={selfId}
            i18n={i18n}
            busy={busy}
            onResend={resend}
            onEnable={enable}
            onDisable={(row) => openDialog('disable', row)}
            onRemove={(row) => openDialog('remove', row)}
          />
        </PageColumn>
      </PageColumns>
      {state.dialog !== null ? (
        <RevokeDialog
          action={state.dialog.action}
          email={state.dialog.email}
          confirmText={state.dialog.confirmText}
          error={state.dialog.error}
          isWorking={busy?.kind === 'row' && busy.userId === state.dialog.userId}
          onConfirmTextChange={(value) => dispatch({ type: 'confirm-text', value })}
          onCancel={() => dispatch({ type: 'close-dialog' })}
          onConfirm={() => {
            if (state.dialog !== null) confirmRevoke(state.dialog);
          }}
        />
      ) : null}
    </section>
  );
}

function InviteCreateCard({
  busy,
  anyBusy,
  notice,
  onSubmit,
}: {
  readonly busy: Busy;
  readonly anyBusy: boolean;
  readonly notice: Notice | null;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
}) {
  const { t } = useLingui();
  return (
    <Card>
      <CardHeader>
        <CardTitle level={2} size="heading">
          {t({ id: 'invites.inviteSomeone', message: 'Invite someone' })}
        </CardTitle>
        <CardDescription>
          {t({
            id: 'invites.inviteSomeone.description',
            message: 'They get an email with a sign-in code. Accounts exist only by invitation.',
          })}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <form className="flex flex-col gap-2" noValidate onSubmit={onSubmit}>
          <Label htmlFor="invite-email">
            {t({ id: 'invites.email', message: 'Email address' })}
          </Label>
          <div className="flex flex-wrap gap-2">
            <Input
              id="invite-email"
              name="email"
              type="email"
              inputMode="email"
              autoComplete="off"
              spellCheck={false}
              placeholder="reader@example.com"
              disabled={busy?.kind === 'invite'}
              className="min-w-0 flex-1 basis-56"
            />
            <Button type="submit" disabled={anyBusy}>
              {busy?.kind === 'invite'
                ? t({ id: 'invites.sendingInvite', message: 'Sending invite…' })
                : t({ id: 'invites.sendInvite', message: 'Send invite' })}
            </Button>
          </div>
        </form>
        <output
          aria-live="polite"
          className={
            notice?.tone === 'error'
              ? 'block min-h-5 text-sm text-destructive'
              : 'block min-h-5 text-sm text-muted-foreground'
          }
        >
          {notice?.text ?? ''}
        </output>
      </CardContent>
    </Card>
  );
}

type InviteeFilter = 'all' | 'active' | 'invited' | 'disabled';

function matchesInviteeFilter(row: Invitee, filter: InviteeFilter, query: string): boolean {
  if (filter === 'active' && row.status !== 'active') return false;
  if (filter === 'invited' && row.status !== 'invited') return false;
  if (filter === 'disabled' && row.status !== 'disabled') return false;
  const trimmed = query.trim().toLowerCase();
  return trimmed === '' || row.email.toLowerCase().includes(trimmed);
}

function InvitedAccountsCard({
  invitees,
  selfId,
  i18n,
  busy,
  onResend,
  onEnable,
  onDisable,
  onRemove,
}: {
  readonly invitees: readonly Invitee[];
  readonly selfId: string | null;
  readonly i18n: I18n;
  readonly busy: Busy;
  onResend: (row: Invitee) => void;
  onEnable: (row: Invitee) => void;
  onDisable: (row: Invitee) => void;
  onRemove: (row: Invitee) => void;
}) {
  const { t } = useLingui();
  const [filter, setFilter] = useStateReducer<InviteeFilter, InviteeFilter>(
    (_, next) => next,
    'all',
  );
  const [search, setSearch] = useStateReducer<string, string>((_, next) => next, '');
  const activeCount = invitees.filter((row) => row.status === 'active').length;
  const invitedCount = invitees.filter((row) => row.status === 'invited').length;
  const disabledCount = invitees.filter((row) => row.status === 'disabled').length;
  const otherCount = invitees.length - activeCount - invitedCount - disabledCount;
  const filtered = invitees.filter((row) => matchesInviteeFilter(row, filter, search));

  return (
    <Card>
      <CardHeader>
        <CardTitle level={2} size="heading">
          {t({ id: 'invites.invitedAccounts', message: 'Invited accounts' })}
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {invitees.length > 0 ? (
          <div className="flex flex-col gap-3">
            <FactList>
              <Fact term={t({ id: 'profile.admin.totalUsers', message: 'Total users' })}>
                {invitees.length}
              </Fact>
              <Fact term={t({ id: 'profile.admin.activeUsers', message: 'Active' })}>
                {activeCount}
              </Fact>
              <Fact term={t({ id: 'profile.admin.pendingInvites', message: 'Pending invites' })}>
                {invitedCount}
              </Fact>
              <Fact term={t({ id: 'profile.admin.disabledUsers', message: 'Disabled' })}>
                {disabledCount}
              </Fact>
              {otherCount > 0 ? (
                <Fact term={t({ id: 'invites.summary.other', message: 'Other' })}>
                  {otherCount}
                </Fact>
              ) : null}
            </FactList>
            <div className="flex flex-col gap-2">
              <SegmentedControl<InviteeFilter>
                label={t({ id: 'invites.filter.label', message: 'Filter users by status' })}
                value={filter}
                onChange={setFilter}
                size="sm"
                scroll
                options={[
                  { value: 'all', label: t({ id: 'invites.filter.all', message: 'All' }) },
                  {
                    value: 'active',
                    label: t({ id: 'profile.admin.activeUsers', message: 'Active' }),
                    ...(activeCount > 0 ? { count: activeCount } : {}),
                  },
                  {
                    value: 'invited',
                    label: t({ id: 'invites.filter.invited', message: 'Invited' }),
                    ...(invitedCount > 0 ? { count: invitedCount } : {}),
                  },
                  {
                    value: 'disabled',
                    label: t({ id: 'profile.admin.disabledUsers', message: 'Disabled' }),
                    ...(disabledCount > 0 ? { count: disabledCount } : {}),
                  },
                ]}
              />
              {invitees.length > 3 || search.trim() !== '' ? (
                <Input
                  type="search"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  aria-label={t({ id: 'invites.search.label', message: 'Filter users by email' })}
                  placeholder={t({ id: 'invites.search.placeholder', message: 'Filter by email…' })}
                />
              ) : null}
            </div>
          </div>
        ) : null}
        {invitees.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {t({ id: 'invites.empty', message: 'No one has been invited yet.' })}
          </p>
        ) : filtered.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {t({ id: 'invites.filter.empty', message: 'No users match this filter.' })}
          </p>
        ) : (
          <DividedList
            aria-label={t({ id: 'invites.invitedAccounts', message: 'Invited accounts' })}
          >
            {filtered.map((row) => (
              <InviteeRow
                key={row.userId}
                row={row}
                isSelf={row.userId === selfId}
                i18n={i18n}
                busy={busy}
                onResend={() => onResend(row)}
                onEnable={() => onEnable(row)}
                onDisable={() => onDisable(row)}
                onRemove={() => onRemove(row)}
              />
            ))}
          </DividedList>
        )}
      </CardContent>
    </Card>
  );
}

interface InviteeRowProps {
  readonly row: Invitee;
  readonly isSelf: boolean;
  readonly busy: Busy;
  readonly i18n: I18n;
  onResend: () => void;
  onEnable: () => void;
  onDisable: () => void;
  onRemove: () => void;
}

function InviteeRow({
  row,
  isSelf,
  busy,
  i18n,
  onResend,
  onEnable,
  onDisable,
  onRemove,
}: InviteeRowProps) {
  const { t } = useLingui();
  const working = busy?.kind === 'row' && busy.userId === row.userId ? busy.action : null;
  const disabled = busy !== null;
  return (
    <DividedRow aria-label={row.email}>
      <div className="flex min-w-0 flex-col gap-1">
        <span className="text-sm font-medium break-all">{row.email}</span>
        <div className="flex flex-wrap gap-2">
          <Badge size="meta" variant={row.status === 'disabled' ? 'destructive' : 'outline'}>
            {inviteStatusLabel(row.status, i18n)}
          </Badge>
          {isSelf ? (
            <Badge size="meta" variant="secondary">
              {t({ id: 'invites.you', message: 'You' })}
            </Badge>
          ) : null}
        </div>
      </div>
      {isSelf ? null : (
        <div className="flex flex-wrap gap-2">
          {row.status === 'disabled' ? (
            <Button size="sm" variant="outline" disabled={disabled} onClick={onEnable}>
              {working === 'enable'
                ? t({ id: 'invites.enabling', message: 'Enabling…' })
                : t({ id: 'invites.enable', message: 'Enable' })}
            </Button>
          ) : (
            <>
              <Button size="sm" variant="outline" disabled={disabled} onClick={onResend}>
                {working === 'resend'
                  ? t({ id: 'signin.sending', message: 'Sending…' })
                  : t({ id: 'signin.resend', message: 'Resend code' })}
              </Button>
              <Button size="sm" variant="outline" disabled={disabled} onClick={onDisable}>
                {t({ id: 'invites.disable', message: 'Disable' })}
              </Button>
            </>
          )}
          <Button size="sm" variant="ghost" disabled={disabled} onClick={onRemove}>
            {t({ id: 'invites.remove', message: 'Remove' })}
          </Button>
        </div>
      )}
    </DividedRow>
  );
}

function InvitesSkeleton() {
  return (
    <StateFrame padding="none" align="stretch" data-testid="invites-loading">
      <div className="flex flex-col gap-6">
        <Skeleton className="h-40 w-full" />
        <Skeleton className="h-48 w-full" />
      </div>
    </StateFrame>
  );
}
