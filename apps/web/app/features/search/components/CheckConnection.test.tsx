/**
 * @vitest-environment jsdom
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { ok } from '@app/shared';

const { probe, setResolver } = vi.hoisted(() => ({
  probe: vi.fn<(input: { target: string }) => Promise<unknown>>(),
  setResolver: vi.fn<() => void>(),
}));

vi.mock('@/features/diagnostics/create-app-platform-adapter.js', () => ({
  createAppPlatformAdapter: () => ({
    networkProbe: { probe },
    dns: { setResolver },
  }),
}));

import { CheckConnection } from './CheckConnection.js';

function renderCheck(dnsAvailable = false, onOpenDns = vi.fn<() => void>()) {
  render(
    <CheckConnection
      providerId="mangadex"
      providerName="MangaDex"
      dnsAvailable={dnsAvailable}
      onOpenDns={onOpenDns}
    />,
  );
  return onOpenDns;
}

function queued() {
  let resolveNeutral!: (value: unknown) => void;
  let resolveProvider!: (value: unknown) => void;
  probe
    .mockImplementationOnce(() => new Promise((resolve) => (resolveNeutral = resolve)))
    .mockImplementationOnce(() => new Promise((resolve) => (resolveProvider = resolve)));

  const settle = async (neutral: unknown, provider: unknown) => {
    await act(async () => {
      resolveNeutral(ok(neutral));
      resolveProvider(ok(provider));
    });
  };
  return { settle };
}

describe('CheckConnection', () => {
  beforeEach(() => {
    probe.mockReset();
    setResolver.mockReset();
  });

  it('Given a click, Then the button is disabled and says Checking while both probes run', async () => {
    const { settle } = queued();
    renderCheck();

    fireEvent.click(screen.getByRole('button', { name: 'Check connection' }));

    const button = screen.getByRole('button', { name: 'Checking…' });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute('aria-busy', 'true');
    expect(probe).toHaveBeenCalledWith({ target: 'neutral' });
    expect(probe).toHaveBeenCalledWith({ target: 'mangadex' });
    await settle({ outcome: 'reachable' }, { outcome: 'reachable' });
  });

  it('Given only the provider fails on desktop, Then it shows the hedged copy, a DNS link, VPN and a browser test', async () => {
    const { settle } = queued();
    const onOpenDns = renderCheck(true);

    fireEvent.click(screen.getByRole('button', { name: 'Check connection' }));
    await settle({ outcome: 'reachable' }, { outcome: 'unreachable', cause: 'dns' });

    const status = await screen.findByRole('status');
    expect(status).toHaveTextContent(
      "Only MangaDex can't be reached. Your ISP or DNS may be blocking it.",
    );
    expect(screen.getByText(/try a vpn/i)).toBeInTheDocument();
    expect(screen.getByText('Open MangaDex in your browser as a test.')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Change DNS resolver' }));
    expect(onOpenDns).toHaveBeenCalledTimes(1);
    // The suggestion opens the setting; it never switches DNS on its own.
    expect(setResolver).not.toHaveBeenCalled();
  });

  it('Given web, Then the DNS link is absent but VPN and browser test remain', async () => {
    const { settle } = queued();
    renderCheck(false);

    fireEvent.click(screen.getByRole('button', { name: 'Check connection' }));
    await settle({ outcome: 'reachable' }, { outcome: 'refused', cause: 'rate-limited' });

    expect(await screen.findByRole('status')).toHaveTextContent(
      'The site is refusing requests (blocked or rate-limited).',
    );
    expect(screen.queryByRole('button', { name: 'Change DNS resolver' })).toBeNull();
    expect(screen.getByText(/try a vpn/i)).toBeInTheDocument();
  });

  it('Given the browser is offline, Then it says so and offers no suggestions', async () => {
    const { settle } = queued();
    renderCheck();

    fireEvent.click(screen.getByRole('button', { name: 'Check connection' }));
    await settle(
      { outcome: 'offline', cause: 'offline' },
      { outcome: 'offline', cause: 'offline' },
    );

    expect(await screen.findByRole('status')).toHaveTextContent(
      "You're offline. Reconnect and try again.",
    );
    expect(screen.queryByText(/try a vpn/i)).toBeNull();
  });

  it('Given the probe call fails, Then it announces a retryable message instead of a wrong report', async () => {
    probe
      .mockResolvedValueOnce({ ok: false, error: { code: 'platform.unexpected', message: 'x' } })
      .mockResolvedValueOnce(ok({ outcome: 'reachable' }));
    renderCheck();

    fireEvent.click(screen.getByRole('button', { name: 'Check connection' }));

    expect(await screen.findByRole('status')).toHaveTextContent(
      'Could not run the check. Try again.',
    );
  });

  it('Given reduced motion, Then the result carries no animation or transition classes', async () => {
    vi.stubGlobal('matchMedia', () => ({
      matches: true,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    const { settle } = queued();
    renderCheck();

    fireEvent.click(screen.getByRole('button', { name: 'Check connection' }));
    await settle({ outcome: 'reachable' }, { outcome: 'reachable' });

    const result = await screen.findByTestId('check-connection-result');
    expect(result.className).not.toMatch(/animate|transition/);
    vi.unstubAllGlobals();
  });
});
