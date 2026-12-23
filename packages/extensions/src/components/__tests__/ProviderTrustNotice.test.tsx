// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toExtensionInstallId, toProviderId, type ProviderManifest } from '@app/shared';

import type {
  InstalledProviderSummary,
  ProviderDetailData,
  ProviderTrustSummary,
} from '../../types.js';
import { ExtensionsPage } from '../ExtensionsPage.js';
import { ProviderDetailPage } from '../ProviderDetailPage.js';
import { RecipeInstallDialog } from '../RecipeInstallDialog.js';
import { ProviderTrustBadge, ProviderTrustNotice } from '../ProviderTrustNotice.js';

/** Default state of an undecided unsigned row: held (proposal §6 runbook step 5). */
const UNSIGNED: ProviderTrustSummary = {
  trustClass: 'unsigned',
  decision: null,
  needsDecision: true,
  heldByDefault: true,
  refused: 'held',
  canReinstall: true,
  canDecline: true,
  canHold: false,
};
/** Signed rows keep S13 semantics: undecided, still running, all three choices. */
const SIGNED_UNVERIFIED: ProviderTrustSummary = {
  trustClass: 'signed-unverified',
  decision: null,
  needsDecision: true,
  heldByDefault: false,
  refused: null,
  canReinstall: true,
  canDecline: true,
  canHold: true,
};
const DECLINED: ProviderTrustSummary = {
  ...UNSIGNED,
  decision: 'declined',
  needsDecision: false,
  heldByDefault: false,
  refused: null,
  canDecline: false,
  canHold: true,
};
const HELD: ProviderTrustSummary = {
  ...UNSIGNED,
  decision: 'held',
  needsDecision: false,
  heldByDefault: false,
  refused: 'held',
  canDecline: true,
  canHold: false,
};
const REVOKED: ProviderTrustSummary = {
  trustClass: 'revoked',
  decision: null,
  needsDecision: false,
  heldByDefault: false,
  refused: 'revoked',
  canReinstall: true,
  canDecline: false,
  canHold: false,
};
const PAUSED: ProviderTrustSummary = {
  trustClass: 'signed-unverified',
  decision: null,
  needsDecision: true,
  heldByDefault: false,
  refused: 'paused',
  pausedReason: { en: 'The site is moving.', es: 'El sitio se muda.' },
  canReinstall: true,
  canDecline: true,
  canHold: true,
};
const BUNDLED: ProviderTrustSummary = {
  trustClass: 'official-bundled',
  decision: null,
  needsDecision: false,
  heldByDefault: false,
  refused: null,
  canReinstall: false,
  canDecline: false,
  canHold: false,
};
const TRUSTED: ProviderTrustSummary = { ...BUNDLED, trustClass: 'signed-trusted' };

describe('ProviderTrustBadge', () => {
  it.each([
    [UNSIGNED, 'On hold'],
    [SIGNED_UNVERIFIED, 'Unverified'],
    [DECLINED, 'Unverified'],
    [HELD, 'On hold'],
    [REVOKED, 'Revoked'],
    [PAUSED, 'Paused'],
    [BUNDLED, 'Built-in'],
  ])('labels %#', (trust, label) => {
    render(<ProviderTrustBadge trust={trust} />);
    expect(screen.getByTestId('provider-trust-badge')).toHaveTextContent(label);
  });

  it('shows nothing for a verified recipe or a fixture without trust data', () => {
    const { container } = render(
      <>
        <ProviderTrustBadge trust={TRUSTED} />
        <ProviderTrustBadge trust={undefined} />
      </>,
    );
    expect(container).toBeEmptyDOMElement();
  });
});

function renderNotice(trust: ProviderTrustSummary) {
  const onReinstall = vi.fn<() => void>();
  const onDecline = vi.fn<() => void>();
  const onHold = vi.fn<() => void>();
  render(
    <ProviderTrustNotice
      trust={trust}
      providerName="Edge"
      onReinstall={onReinstall}
      onDecline={onDecline}
      onHold={onHold}
    />,
  );
  return { onReinstall, onDecline, onHold };
}

describe('ProviderTrustNotice', () => {
  it('an undecided unsigned provider is held by default and offers keep and reinstall, not hold', async () => {
    const user = userEvent.setup({ delay: null });
    const { onReinstall, onDecline } = renderNotice(UNSIGNED);
    const notice = screen.getByTestId('provider-trust-notice');
    expect(within(notice).getByText('Unsigned provider on hold')).toBeInTheDocument();
    expect(within(notice).getByText(/without a publisher signature/)).toBeInTheDocument();
    expect(within(notice).getByText(/stay readable/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Put on hold' })).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Reinstall from a signed source' }));
    expect(onReinstall).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole('button', { name: 'Keep as is' }));
    expect(onDecline).toHaveBeenCalledTimes(1);
  });

  it('a signed-unverified provider keeps S13 semantics: runs until held, all three choices', () => {
    renderNotice(SIGNED_UNVERIFIED);
    expect(screen.getByText('Unverified provider')).toBeInTheDocument();
    expect(screen.getAllByRole('button').map((button) => button.textContent)).toEqual([
      'Reinstall from a signed source',
      'Keep as is',
      'Put on hold',
    ]);
  });

  it('a paused source says why and offers nothing to do', () => {
    renderNotice(PAUSED);
    expect(screen.getByText('Source paused')).toBeInTheDocument();
    expect(screen.getByText('The site is moving.')).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('a paused source without a readable reason still explains the pause', () => {
    renderNotice({ ...PAUSED, pausedReason: null });
    expect(screen.getByText(/stay readable/)).toBeInTheDocument();
  });

  it('asks for confirmation before a hold and only then calls it', async () => {
    const user = userEvent.setup({ delay: null });
    const { onHold } = renderNotice(DECLINED);
    await user.click(screen.getByRole('button', { name: 'Put on hold' }));
    expect(onHold).not.toHaveBeenCalled();
    const dialog = await screen.findByTestId('provider-hold-dialog');
    expect(within(dialog).getByText('Put Edge on hold?')).toBeInTheDocument();
    expect(within(dialog).getByText(/does not lift\s+the hold/)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Close' })).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Put on hold' }));
    expect(onHold).toHaveBeenCalledTimes(1);
  });

  it('renders the supplied close label on the hold confirmation', async () => {
    const user = userEvent.setup({ delay: null });
    render(
      <ProviderTrustNotice
        trust={DECLINED}
        providerName="Edge"
        onHold={() => {}}
        labels={{ close: 'Cerrar', putOnHold: 'Poner en espera' }}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Poner en espera' }));
    const dialog = await screen.findByTestId('provider-hold-dialog');
    expect(within(dialog).getByRole('button', { name: 'Cerrar' })).toBeInTheDocument();
  });

  it('after a decline keeps reinstall and hold but not keep', () => {
    renderNotice(DECLINED);
    expect(screen.getByText('Kept as unverified')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Keep as is' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Put on hold' })).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Reinstall from a signed source' }),
    ).toBeInTheDocument();
  });

  it('a provider the user held explains the refusal and offers reinstall or keep', () => {
    renderNotice(HELD);
    expect(screen.getByText('Provider on hold')).toBeInTheDocument();
    expect(screen.getByText(/stay readable/)).toBeInTheDocument();
    expect(screen.getAllByRole('button').map((button) => button.textContent)).toEqual([
      'Reinstall from a signed source',
      'Keep as is',
    ]);
  });

  it('a hold recorded before the key became trusted still offers Keep and Reinstall, and Keep is wired', async () => {
    const user = userEvent.setup({ delay: null });
    const { onDecline, onReinstall } = renderNotice({
      ...HELD,
      trustClass: 'signed-trusted',
      canReinstall: true,
      canDecline: true,
    });
    expect(screen.getByText('Provider on hold')).toBeInTheDocument();
    expect(
      screen.getByText(/Trusting its publisher key later does not lift the hold/),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Keep as is' }));
    expect(onDecline).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole('button', { name: 'Reinstall from a signed source' }));
    expect(onReinstall).toHaveBeenCalledTimes(1);
  });

  it('a held code manifest names only the Keep exit it actually has', () => {
    renderNotice({ ...UNSIGNED, canReinstall: false });
    expect(screen.getByText(/Keep it as it is to use it\./)).toBeInTheDocument();
    expect(screen.queryByText(/reinstall/i)).toBeNull();
    expect(screen.getAllByRole('button').map((button) => button.textContent)).toEqual([
      'Keep as is',
    ]);
  });

  it('a revoked provider is a destructive notice with reinstall only, never keep', () => {
    renderNotice(REVOKED);
    const notice = screen.getByTestId('provider-trust-notice');
    expect(notice.className).toContain('border-destructive');
    expect(within(notice).getByText('Provider revoked')).toBeInTheDocument();
    expect(screen.getAllByRole('button').map((button) => button.textContent)).toEqual([
      'Reinstall from a signed source',
    ]);
  });

  it('a user-held provider without a reinstall path names only Keep as the exit', async () => {
    const user = userEvent.setup({ delay: null });
    const onDecline = vi.fn<() => void>();
    render(
      <ProviderTrustNotice
        trust={{ ...HELD, canReinstall: false }}
        providerName="Edge"
        onDecline={onDecline}
      />,
    );

    expect(screen.getByText('Provider on hold')).toBeInTheDocument();
    expect(
      screen.getByText(/You put it on hold, so new provider calls are refused until you keep it\./),
    ).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Reinstall from a signed source' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Keep as is' }));
    expect(onDecline).toHaveBeenCalledTimes(1);
  });

  it('a declined key without a reinstall path explains the remaining hold exit and its confirmation copy', async () => {
    const user = userEvent.setup({ delay: null });
    const onHold = vi.fn<() => void>();
    render(
      <ProviderTrustNotice
        trust={{ ...DECLINED, canReinstall: false }}
        providerName="Edge"
        onHold={onHold}
      />,
    );

    expect(screen.getByText('Kept as unverified')).toBeInTheDocument();
    expect(
      screen.getByText(/You chose to keep it as it is\. You can still put it on hold\./),
    ).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Reinstall from a signed source' })).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Put on hold' }));
    const dialog = await screen.findByTestId('provider-hold-dialog');
    expect(within(dialog).getByText(/until you keep it\./)).toBeVisible();
    expect(within(dialog).queryByText(/reinstall/)).toBeNull();
    await user.click(within(dialog).getByRole('button', { name: 'Put on hold' }));
    expect(onHold).toHaveBeenCalledTimes(1);
  });

  it('a notice with no offered action still explains the state without an empty action row', () => {
    renderNotice({
      ...DECLINED,
      canReinstall: false,
      canDecline: false,
      canHold: false,
    });

    const notice = screen.getByTestId('provider-trust-notice');
    expect(within(notice).getByText('Kept as unverified')).toBeInTheDocument();
    expect(within(notice).queryAllByRole('button')).toHaveLength(0);
  });

  it('renders nothing for the bundled provider or a verified recipe', () => {
    renderNotice(BUNDLED);
    renderNotice(TRUSTED);
    expect(screen.queryByTestId('provider-trust-notice')).toBeNull();
  });
});

const manifest: ProviderManifest = {
  id: toProviderId('edge'),
  name: 'Edge',
  version: '1.0.0',
  source: { url: 'https://example.com' },
  compatibility: { platforms: ['desktop'] },
  capabilities: { 'discovery.search': true },
  permissions: ['network.http'],
  languages: ['en'],
  contentFlags: { nsfw: false, suggestive: false, violence: false },
};

describe('trust state on the provider list and detail page', () => {
  it('badges each listed row by its trust state', () => {
    const base: InstalledProviderSummary = {
      id: 'a',
      name: 'A',
      version: '1.0.0',
      enabled: true,
      health: 'ok',
      sourceUrl: 'https://example.com',
      languages: ['en'],
      capabilityCount: 1,
      isRecipe: true,
      recipeWebBlocked: false,
    };
    render(
      <ExtensionsPage
        data={{
          providers: [
            { ...base, id: 'mangadex', name: 'MangaDex', isRecipe: false, trust: BUNDLED },
            { ...base, id: 'held', name: 'Held', trust: HELD },
            { ...base, id: 'revoked', name: 'Revoked one', trust: REVOKED },
          ],
          registries: [],
        }}
        isLoading={false}
        isError={false}
        onOpenProvider={() => {}}
        onInstallProvider={() => {}}
        onInstallRecipe={() => {}}
        onImportRegistry={() => {}}
        onTrustPublisherKey={() => {}}
        onExportExtensions={() => {}}
        onToggleEnabled={() => {}}
      />,
    );
    const nav = screen.getByRole('navigation', { name: 'Installed providers' });
    const labels = within(nav)
      .getAllByTestId('provider-trust-badge')
      .map((badge) => badge.textContent);
    expect(labels).toEqual(['Built-in', 'On hold', 'Revoked']);
  });

  it('the detail page shows the badge and the notice with wired actions', async () => {
    const user = userEvent.setup({ delay: null });
    const onDecline = vi.fn<() => void>();
    const data: ProviderDetailData = {
      provider: {
        id: toExtensionInstallId('edge'),
        manifest,
        sourceUrl: 'https://example.com',
        installedVersion: '1.0.0',
        enabled: true,
        installedAt: '2026-01-01T00:00:00.000Z',
        state: 'installed',
        health: 'ok',
        warnings: [],
      },
      capabilities: [],
      permissions: [],
      settings: {},
      trust: UNSIGNED,
    };
    render(
      <ProviderDetailPage
        providerId="edge"
        data={data}
        isLoading={false}
        isError={false}
        onToggleEnabled={() => {}}
        onSaveSettings={() => {}}
        onRemove={() => {}}
        trustActions={{ onDecline }}
      />,
    );
    expect(screen.getAllByTestId('provider-trust-badge')[0]).toHaveTextContent('On hold');
    // Only wired actions render: no reinstall or hold handler was passed.
    expect(screen.queryByRole('button', { name: 'Reinstall from a signed source' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Keep as is' }));
    expect(onDecline).toHaveBeenCalledTimes(1);
  });
});

describe('recipe dialog in reinstall mode', () => {
  it('states the same-provider, full-verification rule before any review', () => {
    render(
      <RecipeInstallDialog
        open
        onOpenChange={() => {}}
        review={null}
        isLoading={false}
        errorMessage={null}
        onReviewText={() => {}}
        onReviewUrl={() => {}}
        onReviewFile={() => {}}
        onConfirm={() => {}}
        onCancel={() => {}}
        reinstall={{ providerName: 'Edge' }}
      />,
    );
    const notice = screen.getByTestId('recipe-reinstall-notice');
    expect(within(notice).getByText('Reinstall Edge')).toBeInTheDocument();
    expect(within(notice).getByText(/signed recipe for this same provider/)).toBeInTheDocument();
  });
});
