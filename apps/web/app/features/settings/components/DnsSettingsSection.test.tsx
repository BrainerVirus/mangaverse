/**
 * @vitest-environment jsdom
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { PlatformDnsState } from '@app/platform';
import type { DnsSettings } from '@app/shared';
import { DnsSettingsSection } from './DnsSettingsSection.js';
import { DNS_FALLBACK_MESSAGE, DNS_PRIVACY_NOTICE } from '../desktop-dns.js';
import { i18n } from '@/i18n/runtime';

const SAVED: DnsSettings = { dnsResolver: 'system', dnsCustomUrl: '' };

function renderSection(
  props: {
    saved?: DnsSettings;
    state?: PlatformDnsState;
    saving?: boolean;
  } = {},
) {
  const onApply = vi.fn<(settings: DnsSettings) => void>();
  render(
    <DnsSettingsSection
      saved={props.saved ?? SAVED}
      state={props.state}
      saving={props.saving ?? false}
      onApply={onApply}
    />,
  );
  return { onApply };
}

const applyButton = () => screen.getByRole('button', { name: 'Apply DNS resolver' });

async function chooseResolver(user: ReturnType<typeof userEvent.setup>, label: string) {
  await user.click(screen.getByRole('combobox', { name: 'DNS resolver' }));
  await user.click(await screen.findByRole('option', { name: label }));
}

afterEach(() => {
  cleanup();
});

describe('DnsSettingsSection status line', () => {
  it('shows the privacy notice only for a resolver of someone else, before it is applied', async () => {
    const user = userEvent.setup();
    renderSection();

    expect(screen.queryByText(i18n._(DNS_PRIVACY_NOTICE))).toBeNull();
    await chooseResolver(user, 'Cloudflare');
    expect(screen.getByText(i18n._(DNS_PRIVACY_NOTICE))).toBeVisible();
  });

  it('shows no status before any state arrives', () => {
    renderSection();

    expect(applyButton()).toBeDisabled();
    expect(screen.queryByText(/Active DNS resolver/)).toBeNull();
  });

  it('reports the active resolver once the platform state arrives', () => {
    renderSection({ state: { resolver: 'cloudflare', usingSystemFallback: false } });

    expect(screen.getByText('Active DNS resolver: Cloudflare.')).toBeVisible();
  });

  it('reports the system-fallback notice while the fallback is in use', () => {
    renderSection({ state: { resolver: 'quad9', usingSystemFallback: true } });

    expect(screen.getByText(i18n._(DNS_FALLBACK_MESSAGE))).toBeVisible();
  });

  it('the applying status wins over the fallback notice while saving', () => {
    renderSection({
      state: { resolver: 'quad9', usingSystemFallback: true },
      saving: true,
    });

    expect(screen.getByText('Applying DNS resolver…')).toBeVisible();
    expect(screen.queryByText(i18n._(DNS_FALLBACK_MESSAGE))).toBeNull();
    expect(screen.getByRole('combobox', { name: 'DNS resolver' })).toBeDisabled();
    expect(applyButton()).toBeDisabled();
  });
});

describe('DnsSettingsSection applying', () => {
  it('changing the resolver enables apply and submits the parsed settings', async () => {
    const user = userEvent.setup();
    const { onApply } = renderSection();

    await chooseResolver(user, 'Cloudflare');
    expect(applyButton()).toBeEnabled();

    fireEvent.click(applyButton());
    expect(onApply).toHaveBeenCalledWith({ dnsResolver: 'cloudflare', dnsCustomUrl: '' });
  });

  it('a non-custom change keeps the saved custom URL in the submitted settings', async () => {
    const user = userEvent.setup();
    const { onApply } = renderSection({
      saved: { dnsResolver: 'system', dnsCustomUrl: 'https://saved.example/dns-query' },
    });

    await chooseResolver(user, 'Google');
    fireEvent.click(applyButton());

    expect(onApply).toHaveBeenCalledWith({
      dnsResolver: 'google',
      dnsCustomUrl: 'https://saved.example/dns-query',
    });
  });

  it('submitting an unchanged form applies nothing', async () => {
    renderSection();
    const form = applyButton().closest('form')!;
    fireEvent.submit(form);
    expect(screen.getByRole('button', { name: 'Apply DNS resolver' })).toBeDisabled();
  });
});

describe('DnsSettingsSection custom resolver', () => {
  it('reveals the URL field, blocks invalid URLs with the schema message, and applies a valid one trimmed', async () => {
    const user = userEvent.setup();
    const { onApply } = renderSection();
    await chooseResolver(user, 'Custom');

    const input = await screen.findByLabelText('Custom DNS-over-HTTPS URL');
    expect(applyButton()).toBeDisabled();
    expect(screen.getByText(/Enter the HTTPS URL for the custom DNS resolver/)).toBeVisible();
    expect(input).toHaveAttribute('aria-invalid', 'true');

    fireEvent.change(input, { target: { value: 'http://insecure.example/dns' } });
    expect(applyButton()).toBeDisabled();
    expect(screen.getByText(/Enter a valid HTTPS DNS-over-HTTPS URL/)).toBeVisible();

    fireEvent.change(input, { target: { value: '  https://resolver.example/dns-query  ' } });
    await waitFor(() => expect(applyButton()).toBeEnabled());
    expect(screen.queryByText(/Enter a valid HTTPS DNS-over-HTTPS URL/)).toBeNull();

    fireEvent.click(applyButton());
    expect(onApply).toHaveBeenCalledWith({
      dnsResolver: 'custom',
      dnsCustomUrl: 'https://resolver.example/dns-query',
    });
  });

  it('a custom resolver saved with a URL starts valid but unchanged, so apply stays disabled', async () => {
    renderSection({
      saved: { dnsResolver: 'custom', dnsCustomUrl: 'https://saved.example/dns-query' },
    });

    const input = await screen.findByLabelText('Custom DNS-over-HTTPS URL');
    expect(input).toHaveValue('https://saved.example/dns-query');
    expect(applyButton()).toBeDisabled();

    fireEvent.change(input, { target: { value: 'https://other.example/dns-query' } });
    expect(applyButton()).toBeEnabled();
  });

  it('switching away from custom hides the URL field', async () => {
    const user = userEvent.setup();
    renderSection({
      saved: { dnsResolver: 'custom', dnsCustomUrl: 'https://saved.example/dns-query' },
    });
    await screen.findByLabelText('Custom DNS-over-HTTPS URL');

    await chooseResolver(user, 'Quad9');

    await waitFor(() => expect(screen.queryByLabelText('Custom DNS-over-HTTPS URL')).toBeNull());
  });
});
