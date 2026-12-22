// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toExtensionInstallId, toProviderId } from '@app/shared';
import type { ProviderManifest } from '@app/shared';

import { ProviderDetailPage, type ProviderAffectedTitlesState } from '../ProviderDetailPage.js';
import type { ProviderDetailData } from '../../types.js';

afterEach(cleanup);

const manifest: ProviderManifest = {
  id: toProviderId('audit-provider'),
  name: 'Audit Provider',
  version: '1.0.0',
  source: { url: 'https://example.com/provider', publisher: 'Audit Studio' },
  compatibility: { platforms: ['web'] },
  capabilities: { 'discovery.search': true },
  permissions: ['network.http'],
  languages: ['en'],
  contentFlags: { nsfw: false, suggestive: false, violence: false },
};

const data: ProviderDetailData = {
  provider: {
    id: toExtensionInstallId('audit-provider'),
    manifest,
    sourceUrl: 'https://example.com/provider',
    installedVersion: '1.0.0',
    enabled: true,
    installedAt: '2026-01-01T00:00:00.000Z',
    state: 'installed',
    health: 'ok',
    warnings: [],
  },
  capabilities: [{ key: 'discovery.search', enabled: true }],
  permissions: [{ key: 'network.http' }],
  settings: {},
};

function renderPage(onRemove: () => void) {
  return render(
    <ProviderDetailPage
      providerId="audit-provider"
      data={data}
      isLoading={false}
      isError={false}
      onToggleEnabled={vi.fn<(enabled: boolean) => void>()}
      onSaveSettings={() => {}}
      onRemove={onRemove}
    />,
  );
}

describe('ProviderDetailPage uninstall confirmation', () => {
  // The detail page renders the whole extension surface in jsdom; on a loaded CI
  // runner that costs seconds per interaction (run 39723952949 hit the 5 s default
  // just on the cancel path), so this suite gets headroom instead of a global bump.
  it('keeps the provider until the confirmation is accepted', { timeout: 15_000 }, async () => {
    const user = userEvent.setup({ delay: null });
    const onRemove = vi.fn<() => void>();
    renderPage(onRemove);

    await user.click(screen.getByRole('button', { name: 'Uninstall' }));

    expect(onRemove).not.toHaveBeenCalled();
    expect(screen.getByText('Audit Provider')).toBeInTheDocument();
    // DESIGN.md §7.4: a destructive confirmation is an alertdialog that opens on Cancel.
    const dialog = screen.getByRole('alertdialog', { name: 'Uninstall Audit Provider?' });
    expect(dialog).toHaveTextContent('removes the provider record and its saved settings');
    expect(dialog).toHaveTextContent('library, manga entries, and reading progress stay');
    await vi.waitFor(() => expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus());
    expect(screen.queryByRole('button', { name: 'Close' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(onRemove).not.toHaveBeenCalled();
  });

  it('cancels the uninstall confirmation on Escape', async () => {
    const user = userEvent.setup({ delay: null });
    const onRemove = vi.fn<() => void>();
    renderPage(onRemove);

    await user.click(screen.getByRole('button', { name: 'Uninstall' }));
    expect(screen.getByRole('alertdialog', { name: 'Uninstall Audit Provider?' })).toBeVisible();

    await user.keyboard('{Escape}');

    await vi.waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    expect(onRemove).not.toHaveBeenCalled();
  });

  it('removes the provider after the confirmation is accepted', async () => {
    const user = userEvent.setup({ delay: null });
    const onRemove = vi.fn<() => void>();
    renderPage(onRemove);

    await user.click(screen.getByRole('button', { name: 'Uninstall' }));
    await user.click(screen.getByRole('button', { name: 'Uninstall provider' }));

    expect(onRemove).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('explains that uninstalling a bundled provider is permanent until local data is cleared', async () => {
    const user = userEvent.setup({ delay: null });
    const bundledData: ProviderDetailData = {
      ...data,
      trust: {
        trustClass: 'official-bundled',
        decision: null,
        needsDecision: false,
        heldByDefault: false,
        refused: null,
        canReinstall: false,
        canDecline: false,
        canHold: false,
      },
    };
    render(
      <ProviderDetailPage
        providerId="audit-provider"
        data={bundledData}
        isLoading={false}
        isError={false}
        onToggleEnabled={vi.fn<(enabled: boolean) => void>()}
        onSaveSettings={() => {}}
        onRemove={() => {}}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Uninstall' }));
    const dialog = screen.getByRole('alertdialog', { name: 'Uninstall Audit Provider?' });
    expect(dialog).toHaveTextContent('will not be installed again after a restart or app update');
    expect(dialog).toHaveTextContent('Only clearing the app’s local data restores it');
  });
});

describe('ProviderDetailPage recipe policy', () => {
  it('does not label compatible recipes desktop-only or show a legacy approval', () => {
    const recipeManifest: ProviderManifest = {
      ...manifest,
      id: toProviderId('audit-recipe'),
      recipe: { schemaVersion: 1, id: 'audit-recipe' },
      approvedForWeb: true,
    };
    const recipeData: ProviderDetailData = {
      ...data,
      provider: {
        ...data.provider,
        id: toExtensionInstallId('audit-recipe'),
        manifest: recipeManifest,
        sourceUrl: 'https://example.com/recipe',
      },
    };

    render(
      <ProviderDetailPage
        providerId="audit-recipe"
        data={recipeData}
        isLoading={false}
        isError={false}
        onToggleEnabled={vi.fn<(enabled: boolean) => void>()}
        onSaveSettings={() => {}}
        onRemove={() => {}}
      />,
    );

    expect(screen.queryByText('Desktop app only')).not.toBeInTheDocument();
    expect(screen.queryByText('Web approved')).not.toBeInTheDocument();
    expect(screen.queryByText('Yes')).not.toBeInTheDocument();
  });
});

const activity: NonNullable<Parameters<typeof ProviderDetailPage>[0]['activity']> = {
  logs: [
    {
      id: 'log-1',
      providerId: 'audit-provider',
      level: 'error',
      code: 'extensions.sdk.request.timeout',
      message: 'Request timed out.',
      details: { operation: 'pages' },
      createdAt: '2026-01-02T12:00:00.000Z',
    },
  ],
  counts: { total: 1, info: 0, errors: 1, warnings: 0 },
  isLoading: false,
  error: null,
  level: 'all',
  onLevelChange: vi.fn<(level: 'all' | 'info' | 'warn' | 'error') => void>(),
  onClear: vi.fn<() => void>(),
  isClearing: false,
};

const healthReport: NonNullable<Parameters<typeof ProviderDetailPage>[0]['health']>['report'] = {
  providerId: 'audit-provider',
  checkedAt: '2026-01-02T12:00:00.000Z',
  status: 'degraded',
  checks: [
    { id: 'manifest', label: 'Manifest', status: 'pass' },
    {
      id: 'network',
      label: 'Network',
      status: 'degraded',
      reason: 'Request timed out.',
    },
  ],
  networkChecked: true,
};

function renderWithPanels(
  panelProps: Pick<Parameters<typeof ProviderDetailPage>[0], 'activity' | 'health' | 'update'>,
  provider = data,
) {
  return render(
    <ProviderDetailPage
      providerId="audit-provider"
      data={provider}
      isLoading={false}
      isError={false}
      onToggleEnabled={vi.fn<(enabled: boolean) => void>()}
      onSaveSettings={() => {}}
      onRemove={() => {}}
      {...panelProps}
    />,
  );
}

describe('ProviderDetailPage activity, health and updates', () => {
  it('lists activity entries and clears them', async () => {
    const user = userEvent.setup();
    const onClear = vi.fn<() => void>();
    renderWithPanels({ activity: { ...activity, onClear } });

    expect(screen.getByText('Recent activity')).toBeInTheDocument();
    expect(screen.getByText('extensions.sdk.request.timeout')).toBeInTheDocument();
    expect(screen.getByText('Request timed out.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Export activity' })).toBeEnabled();

    await user.click(screen.getByRole('button', { name: 'Clear activity' }));
    expect(onClear).toHaveBeenCalledTimes(1);
  });

  it('shows the empty activity state', () => {
    renderWithPanels({
      activity: { ...activity, logs: [], counts: { total: 0, info: 0, errors: 0, warnings: 0 } },
    });
    expect(screen.getByText('No activity recorded for this provider.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Clear activity' })).toBeDisabled();
  });

  it('bases the empty level copy on the full retained counts', () => {
    renderWithPanels({
      activity: {
        ...activity,
        logs: [],
        level: 'error',
        counts: { total: 0, info: 0, errors: 0, warnings: 0 },
      },
    });
    expect(screen.getByText('No errors recorded for this provider.')).toBeInTheDocument();
  });

  it('states what the health check runs and labels the network probe', () => {
    renderWithPanels({
      health: {
        report: null,
        isChecking: false,
        error: null,
        canRunNetworkCheck: true,
        includeNetwork: false,
        onIncludeNetworkChange: vi.fn<(enabled: boolean) => void>(),
        onRun: vi.fn<() => void>(),
        lastCheckedAt: null,
      },
    });

    expect(screen.getByText(/Runs static checks on the install/)).toBeInTheDocument();
    expect(
      screen.getByText(/optional network check runs the provider's search once/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/without running provider code/)).not.toBeInTheDocument();
    expect(
      screen.getByLabelText('Include network check (runs provider search)'),
    ).toBeInTheDocument();
  });

  it('runs a health check and renders each check with reasons', async () => {
    const user = userEvent.setup();
    const onRun = vi.fn<() => void>();
    renderWithPanels({
      health: {
        report: null,
        isChecking: false,
        error: null,
        canRunNetworkCheck: true,
        includeNetwork: true,
        onIncludeNetworkChange: vi.fn<(enabled: boolean) => void>(),
        onRun,
        lastCheckedAt: null,
      },
    });

    await user.click(screen.getByRole('button', { name: 'Run health check' }));
    expect(onRun).toHaveBeenCalledTimes(1);
    expect(screen.getByText('No health check has run yet.')).toBeInTheDocument();

    cleanup();
    renderWithPanels({
      health: {
        report: healthReport,
        isChecking: false,
        error: null,
        canRunNetworkCheck: true,
        includeNetwork: false,
        onIncludeNetworkChange: vi.fn<(enabled: boolean) => void>(),
        onRun,
        lastCheckedAt: healthReport.checkedAt,
      },
    });

    const results = screen.getByRole('status', { name: 'Health check results' });
    expect(results).toHaveTextContent('degraded');
    expect(results).toHaveTextContent('Network');
    expect(results).toHaveTextContent('Request timed out.');
    expect(screen.getByText(/Last check:/)).toBeInTheDocument();
  });

  it('keeps the enable toggle usable once health recovers from broken', () => {
    const broken: ProviderDetailData = {
      ...data,
      provider: { ...data.provider, enabled: false, health: 'broken' },
    };
    renderWithPanels({}, broken);
    expect(screen.getByRole('button', { name: 'Enable provider' })).toBeDisabled();

    cleanup();
    const degraded: ProviderDetailData = {
      ...data,
      provider: { ...data.provider, enabled: false, health: 'degraded' },
    };
    renderWithPanels({}, degraded);
    expect(screen.getByRole('button', { name: 'Enable provider' })).toBeEnabled();
  });

  it('confirms an available update before applying it', async () => {
    const user = userEvent.setup();
    const onCheck = vi.fn<() => void>();
    const onApply = vi.fn<() => void>();
    const providerWithUrl: ProviderDetailData = {
      ...data,
      provider: { ...data.provider, manifestUrl: 'https://example.com/provider.json' },
    };
    renderWithPanels(
      {
        update: {
          check: {
            providerId: 'audit-provider',
            status: 'available',
            currentVersion: '1.0.0',
            checkedAt: '2026-01-02T12:00:00.000Z',
            remoteVersion: '1.2.0',
            message: 'Update available: v1.2.0.',
            remoteManifest: { ...manifest, version: '1.2.0' },
          },
          isChecking: false,
          error: null,
          onCheck,
          onApply,
          isApplying: false,
        },
      },
      providerWithUrl,
    );

    expect(screen.getByText('Update available: v1.2.0.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Update to v1.2.0' }));
    const dialog = screen.getByRole('dialog', { name: 'Update Audit Provider to v1.2.0?' });
    expect(dialog).toHaveTextContent('Enabled state and saved settings stay as they are.');
    await user.click(screen.getByRole('button', { name: 'Update provider' }));

    expect(onApply).toHaveBeenCalledTimes(1);
    expect(onCheck).not.toHaveBeenCalled();
  });

  it('disables update checks when no manifest URL is recorded', () => {
    renderWithPanels({
      update: {
        check: null,
        isChecking: false,
        error: null,
        onCheck: vi.fn<() => void>(),
        onApply: vi.fn<() => void>(),
        isApplying: false,
      },
    });

    expect(screen.getByRole('button', { name: 'Check for updates' })).toBeDisabled();
    expect(
      screen.getByText(
        'No manifest URL is recorded for this provider, so updates cannot be checked.',
      ),
    ).toBeInTheDocument();
  });
});

function renderDetail(overrides: Partial<Parameters<typeof ProviderDetailPage>[0]> = {}) {
  const onToggleEnabled = vi.fn<(enabled: boolean) => void>();
  const onSaveSettings = vi.fn<Parameters<typeof ProviderDetailPage>[0]['onSaveSettings']>();
  const onRemove = vi.fn<() => void>();
  const view = render(
    <ProviderDetailPage
      providerId="audit-provider"
      data={data}
      isLoading={false}
      isError={false}
      onToggleEnabled={onToggleEnabled}
      onSaveSettings={onSaveSettings}
      onRemove={onRemove}
      {...overrides}
    />,
  );
  return { ...view, onToggleEnabled, onSaveSettings, onRemove };
}

describe('ProviderDetailPage frame and state variants', () => {
  it('Given a disabled unknown provider with warnings and a disabled capability, Then header, warnings and capability rows show its state', async () => {
    const user = userEvent.setup({ delay: null });
    const disabledData: ProviderDetailData = {
      ...data,
      provider: {
        ...data.provider,
        enabled: false,
        health: 'unknown',
        warnings: [
          {
            code: 'extensions.core.manifest.legacy',
            message: 'This provider uses a legacy manifest.',
            severity: 'warning',
          },
        ],
        manifest: { ...manifest, languages: [] },
      },
      capabilities: [
        { key: 'discovery.search', enabled: false },
        { key: 'metadata.details', enabled: true },
      ],
    };
    const { onToggleEnabled } = renderDetail({ data: disabledData });

    expect(screen.getByText('Disabled')).toBeVisible();
    expect(screen.getByText('Unknown')).toBeVisible();
    expect(screen.getByText('Provider warnings')).toBeVisible();
    expect(screen.getByText('This provider uses a legacy manifest.')).toBeVisible();
    expect(screen.getByText('—')).toBeVisible();
    expect(screen.getByText('Series details')).toBeVisible();
    expect(screen.getByText('Disabled: Search')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Enable provider' }));
    expect(onToggleEnabled).toHaveBeenCalledExactlyOnceWith(true);
  });

  it('Given an embedded detail without a back handler, Then no page container or back action renders', () => {
    const { container } = renderDetail({ embedded: true });

    expect(container.querySelector('[data-page-container]')).toBeNull();
    expect(screen.getByRole('region', { name: 'Provider details' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Back to extensions' })).not.toBeInTheDocument();
  });

  it('Given a standalone detail with a back handler, Then the read container wraps the region and Back invokes it', async () => {
    const user = userEvent.setup({ delay: null });
    const onBack = vi.fn<() => void>();
    const { container } = renderDetail({ onBack });

    expect(container.querySelector('[data-page-container="read"]')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Back to extensions' }));
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('Given loading without a back handler, Then the frame keeps the region without a Back button', () => {
    renderDetail({ isLoading: true, data: undefined });

    expect(screen.getByRole('region', { name: 'Provider details' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Back to extensions' })).not.toBeInTheDocument();
  });

  it('Given an error with a retry handler, Then Retry is wired; without a handler the action is omitted', async () => {
    const user = userEvent.setup({ delay: null });
    const onRetryLoad = vi.fn<() => void>();
    renderDetail({ isError: true, onRetryLoad });

    expect(screen.getByText('Could not load provider')).toBeVisible();
    expect(
      screen.getByText('Provider details failed to load. Try again in a moment.'),
    ).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(onRetryLoad).toHaveBeenCalledTimes(1);

    cleanup();
    renderDetail({ isError: true });
    expect(screen.getByText('Could not load provider')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument();
  });

  it('Given missing provider data without a back handler, Then not-found renders with no back action', () => {
    const { container } = renderDetail({ data: null });

    expect(container.textContent).toContain('Provider not found');
    expect(screen.queryByRole('button', { name: 'Back to extensions' })).not.toBeInTheDocument();
  });

  it('Given a checksum-only provider, Then the overview shows its checksum without recipe-only rows', () => {
    renderDetail({
      data: {
        ...data,
        provider: { ...data.provider, checksum: 'b'.repeat(64) },
      },
    });

    expect(screen.getByText('Checksum (integrity only)')).toBeVisible();
    expect(screen.getByText('b'.repeat(64))).toBeVisible();
    expect(screen.queryByText('Web access')).not.toBeInTheDocument();
    expect(screen.queryByText('Recipe')).not.toBeInTheDocument();
  });

  it('Given an unreachable provider, Then the header announces the classified unreachable cause', () => {
    renderDetail({ unreachableCause: 'dns' });

    const badge = screen.getByLabelText('Audit Provider unreachable: network or DNS');
    expect(badge).toHaveTextContent('Unreachable');
  });

  it('Given app content selection and a no-match renderer, Then the settings form forwards both', () => {
    const renderContentNoMatch = vi.fn<
      NonNullable<Parameters<typeof ProviderDetailPage>[0]['renderContentNoMatch']>
    >(({ available }) => <div data-testid="detail-no-match">{available.join(',')}</div>);
    renderDetail({
      data: {
        ...data,
        provider: {
          ...data.provider,
          manifest: {
            ...manifest,
            capabilities: { 'metadata.languages': true },
            languages: ['ja'],
          },
        },
      },
      appContentSelection: { kind: 'only', tags: ['en'] },
      renderContentNoMatch,
    });

    expect(screen.getByTestId('detail-no-match')).toHaveTextContent('ja');
    expect(renderContentNoMatch).toHaveBeenCalledWith(
      expect.objectContaining({
        label: 'Audit Provider',
        available: ['ja'],
        source: 'app',
      }),
    );
  });

  it(
    'Given an uninstall in flight, Then the confirmation stays open and locks both actions',
    { timeout: 15_000 },
    async () => {
      const user = userEvent.setup({ delay: null });
      const onRemove = vi.fn<() => void>();
      const view = renderDetail({ onRemove });

      await user.click(screen.getByRole('button', { name: 'Uninstall' }));
      expect(screen.getByRole('alertdialog')).toBeVisible();

      view.rerender(
        <ProviderDetailPage
          providerId="audit-provider"
          data={data}
          isLoading={false}
          isError={false}
          onToggleEnabled={vi.fn<(enabled: boolean) => void>()}
          onSaveSettings={vi.fn<() => void>()}
          onRemove={onRemove}
          isUpdating
        />,
      );

      expect(screen.getByRole('button', { name: 'Uninstalling…' })).toBeDisabled();
      expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
      await user.keyboard('{Escape}');
      expect(screen.getByRole('alertdialog')).toBeVisible();
      expect(onRemove).not.toHaveBeenCalled();
    },
  );
});

describe('ProviderDetailPage health, update and activity variants', () => {
  it('Given a running health check with cancel and a network toggle, Then checking copy, Cancel and the switch report', async () => {
    const user = userEvent.setup({ delay: null });
    const onCancel = vi.fn<() => void>();
    const onIncludeNetworkChange = vi.fn<(enabled: boolean) => void>();
    renderWithPanels({
      health: {
        report: null,
        isChecking: true,
        error: null,
        canRunNetworkCheck: true,
        includeNetwork: false,
        onIncludeNetworkChange,
        onRun: vi.fn<() => void>(),
        onCancel,
        lastCheckedAt: null,
      },
    });

    expect(screen.getByRole('button', { name: 'Checking…' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole('switch', { name: /Include network check/ }));
    expect(onIncludeNetworkChange).toHaveBeenCalledExactlyOnceWith(true);
  });

  it('Given a failed health check without a network option, Then Retry copy, failure details and no switch render', async () => {
    const user = userEvent.setup({ delay: null });
    const onRun = vi.fn<() => void>();
    renderWithPanels({
      health: {
        report: null,
        isChecking: false,
        error: 'Probe failed.',
        canRunNetworkCheck: false,
        includeNetwork: false,
        onIncludeNetworkChange: vi.fn<(enabled: boolean) => void>(),
        onRun,
        lastCheckedAt: null,
      },
    });

    const retry = screen.getByRole('button', { name: 'Retry health check' });
    expect(retry).toBeEnabled();
    expect(screen.getByText('Health check failed')).toBeVisible();
    expect(screen.getByText('Probe failed.')).toBeVisible();
    expect(screen.queryByRole('switch', { name: /Include network check/ })).not.toBeInTheDocument();
    await user.click(retry);
    expect(onRun).toHaveBeenCalledTimes(1);
  });

  it('Given an ok health report with fail, skipped and pass checks, Then each check state and reason shows', () => {
    renderWithPanels({
      health: {
        report: {
          providerId: 'audit-provider',
          checkedAt: '2026-01-03T00:00:00.000Z',
          status: 'ok',
          checks: [
            {
              id: 'manifest',
              label: 'Manifest',
              status: 'fail',
              reason: 'Manifest field missing.',
            },
            { id: 'network', label: 'Network', status: 'skipped' },
            { id: 'policy', label: 'Policy', status: 'pass' },
          ],
          networkChecked: false,
        },
        isChecking: false,
        error: null,
        canRunNetworkCheck: true,
        includeNetwork: false,
        onIncludeNetworkChange: vi.fn<(enabled: boolean) => void>(),
        onRun: vi.fn<() => void>(),
        lastCheckedAt: '2026-01-03T00:00:00.000Z',
      },
    });

    const results = screen.getByRole('status', { name: 'Health check results' });
    expect(results).toHaveTextContent('ok');
    expect(results).toHaveTextContent('fail');
    expect(results).toHaveTextContent('skipped');
    expect(results).toHaveTextContent('pass');
    expect(results).toHaveTextContent('Manifest field missing.');

    cleanup();
    renderWithPanels({
      health: {
        report: {
          providerId: 'audit-provider',
          checkedAt: '2026-01-03T00:00:00.000Z',
          status: 'broken',
          checks: [{ id: 'manifest', label: 'Manifest', status: 'pass' }],
          networkChecked: false,
        },
        isChecking: false,
        error: null,
        canRunNetworkCheck: true,
        includeNetwork: false,
        onIncludeNetworkChange: vi.fn<(enabled: boolean) => void>(),
        onRun: vi.fn<() => void>(),
        lastCheckedAt: '2026-01-03T00:00:00.000Z',
      },
    });
    expect(screen.getByRole('status', { name: 'Health check results' })).toHaveTextContent(
      'broken',
    );
  });

  it('Given an update check error, Then Retry copy and failure details show and retrying reports', async () => {
    const user = userEvent.setup({ delay: null });
    const onCheck = vi.fn<() => void>();
    renderWithPanels(
      {
        update: {
          check: null,
          isChecking: false,
          error: 'Fetch failed.',
          onCheck,
          onApply: vi.fn<() => void>(),
          isApplying: false,
        },
      },
      { ...data, provider: { ...data.provider, manifestUrl: 'https://example.com/provider.json' } },
    );

    const retry = screen.getByRole('button', { name: 'Retry update check' });
    expect(screen.getByText('Update check failed')).toBeVisible();
    expect(screen.getByText('Fetch failed.')).toBeVisible();
    await user.click(retry);
    expect(onCheck).toHaveBeenCalledTimes(1);
  });

  it('Given a running update check and an older message-less check, Then checking and fallback copy render', () => {
    const providerWithUrl: ProviderDetailData = {
      ...data,
      provider: { ...data.provider, manifestUrl: 'https://example.com/provider.json' },
    };
    renderWithPanels(
      {
        update: {
          check: null,
          isChecking: true,
          error: null,
          onCheck: vi.fn<() => void>(),
          onApply: vi.fn<() => void>(),
          isApplying: false,
        },
      },
      providerWithUrl,
    );
    expect(screen.getByRole('button', { name: 'Checking…' })).toBeDisabled();

    cleanup();
    renderWithPanels(
      {
        update: {
          check: {
            providerId: 'audit-provider',
            status: 'up-to-date',
            currentVersion: '1.0.0',
            checkedAt: '2026-01-03T00:00:00.000Z',
          },
          isChecking: false,
          error: null,
          onCheck: vi.fn<() => void>(),
          onApply: vi.fn<() => void>(),
          isApplying: false,
        },
      },
      providerWithUrl,
    );
    expect(screen.getByText('Update check: up-to-date.')).toBeVisible();
    expect(screen.queryByRole('button', { name: /Update to v/ })).not.toBeInTheDocument();
  });

  it('Given an update being applied, Then the confirmation shows Updating… and locks both actions', async () => {
    const user = userEvent.setup({ delay: null });
    const onApply = vi.fn<() => void>();
    const providerWithUrl: ProviderDetailData = {
      ...data,
      provider: { ...data.provider, manifestUrl: 'https://example.com/provider.json' },
    };
    renderWithPanels(
      {
        update: {
          check: {
            providerId: 'audit-provider',
            status: 'available',
            currentVersion: '1.0.0',
            checkedAt: '2026-01-03T00:00:00.000Z',
            remoteVersion: '1.2.0',
            message: 'Update available: v1.2.0.',
            remoteManifest: { ...manifest, version: '1.2.0' },
          },
          isChecking: false,
          error: null,
          onCheck: vi.fn<() => void>(),
          onApply,
          isApplying: true,
        },
      },
      providerWithUrl,
    );

    await user.click(screen.getByRole('button', { name: 'Update to v1.2.0' }));
    expect(screen.getByRole('button', { name: 'Updating…' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
    expect(onApply).not.toHaveBeenCalled();
  });

  it('Given warn and info activity logs, Then both level badges render and changing the filter reports', async () => {
    const user = userEvent.setup({ delay: null });
    const onLevelChange = vi.fn<(level: 'all' | 'info' | 'warn' | 'error') => void>();
    renderWithPanels({
      activity: {
        ...activity,
        logs: [
          {
            id: 'log-warn',
            providerId: 'audit-provider',
            level: 'warn',
            code: 'extensions.update_check.older',
            message: 'The source is older than the installed version.',
            details: null,
            createdAt: '2026-01-02T12:00:00.000Z',
          },
          {
            id: 'log-info',
            providerId: 'audit-provider',
            level: 'info',
            code: 'extensions.update_check.up-to-date',
            message: 'The provider is up to date.',
            details: null,
            createdAt: '2026-01-02T12:01:00.000Z',
          },
        ],
        counts: { total: 2, info: 1, errors: 0, warnings: 1 },
        onLevelChange,
      },
    });

    expect(screen.getByText('warn')).toBeVisible();
    expect(screen.getByText('info')).toBeVisible();
    expect(screen.getByText('extensions.update_check.older')).toBeVisible();
    expect(screen.getByText('The provider is up to date.')).toBeVisible();
    await user.click(screen.getByLabelText('Filter activity by level'));
    await user.click(await screen.findByRole('option', { name: 'Warnings' }));
    expect(onLevelChange).toHaveBeenCalledExactlyOnceWith('warn');

    await user.click(screen.getByLabelText('Filter activity by level'));
    await user.click(await screen.findByRole('option', { name: 'Errors' }));
    expect(onLevelChange).toHaveBeenLastCalledWith('error');
  });

  it('Given filtered activity with null logs and retained counts, Then no empty copy shows and Clear still reports', async () => {
    const user = userEvent.setup({ delay: null });
    const onClear = vi.fn<() => void>();
    renderWithPanels({
      activity: {
        ...activity,
        logs: null,
        level: 'error',
        counts: { total: 2, info: 1, errors: 1, warnings: 0 },
        onClear,
      },
    });

    expect(screen.queryByText(/No errors recorded for this provider\./)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Export activity' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Clear activity' }));
    expect(onClear).toHaveBeenCalledTimes(1);
  });

  it('Given empty warn and info filters, Then the empty copy names each level', () => {
    renderWithPanels({
      activity: {
        ...activity,
        logs: [],
        level: 'warn',
        counts: { total: 0, info: 0, errors: 0, warnings: 0 },
      },
    });
    expect(screen.getByText('No warnings recorded for this provider.')).toBeVisible();

    cleanup();
    renderWithPanels({
      activity: {
        ...activity,
        logs: [],
        level: 'info',
        counts: { total: 0, info: 0, errors: 0, warnings: 0 },
      },
    });
    expect(screen.getByText('No info recorded for this provider.')).toBeVisible();
  });

  it('Given activity loading, an activity error and a clearing state, Then each state renders its own copy', () => {
    renderWithPanels({
      activity: {
        ...activity,
        logs: null,
        isLoading: true,
        counts: { total: 0, info: 0, errors: 0, warnings: 0 },
      },
    });
    expect(screen.queryByText('No activity recorded for this provider.')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Clear activity' })).toBeDisabled();

    cleanup();
    renderWithPanels({
      activity: { ...activity, logs: [], error: 'Could not load activity.' },
    });
    expect(screen.getByText('Could not load activity')).toBeVisible();
    expect(screen.getByText('Could not load activity.')).toBeVisible();

    cleanup();
    renderWithPanels({
      activity: { ...activity, isClearing: true },
    });
    expect(screen.getByRole('button', { name: 'Clearing…' })).toBeDisabled();
  });
});

function affectedState(
  overrides: Partial<ProviderAffectedTitlesState> = {},
): ProviderAffectedTitlesState {
  return {
    titles: [
      {
        entryId: 'entry-1',
        mangaId: 'manga-1',
        title: 'Broken Title',
        status: 'failed',
        reason: 'Feed unavailable',
      },
      { entryId: 'entry-2', mangaId: 'manga-2', title: 'Second Title' },
    ],
    isLoading: false,
    error: null,
    hasRecentFailures: true,
    canChooseAnotherSource: true,
    onChooseAnotherSource: vi.fn<ProviderAffectedTitlesState['onChooseAnotherSource']>(),
    ...overrides,
  };
}

function renderAffected(
  affectedTitles: ProviderAffectedTitlesState,
  options: {
    health?: ProviderDetailData['provider']['health'];
    reportStatus?: 'ok' | 'degraded' | 'broken';
  } = {},
) {
  const provider: ProviderDetailData = {
    ...data,
    provider: { ...data.provider, health: options.health ?? 'broken' },
  };
  const health: NonNullable<Parameters<typeof ProviderDetailPage>[0]['health']> | undefined =
    options.reportStatus === undefined
      ? undefined
      : {
          report: { ...healthReport!, status: options.reportStatus },
          isChecking: false,
          error: null,
          canRunNetworkCheck: false,
          includeNetwork: false,
          onIncludeNetworkChange: () => {},
          onRun: () => {},
          lastCheckedAt: '2026-01-02T12:00:00.000Z',
        };
  return render(
    <ProviderDetailPage
      providerId="audit-provider"
      data={provider}
      isLoading={false}
      isError={false}
      onToggleEnabled={vi.fn<(enabled: boolean) => void>()}
      onSaveSettings={() => {}}
      onRemove={() => {}}
      affectedTitles={affectedTitles}
      {...(health === undefined ? {} : { health })}
    />,
  );
}

describe('ProviderDetailPage affected titles (source health)', () => {
  it('shows affected titles with failure details and invokes Choose another source', async () => {
    const user = userEvent.setup({ delay: null });
    const onChooseAnotherSource = vi.fn<ProviderAffectedTitlesState['onChooseAnotherSource']>();
    renderAffected(affectedState({ onChooseAnotherSource }));

    expect(screen.getByText('Affected titles')).toBeVisible();
    expect(screen.getByText('2 library titles use this provider')).toBeVisible();
    const list = screen.getByRole('list', { name: 'Affected library titles' });
    expect(list).toHaveTextContent('Broken Title');
    expect(list).toHaveTextContent('Failed: Feed unavailable');
    expect(list).toHaveTextContent('Second Title');

    await user.click(
      screen.getByRole('button', { name: 'Choose another source for Broken Title' }),
    );
    expect(onChooseAnotherSource).toHaveBeenCalledWith(
      expect.objectContaining({ entryId: 'entry-1', mangaId: 'manga-1', title: 'Broken Title' }),
    );
  });

  it('shows the section for recent update failures even when provider health is ok', () => {
    renderAffected(affectedState(), { health: 'ok' });
    expect(screen.getByText('Affected titles')).toBeVisible();
    cleanup();

    renderAffected(affectedState({ hasRecentFailures: false }), {
      health: 'ok',
      reportStatus: 'degraded',
    });
    expect(screen.getByText('Affected titles')).toBeVisible();
  });

  it('hides the section when the provider is healthy with no recent failures', () => {
    renderAffected(
      affectedState({ hasRecentFailures: false, titles: [], canChooseAnotherSource: true }),
      { health: 'ok' },
    );
    expect(screen.queryByText('Affected titles')).not.toBeInTheDocument();
  });

  it('shows a calm empty note when a failing provider has no library titles', () => {
    renderAffected(affectedState({ hasRecentFailures: false, titles: [] }), { health: 'broken' });
    expect(screen.getByText('Affected titles')).toBeVisible();
    expect(screen.getByText('No library titles use this provider.')).toBeVisible();
    expect(screen.queryByRole('list', { name: 'Affected library titles' })).not.toBeInTheDocument();
  });

  it('disables Choose another source with a hint and Manage providers when no alternate exists', async () => {
    const user = userEvent.setup({ delay: null });
    const onManageProviders = vi.fn<() => void>();
    const onChooseAnotherSource = vi.fn<ProviderAffectedTitlesState['onChooseAnotherSource']>();
    renderAffected(
      affectedState({ canChooseAnotherSource: false, onChooseAnotherSource, onManageProviders }),
    );

    const button = screen.getByRole('button', { name: 'Choose another source for Broken Title' });
    expect(button).toBeDisabled();
    const hint = screen.getByText(
      'No other provider is installed and enabled. Add one in Extensions, then choose another source.',
    );
    expect(button).toHaveAttribute('aria-describedby', hint.id);
    await user.click(button);
    expect(onChooseAnotherSource).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Manage providers' }));
    expect(onManageProviders).toHaveBeenCalledTimes(1);
  });

  it('collapses more than five affected titles behind Show all and Show fewer', async () => {
    const user = userEvent.setup({ delay: null });
    const titles = Array.from({ length: 7 }, (_, index) => ({
      entryId: `entry-${index + 1}`,
      mangaId: `manga-${index + 1}`,
      title: `Title ${index + 1}`,
    }));
    renderAffected(affectedState({ titles, hasRecentFailures: true }));

    const list = screen.getByRole('list', { name: 'Affected library titles' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(5);
    expect(screen.getByText('7 library titles use this provider')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Show all 7' }));
    expect(within(list).getAllByRole('listitem')).toHaveLength(7);
    expect(screen.getByText('Title 7')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Show fewer' }));
    expect(within(list).getAllByRole('listitem')).toHaveLength(5);
  });

  it('shows loading, error and retry states for affected titles', async () => {
    const user = userEvent.setup({ delay: null });
    renderAffected(affectedState({ isLoading: true, titles: [] }));
    expect(document.querySelectorAll('.animate-pulse').length).toBeGreaterThan(0);
    cleanup();

    const onRetry = vi.fn<() => void>();
    renderAffected(affectedState({ error: 'Local read failed.', titles: [], onRetry }));
    expect(screen.getByText('Could not load affected titles')).toBeVisible();
    expect(screen.getByText('Local read failed.')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});

describe('ProviderDetailPage update review', () => {
  it('names what the update adds in the section and the confirmation', async () => {
    const user = userEvent.setup({ delay: null });
    render(
      <ProviderDetailPage
        providerId="audit-provider"
        data={data}
        isLoading={false}
        isError={false}
        onToggleEnabled={vi.fn<(enabled: boolean) => void>()}
        onSaveSettings={() => {}}
        onRemove={() => {}}
        update={{
          check: {
            providerId: 'audit-provider',
            status: 'available',
            currentVersion: '1.0.0',
            remoteVersion: '1.1.0',
            checkedAt: '2026-01-01T00:00:00Z',
            requiresConfirmation: true,
            reviewReasons: ['domains'],
            additions: { domains: ['api.example.org'], permissions: [], contentFlags: [] },
          },
          isChecking: false,
          error: null,
          onCheck: () => {},
          onApply: () => {},
          isApplying: false,
        }}
      />,
    );

    expect(screen.getByText('api.example.org')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Update to v1.1.0' }));

    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('It reaches new network domains.');
    expect(dialog).toHaveTextContent('api.example.org');
  });
});
