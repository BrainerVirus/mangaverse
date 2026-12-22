/**
 * @vitest-environment jsdom
 */
import { describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { getDefaultAppSettings, getDefaultReaderSettings } from '@app/shared';
import { AppSettingsPage } from '@/features/settings/components/AppSettingsPage';
import { ReaderSettingsPage } from '@/features/settings/components/ReaderSettingsPage';
import { BackupPage } from '@/features/backup/components/BackupPage';
import { StoragePage } from '@/features/storage/components/StoragePage';
import { DiagnosticsPage } from '@/features/diagnostics/components/DiagnosticsPage';
import { ThemeCustomizationPage } from '@/features/theme/components/ThemeCustomizationPage';
import { ThemeEditorLoading } from '@/features/theme/components/ThemeEditorPage';
import { OnboardingPage } from '@/features/onboarding/components/OnboardingPage';
import { setInAppReducedMotionPreference } from '@app/design-system/motion';
import { DiscoverPage } from '@/features/search/components/DiscoverPage';
import { DISCOVER_PREVIEW_SIZE } from '@/features/search/discover-sizes';
import { SearchPage } from '@/features/search/components/SearchPage';
import { MangaDetailPage } from '@/features/library/components/MangaDetailPage';

/**
 * The shell of a page: the frame and the section it opens, plus the heading and description.
 * A loading render that keeps all of it lands the header, spacing and width where the loaded
 * page draws them, so only the async region can move.
 */
function shellOf(container: HTMLElement) {
  const frame = container.querySelector('[data-page-container]');
  const section = frame?.querySelector('section');
  return {
    variant: frame?.getAttribute('data-page-container'),
    frameClass: frame?.className,
    sectionLabel: section?.getAttribute('aria-label'),
    sectionClass: section?.className,
    title: container.querySelector('h1')?.textContent,
    description: container.querySelector('[data-page-header] p')?.textContent,
  };
}

const noop = () => {};

describe('settings-style pages while their data loads', () => {
  it('App settings keeps its header and frame and loads only the sections', () => {
    const loading = render(
      <AppSettingsPage settings={undefined} isLoading isError={false} onChange={noop} />,
    );
    expect(screen.getByRole('heading', { level: 1, name: 'App settings' })).toBeInTheDocument();
    expect(screen.getByText(/Global preferences for content/)).toBeInTheDocument();
    expect(loading.container.querySelectorAll('.animate-pulse').length).toBeGreaterThan(0);
    const during = shellOf(loading.container);
    cleanup();

    const loaded = render(
      <AppSettingsPage
        settings={getDefaultAppSettings()}
        isLoading={false}
        isError={false}
        onChange={noop}
      />,
    );
    expect(shellOf(loaded.container)).toEqual(during);
  });

  it('Reader settings keeps its header and frame, and the title-scope reset action', () => {
    const titleScope = { onReset: noop };
    const loading = render(
      <ReaderSettingsPage
        settings={undefined}
        isLoading
        isError={false}
        onChange={noop}
        titleScope={titleScope}
      />,
    );
    expect(screen.getByRole('heading', { level: 1, name: 'Reader settings' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reset title settings' })).toBeInTheDocument();
    const during = shellOf(loading.container);
    cleanup();

    const loaded = render(
      <ReaderSettingsPage
        settings={getDefaultReaderSettings()}
        isLoading={false}
        isError={false}
        onChange={noop}
        titleScope={titleScope}
      />,
    );
    expect(shellOf(loaded.container)).toEqual(during);
  });

  it('Backup keeps its header and frame while the sections load', () => {
    const props = {
      isError: false,
      onExport: noop,
      onSelectFile: noop,
      onRestore: noop,
      onClearPreview: noop,
      onDismissRestoreStatus: noop,
    };
    const loading = render(<BackupPage {...props} isLoading />);
    expect(screen.getByRole('heading', { level: 1, name: 'Backup & Restore' })).toBeInTheDocument();
    const during = shellOf(loading.container);
    cleanup();

    const loaded = render(<BackupPage {...props} isLoading={false} />);
    expect(shellOf(loaded.container)).toEqual(during);
  });

  it('Storage keeps its header with the refresh action present but disabled', () => {
    render(
      <StoragePage
        isLoading
        isError={false}
        summary={null}
        capabilities={{} as never}
        onRefresh={noop}
        onClear={noop}
        onRequestPersistentStorage={noop}
        onRetryDownload={noop}
        onRemoveDownload={noop}
        onDismissActionStatus={noop}
      />,
    );

    expect(screen.getByRole('heading', { level: 1, name: 'Storage' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Refresh storage' })).toBeDisabled();
  });

  it('Diagnostics keeps its header with refresh and copy present but disabled', () => {
    render(
      <DiagnosticsPage
        isLoading
        isError={false}
        report={null}
        capabilities={{} as never}
        onRefresh={noop}
        onCopyReport={noop}
      />,
    );

    expect(screen.getByRole('heading', { level: 1, name: 'Diagnostics' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Refresh diagnostics' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Copy report' })).toBeDisabled();
  });

  it('Diagnostics keeps the loading shell while the report is still being fetched', () => {
    // The route stops holding the database before the report query resolves; the page must
    // not paint the "unavailable" error for that window, or the event log below it jumps.
    render(
      <DiagnosticsPage
        isLoading={false}
        isError={false}
        report={null}
        capabilities={{} as never}
        onRefresh={noop}
        onCopyReport={noop}
      />,
    );

    expect(screen.getByRole('heading', { level: 1, name: 'Diagnostics' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Refresh diagnostics' })).toBeDisabled();
    expect(screen.queryByText('Diagnostics unavailable')).not.toBeInTheDocument();
  });

  it('Theme keeps its heading and description while presets load', () => {
    render(
      <ThemeCustomizationPage settings={undefined} isLoading isError={false} onChange={noop} />,
    );

    expect(screen.getByRole('heading', { level: 1, name: 'Theme' })).toBeInTheDocument();
    expect(screen.getByText(/Choose a visual preset/)).toBeInTheDocument();
  });

  it('Theme editor keeps its heading and Cancel live (it only navigates); Duplicate and Save wait for the draft', () => {
    const onCancel = vi.fn<() => void>();
    render(<ThemeEditorLoading onCancel={onCancel} />);

    expect(screen.getByRole('heading', { level: 1, name: 'Theme editor' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Duplicate' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Save theme' })).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('Onboarding keeps its step list and footer around the loading step without a skip action', () => {
    setInAppReducedMotionPreference(true);
    render(
      <OnboardingPage
        state={undefined}
        themeSettings={undefined}
        appSettings={undefined}
        readerSettings={undefined}
        isLoading
        isError={false}
        onThemeChange={noop}
        onAppSettingsChange={noop}
        onReaderSettingsChange={noop}
        onBack={noop}
        onNext={noop}
        onFinish={noop}
      />,
    );

    expect(screen.getByRole('navigation', { name: 'Onboarding steps' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /skip/i })).toBeNull();
    expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
    setInAppReducedMotionPreference(false);
  });
});

describe('browse pages while their rows load', () => {
  const discoverProps = {
    selectedProviderId: null,
    expandedSection: null,
    isError: false,
    onSelectProvider: noop,
    onOpenManga: noop,
    onSeeAllSection: noop,
    onBackFromSection: noop,
  };

  it('Discover keeps its header and puts a tab strip, a Spotlight skeleton and rail skeletons under it', () => {
    const { container } = render(<DiscoverPage {...discoverProps} data={undefined} isLoading />);

    expect(screen.getByRole('heading', { level: 1, name: 'Discover' })).toBeInTheDocument();
    expect(container.querySelector('[data-discover-loading]')).not.toBeNull();
    // One Spotlight cover skeleton plus five one-row rail skeletons of cover cards.
    expect(container.querySelectorAll('[data-discover-loading] .aspect-2\\/3')).toHaveLength(
      1 + 5 * DISCOVER_PREVIEW_SIZE,
    );
    expect(container.querySelectorAll('[data-discover-loading] [data-rail]')).toHaveLength(5);
    expect(
      container.querySelectorAll('[data-discover-loading] [data-testid="discover-grid-skeleton"]'),
    ).toHaveLength(5);
  });

  it('Discover’s placeholder rails use the geometry of the section rails that replace them', () => {
    const { container: loading } = render(
      <DiscoverPage {...discoverProps} data={undefined} isLoading />,
    );
    const placeholderRail = loading.querySelector(
      '[data-discover-loading] [data-testid="discover-grid-skeleton"] [data-rail]',
    );
    const placeholderClass = placeholderRail?.className;
    const placeholderItemClass =
      placeholderRail?.querySelector('[data-slot="rail-item"]')?.className;
    cleanup();

    const manga = {
      id: 'manga-1',
      canonicalTitle: 'One',
      alternativeTitles: [],
      authors: [],
      artists: [],
      tags: [],
      status: 'ongoing',
      contentRating: 'safe',
      providerMappings: [],
      defaultProviderMappingId: 'map-1',
      merged: false,
    } as never;
    const { container: loaded } = render(
      <DiscoverPage
        {...discoverProps}
        isLoading={false}
        data={{
          providers: [
            {
              providerId: 'p',
              providerName: 'Provider',
              sections: [
                { id: 'popular', title: 'Popular', capability: 'popular', results: [manga] },
              ],
            },
          ],
        }}
      />,
    );
    const section = loaded.querySelector('[data-testid="discover-section-popular"]');
    const loadedRail = section?.querySelector('[data-rail]');

    expect(placeholderClass).toBeDefined();
    expect(loadedRail?.className).toBe(placeholderClass);
    expect(loadedRail?.querySelector('[data-slot="rail-item"]')?.className).toBe(
      placeholderItemClass,
    );
    // Both skeletons and loaded cards reserve the same two-line title box, so a wrapping
    // title cannot change the rail height when results replace the skeleton.
    const placeholderTitleBox = placeholderRail?.querySelector('[data-slot="rail-item"] > div');
    const loadedTitleBox = loadedRail?.querySelector('[data-slot="rail-item"] > div');
    expect(placeholderTitleBox?.className).toContain('[&_.type-label]:min-h-8.75');
    expect(loadedTitleBox?.className).toBe(placeholderTitleBox?.className);
    expect(loadedRail?.querySelectorAll('[data-slot="rail-item"]')).toHaveLength(1);
  });

  it('Search with no query keeps its header and input and shows no placeholder to wait on', () => {
    const { container } = render(
      <SearchPage
        data={undefined}
        isLoading
        isError={false}
        viewState={{ query: '' }}
        onViewStateChange={noop}
        onOpenManga={noop}
      />,
    );

    expect(screen.getByRole('heading', { level: 1, name: 'Search' })).toBeInTheDocument();
    expect(screen.getByRole('searchbox', { name: 'Search manga' })).toBeEnabled();
    expect(container.querySelectorAll('.animate-pulse')).toHaveLength(0);
  });

  it('Search with a query keeps its header and input and shows the results placeholder', () => {
    const { container } = render(
      <SearchPage
        data={undefined}
        isLoading
        isError={false}
        viewState={{ query: 'berserk' }}
        onViewStateChange={noop}
        onOpenManga={noop}
      />,
    );

    expect(screen.getByRole('searchbox', { name: 'Search manga' })).toHaveValue('berserk');
    expect(container.querySelectorAll('.aspect-2\\/3').length).toBeGreaterThan(0);
  });
});

describe('manga detail while the title loads', () => {
  it('keeps Back and the header’s boxes: a 2:3 cover, the summary lines and the chapter list', () => {
    const onBack = vi.fn<() => void>();
    const { container } = render(
      <MangaDetailPage
        mangaId={'manga-1' as never}
        data={undefined}
        isLoading
        isError={false}
        onBack={onBack}
        onOpenChapter={noop}
      />,
    );

    expect(screen.getByRole('button', { name: 'Back' })).toBeEnabled();
    const header = container.querySelector('[data-detail-header]');
    expect(header?.querySelector('.aspect-2\\/3')).not.toBeNull();
    // The skeleton is the loaded hero's own grid: a 112px cover column beside the title on a
    // phone (the cover box fills its cell), reflowing with the container as the page does.
    expect(header?.className).toContain('grid-cols-[7rem_minmax(0,1fr)]');
    expect(header?.className).toContain('@4xl:grid-cols-[18.75rem_minmax(0,1fr)]');
    expect(header?.querySelector('[data-detail-cover]')).not.toBeNull();
    expect(header?.querySelector('[data-detail-actions]')).not.toBeNull();
    // Back sits above the hero, outside the title block, as it does once the title loads.
    expect(header?.querySelector('[data-page-header]')).not.toContainElement(
      screen.getByRole('button', { name: 'Back' }),
    );
    expect(header).not.toContainElement(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByRole('region', { name: 'Manga details' })).toHaveAttribute(
      'aria-busy',
      'true',
    );
    expect(screen.queryByText('Manga not found')).not.toBeInTheDocument();
  });
});
