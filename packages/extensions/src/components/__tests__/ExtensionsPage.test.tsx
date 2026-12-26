/**
 * @vitest-environment jsdom
 */
import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import type { InstalledProviderSummary } from '../../types.js';
import type { ProviderUpdateCheck } from '../../core/update-check.js';
import { ExtensionsPage, type ExtensionsUpdateState } from '../ExtensionsPage.js';
import { defaultPermissionLabel } from '../provider-data-labels.js';

const INSTALLED: InstalledProviderSummary = {
  id: 'demo',
  name: 'Demo',
  version: '1.0.0',
  enabled: true,
  health: 'unknown',
  capabilityCount: 2,
  languages: ['en'],
  sourceUrl: 'https://example.com',
  isRecipe: false,
  recipeWebBlocked: false,
};

const WITH_PROVIDER = { providers: [INSTALLED], registries: [] };

function renderPage(overrides: Partial<Parameters<typeof ExtensionsPage>[0]> = {}) {
  const onOpenProvider = vi.fn<(providerId: string) => void>();
  const onInstallProvider = vi.fn<() => void>();
  const onInstallRecipe = vi.fn<() => void>();
  const onImportRegistry = vi.fn<() => void>();
  const onTrustPublisherKey = vi.fn<() => void>();
  const onExportExtensions = vi.fn<() => void>();
  const onToggleEnabled = vi.fn<(providerId: string, enabled: boolean) => void>();
  render(
    <ExtensionsPage
      data={WITH_PROVIDER}
      selectedProviderId="demo"
      isLoading={false}
      isError={false}
      onOpenProvider={onOpenProvider}
      onInstallProvider={onInstallProvider}
      onInstallRecipe={onInstallRecipe}
      onImportRegistry={onImportRegistry}
      onTrustPublisherKey={onTrustPublisherKey}
      onExportExtensions={onExportExtensions}
      onToggleEnabled={onToggleEnabled}
      {...overrides}
    />,
  );
  return {
    onOpenProvider,
    onInstallProvider,
    onInstallRecipe,
    onImportRegistry,
    onTrustPublisherKey,
    onExportExtensions,
    onToggleEnabled,
  };
}

describe('ExtensionsPage registry actions', () => {
  it('Given installed providers and no registries, Then Export extensions stands alone without a registries heading', async () => {
    const user = userEvent.setup();
    const { onImportRegistry, onTrustPublisherKey, onExportExtensions } = renderPage();

    const header = screen
      .getByRole('heading', { name: 'Extensions' })
      .closest<HTMLElement>('[data-page-header]');
    expect(within(header as HTMLElement).getAllByRole('button')).toHaveLength(1);
    const addSource = within(header as HTMLElement).getByRole('button', { name: 'Add source' });
    await user.click(addSource);
    expect(screen.getByRole('menuitem', { name: 'From a URL' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'Install a recipe' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'Import a registry' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'Trust a publisher key' })).toBeInTheDocument();
    await user.click(screen.getByRole('menuitem', { name: 'Import a registry' }));
    expect(screen.queryByRole('heading', { name: 'Imported registries' })).toBeNull();
    expect(onImportRegistry).toHaveBeenCalledTimes(1);

    await user.click(addSource);
    await user.click(screen.getByRole('menuitem', { name: 'Trust a publisher key' }));
    expect(onTrustPublisherKey).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: 'Export extensions' }));

    expect(onExportExtensions).toHaveBeenCalledTimes(1);
  });

  it('Given one installed provider, Then the master-detail canvas keeps both list and detail visible', () => {
    renderPage();

    expect(screen.getByRole('navigation', { name: 'Installed providers' })).toBeInTheDocument();
    expect(screen.getByTestId('provider-detail-summary')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Demo/ })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByText('1 installed provider')).toBeInTheDocument();
  });

  it('Given a provider detail route, Then the list is hidden below the split and the detail pane renders', () => {
    renderPage({
      hasDetailRoute: true,
      detailContent: <p>Full provider detail</p>,
    });

    expect(screen.getByText('Full provider detail')).toBeInTheDocument();
    expect(screen.queryByTestId('provider-detail-summary')).toBeNull();
    expect(screen.queryByRole('heading', { level: 1, name: 'Extensions' })).toBeNull();
    expect(screen.queryByText('1 installed provider')).toBeNull();
    expect(
      screen.queryByText('Sources run third-party code. Only add sources you trust.'),
    ).toBeNull();
    const listWrapper = screen
      .getByRole('navigation', { name: 'Installed providers' })
      .closest('div');
    expect(listWrapper?.className).toContain('hidden');
    expect(listWrapper?.className).toContain('@min-[840px]:block');
    const masterDetail = screen.getByTestId('extensions-master-detail');
    expect(masterDetail.className).toContain('@min-[840px]:grid-cols-2');
  });

  it('Given one installed provider, When its row switch flips, Then the toggle reports the provider', async () => {
    const user = userEvent.setup();
    const { onToggleEnabled } = renderPage();

    const toggle = screen.getByRole('switch', { name: 'Disable Demo' });
    expect(toggle).toHaveAttribute('aria-checked', 'true');
    await user.click(toggle);

    expect(onToggleEnabled).toHaveBeenCalledWith('demo', false);
  });

  it('Given a broken provider, Then its health is labeled and its row switch stays disabled', () => {
    renderPage({
      data: {
        providers: [{ ...INSTALLED, health: 'broken' }],
        registries: [],
      },
    });

    const providers = screen.getByRole('navigation', { name: 'Installed providers' });
    expect(within(providers).getByText('Broken')).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'Disable Demo' })).toBeDisabled();
  });

  it('Given installed providers and imported registries, Then Export extensions sits beside the registries heading', async () => {
    const user = userEvent.setup();
    const { onExportExtensions } = renderPage({
      data: {
        providers: [INSTALLED],
        registries: [{ name: 'Main registry', registryUrl: 'https://reg.example/index.json' }],
      },
    });

    const registries = screen.getByRole('region', { name: 'Imported registries' });
    await user.click(within(registries).getByRole('button', { name: 'Export extensions' }));

    expect(onExportExtensions).toHaveBeenCalledTimes(1);
  });

  it('Given no installed providers, Then only the empty state fills the body', () => {
    renderPage({ data: { providers: [], registries: [] } });

    expect(screen.getByText('No provider installed')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Imported registries' })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Export/ })).toBeNull();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('Given an unreachable provider, Then the list row and detail pane label its cause', () => {
    renderPage({ providerFailures: { demo: 'dns' } });

    const card = screen.getByTestId('provider-detail-summary');
    expect(within(card).getByText(/Unreachable: network or DNS/)).toBeInTheDocument();
    const providers = screen.getByRole('navigation', { name: 'Installed providers' });
    expect(within(providers).getByText(/Unreachable: network or DNS/)).toBeInTheDocument();
  });

  it('Given every provider is reachable, Then no Unreachable badge is shown', () => {
    renderPage();

    expect(screen.queryByText('Unreachable')).toBeNull();
  });

  it('Given an export in flight, Then the control is disabled', () => {
    renderPage({ isExporting: true });
    expect(screen.getByRole('button', { name: 'Exporting…' })).toBeDisabled();
  });

  it('Given an export error, Then it is shown', () => {
    renderPage({ exportError: 'Could not export installed extensions.' });
    expect(screen.getByText('Export failed')).toBeInTheDocument();
    expect(screen.getByText('Could not export installed extensions.')).toBeInTheDocument();
  });

  it('Given export warnings, Then they are shown', () => {
    renderPage({
      exportWarnings: ['Bundled Provider has no recorded manifest URL and will be skipped.'],
    });
    expect(screen.getByText('Exported with warnings')).toBeInTheDocument();
    expect(
      screen.getByText('Bundled Provider has no recorded manifest URL and will be skipped.'),
    ).toBeInTheDocument();
  });

  it('Given import warnings, Then they are shown', () => {
    renderPage({ importWarnings: ['Demo: manifest fetch failed.'] });
    expect(screen.getByText('Import finished with warnings')).toBeInTheDocument();
    expect(screen.getByText('Demo: manifest fetch failed.')).toBeInTheDocument();
  });

  it('Given imported registries, Then they are listed', () => {
    renderPage({
      data: {
        providers: [],
        registries: [{ name: 'Main registry', registryUrl: 'https://reg.example/index.json' }],
      },
    });

    expect(screen.getByRole('region', { name: 'Imported registries' })).toBeInTheDocument();
    expect(screen.getByText('Main registry')).toBeInTheDocument();
    expect(screen.getByText('https://reg.example/index.json')).toBeInTheDocument();
  });

  it('Given a recipe provider, Then the provider list marks the recipe and web unavailability', () => {
    renderPage({
      data: {
        providers: [{ ...INSTALLED, isRecipe: true, recipeWebBlocked: true }],
        registries: [],
      },
    });

    const providers = screen.getByRole('navigation', { name: 'Installed providers' });
    expect(within(providers).getByText(/Recipe/)).toBeInTheDocument();
    expect(within(providers).getByText(/Unavailable on web/)).toBeInTheDocument();
  });

  it.each([
    [false, 1],
    [true, 0],
  ])('calls a blocked recipe desktop only unless its approval ran out (%s)', (expired, count) => {
    const provider = {
      ...INSTALLED,
      isRecipe: true,
      recipeWebBlocked: true,
      webApprovalExpired: expired,
    };
    renderPage({
      data: { providers: [provider], registries: [] },
      selectedProviderId: provider.id,
    });
    expect(screen.queryAllByText('Desktop only')).toHaveLength(count);
    expect(screen.queryAllByText('Unavailable on web')).toHaveLength(1 - count);
  });
});

describe('ExtensionsPage provider states and actions', () => {
  it('Given a disabled degraded provider without languages, Then both panes show its state and every enable action reports it', async () => {
    const user = userEvent.setup();
    const { onOpenProvider, onToggleEnabled } = renderPage({
      data: {
        providers: [{ ...INSTALLED, enabled: false, health: 'degraded', languages: [] }],
        registries: [],
      },
    });

    const providers = screen.getByRole('navigation', { name: 'Installed providers' });
    expect(within(providers).getByText(/Disabled/)).toBeInTheDocument();
    expect(within(providers).getByText('Degraded')).toBeInTheDocument();
    const rowSwitch = screen.getByRole('switch', { name: 'Enable Demo' });
    expect(rowSwitch).toHaveAttribute('aria-checked', 'false');
    await user.click(rowSwitch);
    expect(onToggleEnabled).toHaveBeenCalledWith('demo', true);

    const summary = screen.getByTestId('provider-detail-summary');
    expect(within(summary).getByText('Disabled')).toBeInTheDocument();
    expect(within(summary).getByText('Degraded')).toBeInTheDocument();
    expect(within(summary).getByText('No languages declared')).toBeInTheDocument();
    await user.click(within(summary).getByRole('button', { name: 'Enable provider' }));
    expect(onToggleEnabled).toHaveBeenLastCalledWith('demo', true);
    await user.click(
      within(summary).getByRole('button', { name: 'Provider settings and operations' }),
    );
    expect(onOpenProvider).toHaveBeenCalledWith('demo');
  });

  it('Given a pending provider toggle, Then the row switch is locked', () => {
    renderPage({ pendingProviderId: 'demo' });
    expect(screen.getByRole('switch', { name: 'Disable Demo' })).toBeDisabled();
  });

  it('Given imported registries, Then a registry description is listed when present', () => {
    renderPage({
      data: {
        providers: [INSTALLED],
        registries: [
          {
            name: 'Main registry',
            registryUrl: 'https://reg.example/index.json',
            description: 'Reviewed community recipes.',
          },
        ],
      },
    });

    expect(screen.getByText('Reviewed community recipes.')).toBeInTheDocument();
  });

  it('Given the Add source menu, Then URL and recipe entries report their own actions', async () => {
    const user = userEvent.setup();
    const { onInstallProvider, onInstallRecipe } = renderPage();

    await user.click(screen.getByRole('button', { name: 'Add source' }));
    await user.click(screen.getByRole('menuitem', { name: 'From a URL' }));
    expect(onInstallProvider).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: 'Add source' }));
    await user.click(screen.getByRole('menuitem', { name: 'Install a recipe' }));
    expect(onInstallRecipe).toHaveBeenCalledTimes(1);
  });

  it('Given a load error with a retry handler, Then retry is offered and wired', async () => {
    const user = userEvent.setup();
    const onRetryLoad = vi.fn<() => void>();
    renderPage({ isError: true, onRetryLoad });

    expect(screen.getByText('Could not load extensions')).toBeInTheDocument();
    expect(screen.queryByTestId('extensions-master-detail')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(onRetryLoad).toHaveBeenCalledTimes(1);
  });

  it('Given a load error without a retry handler, Then the failure shows without a Retry action', () => {
    renderPage({ isError: true });

    expect(screen.getByText('Could not load extensions')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument();
  });
});

describe('ExtensionsPage update discovery', () => {
  function updates(
    check: Partial<ProviderUpdateCheck>,
    extra: Partial<ExtensionsUpdateState> = {},
  ) {
    return {
      checks: {
        demo: {
          providerId: 'demo',
          status: 'available',
          currentVersion: '1.0.0',
          remoteVersion: '1.1.0',
          checkedAt: '2026-01-01T00:00:00Z',
          requiresConfirmation: false,
          reviewReasons: [],
          ...check,
        },
      },
      isChecking: false,
      onCheckAll: vi.fn<() => void>(),
      onApplyUpdate: vi.fn<(providerId: string) => void>(),
      onReviewUpdate: vi.fn<(providerId: string) => void>(),
      ...extra,
    } satisfies ExtensionsUpdateState;
  }

  it('badges the row and applies a same-scope update in one tap', async () => {
    const user = userEvent.setup();
    const state = updates({});
    renderPage({ updates: state });

    expect(screen.getByText('Update available')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Update to v1.1.0' }));

    expect(state.onApplyUpdate).toHaveBeenCalledWith('demo');
    expect(screen.queryByRole('button', { name: 'Review update' })).toBeNull();
  });

  it('offers only a review when the update needs confirmation', async () => {
    const user = userEvent.setup();
    const state = updates({ requiresConfirmation: true, reviewReasons: ['domains'] });
    renderPage({ updates: state });

    expect(screen.getByText('It reaches new network domains.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Update to/ })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Review update' }));

    expect(state.onReviewUpdate).toHaveBeenCalledWith('demo');
    expect(state.onApplyUpdate).not.toHaveBeenCalled();
  });

  it('checks on demand, and shows no badge for an up-to-date provider', async () => {
    const user = userEvent.setup();
    const state = updates({ status: 'up-to-date' });
    renderPage({ updates: state });

    expect(screen.queryByText('Update available')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Check for updates' }));

    expect(state.onCheckAll).toHaveBeenCalledTimes(1);
  });

  it('disables the check while one runs and reports a failed update', () => {
    renderPage({ updates: updates({}, { isChecking: true, error: 'Disk full.' }) });

    expect(screen.getByRole('button', { name: 'Checking…' })).toBeDisabled();
    expect(screen.getByText('Disk full.')).toBeInTheDocument();
  });

  it('names what a reviewed update adds', () => {
    renderPage({
      updates: updates({
        requiresConfirmation: true,
        reviewReasons: ['domains', 'permissions', 'content-flags'],
        additions: {
          domains: ['api.example.org'],
          permissions: ['storage.local'],
          contentFlags: ['violence'],
        },
      }),
    });

    expect(screen.getByText('api.example.org')).toBeInTheDocument();
    expect(screen.getByText('Violence')).toBeInTheDocument();
    expect(screen.getByText(defaultPermissionLabel('storage.local'))).toBeInTheDocument();
  });

  it('announces the result of a manual check', () => {
    renderPage({ updates: updates({ status: 'up-to-date' }, { checkSummary: 'up-to-date' }) });

    expect(screen.getByRole('status')).toHaveTextContent('All providers are up to date.');
  });

  it('disables the check and says why while offline', () => {
    renderPage({ updates: updates({}, { checkSummary: 'offline' }) });

    expect(screen.getByRole('button', { name: 'Check for updates' })).toBeDisabled();
    expect(screen.getByRole('status')).toHaveTextContent('You are offline.');
  });

  it('titles a failed check as a check, not an update', () => {
    renderPage({ updates: updates({}, { error: 'Disk full.', errorKind: 'check' }) });

    expect(screen.getByText('Update check failed')).toBeInTheDocument();
    expect(screen.queryByText('Update failed')).toBeNull();
  });

  it('has no check button with no installed provider', () => {
    renderPage({ updates: updates({}), data: { providers: [], registries: [] } });

    expect(screen.queryByRole('button', { name: 'Check for updates' })).toBeNull();
  });
});
