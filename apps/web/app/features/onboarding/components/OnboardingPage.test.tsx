/**
 * @vitest-environment jsdom
 */
import { describe, expect, it, vi, afterEach } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { getDefaultAppSettings, getDefaultReaderSettings } from '@app/shared';
import type { AppSettings, ReaderSettings, ThemeSettings } from '@app/shared';
import { getDefaultThemeSettings } from '@/features/theme';
import { useState } from 'react';

import { OnboardingPage } from './OnboardingPage.js';
import { getDefaultOnboardingState } from '../onboarding-state.js';

const baseProps = {
  state: getDefaultOnboardingState(),
  themeSettings: getDefaultThemeSettings(),
  appSettings: getDefaultAppSettings(),
  readerSettings: getDefaultReaderSettings(),
  isLoading: false,
  isError: false,
  onThemeChange: vi.fn<(next: ThemeSettings) => void>(),
  onAppSettingsChange: vi.fn<(next: AppSettings) => void>(),
  onReaderSettingsChange: vi.fn<(patch: Partial<ReaderSettings>) => void>(),
  onSkip: vi.fn<() => void>(),
  onBack: vi.fn<() => void>(),
  onNext: vi.fn<() => void>(),
  onInstallProvider: vi.fn<() => void>(),
  onFinish: vi.fn<() => void>(),
};

describe('OnboardingPage', () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
    delete document.documentElement.dataset.glass;
    delete document.documentElement.dataset.transparency;
  });

  it('renders the welcome step with a single step list marking the current step', () => {
    render(<OnboardingPage {...baseProps} />);

    expect(screen.getByRole('heading', { name: 'Welcome to MangaVerse' })).toBeInTheDocument();
    // Proposal §3.5 Onboarding: the header carries a step Progress (supersedes
    // the earlier no-progressbar assertion; the step list below still marks
    // the current step, so the position stays legible in text too).
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '20');

    const steps = within(screen.getByRole('navigation', { name: 'Onboarding steps' })).getAllByRole(
      'listitem',
    );
    expect(steps.map((step) => step.textContent)).toEqual([
      'Welcome',
      'Theme',
      'Reading defaults',
      'Language & content',
      'Install a provider',
    ]);
    expect(steps[0]).toHaveAttribute('aria-current', 'step');
    expect(steps[1]).not.toHaveAttribute('aria-current');
  });

  it('lists the welcome facts flat, without a glass hero or bordered cards', () => {
    document.documentElement.dataset.glass = 'full';

    render(<OnboardingPage {...baseProps} />);

    expect(document.querySelector('[data-glass-tier]')).toBeNull();
    expect(document.querySelector('[data-refraction]')).toBeNull();

    const facts = within(screen.getByRole('list', { name: 'Onboarding highlights' })).getAllByRole(
      'listitem',
    );
    expect(facts).toHaveLength(4);
    for (const fact of facts) {
      expect(fact.className).not.toContain('border');
    }
    expect(screen.getByRole('heading', { name: 'Local-first storage' })).toBeInTheDocument();
  });

  it('constrains the flow to a focused column', () => {
    render(<OnboardingPage {...baseProps} />);

    expect(screen.getByRole('region', { name: 'Onboarding' })).toHaveClass('max-w-2xl');
  });

  it('keeps the same action bar while setup loads and the step changes', () => {
    const { rerender } = render(<OnboardingPage {...baseProps} isLoading />);
    const footer = screen.getByRole('button', { name: 'Continue' }).closest('footer');
    expect(footer).not.toBeNull();
    expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();

    rerender(<OnboardingPage {...baseProps} />);
    expect(screen.getByRole('button', { name: 'Continue' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Continue' }).closest('footer')).toBe(footer);

    rerender(
      <OnboardingPage {...baseProps} state={{ ...baseProps.state, currentStep: 'theme' }} />,
    );
    expect(screen.getByRole('button', { name: 'Back' }).closest('footer')).toBe(footer);
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Choose your look');
  });

  it('enters steps directionally: forward from inline-end, back from inline-start', async () => {
    const user = userEvent.setup();
    const onNext = vi.fn<() => void>();
    const onBack = vi.fn<() => void>();
    const props = { ...baseProps, onNext, onBack };
    const { rerender } = render(<OnboardingPage {...props} />);
    const stepContent = () => document.querySelector('[data-onboarding-step-content]');

    // First paint has no travel direction: fade only, never from blank.
    expect(stepContent()?.className).toContain('fade-in-50');
    expect(stepContent()?.className).not.toContain('slide-in-from-');

    await user.click(screen.getByRole('button', { name: 'Continue' }));
    expect(onNext).toHaveBeenCalledOnce();
    rerender(
      <OnboardingPage
        {...props}
        state={{
          ...getDefaultOnboardingState(),
          status: 'in_progress',
          currentStep: 'theme',
          completedSteps: ['welcome'],
        }}
      />,
    );
    expect(stepContent()?.className).toContain('slide-in-from-end-2');

    await user.click(screen.getByRole('button', { name: 'Back' }));
    expect(onBack).toHaveBeenCalledOnce();
    rerender(
      <OnboardingPage
        {...props}
        state={{ ...getDefaultOnboardingState(), status: 'in_progress' }}
      />,
    );
    expect(stepContent()?.className).toContain('slide-in-from-start-2');
  });

  it('hides Back on the first step and shows it afterwards', async () => {
    const user = userEvent.setup();
    const onBack = vi.fn<() => void>();
    const { rerender } = render(<OnboardingPage {...baseProps} onBack={onBack} />);

    expect(screen.queryByRole('button', { name: 'Back' })).toBeNull();

    rerender(
      <OnboardingPage
        {...baseProps}
        onBack={onBack}
        state={{
          ...getDefaultOnboardingState(),
          status: 'in_progress',
          currentStep: 'theme',
          completedSteps: ['welcome'],
        }}
      />,
    );
    await user.click(screen.getByRole('button', { name: 'Back' }));

    expect(onBack).toHaveBeenCalledOnce();
  });

  it('renders the page as a named section so the shell owns the main landmark', () => {
    render(<OnboardingPage {...baseProps} />);

    expect(document.querySelector('main')).toBeNull();
    expect(screen.getByRole('region', { name: 'Onboarding' })).toBeInTheDocument();
  });

  it('renders design-system Button classes on primary actions', () => {
    render(<OnboardingPage {...baseProps} />);

    const continueButton = screen.getByRole('button', { name: 'Continue' });
    expect(continueButton.className).toContain('inline-flex');
    expect(continueButton.className).toContain('rounded-btn');
  });

  it('exposes skip and continue actions on the first step', async () => {
    const user = userEvent.setup();
    const onSkip = vi.fn<() => void>();
    const onNext = vi.fn<() => void>();

    render(<OnboardingPage {...baseProps} onSkip={onSkip} onNext={onNext} />);

    await user.click(screen.getByRole('button', { name: 'Skip setup' }));
    await user.click(screen.getByRole('button', { name: 'Continue' }));

    expect(onSkip).toHaveBeenCalledOnce();
    expect(onNext).toHaveBeenCalledOnce();
  });

  it('uses design-system Select triggers instead of native select on reading step', () => {
    render(
      <OnboardingPage
        {...baseProps}
        state={{
          ...getDefaultOnboardingState(),
          status: 'in_progress',
          currentStep: 'reading',
          completedSteps: ['welcome', 'theme'],
        }}
      />,
    );

    expect(document.querySelector('select')).toBeNull();
    expect(screen.getByLabelText('Reading direction')).toBeInTheDocument();
    expect(screen.getByLabelText('Page layout')).toBeInTheDocument();
  });

  it('keeps the preferences switch focusable while a save blocks repeat activation', async () => {
    const user = userEvent.setup();
    const onAppSettingsChange = vi.fn<(next: AppSettings) => void>();
    const props = {
      ...baseProps,
      state: {
        ...getDefaultOnboardingState(),
        currentStep: 'preferences' as const,
      },
      onAppSettingsChange,
    };
    const { rerender } = render(<OnboardingPage {...props} />);
    const toggle = screen.getByRole('switch', { name: 'Allow explicit content' });

    toggle.focus();
    await user.keyboard(' ');
    expect(onAppSettingsChange).toHaveBeenCalledOnce();

    rerender(<OnboardingPage {...props} isSaving />);
    expect(toggle).not.toHaveAttribute('disabled');
    expect(toggle).toHaveAttribute('aria-disabled', 'true');
    expect(toggle).toHaveFocus();
    await user.keyboard(' ');
    expect(onAppSettingsChange).toHaveBeenCalledOnce();
  });

  describe('preferred content languages', () => {
    function renderPreferences(tags: string[] = ['en']) {
      const onAppSettingsChange = vi.fn<(next: AppSettings) => void>();
      render(
        <>
          <OnboardingPage
            {...baseProps}
            state={{ ...getDefaultOnboardingState(), currentStep: 'preferences' }}
            appSettings={{ ...getDefaultAppSettings(), contentLanguages: { kind: 'only', tags } }}
            onAppSettingsChange={onAppSettingsChange}
          />
          <button type="button">Elsewhere</button>
        </>,
      );
      const editor = screen.getByRole('textbox', { name: 'Preferred content languages' });
      return { editor, onAppSettingsChange };
    }

    function chips(editor: HTMLElement): string[] {
      return [...editor.querySelectorAll('[data-slot="token-input-token"]')].map(
        (chip) => chip.textContent,
      );
    }

    /** jsdom has no layout to place the caret after the chips, so place it directly. */
    function caretAtEnd(element: HTMLElement) {
      const range = document.createRange();
      range.selectNodeContents(element);
      range.collapse(false);
      const selection = document.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
      fireEvent(document, new Event('selectionchange'));
    }

    it('keeps typed chips as a draft and saves the list once on blur', async () => {
      const user = userEvent.setup();
      const { editor, onAppSettingsChange } = renderPreferences();
      expect(editor).toHaveAccessibleDescription(
        /^Language codes separated by commas, for example en, ja, es\.\s*$/,
      );

      await user.click(editor);
      caretAtEnd(editor);
      await user.keyboard('ja,es');
      expect(chips(editor)).toEqual(['en', 'ja']);
      // No save while typing: a save disables the field and closes a phone keyboard.
      expect(onAppSettingsChange).not.toHaveBeenCalled();
      expect(editor).toHaveFocus();

      await user.click(screen.getByRole('button', { name: 'Elsewhere' }));

      expect(chips(editor)).toEqual(['en', 'ja', 'es']);
      expect(onAppSettingsChange).toHaveBeenCalledOnce();
      expect(onAppSettingsChange).toHaveBeenCalledWith(
        expect.objectContaining({ contentLanguages: { kind: 'only', tags: ['en', 'ja', 'es'] } }),
      );
    });

    it('shows an inline typed no-match preview for an installed source and keeps the field focused', async () => {
      const user = userEvent.setup();
      function StatefulPreferences() {
        const [settings, setSettings] = useState<AppSettings>({
          ...getDefaultAppSettings(),
          contentLanguages: { kind: 'only', tags: ['en'] },
        });
        return (
          <OnboardingPage
            {...baseProps}
            state={{ ...getDefaultOnboardingState(), currentStep: 'preferences' }}
            appSettings={settings}
            installedSources={[{ id: 'mangadex', name: 'MangaDex', languages: ['ja'] }]}
            onAppSettingsChange={setSettings}
          />
        );
      }
      render(<StatefulPreferences />);
      const editor = screen.getByRole('textbox', { name: 'Preferred content languages' });
      expect(await screen.findByTestId('onboarding-content-no-match')).toHaveTextContent(
        'MangaDex offers: ja.',
      );

      await user.click(editor);
      const range = document.createRange();
      range.selectNodeContents(editor);
      range.collapse(false);
      const selection = document.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
      fireEvent(document, new Event('selectionchange'));
      await user.keyboard('ko{Enter}');

      expect(screen.getByTestId('onboarding-content-no-match')).toBeInTheDocument();
      expect(screen.getByTestId('onboarding-content-no-match')).toHaveTextContent(
        'You can continue setup.',
      );
      expect(editor).toHaveFocus();
    });

    it('starts on all languages and writes only en when Selected languages is chosen', async () => {
      const user = userEvent.setup();
      const onAppSettingsChange = vi.fn<(next: AppSettings) => void>();
      render(
        <OnboardingPage
          {...baseProps}
          state={{ ...getDefaultOnboardingState(), currentStep: 'preferences' }}
          appSettings={getDefaultAppSettings()}
          onAppSettingsChange={onAppSettingsChange}
        />,
      );

      expect(screen.getByRole('combobox', { name: 'Content language scope' })).toBeInTheDocument();
      expect(screen.getByRole('combobox', { name: 'Content language scope' })).toHaveTextContent(
        'All languages',
      );
      expect(
        screen.queryByRole('textbox', { name: 'Preferred content languages' }),
      ).not.toBeInTheDocument();

      await user.click(screen.getByRole('combobox', { name: 'Content language scope' }));
      await user.click(await screen.findByRole('option', { name: 'Selected languages' }));

      expect(onAppSettingsChange).toHaveBeenCalledWith(
        expect.objectContaining({ contentLanguages: { kind: 'only', tags: ['en'] } }),
      );
    });

    it('announces an invalid code and restores the saved list when left empty', async () => {
      const user = userEvent.setup();
      const { editor, onAppSettingsChange } = renderPreferences(['en', 'ja']);

      await user.click(editor);
      caretAtEnd(editor);
      await user.keyboard('{Backspace}{Backspace}english{Enter}');

      // The help text and the rejection both describe the field.
      expect(editor).toHaveAccessibleDescription(
        'Language codes separated by commas, for example en, ja, es. Not language codes, not added: english. Use codes like en or pt-BR.',
      );
      expect(editor).toHaveAttribute('aria-invalid', 'true');
      expect(chips(editor)).toEqual(['en', 'ja']);
      expect(onAppSettingsChange).not.toHaveBeenCalled();
    });

    it('does not commit on Enter while an input method is composing', async () => {
      const user = userEvent.setup();
      const { editor, onAppSettingsChange } = renderPreferences();

      await user.click(editor);
      caretAtEnd(editor);
      await user.keyboard('ja');
      fireEvent.compositionStart(editor);
      fireEvent.keyDown(editor, { key: 'Enter', isComposing: true, keyCode: 229 });

      expect(chips(editor)).toEqual(['en']);
      expect(onAppSettingsChange).not.toHaveBeenCalled();

      fireEvent.compositionEnd(editor);
      await user.keyboard('{Enter}');
      expect(onAppSettingsChange).toHaveBeenCalledWith(
        expect.objectContaining({ contentLanguages: { kind: 'only', tags: ['en', 'ja'] } }),
      );
    });
  });

  it('renders provider install actions on the final step', async () => {
    const user = userEvent.setup();
    const onInstallProvider = vi.fn<() => void>();
    const onFinish = vi.fn<() => void>();

    render(
      <OnboardingPage
        {...baseProps}
        state={{
          ...getDefaultOnboardingState(),
          status: 'in_progress',
          currentStep: 'provider',
          completedSteps: ['welcome', 'theme', 'reading', 'preferences'],
        }}
        onInstallProvider={onInstallProvider}
        onFinish={onFinish}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Install a provider' }));
    await user.click(screen.getByRole('button', { name: 'Finish without provider' }));

    expect(onInstallProvider).toHaveBeenCalledOnce();
    expect(onFinish).toHaveBeenCalledOnce();
  });
});
