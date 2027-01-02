/**
 * @vitest-environment jsdom
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { InvitesPanel } from './InvitesPanel.js';
import type { Invitee, InviteeList } from '../model.js';
import type { InviteAdminResult, InviteAdminTransport } from '../transport.js';

afterEach(() => {
  cleanup();
});

const OWNER: Invitee = {
  userId: 'owner-id',
  email: 'owner@example.test',
  status: 'active',
  hasSyncMarker: true,
  gatewayDisabled: false,
  lastSignInAt: '2026-12-01T00:00:00Z',
  disabledAt: null,
};

const READER: Invitee = {
  userId: 'reader-id',
  email: 'reader@example.test',
  status: 'active',
  hasSyncMarker: true,
  gatewayDisabled: false,
  lastSignInAt: '2026-12-02T00:00:00Z',
  disabledAt: null,
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function listOf(...invitees: Invitee[]): InviteAdminResult<InviteeList> {
  return { ok: true, value: { invitees, selfId: OWNER.userId } };
}

function fakeTransport(overrides: Partial<InviteAdminTransport> = {}) {
  return {
    list: vi.fn<InviteAdminTransport['list']>(async () => listOf(OWNER, READER)),
    invite: vi.fn<InviteAdminTransport['invite']>(async () => ({
      ok: true as const,
      value: { userId: 'new-id', created: true, codeRequest: 'sent' as const },
    })),
    resend: vi.fn<InviteAdminTransport['resend']>(async () => ({
      ok: true as const,
      value: { codeRequest: 'sent' as const },
    })),
    disable: vi.fn<InviteAdminTransport['disable']>(async () => ({
      ok: true as const,
      value: { disabledAt: '2026-12-10T00:00:00Z', gatewayListed: true },
    })),
    enable: vi.fn<InviteAdminTransport['enable']>(async () => ({
      ok: true as const,
      value: { gatewayListed: false },
    })),
    remove: vi.fn<InviteAdminTransport['remove']>(async () => ({
      ok: true as const,
      value: { removed: true as const },
    })),
    ...overrides,
  } satisfies InviteAdminTransport;
}

function renderPanel(transport: InviteAdminTransport | null) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(
    <QueryClientProvider client={client}>
      <InvitesPanel transport={transport} />
    </QueryClientProvider>,
  );
  return { ...view, client };
}

function row(email: string) {
  return screen.getByRole('listitem', { name: email });
}

describe('InvitesPanel', () => {
  it('shows a loading frame, then the invitees from one list call, with no empty-state flash', async () => {
    const pending = deferred<InviteAdminResult<InviteeList>>();
    const transport = fakeTransport({
      list: vi.fn<InviteAdminTransport['list']>(() => pending.promise),
    });
    renderPanel(transport);

    expect(screen.getByTestId('invites-loading')).toBeInTheDocument();
    expect(screen.queryByText(/No one has been invited yet/)).not.toBeInTheDocument();
    expect(screen.queryByText(/isn’t available/)).not.toBeInTheDocument();

    await act(async () => pending.resolve(listOf(OWNER, READER)));

    const reader = await screen.findByRole('listitem', { name: READER.email });
    expect(screen.queryByTestId('invites-loading')).not.toBeInTheDocument();
    expect(within(reader).getByText('Active')).toBeVisible();
    expect(within(row(OWNER.email)).getByText('You')).toBeVisible();
    // The owner's own row offers no destructive control.
    expect(within(row(OWNER.email)).queryByRole('button')).not.toBeInTheDocument();
    expect(transport.list).toHaveBeenCalledTimes(1);
  });

  it('waits while the database opens instead of reporting not available', () => {
    renderPanel(null);
    expect(screen.getByTestId('invites-loading')).toBeInTheDocument();
    expect(screen.queryByText(/isn’t available/)).not.toBeInTheDocument();
  });

  it('shows the empty state only after an empty list arrives', async () => {
    renderPanel(fakeTransport({ list: vi.fn<InviteAdminTransport['list']>(async () => listOf()) }));
    expect(await screen.findByText('No one has been invited yet.')).toBeVisible();
  });

  it('offers Retry when the list fails and loads on retry', async () => {
    const list = vi
      .fn<InviteAdminTransport['list']>()
      .mockResolvedValueOnce({ ok: false, code: 'upstream' })
      .mockResolvedValueOnce(listOf(OWNER, READER));
    renderPanel(fakeTransport({ list }));

    expect(await screen.findByText(/Couldn’t load the invite list/)).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));

    expect(await screen.findByRole('listitem', { name: READER.email })).toBeVisible();
    expect(list).toHaveBeenCalledTimes(2);
  });

  it('renders no admin data or controls for a non-owner or signed-out visitor', async () => {
    renderPanel(
      fakeTransport({
        list: vi.fn<InviteAdminTransport['list']>(
          async () => ({ ok: false, code: 'unavailable' }) as const,
        ),
      }),
    );

    expect(await screen.findByText('This page isn’t available.')).toBeVisible();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(screen.queryByRole('list')).not.toBeInTheDocument();
  });

  it('invites once even when submitted twice, then shows plain feedback and the new row', async () => {
    const pending = deferred<Awaited<ReturnType<InviteAdminTransport['invite']>>>();
    const transport = fakeTransport({
      invite: vi.fn<InviteAdminTransport['invite']>(() => pending.promise),
    });
    renderPanel(transport);
    await screen.findByRole('listitem', { name: READER.email });

    fireEvent.change(screen.getByLabelText('Email address'), {
      target: { value: '  New@Example.test ' },
    });
    const submit = screen.getByRole('button', { name: 'Send invite' });
    fireEvent.click(submit);
    fireEvent.click(submit);
    fireEvent.submit(submit.closest('form')!);

    expect(transport.invite).toHaveBeenCalledTimes(1);
    expect(transport.invite).toHaveBeenCalledWith('new@example.test');
    expect(screen.getByRole('button', { name: 'Sending invite…' })).toBeDisabled();

    await act(async () =>
      pending.resolve({
        ok: true,
        value: { userId: 'new-id', created: true, codeRequest: 'sent' },
      }),
    );

    expect(screen.getByRole('status')).toHaveTextContent(
      'Invited new@example.test. A sign-in code is on its way.',
    );
    expect(within(row('new@example.test')).getByText('Invited')).toBeVisible();
    expect(screen.getByLabelText('Email address')).toHaveValue('');
    expect(transport.list).toHaveBeenCalledTimes(1);
  });

  it('refuses an invalid, own or existing address with a plain error and no request', async () => {
    const transport = fakeTransport();
    renderPanel(transport);
    await screen.findByRole('listitem', { name: READER.email });
    const input = screen.getByLabelText('Email address');
    const submit = screen.getByRole('button', { name: 'Send invite' });

    fireEvent.change(input, { target: { value: 'not-an-email' } });
    fireEvent.click(submit);
    expect(screen.getByRole('status')).toHaveTextContent('Enter a valid email address');

    fireEvent.change(input, { target: { value: 'OWNER@example.test' } });
    fireEvent.click(submit);
    expect(screen.getByRole('status')).toHaveTextContent('That’s your own account.');

    fireEvent.change(input, { target: { value: READER.email } });
    fireEvent.click(submit);
    expect(screen.getByRole('status')).toHaveTextContent('Use Resend on its row');

    expect(transport.invite).not.toHaveBeenCalled();
  });

  it('shows the server’s refusal plainly', async () => {
    renderPanel(
      fakeTransport({
        invite: vi.fn<InviteAdminTransport['invite']>(
          async () => ({ ok: false, code: 'rate_limited' }) as const,
        ),
      }),
    );
    await screen.findByRole('listitem', { name: READER.email });
    fireEvent.change(screen.getByLabelText('Email address'), {
      target: { value: 'new@example.test' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send invite' }));

    expect(await screen.findByText(/email service is limiting sign-in codes/)).toBeVisible();
  });

  it('resends a code once per click and disables row actions meanwhile', async () => {
    const pending = deferred<Awaited<ReturnType<InviteAdminTransport['resend']>>>();
    const transport = fakeTransport({
      resend: vi.fn<InviteAdminTransport['resend']>(() => pending.promise),
    });
    renderPanel(transport);
    const reader = await screen.findByRole('listitem', { name: READER.email });

    fireEvent.click(within(reader).getByRole('button', { name: 'Resend code' }));
    fireEvent.click(within(reader).getByRole('button', { name: 'Sending…' }));

    expect(transport.resend).toHaveBeenCalledTimes(1);
    expect(transport.resend).toHaveBeenCalledWith(READER.userId);
    expect(within(reader).getByRole('button', { name: 'Disable' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Send invite' })).toBeDisabled();

    await act(async () => pending.resolve({ ok: true, value: { codeRequest: 'sent' } }));
    expect(screen.getByRole('status')).toHaveTextContent(
      'Sent a new sign-in code to reader@example.test.',
    );
  });

  it('disables after the email is typed, locking the dialog meanwhile, and updates the row once', async () => {
    const pending = deferred<Awaited<ReturnType<InviteAdminTransport['disable']>>>();
    const transport = fakeTransport({
      disable: vi.fn<InviteAdminTransport['disable']>(() => pending.promise),
    });
    renderPanel(transport);
    const reader = await screen.findByRole('listitem', { name: READER.email });

    fireEvent.click(within(reader).getByRole('button', { name: 'Disable' }));
    const dialog = screen.getByRole('alertdialog');
    const confirm = within(dialog).getByRole('button', { name: 'Disable account' });
    expect(confirm).toBeDisabled();

    fireEvent.change(within(dialog).getByLabelText(/to confirm/), {
      target: { value: 'Reader@Example.test' },
    });
    expect(confirm).toBeEnabled();
    fireEvent.click(confirm);
    fireEvent.click(confirm);

    expect(transport.disable).toHaveBeenCalledTimes(1);
    expect(transport.disable).toHaveBeenCalledWith(READER.userId, 'Reader@Example.test');
    expect(within(dialog).getByRole('button', { name: 'Disabling…' })).toBeDisabled();
    expect(within(dialog).getByRole('button', { name: 'Cancel' })).toBeDisabled();
    // No optimistic lie: the row still shows its real status while the call runs.
    expect(within(reader).getByText('Active')).toBeVisible();

    await act(async () =>
      pending.resolve({
        ok: true,
        value: { disabledAt: '2026-12-10T00:00:00Z', gatewayListed: true },
      }),
    );

    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    const updated = row(READER.email);
    expect(within(updated).getByText('Disabled')).toBeVisible();
    expect(within(updated).getByRole('button', { name: 'Enable' })).toBeEnabled();
    expect(transport.list).toHaveBeenCalledTimes(1);
  });

  it('keeps the dialog open with the reason and a Retry when disable fails, without changing the row', async () => {
    const disable = vi
      .fn<InviteAdminTransport['disable']>()
      .mockResolvedValueOnce({ ok: false, code: 'upstream' })
      .mockResolvedValueOnce({
        ok: true,
        value: { disabledAt: '2026-12-10T00:00:00Z', gatewayListed: true },
      });
    renderPanel(fakeTransport({ disable }));
    const reader = await screen.findByRole('listitem', { name: READER.email });

    fireEvent.click(within(reader).getByRole('button', { name: 'Disable' }));
    const dialog = screen.getByRole('alertdialog');
    fireEvent.change(within(dialog).getByLabelText(/to confirm/), {
      target: { value: READER.email },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Disable account' }));

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'The server could not finish that',
    );
    expect(within(reader).getByText('Active')).toBeVisible();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Retry' }));
    expect(await within(row(READER.email)).findByText('Disabled')).toBeVisible();
    expect(disable).toHaveBeenCalledTimes(2);
  });

  it('removes the row after confirmation', async () => {
    const transport = fakeTransport();
    renderPanel(transport);
    const reader = await screen.findByRole('listitem', { name: READER.email });

    fireEvent.click(within(reader).getByRole('button', { name: 'Remove' }));
    const dialog = screen.getByRole('alertdialog');
    expect(dialog).toHaveTextContent('permanently deletes');
    fireEvent.change(within(dialog).getByLabelText(/to confirm/), {
      target: { value: READER.email },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove account' }));

    expect(await screen.findByText(/Removed reader@example.test/)).toBeVisible();
    expect(screen.queryByRole('listitem', { name: READER.email })).not.toBeInTheDocument();
    expect(transport.remove).toHaveBeenCalledTimes(1);
    expect(transport.remove).toHaveBeenCalledWith(READER.userId, READER.email);
  });

  it('enables a disabled account without a confirmation', async () => {
    const disabled: Invitee = { ...READER, status: 'disabled', disabledAt: '2026-12-09T00:00:00Z' };
    const transport = fakeTransport({
      list: vi.fn<InviteAdminTransport['list']>(async () => listOf(OWNER, disabled)),
    });
    renderPanel(transport);
    const reader = await screen.findByRole('listitem', { name: READER.email });

    fireEvent.click(within(reader).getByRole('button', { name: 'Enable' }));

    expect(await within(row(READER.email)).findByText('Active')).toBeVisible();
    expect(transport.enable).toHaveBeenCalledTimes(1);
  });
});

describe('InvitesPanel branch coverage', () => {
  it('refuses inviting an existing disabled account and shows resend error outcomes', async () => {
    const disabled: Invitee = { ...READER, status: 'disabled', disabledAt: '2026-12-09T00:00:00Z' };
    const resend = vi
      .fn<InviteAdminTransport['resend']>()
      .mockResolvedValueOnce({ ok: true, value: { codeRequest: 'rate_limited' } })
      .mockResolvedValueOnce({ ok: false, code: 'network' });
    renderPanel(
      fakeTransport({
        list: vi.fn<InviteAdminTransport['list']>(async () => listOf(OWNER, disabled)),
        resend,
      }),
    );
    await screen.findByRole('listitem', { name: READER.email });
    fireEvent.change(screen.getByLabelText('Email address'), {
      target: { value: READER.email },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send invite' }));
    expect(screen.getByRole('status')).toHaveTextContent(
      'is disabled. Enable it before sending a code.',
    );
  });

  it('handles resend rate limit and network failures and enable failures', async () => {
    const resend = vi
      .fn<InviteAdminTransport['resend']>()
      .mockResolvedValueOnce({ ok: true, value: { codeRequest: 'rate_limited' } })
      .mockResolvedValueOnce({ ok: false, code: 'network' });
    renderPanel(fakeTransport({ resend }));
    const reader = await screen.findByRole('listitem', { name: READER.email });
    fireEvent.click(within(reader).getByRole('button', { name: 'Resend code' }));
    expect(await screen.findByText(/limiting sign-in codes/)).toBeVisible();
    fireEvent.click(within(reader).getByRole('button', { name: 'Resend code' }));
    expect(await screen.findByText(/Could not reach the server/)).toBeVisible();

    cleanup();
    const disabled: Invitee = { ...READER, status: 'disabled', disabledAt: '2026-12-09T00:00:00Z' };
    const enable = vi
      .fn<InviteAdminTransport['enable']>()
      .mockResolvedValueOnce({ ok: false, code: 'upstream' });
    renderPanel(
      fakeTransport({
        list: vi.fn<InviteAdminTransport['list']>(async () => listOf(OWNER, disabled)),
        enable,
      }),
    );
    const rows = await screen.findAllByRole('listitem', { name: READER.email });
    const disabledRow = rows.at(-1)!;
    fireEvent.click(within(disabledRow).getByRole('button', { name: 'Enable' }));
    expect(await screen.findByText(/could not finish that/)).toBeVisible();
  });

  it('keeps the remove dialog open with an error when removal fails', async () => {
    const remove = vi
      .fn<InviteAdminTransport['remove']>()
      .mockResolvedValueOnce({ ok: false, code: 'upstream' });
    renderPanel(fakeTransport({ remove }));
    const reader = await screen.findByRole('listitem', { name: READER.email });
    fireEvent.click(within(reader).getByRole('button', { name: 'Remove' }));
    const dialog = screen.getByRole('alertdialog');
    fireEvent.change(within(dialog).getByLabelText(/to confirm/), {
      target: { value: READER.email },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove account' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'The server could not finish that',
    );
    expect(within(reader).getByRole('button', { name: 'Remove' })).toBeEnabled();
  });

  it('shows the enabling progress label while an enable is in flight', async () => {
    const disabled: Invitee = { ...READER, status: 'disabled', disabledAt: '2026-12-09T00:00:00Z' };
    const pending = deferred<Awaited<ReturnType<InviteAdminTransport['enable']>>>();
    renderPanel(
      fakeTransport({
        list: vi.fn<InviteAdminTransport['list']>(async () => listOf(OWNER, disabled)),
        enable: vi.fn<InviteAdminTransport['enable']>(() => pending.promise),
      }),
    );
    const reader = await screen.findByRole('listitem', { name: READER.email });
    fireEvent.click(within(reader).getByRole('button', { name: 'Enable' }));
    expect(within(reader).getByRole('button', { name: 'Enabling…' })).toBeDisabled();
    await act(async () => pending.resolve({ ok: true, value: { gatewayListed: false } }));
  });

  it('filters invitees by status and email, reports other statuses, and shows the empty filter state', async () => {
    const invited: Invitee = {
      ...READER,
      userId: 'invited-id',
      email: 'pending@example.test',
      status: 'invited',
      hasSyncMarker: false,
      lastSignInAt: null,
    };
    const disabled: Invitee = {
      ...READER,
      userId: 'disabled-id',
      email: 'blocked@example.test',
      status: 'disabled',
      disabledAt: '2026-12-09T00:00:00Z',
    };
    const noMarker: Invitee = {
      ...READER,
      userId: 'no-marker-id',
      email: 'legacy@example.test',
      status: 'no_marker',
      hasSyncMarker: false,
    };
    renderPanel(
      fakeTransport({
        list: vi.fn<InviteAdminTransport['list']>(async () =>
          listOf(OWNER, READER, invited, disabled, noMarker),
        ),
      }),
    );

    await screen.findByRole('listitem', { name: READER.email });
    expect(screen.getByText('Other')).toBeVisible();

    fireEvent.click(screen.getByRole('radio', { name: /Invited/ }));
    expect(screen.getByRole('listitem', { name: invited.email })).toBeVisible();
    expect(screen.queryByRole('listitem', { name: READER.email })).toBeNull();

    fireEvent.click(screen.getByRole('radio', { name: /All/ }));
    const search = screen.getByLabelText('Filter users by email');
    fireEvent.change(search, { target: { value: 'blocked@' } });
    expect(screen.getByRole('listitem', { name: disabled.email })).toBeVisible();
    expect(screen.queryByRole('listitem', { name: OWNER.email })).toBeNull();

    fireEvent.change(search, { target: { value: 'nobody@example.test' } });
    expect(screen.getByText('No users match this filter.')).toBeVisible();
  });

  it('disables Retry with a Retrying label while refetching after a list load failure', async () => {
    const retryPending = deferred<InviteAdminResult<InviteeList>>();
    const list = vi
      .fn<InviteAdminTransport['list']>()
      .mockResolvedValueOnce({ ok: false, code: 'upstream' })
      .mockImplementationOnce(() => retryPending.promise);
    renderPanel(fakeTransport({ list }));

    const retry = await screen.findByRole('button', { name: 'Retry' });
    fireEvent.click(retry);

    const retrying = await screen.findByRole('button', { name: 'Retrying…' });
    expect(retrying).toBeDisabled();

    await act(async () => retryPending.resolve(listOf(OWNER, READER)));
    expect(await screen.findByRole('listitem', { name: READER.email })).toBeVisible();
  });
});
