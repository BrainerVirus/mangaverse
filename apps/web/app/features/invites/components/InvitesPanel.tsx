import { useRef, type FormEvent } from 'react';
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
  Input,
  Label,
  PageHeader,
  Skeleton,
  StateFrame,
  useStateReducer,
} from '@app/design-system';
import {
  inviteErrorMessage,
  inviteSentMessage,
  normalizeEmail,
  resendMessage,
  STATUS_LABEL,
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

function failureText(code: InviteAdminErrorCode | 'unavailable'): string {
  return code === 'unavailable'
    ? 'Your session ended. Sign in again, then reload this page.'
    : inviteErrorMessage(code);
}

const REVOKED_NOTICE: Record<RevokeAction, (email: string) => string> = {
  disable: (email) => `Disabled ${email}. Their synced library is kept.`,
  remove: (email) => `Removed ${email} and deleted their synced data.`,
};

/**
 * The owner's Advanced > Invites page. Every visitor who is not the owner (signed out,
 * another account, a server without the endpoint) sees the same "not available" note and
 * no controls; the list endpoint answers them all with the same 404.
 */
export function InvitesPanel({ transport }: InvitesPanelProps) {
  const queryClient = useQueryClient();
  const queryKey = useInviteListKey();
  const list = useInviteList(transport);
  const [state, dispatch] = useStateReducer(panelReducer, INITIAL_STATE);
  // A second click in the same frame, before `busy` renders, must not send twice.
  const inFlight = useRef(false);

  const result = list.data;
  const header = (
    <PageHeader title="Invites" description="Invite people by email and manage their access." />
  );

  if (transport === null || result === undefined) {
    return (
      <section aria-label="Invites" aria-busy="true" className="flex flex-col gap-6">
        {header}
        <InvitesSkeleton />
      </section>
    );
  }

  if (!result.ok && result.code === 'unavailable') {
    return (
      <section aria-label="Invites" className="flex flex-col gap-6">
        {header}
        <EmptyNote>This page isn’t available.</EmptyNote>
      </section>
    );
  }

  if (!result.ok) {
    return (
      <section aria-label="Invites" className="flex flex-col gap-6">
        {header}
        <StateFrame padding="compact">
          <div className="flex flex-col items-center gap-3">
            <p className="text-sm text-muted-foreground" role="alert">
              Couldn’t load the invite list. {failureText(result.code)}
            </p>
            <Button
              variant="outline"
              disabled={list.isFetching}
              onClick={() => {
                void list.refetch();
              }}
            >
              {list.isFetching ? 'Retrying…' : 'Retry'}
            </Button>
          </div>
        </StateFrame>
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
        notice: { tone: 'error', text: inviteErrorMessage('invalid_email') },
      });
      return;
    }
    if (selfEmail !== null && email === selfEmail.toLowerCase()) {
      dispatch({
        type: 'finish',
        notice: { tone: 'error', text: 'That’s your own account. It doesn’t need an invite.' },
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
              ? `${email} is disabled. Enable it before sending a code.`
              : `${email} is already invited. Use Resend on its row to send a new code.`,
        },
      });
      return;
    }
    if (!begin({ kind: 'invite' })) return;
    void admin.invite(email).then((outcome) => {
      inFlight.current = false;
      if (!outcome.ok) {
        dispatch({ type: 'finish', notice: { tone: 'error', text: failureText(outcome.code) } });
        return;
      }
      update((current) => withInvited(current, outcome.value.userId, email));
      form.reset();
      dispatch({
        type: 'finish',
        notice: { tone: 'success', text: inviteSentMessage(email, outcome.value.codeRequest) },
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
              text: resendMessage(row.email, outcome.value.codeRequest),
            }
          : { tone: 'error', text: failureText(outcome.code) },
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
          ? { tone: 'success', text: `Enabled ${row.email}. They can sign in and sync again.` }
          : { tone: 'error', text: failureText(outcome.code) },
      });
    });
  }

  function confirmRevoke(dialog: DialogState) {
    if (!begin({ kind: 'row', userId: dialog.userId, action: dialog.action })) return;
    const done = (outcome: InviteAdminResult<unknown>, apply: () => void) => {
      inFlight.current = false;
      if (!outcome.ok) {
        dispatch({ type: 'dialog-failed', error: failureText(outcome.code) });
        return;
      }
      apply();
      dispatch({ type: 'close-dialog' });
      dispatch({
        type: 'finish',
        notice: { tone: 'success', text: REVOKED_NOTICE[dialog.action](dialog.email) },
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
    <section aria-label="Invites" className="flex flex-col gap-6">
      {header}
      <Card>
        <CardHeader>
          <CardTitle level={2} size="heading">
            Invite someone
          </CardTitle>
          <CardDescription>
            They get an email with a sign-in code. Accounts exist only by invitation.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <form className="flex flex-col gap-2" noValidate onSubmit={submitInvite}>
            <Label htmlFor="invite-email">Email address</Label>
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
                {busy?.kind === 'invite' ? 'Sending invite…' : 'Send invite'}
              </Button>
            </div>
          </form>
          <output
            aria-live="polite"
            className={
              state.notice?.tone === 'error'
                ? 'block min-h-5 text-sm text-destructive'
                : 'block min-h-5 text-sm text-muted-foreground'
            }
          >
            {state.notice?.text ?? ''}
          </output>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle level={2} size="heading">
            Invited accounts
          </CardTitle>
        </CardHeader>
        <CardContent>
          {invitees.length === 0 ? (
            <p className="text-sm text-muted-foreground">No one has been invited yet.</p>
          ) : (
            <DividedList aria-label="Invited accounts">
              {invitees.map((row) => (
                <InviteeRow
                  key={row.userId}
                  row={row}
                  isSelf={row.userId === selfId}
                  busy={busy}
                  onResend={() => resend(row)}
                  onEnable={() => enable(row)}
                  onDisable={() => openDialog('disable', row)}
                  onRemove={() => openDialog('remove', row)}
                />
              ))}
            </DividedList>
          )}
        </CardContent>
      </Card>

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

interface InviteeRowProps {
  readonly row: Invitee;
  readonly isSelf: boolean;
  readonly busy: Busy;
  onResend: () => void;
  onEnable: () => void;
  onDisable: () => void;
  onRemove: () => void;
}

function InviteeRow({
  row,
  isSelf,
  busy,
  onResend,
  onEnable,
  onDisable,
  onRemove,
}: InviteeRowProps) {
  const working = busy?.kind === 'row' && busy.userId === row.userId ? busy.action : null;
  const disabled = busy !== null;
  return (
    <DividedRow aria-label={row.email}>
      <div className="flex min-w-0 flex-col gap-1">
        <span className="text-sm font-medium break-all">{row.email}</span>
        <div className="flex flex-wrap gap-2">
          <Badge size="meta" variant={row.status === 'disabled' ? 'destructive' : 'outline'}>
            {STATUS_LABEL[row.status]}
          </Badge>
          {isSelf ? (
            <Badge size="meta" variant="secondary">
              You
            </Badge>
          ) : null}
        </div>
      </div>
      {isSelf ? null : (
        <div className="flex flex-wrap gap-2">
          {row.status === 'disabled' ? (
            <Button size="sm" variant="outline" disabled={disabled} onClick={onEnable}>
              {working === 'enable' ? 'Enabling…' : 'Enable'}
            </Button>
          ) : (
            <>
              <Button size="sm" variant="outline" disabled={disabled} onClick={onResend}>
                {working === 'resend' ? 'Sending…' : 'Resend code'}
              </Button>
              <Button size="sm" variant="outline" disabled={disabled} onClick={onDisable}>
                Disable
              </Button>
            </>
          )}
          <Button size="sm" variant="ghost" disabled={disabled} onClick={onRemove}>
            Remove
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
