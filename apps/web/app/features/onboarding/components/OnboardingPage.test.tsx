/**
 * @vitest-environment jsdom
 */
import { describe, expect, it, vi, afterEach, beforeEach } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { getDefaultAppSettings, getDefaultReaderSettings } from '@app/shared';
import type { AppSettings, ReaderSettings, ThemeSettings } from '@app/shared';
import { getDefaultThemeSettings, MANGA_THEME_IDS, getThemePreset } from '@/features/theme';
import { languageOptionsFor } from '@/lib/language-options.js';
import { setInAppReducedMotionPreference } from '@app/design-system/motion';

import {
  OnboardingPage,
  type OnboardingPageProps,
  type OnboardingTarget,
} from './OnboardingPage.js';

const gate = vi.hoisted(() => ({ isOn: false }));
vi.mock('@/lib/store-gate.js', () => ({ isStoreOn: () => gate.isOn }));
import { getDefaultOnboardingState } from '../onboarding-state.js';
import type { OnboardingState, OnboardingStepId } from '../types.js';

const baseProps: OnboardingPageProps = {
  state: getDefaultOnboardingState(),
  themeSettings: getDefaultThemeSettings(),
  appSettings: getDefaultAppSettings(),
  readerSettings: getDefaultReaderSettings(),
  isLoading: false,
  isError: false,
  onThemeChange: vi.fn<(next: ThemeSettings) => void>(),
  onAppSettingsChange: vi.fn<(next: AppSettings) => void>(),
  onReaderSettingsChange: vi.fn<(patch: Partial<ReaderSettings>) => void>(),
  onBack: vi.fn<() => void>(),
  onNext: vi.fn<() => void>(),
  onFinish: vi.fn<(target: OnboardingTarget) => void>(),
};

function stateAt(currentStep: OnboardingStepId): OnboardingState {
  return {
    ...getDefaultOnboardingState(),
    status: 'in_progress',
    currentStep,
    completedSteps: ['welcome'],
  };
}

// UI SDK's radio presence reads getAnimations(); jsdom has no Web Animations.
Object.defineProperty(Element.prototype, 'getAnimations', {
  configurable: true,
  value: () => [],
});

describe('OnboardingPage', () => {
  beforeEach(() => {
    setInAppReducedMotionPreference(true);
  });
  afterEach(() => {
    cleanup();
    setInAppReducedMotionPreference(false);
    vi.clearAllMocks();
  });

  it('renders the step-local masthead, single step label, footer progress and edit note without a skip action', () => {
    render(<OnboardingPage {...baseProps} />);

    expect(screen.getByRole('heading', { name: 'Welcome to MangaVerse' })).toBeInTheDocument();
    expect(screen.getByText('MangaVerse')).toBeInTheDocument();
    expect(document.querySelector('[data-onboarding-masthead]')).not.toBeNull();
    expect(document.querySelector('[data-onboarding-header]')).toBeNull();
    expect(document.querySelector('[data-onboarding-band]')).toBeNull();
    expect(document.querySelector('[data-onboarding-band-body]')).toBeNull();
    const progressbar = screen.getByRole('progressbar', { name: 'Onboarding progress' });
    expect(progressbar).toHaveAttribute('aria-valuemin', '1');
    expect(progressbar).toHaveAttribute('aria-valuenow', '1');
    expect(progressbar).toHaveAttribute('aria-valuemax', '6');
    expect(progressbar.querySelectorAll('[data-onboarding-progress-segment]')).toHaveLength(6);
    const stepLabel = document.querySelector('[data-onboarding-step-label]');
    expect(stepLabel).not.toBeNull();
    expect(stepLabel?.textContent).toBe('Step 1 of 6 · Welcome');
    expect(document.body.textContent?.match(/Step 1 of 6 ·/g)).toHaveLength(1);
    expect(document.querySelector('[data-onboarding-footer]')).not.toBeNull();

    const steps = within(screen.getByRole('navigation', { name: 'Onboarding steps' })).getAllByRole(
      'listitem',
    );
    expect(steps.map((step) => step.textContent)).toEqual([
      'Welcome',
      'Appearance',
      'Reading',
      'Languages',
      'Sources',
      'Ready',
    ]);
    expect(steps[0]).toHaveAttribute('aria-current', 'step');

    expect(screen.getByRole('button', { name: 'Get started' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: /skip/i })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Back' })).toBeNull();
    expect(document.querySelector('main')).toBeNull();
    expect(screen.getByRole('region', { name: 'Onboarding' })).toBeInTheDocument();

    const pet = document.querySelector('[data-slot="theme-pet"]');
    expect(pet).not.toBeNull();
    expect(pet).toHaveAttribute('data-scene', 'welcome');
    expect(pet).toHaveAttribute('aria-hidden', 'true');
    expect(pet).toHaveAttribute('data-motion', 'still');
    expect(
      document.querySelectorAll('[data-onboarding-pet="welcome"] svg[viewBox="0 0 100 150"]'),
    ).toHaveLength(3);

    expect(screen.getByText('Every choice stays editable in Settings.')).toBeInTheDocument();
    expect(screen.queryByText(/replay/i)).toBeNull();
    expect(screen.getByText('Works offline')).toBeInTheDocument();
    expect(screen.getByText('Private by default')).toBeInTheDocument();
    expect(screen.getByText('Sources you choose')).toBeInTheDocument();
  });

  it('keeps the same chrome while setup loads with disabled controls', () => {
    render(<OnboardingPage {...baseProps} isLoading />);

    expect(screen.getByRole('navigation', { name: 'Onboarding steps' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /skip/i })).toBeNull();
    expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
  });

  it('moves focus to the new h1 and announces the step politely after Continue and Back', async () => {
    const user = userEvent.setup();
    const onNext = vi.fn<() => void>();
    const { rerender } = render(<OnboardingPage {...baseProps} onNext={onNext} />);

    await user.click(screen.getByRole('button', { name: 'Get started' }));
    expect(onNext).toHaveBeenCalledOnce();

    rerender(<OnboardingPage {...baseProps} onNext={onNext} state={stateAt('appearance')} />);
    const heading = screen.getByRole('heading', { level: 1, name: 'Make it yours' });
    expect(heading).toHaveFocus();
    expect(screen.getByRole('status')).toHaveTextContent('Step 2 of 6: Appearance');
    expect(
      within(screen.getByRole('navigation', { name: 'Onboarding steps' })).getByText('Appearance'),
    ).toHaveAttribute('aria-current', 'step');

    await user.click(screen.getByRole('button', { name: 'Back' }));
    rerender(<OnboardingPage {...baseProps} state={getDefaultOnboardingState()} />);
    expect(screen.getByRole('heading', { level: 1, name: 'Welcome to MangaVerse' })).toHaveFocus();
  });

  it('triggers Continue on Enter outside fields and leaves Escape alone', async () => {
    const user = userEvent.setup();
    const onNext = vi.fn<() => void>();
    const onBack = vi.fn<() => void>();
    render(
      <OnboardingPage
        {...baseProps}
        state={stateAt('appearance')}
        onNext={onNext}
        onBack={onBack}
      />,
    );

    screen.getByRole('heading', { level: 1 }).focus();
    await user.keyboard('{Enter}');
    expect(onNext).toHaveBeenCalledOnce();

    await user.keyboard('{Escape}');
    expect(onBack).not.toHaveBeenCalled();
  });

  it('does not trigger Continue on Enter while focus is in a combobox', async () => {
    const user = userEvent.setup();
    const onNext = vi.fn<() => void>();
    render(
      <OnboardingPage
        {...baseProps}
        state={stateAt('languages')}
        appSettings={{
          ...getDefaultAppSettings(),
          contentLanguages: { kind: 'only', tags: ['en'] },
        }}
        onNext={onNext}
      />,
    );

    const input = screen.getByRole('combobox', { name: 'Add a language' });
    await user.click(input);
    await user.keyboard('{Escape}{Enter}');
    expect(onNext).not.toHaveBeenCalled();
  });

  describe('Appearance', () => {
    it('shows the 7 manga themes with Hanko Pop selected and marked Default, no legacy preset tiles', () => {
      render(<OnboardingPage {...baseProps} state={stateAt('appearance')} />);

      const tiles = screen.getAllByRole('button', { name: /^Select .+ theme$/ });
      expect(tiles).toHaveLength(MANGA_THEME_IDS.length);
      for (const themeId of MANGA_THEME_IDS) {
        const name = getThemePreset(themeId).name;
        expect(screen.getByRole('button', { name: `Select ${name} theme` })).toBeInTheDocument();
      }
      expect(screen.queryByRole('button', { name: /Select Sakura theme/ })).toBeNull();
      expect(screen.queryByRole('button', { name: /Select Minimal Dark theme/ })).toBeNull();
      const hankoTile = screen.getByRole('button', { name: 'Select Hanko Pop theme' });
      expect(hankoTile.querySelector('[data-theme-preview]')).toHaveAttribute(
        'preserveAspectRatio',
        'none',
      );
      expect(hankoTile.querySelector('[data-theme-name]')?.parentElement?.className).not.toContain(
        'px-1',
      );

      const selected = screen.getByRole('button', { name: 'Select Hanko Pop theme' });
      expect(selected).toHaveAttribute('aria-pressed', 'true');
      expect(within(selected).getByText('Default')).toBeInTheDocument();
      const names = document.querySelectorAll('[data-theme-name]');
      expect([...names].map((node) => node.getAttribute('data-theme-name'))).toEqual([
        ...MANGA_THEME_IDS,
      ]);
      expect(screen.getByText(/classic themes are under Settings → Theme/)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Reset to Hanko Pop' })).toBeNull();
    });

    it('selects a theme live through onThemeChange without a legacy preset tile', async () => {
      const user = userEvent.setup();
      const onThemeChange = vi.fn<(next: ThemeSettings) => void>();
      render(
        <OnboardingPage
          {...baseProps}
          state={stateAt('appearance')}
          onThemeChange={onThemeChange}
        />,
      );

      await user.click(screen.getByRole('button', { name: 'Select Mecha Draft theme' }));
      expect(onThemeChange).toHaveBeenCalledWith(
        expect.objectContaining({ themeId: 'mecha-draft' }),
      );
    });

    it('shows the Appearance radio rows with swatches and descriptions', () => {
      render(<OnboardingPage {...baseProps} state={stateAt('appearance')} />);

      const group = screen.getByRole('radiogroup', { name: 'Appearance' });
      expect(group).toBeVisible();
      expect(screen.getAllByRole('radio').map((radio) => radio.getAttribute('aria-label'))).toEqual(
        ['Light', 'Dark', 'System'],
      );
      expect(screen.getByText('Bright pages, dark ink')).toBeInTheDocument();
      expect(screen.getByText('Low-glare surfaces for night reading')).toBeInTheDocument();
      expect(screen.getByText("Follows your device's light or dark setting")).toBeInTheDocument();
      expect(document.querySelectorAll('[data-appearance-swatch]')).toHaveLength(3);
      expect(screen.getByRole('radio', { name: 'Light' })).toHaveAttribute('aria-checked', 'true');
    });

    it('maps Light / Dark / System onto the foundation appearance model', async () => {
      const user = userEvent.setup();
      const onThemeChange = vi.fn<(next: ThemeSettings) => void>();
      render(
        <OnboardingPage
          {...baseProps}
          state={stateAt('appearance')}
          onThemeChange={onThemeChange}
        />,
      );

      await user.click(screen.getByRole('radio', { name: 'Dark' }));
      expect(onThemeChange).toHaveBeenLastCalledWith(
        expect.objectContaining({ appearance: 'dark', dark: true }),
      );

      await user.click(screen.getByRole('radio', { name: 'System' }));
      expect(onThemeChange).toHaveBeenLastCalledWith(
        expect.objectContaining({ appearance: 'system' }),
      );
    });

    it('shows a Current tile for a legacy/custom stored theme and resets to Hanko Pop', async () => {
      const user = userEvent.setup();
      const onThemeChange = vi.fn<(next: ThemeSettings) => void>();
      render(
        <OnboardingPage
          {...baseProps}
          state={stateAt('appearance')}
          themeSettings={{ ...getDefaultThemeSettings(), themeId: 'sakura' }}
          onThemeChange={onThemeChange}
        />,
      );

      const current = screen.getByRole('button', { name: 'Current theme: Sakura' });
      expect(current).toHaveAttribute('aria-pressed', 'true');
      expect(screen.getByRole('button', { name: 'Select Hanko Pop theme' })).toHaveAttribute(
        'aria-pressed',
        'false',
      );
      expect(screen.queryByRole('button', { name: 'Select Sakura theme' })).toBeNull();
      // There are still exactly the 7 real theme tiles beside the Current tile.
      expect(screen.getAllByRole('button', { name: /^Select .+ theme$/ })).toHaveLength(7);

      await user.click(screen.getByRole('button', { name: 'Reset to Hanko Pop' }));
      expect(onThemeChange).toHaveBeenCalledWith(expect.objectContaining({ themeId: 'hanko-pop' }));
    });
  });

  describe('Reading defaults', () => {
    it('defaults to per-title detection and saves the screen-awake choice', async () => {
      const user = userEvent.setup();
      const onReaderSettingsChange = vi.fn<(patch: Partial<ReaderSettings>) => void>();
      render(
        <OnboardingPage
          {...baseProps}
          state={stateAt('reading')}
          onReaderSettingsChange={onReaderSettingsChange}
        />,
      );
      expect(screen.getByRole('radio', { name: /^Auto\s*Detect per title/ })).toBeChecked();
      await user.click(screen.getByRole('switch', { name: 'Keep screen awake' }));
      expect(onReaderSettingsChange).toHaveBeenCalledWith({
        keepScreenOn: !getDefaultReaderSettings().keepScreenOn,
      });
    });

    it('shows the four mode cards with diagrams and the Page fit select', async () => {
      const user = userEvent.setup();
      const onReaderSettingsChange = vi.fn<(patch: Partial<ReaderSettings>) => void>();
      render(
        <OnboardingPage
          {...baseProps}
          state={stateAt('reading')}
          readerSettings={{ ...getDefaultReaderSettings(), readingMode: 'rtl' }}
          onReaderSettingsChange={onReaderSettingsChange}
        />,
      );

      expect(screen.getByRole('radio', { name: /Paged · right to left/ })).toBeChecked();
      expect(screen.getByRole('radio', { name: /Paged · left to right/ })).toBeInTheDocument();
      expect(screen.getByRole('radio', { name: /Vertical strip/ })).toBeInTheDocument();
      expect(document.querySelector('select')).toBeNull();
      expect(screen.getByRole('combobox', { name: 'Page fit' })).toBeInTheDocument();

      await user.click(screen.getByRole('radio', { name: /Vertical strip/ }));
      expect(onReaderSettingsChange).toHaveBeenCalledWith({ readingMode: 'vertical' });
    });
  });

  describe('Languages', () => {
    function renderLanguages(appSettings: AppSettings = getDefaultAppSettings()) {
      const onAppSettingsChange = vi.fn<(next: AppSettings) => void>();
      const onNext = vi.fn<() => void>();
      const view = render(
        <OnboardingPage
          {...baseProps}
          state={stateAt('languages')}
          appSettings={appSettings}
          installedSources={[{ id: 'mangadex', name: 'MangaDex', languages: ['ja'] }]}
          onAppSettingsChange={onAppSettingsChange}
          onNext={onNext}
        />,
      );
      return { ...view, onAppSettingsChange, onNext, appSettings };
    }

    it('defaults to All languages and seeds the UI base language when Only is chosen', async () => {
      const user = userEvent.setup();
      const { onAppSettingsChange } = renderLanguages();

      expect(screen.getByRole('radio', { name: /All languages/ })).toBeChecked();
      expect(screen.queryByRole('combobox', { name: 'Add a language' })).toBeNull();

      await user.click(screen.getByRole('radio', { name: /Only these languages/ }));
      expect(onAppSettingsChange).toHaveBeenCalledWith(
        expect.objectContaining({ contentLanguages: { kind: 'only', tags: ['en'] } }),
      );
      expect(screen.getByRole('combobox', { name: 'Add a language' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Remove English' })).toBeInTheDocument();
      expect(screen.getByText('1 of 32 selected')).toBeInTheDocument();
    });

    it('adds and removes languages with the combobox and commits on close/blur, not per chip', async () => {
      const user = userEvent.setup();
      const { onAppSettingsChange } = renderLanguages({
        ...getDefaultAppSettings(),
        contentLanguages: { kind: 'only', tags: ['en'] },
      });

      const input = screen.getByRole('combobox', { name: 'Add a language' });
      await user.click(input);
      await user.keyboard('Japanese');
      await user.click(await screen.findByRole('option', { name: /Japanese/ }));
      expect(onAppSettingsChange).not.toHaveBeenCalled();
      expect(screen.getByRole('button', { name: 'Remove Japanese' })).toBeInTheDocument();

      await user.click(screen.getByRole('heading', { level: 1 }));
      expect(onAppSettingsChange).toHaveBeenCalledWith(
        expect.objectContaining({ contentLanguages: { kind: 'only', tags: ['en', 'ja'] } }),
      );

      await user.click(screen.getByRole('button', { name: 'Remove English' }));
      await user.click(screen.getByRole('heading', { level: 1 }));
      expect(onAppSettingsChange).toHaveBeenLastCalledWith(
        expect.objectContaining({ contentLanguages: { kind: 'only', tags: ['ja'] } }),
      );
    });

    it('shows an empty error, blocks Continue and focuses the field when Only has no languages', async () => {
      const user = userEvent.setup();
      const { onNext, onAppSettingsChange } = renderLanguages({
        ...getDefaultAppSettings(),
        contentLanguages: { kind: 'only', tags: ['en'] },
      });

      await user.click(screen.getByRole('button', { name: 'Remove English' }));
      expect(screen.getByRole('alert')).toHaveTextContent(
        'Choose at least one language, or pick All languages.',
      );
      const input = screen.getByRole('combobox', { name: 'Add a language' });
      expect(input).toHaveAttribute('aria-invalid', 'true');

      await user.click(screen.getByRole('button', { name: 'Continue' }));
      expect(onNext).not.toHaveBeenCalled();
      expect(input).toHaveFocus();
      expect(onAppSettingsChange).not.toHaveBeenCalled();
    });

    it('shows an inline error for unknown typed text and keeps it out of the selection', async () => {
      const user = userEvent.setup();
      renderLanguages({
        ...getDefaultAppSettings(),
        contentLanguages: { kind: 'only', tags: ['en'] },
      });

      const input = screen.getByRole('combobox', { name: 'Add a language' });
      await user.click(input);
      await user.keyboard('klingonzz{Enter}');
      await user.click(screen.getByRole('heading', { level: 1 }));
      expect(screen.getByRole('alert')).toHaveTextContent(
        "“klingonzz” isn't a valid language code. Pick one from the list.",
      );
      expect(screen.getByRole('button', { name: 'Remove English' })).toBeInTheDocument();
    });

    it('shows the native and localized names and a matches header while filtering', async () => {
      const user = userEvent.setup();
      const { onAppSettingsChange } = renderLanguages({
        ...getDefaultAppSettings(),
        contentLanguages: { kind: 'only', tags: ['en'] },
      });

      const input = screen.getByRole('combobox', { name: 'Add a language' });
      await user.click(input);
      await user.keyboard('Japanese');
      const option = await screen.findByRole('option', { name: /日本語 Japanese/ });
      expect(option).toHaveTextContent('日本語 Japanese');
      expect(await screen.findByText(/Matches for “Japanese” · \d+ of \d+/)).toBeInTheDocument();
      await user.click(option);
      expect(screen.getByRole('button', { name: 'Remove Japanese' })).toBeInTheDocument();
      // The chip shows the native name beside the localized one, while removal stays English.
      expect(
        screen.getByRole('button', { name: 'Remove Japanese' }).parentElement,
      ).toHaveTextContent('日本語 Japanese');
      await user.click(screen.getByRole('heading', { level: 1 }));
      expect(onAppSettingsChange).toHaveBeenCalledWith(
        expect.objectContaining({ contentLanguages: { kind: 'only', tags: ['en', 'ja'] } }),
      );
    });

    it('caps the selection at 32 languages', () => {
      const tags = languageOptionsFor('en')
        .slice(0, 32)
        .map((option) => option.value);
      renderLanguages({
        ...getDefaultAppSettings(),
        contentLanguages: { kind: 'only', tags },
      });
      expect(screen.getByText('32 of 32 selected')).toBeInTheDocument();
    });

    it('normalizes invalid stored tags and shows selected extras by code', () => {
      renderLanguages({
        ...getDefaultAppSettings(),
        contentLanguages: { kind: 'only', tags: ['en', 'not a tag', 'eo'] },
      });
      expect(screen.getByRole('button', { name: 'Remove English' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Remove eo' })).toBeInTheDocument();
      expect(screen.getByText('2 of 32 selected')).toBeInTheDocument();
    });

    it('preserves the no-match alert against the draft tags', () => {
      renderLanguages({
        ...getDefaultAppSettings(),
        contentLanguages: { kind: 'only', tags: ['en'] },
      });
      expect(screen.getByTestId('onboarding-content-no-match')).toHaveTextContent(
        'MangaDex offers: ja.',
      );
    });

    it('writes the app locale and mature-content switch', async () => {
      const user = userEvent.setup();
      const { onAppSettingsChange } = renderLanguages();
      const localeSelect = screen.getByRole('combobox', { name: 'App language' });
      await user.click(localeSelect);
      await user.click(await screen.findByRole('option', { name: 'Spanish' }));
      expect(onAppSettingsChange).toHaveBeenCalledWith(expect.objectContaining({ locale: 'es' }));

      const toggle = screen.getByRole('switch', { name: 'Show mature content' });
      toggle.focus();
      await user.keyboard(' ');
      expect(onAppSettingsChange).toHaveBeenCalledWith(
        expect.objectContaining({ explicitContent: true }),
      );
    });

    it('keeps the mature switch focusable while a save blocks repeat activation', async () => {
      const user = userEvent.setup();
      const onAppSettingsChange = vi.fn<(next: AppSettings) => void>();
      const { rerender } = render(
        <OnboardingPage
          {...baseProps}
          state={stateAt('languages')}
          onAppSettingsChange={onAppSettingsChange}
        />,
      );
      const toggle = screen.getByRole('switch', { name: 'Show mature content' });
      toggle.focus();
      await user.keyboard(' ');
      expect(onAppSettingsChange).toHaveBeenCalledOnce();

      rerender(
        <OnboardingPage
          {...baseProps}
          state={stateAt('languages')}
          onAppSettingsChange={onAppSettingsChange}
          isSaving
        />,
      );
      expect(toggle).not.toHaveAttribute('disabled');
      expect(toggle).toHaveAttribute('aria-disabled', 'true');
      expect(toggle).toHaveFocus();
      await user.keyboard(' ');
      expect(onAppSettingsChange).toHaveBeenCalledOnce();
    });

    it('offers the combobox without a free-text TokenInput', () => {
      renderLanguages({
        ...getDefaultAppSettings(),
        contentLanguages: { kind: 'only', tags: ['en'] },
      });
      expect(document.querySelector('[data-slot="token-input-token"]')).toBeNull();
      expect(screen.getByRole('combobox', { name: 'Add a language' })).toBeInTheDocument();
    });
  });

  describe('Sources', () => {
    it('shows MangaDex as Ready/Built in and a desktop info note instead of an install button on web', () => {
      render(
        <OnboardingPage
          {...baseProps}
          state={stateAt('sources')}
          installedSources={[{ id: 'mangadex', name: 'MangaDex', languages: ['en', 'ja'] }]}
        />,
      );
      expect(screen.getByText('MangaDex')).toBeInTheDocument();
      expect(screen.getByText(/Built in/)).toBeInTheDocument();
      expect(screen.getAllByText('Ready').length).toBeGreaterThan(0);
      expect(screen.queryByRole('button', { name: 'Add a community source…' })).toBeNull();
      expect(
        screen.getByText(/Community sources are available in the desktop app/),
      ).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Continue' })).toBeEnabled();
    });

    it('shows an alert with zero enabled sources and still lets Continue work', () => {
      render(
        <OnboardingPage
          {...baseProps}
          state={stateAt('sources')}
          installedSources={[{ id: 'foo', name: 'Foo', languages: [], enabled: false }]}
        />,
      );
      expect(screen.getByText('No sources enabled yet')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Continue' })).toBeEnabled();
    });

    it('opens the community source dialog from the desktop button without navigating', async () => {
      const user = userEvent.setup();
      const onAddSource = vi.fn<() => void>();
      render(
        <OnboardingPage
          {...baseProps}
          state={stateAt('sources')}
          isDesktop
          onAddSource={onAddSource}
          installedSources={[{ id: 'mangadex', name: 'MangaDex', languages: ['en'] }]}
        />,
      );
      await user.click(screen.getByRole('button', { name: 'Add a community source…' }));
      expect(onAddSource).toHaveBeenCalledOnce();
      expect(screen.getByRole('heading', { name: 'Sources' })).toBeInTheDocument();
    });
  });

  describe('Ready', () => {
    it('shows the translated System label when the appearance follows the system', () => {
      render(
        <OnboardingPage
          {...baseProps}
          state={{ ...stateAt('ready'), completedSteps: [] }}
          themeSettings={{ ...getDefaultThemeSettings(), appearance: 'system' }}
        />,
      );
      expect(screen.getByText('Hanko Pop · System')).toBeInTheDocument();
    });

    it('summarizes the setup, shows the pet and tap zones, and finishes to either target', async () => {
      const user = userEvent.setup();
      const onFinish = vi.fn<(target: OnboardingTarget) => void>();
      const onEditStep = vi.fn<(step: OnboardingStepId) => void>();
      render(
        <OnboardingPage
          {...baseProps}
          state={{ ...stateAt('ready'), completedSteps: [] }}
          readerSettings={{ ...getDefaultReaderSettings(), readingMode: 'rtl' }}
          appSettings={{
            ...getDefaultAppSettings(),
            contentLanguages: { kind: 'only', tags: ['en', 'ja'] },
          }}
          installedSources={[{ id: 'mangadex', name: 'MangaDex', languages: ['en'] }]}
          onFinish={onFinish}
          onEditStep={onEditStep}
        />,
      );

      expect(screen.getByRole('heading', { name: "You're all set" })).toBeInTheDocument();
      expect(screen.getByText('Hanko Pop · Light')).toBeInTheDocument();
      expect(screen.getByText('Paged · right to left')).toBeInTheDocument();
      expect(screen.getByText('English, Japanese')).toBeInTheDocument();
      expect(screen.getByText('MangaDex')).toBeInTheDocument();
      expect(screen.getByText('Tap zones (right to left).')).toBeInTheDocument();
      expect(screen.getByText('Next')).toBeInTheDocument();
      const pet = document.querySelector('[data-slot="theme-pet"]');
      expect(pet).toHaveAttribute('data-scene', 'ready');
      expect(pet).toHaveAttribute('aria-hidden', 'true');

      await user.click(screen.getByRole('button', { name: 'Open Library' }));
      expect(onFinish).toHaveBeenCalledWith('/library');
      await user.click(screen.getByRole('button', { name: 'Go to Discover' }));
      expect(onFinish).toHaveBeenCalledWith('/discover');
      await user.click(screen.getByRole('button', { name: 'Edit Theme' }));
      expect(onEditStep).toHaveBeenCalledWith('appearance');
    });
  });

  describe('With the store', () => {
    beforeEach(() => {
      gate.isOn = true;
    });
    afterEach(() => {
      gate.isOn = false;
    });

    it('points to the store and offers no install of its own, on desktop too', () => {
      render(<OnboardingPage {...baseProps} state={stateAt('sources')} isDesktop />);
      expect(screen.getByText('There are more in the store')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Add a community source…' })).toBeNull();
    });

    it('ends in the store when the reader asks for it', async () => {
      const onFinish = vi.fn<(target: OnboardingTarget) => void>();
      render(
        <OnboardingPage
          {...baseProps}
          state={{ ...stateAt('ready'), completedSteps: [] }}
          onFinish={onFinish}
        />,
      );
      await userEvent.click(screen.getByRole('button', { name: 'Find more sources in the store' }));
      expect(onFinish).toHaveBeenCalledExactlyOnceWith('/extensions');
    });

    it('keeps the store button mounted and disabled while saving so the layout stays still', async () => {
      const onFinish = vi.fn<(target: OnboardingTarget) => void>();
      render(
        <OnboardingPage
          {...baseProps}
          state={{ ...stateAt('ready'), completedSteps: [] }}
          isSaving
          onFinish={onFinish}
        />,
      );
      const button = screen.getByRole('button', { name: 'Find more sources in the store' });
      expect(button).toBeInTheDocument();
      expect(button).toBeDisabled();
      await userEvent.click(button);
      expect(onFinish).not.toHaveBeenCalled();
    });
  });

  it('keeps the language options precomputed per locale (stable identity for the popup)', () => {
    const first = languageOptionsFor('en');
    const second = languageOptionsFor('en');
    expect(second).toBe(first);
    expect(first.length).toBeGreaterThan(60);
    expect(first[0]).toMatchObject({ value: 'en', label: 'English' });
  });
});
