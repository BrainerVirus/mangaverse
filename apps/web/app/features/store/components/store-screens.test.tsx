/**
 * @vitest-environment jsdom
 */
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ProviderUpdateCheck } from '@app/extensions';
import type * as RouterModule from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { LocaleScope } from '@/i18n/LocaleScope.js';
import { activateLocale } from '@/i18n/runtime.js';

import type { StoreActions } from '../model/store-actions.js';
import type { SourceFacts } from '../model/store-page.js';
import type { StoreSource } from '../model/store-source.js';
import { SHOP_STATES } from './shop/shop-fixtures.js';
import { SourceDetails } from './SourceDetails.js';
import { SourceReviewDialog, type SourceReviewDialogProps } from './SourceReviewDialog.js';
import { StoreDirectory } from './StoreDirectory.js';
import { StoreStatus } from './StoreStatus.js';

vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof RouterModule>()),
  useSearch: () => false,
  Link: ({ children, search, 'aria-label': label }: Record<string, unknown>) => (
    <a href={`?${JSON.stringify(search)}`} aria-label={label as string | undefined}>
      {children as ReactNode}
    </a>
  ),
}));

const show = (node: ReactNode) => render(<LocaleScope>{node}</LocaleScope>);
const actions = {
  install: vi.fn<(id: string) => void>(),
  explore: vi.fn<(id: string) => void>(),
  applyUpdate: vi.fn<(id: string) => void>(),
  reviewUpdate: vi.fn<(id: string) => void>(),
  check: vi.fn<(id: string) => void>(),
  refresh: vi.fn<(id: string) => void>(),
  updateApp: vi.fn<(id: string) => void>(),
  manage: vi.fn<(id: string) => void>(),
} satisfies StoreActions;
const FACTS: SourceFacts = {
  address: 'https://family.example/tinta.json',
  publisher: 'family',
  verified: true,
  permissions: ['network.http'],
  domains: ['tinta.example'],
  capabilities: ['discovery.search', 'metadata.pages'],
  contentFlags: { nsfw: false, suggestive: true, violence: false },
  checksum: 'a'.repeat(64),
  publishedAt: '2026-12-01T12:00:00Z',
  platforms: ['desktop', 'web'],
};

beforeAll(() => activateLocale('en'));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('StoreDirectory', () => {
  const directory = (sources: readonly StoreSource[]) =>
    show(<StoreDirectory sources={sources} contentLanguages={{ kind: 'only', tags: ['es'] }} />);

  it('keeps the multi-column grid on a sparse street so a lone row never stretches', () => {
    directory([SHOP_STATES.available]);
    const list = screen.getByRole('list');
    expect(list.className).toContain('@2xl:grid-cols-2');
    expect(list.className).toContain('@5xl:grid-cols-3');
    expect(list.className).toContain('@7xl:grid-cols-4');
  });

  it.each([
    ['available', 'Web & Desktop', 'ES · EN · Manga'],
    ['installed', 'Installed', 'ES · Manhwa'],
    ['update', 'Update', 'EN · Manga'],
    ['notResponding', 'Not responding', 'EN · Comic'],
    ['updateWhileBroken', 'Not responding', 'EN · Comic'],
    ['desktopOnly', 'Desktop only', 'RU · Manga'],
    ['adult', '+18', 'ES · EN · Manhwa'],
  ] as const)('a source that is %s is one plain line with "%s"', (key, badge, facts) => {
    const source = SHOP_STATES[key];
    directory([source]);
    const row = screen.getByRole('listitem');
    expect(within(row).getByRole('link')).toBeVisible();
    // Its details have what can be done.
    expect(within(row).queryByRole('button')).toBeNull();
    expect(row.querySelector('p')).toHaveTextContent(facts);
    expect(row.querySelector('span:last-child')?.textContent ?? '').toBe(badge);
  });

  it("puts the reader's language first and names every section", () => {
    directory([SHOP_STATES.desktopOnly, SHOP_STATES.installed]);
    const [first, second] = screen.getAllByRole('region');
    expect(first).toHaveAccessibleName('In Spanish');
    expect(within(second!).getByRole('link', { name: /^Volga Read/ })).toBeVisible();
    expect(second).toHaveAccessibleName('More languages');
  });

  it('keeps the store search input at 16px on mobile/coarse pointers to prevent iOS Safari auto-zoom', () => {
    directory([
      SHOP_STATES.available,
      SHOP_STATES.installed,
      SHOP_STATES.update,
      SHOP_STATES.notResponding,
    ]);
    const input = screen.getByRole('searchbox', { name: 'Find a shop' });
    expect(input).toHaveClass('text-base', 'md:pointer-fine:text-sm');
    expect(input).not.toHaveClass('text-sm');
  });
});

describe('SourceDetails', () => {
  const details = (
    source: StoreSource | null,
    { facts = FACTS, offline = false }: { facts?: SourceFacts; offline?: boolean } = {},
  ) => {
    const onSee = vi.fn<() => void>();
    show(
      <SourceDetails
        open
        docked={false}
        source={source}
        facts={source === null ? null : facts}
        others={source?.notRespondingSince ? { language: 'English', onSee } : undefined}
        actions={actions}
        offline={offline}
        busy={false}
        onClose={vi.fn<() => void>()}
        onSettled={vi.fn<() => void>()}
      />,
    );
    return { panel: screen.getByRole('dialog'), onSee };
  };

  it.each([
    ['available', 'Install Librería Tinta', 'install'],
    ['installed', 'Explore Kumo Scans', 'explore'],
    ['update', 'Update Hoshi Reader', 'applyUpdate'],
    ['updateToReview', 'Review Hoshi Reader', 'reviewUpdate'],
    ['notResponding', 'Check Faro Comics', 'check'],
    ['needsRefresh', 'Refresh Kumo Scans', 'refresh'],
    ['needsAppUpdate', 'Update the app Nube Toons', 'updateApp'],
    ['disabled', 'Settings Kumo Scans', 'manage'],
  ] as const)('a source that is %s offers "%s"', async (key, name, action) => {
    const source = SHOP_STATES[key];
    const { panel } = details(source);
    await userEvent.click(within(panel).getByRole('button', { name }));
    expect(actions[action]).toHaveBeenCalledExactlyOnceWith(source.id);
  });

  it('offline, an install waits and says why, and what is installed opens', () => {
    const install = details(SHOP_STATES.available, { offline: true }).panel;
    const button = within(install).getByRole('button', { name: /^Install / });
    expect(button).toBeDisabled();
    expect(button).toHaveTextContent('No connection');
    cleanup();
    const { panel } = details(SHOP_STATES.installed, { offline: true });
    expect(within(panel).getByRole('button', { name: /^Explore / })).toBeEnabled();
  });

  it('calls the publisher verified only when it is', () => {
    expect(details(SHOP_STATES.available).panel).toHaveTextContent('Verified publisher');
    cleanup();
    const { panel } = details(SHOP_STATES.external, { facts: { ...FACTS, verified: false } });
    expect(panel).not.toHaveTextContent(/verified/i);
  });

  it('says what the source can do, since when it is there and where it works', () => {
    const { panel } = details(SHOP_STATES.available);
    expect(panel).toHaveTextContent('Web & Desktop');
    const facts = within(panel).getByTestId('source-facts');
    for (const fact of ['Search, Page images', 'Dec 1, 2026', 'Web and desktop']) {
      expect(facts).toHaveTextContent(fact);
    }
  });

  it('hides the dual-platform badge when a warning sign takes priority', () => {
    const { panel } = details(SHOP_STATES.paused);
    expect(panel).toHaveTextContent('Paused');
    expect(panel).not.toHaveTextContent('Web & Desktop');
  });

  it("gives the owner's reason, and settings to uninstall a paused source", async () => {
    const { panel } = details(SHOP_STATES.paused);
    expect(panel).toHaveTextContent('The site is moving to a new address.');
    await userEvent.click(within(panel).getByRole('button', { name: 'Settings' }));
    expect(actions.manage).toHaveBeenCalledWith('faro');
  });

  it('says since when a source is down, also behind an update, and what else there is', async () => {
    const { panel, onSee } = details(SHOP_STATES.updateWhileBroken);
    expect(panel).toHaveTextContent('Since Feb 14, 2027. Your downloaded chapters');
    await userEvent.click(within(panel).getByRole('button', { name: 'See others in English' }));
    expect(onSee).toHaveBeenCalledOnce();
  });

  it('explains a link to a source the store does not have', () => {
    expect(details(null).panel).toHaveTextContent('This shop is not in the store');
  });

  it('presents as an iOS-style bottom sheet with drag handle on phone viewports', () => {
    const originalMatchMedia = window.matchMedia;
    window.matchMedia = vi.fn<(query: string) => MediaQueryList>((query) => ({
      matches: query === '(max-width: 599.98px)',
      media: query,
      onchange: null,
      addListener: vi.fn<() => void>(),
      removeListener: vi.fn<() => void>(),
      addEventListener: vi.fn<() => void>(),
      removeEventListener: vi.fn<() => void>(),
      dispatchEvent: vi.fn<() => boolean>(() => false),
    }));
    try {
      const { panel } = details(SHOP_STATES.available);
      expect(panel.querySelector('[data-sheet-surface="solid"]')).not.toBeNull();
      expect(panel.querySelector('[data-slot="sheet-handle"]')).not.toBeNull();
    } finally {
      window.matchMedia = originalMatchMedia;
    }
  });
});

describe('SourceReviewDialog', () => {
  const review = (overrides: Partial<SourceReviewDialogProps> = {}) => {
    const handlers = {
      onConfirm: vi.fn<() => void>(),
      onRetry: vi.fn<() => void>(),
      onClose: vi.fn<() => void>(),
    };
    show(
      <SourceReviewDialog
        open
        mode="install"
        source={SHOP_STATES.available}
        facts={FACTS}
        update={undefined}
        status="ready"
        {...handlers}
        {...overrides}
      />,
    );
    return { dialog: screen.getByRole('dialog'), ...handlers };
  };

  it('shows everything a reader has to know before installing', async () => {
    const { dialog, onConfirm } = review();
    for (const fact of [
      'https://family.example/tinta.json',
      'family',
      '1.1.0',
      'Spanish, English',
      'HTTP network',
      'tinta.example',
      'Suggestive',
      'Verified publisher',
      'Search, Page images',
      'a'.repeat(64),
    ]) {
      expect(dialog).toHaveTextContent(fact);
    }
    await userEvent.click(within(dialog).getByRole('button', { name: 'Install' }));
    expect(onConfirm).toHaveBeenCalledOnce();
  });

  it.each(['preparing', 'applying'] as const)('cannot be confirmed while %s', (status) => {
    const { dialog } = review({ status });
    expect(within(dialog).getByRole('button', { name: 'Install' })).toBeDisabled();
  });

  it('offers another try after a failure, but not for a source that is gone', async () => {
    const { dialog, onRetry } = review({ status: 'failed' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Try again' }));
    expect(onRetry).toHaveBeenCalledOnce();
    cleanup();
    const gone = review({ status: 'gone' }).dialog;
    expect(within(gone).queryByRole('button', { name: 'Try again' })).toBeNull();
    expect(within(gone).getByRole('button', { name: 'Install' })).toBeDisabled();
    expect(within(gone).getByRole('status')).toHaveTextContent('not offered right now');
  });

  it('offers another look, not the install, once the list has changed', async () => {
    const { dialog, onRetry } = review({ status: 'changed' });
    expect(within(dialog).queryByRole('button', { name: 'Install' })).toBeNull();
    expect(within(dialog).getByRole('status')).toHaveTextContent('The list has changed');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Review again' }));
    expect(onRetry).toHaveBeenCalledOnce();
  });

  it('names exactly what an update adds', () => {
    const update = {
      providerId: 'hoshi',
      checkedAt: '2027-01-01T00:00:00Z',
      status: 'available',
      currentVersion: '1.3.0',
      remoteVersion: '1.4.0',
      requiresConfirmation: true,
      reviewReasons: ['domains'],
      additions: { domains: ['images.example'], permissions: [], contentFlags: [] },
    } as unknown as ProviderUpdateCheck;
    const { dialog } = review({ mode: 'update', source: SHOP_STATES.updateToReview, update });
    expect(screen.getByTestId('update-additions')).toHaveTextContent(
      'It will connect to a new site.',
    );
    expect(dialog).toHaveTextContent('+ images.example');
    // Nothing it already had is called new.
    expect(within(dialog).getAllByText('Nothing new')).toHaveLength(2);
    expect(dialog).toHaveTextContent('1.3.0 → 1.4.0');
  });
});

describe('StoreStatus', () => {
  it('invites a signed-out reader to sign in, where there is an account service', () => {
    const { rerender } = show(
      <StoreStatus state="signed-out" canSignIn onRetry={vi.fn<() => void>()} />,
    );
    expect(screen.getByRole('link', { name: 'Sign in' })).toBeVisible();
    rerender(
      <LocaleScope>
        <StoreStatus state="signed-out" canSignIn={false} onRetry={vi.fn<() => void>()} />
      </LocaleScope>,
    );
    expect(screen.queryByRole('link')).toBeNull();
  });

  it.each(['offline', 'empty', 'failed'] as const)('%s never shows a code', (state) => {
    const { container } = show(
      <StoreStatus state={state} canSignIn onRetry={vi.fn<() => void>()} />,
    );
    expect(screen.getByRole('heading', { level: 2 })).toBeVisible();
    expect(container.textContent).not.toMatch(/\d{3}|error/i);
  });
});
