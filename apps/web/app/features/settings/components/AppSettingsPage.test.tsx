/**
 * @vitest-environment jsdom
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { getDefaultAppSettings, type AppSettings } from '@app/shared';
import { activateLocale } from '@/i18n/runtime';

import { AppSettingsPage } from './AppSettingsPage.js';

// UI SDK's radio presence reads getAnimations(); jsdom has no Web Animations.
Object.defineProperty(Element.prototype, 'getAnimations', {
  configurable: true,
  value: () => [],
});

afterEach(async () => {
  cleanup();
  await activateLocale('en');
});

function renderPage(settings: AppSettings = withLanguages(['en'])) {
  const onChange = vi.fn<(next: AppSettings) => void>();
  const onInteractionEnd = vi.fn<() => void>();
  const page = (next: AppSettings) => (
    <>
      <AppSettingsPage
        settings={next}
        isLoading={false}
        isError={false}
        onChange={onChange}
        onInteractionEnd={onInteractionEnd}
      />
      <button type="button">Elsewhere</button>
    </>
  );
  const view = render(page(settings));
  return { onChange, onInteractionEnd, rerender: (next: AppSettings) => view.rerender(page(next)) };
}

function withLanguages(tags: string[]): AppSettings {
  return { ...getDefaultAppSettings(), contentLanguages: { kind: 'only', tags } };
}

describe('AppSettingsPage content languages', () => {
  it('shows the chosen languages as tags in one field, with no mode to pick', () => {
    renderPage(withLanguages(['en', 'ja']));

    expect(screen.queryByRole('radio', { name: /these languages/ })).toBeNull();
    expect(screen.getByRole('combobox', { name: 'Add a language' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Remove English' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Remove Japanese' })).toBeInTheDocument();
    expect(screen.getByText('You see only titles in these languages.')).toBeInTheDocument();
  });

  it('adds a language to the draft and commits once on blur, not per chip', async () => {
    const user = userEvent.setup();
    const { onChange, onInteractionEnd } = renderPage();

    await user.click(screen.getByRole('combobox', { name: 'Add a language' }));
    await user.keyboard('Japanese');
    await user.click(await screen.findByRole('option', { name: /Japanese/ }));
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Remove Japanese' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Elsewhere' }));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0]?.[0].contentLanguages).toEqual({
      kind: 'only',
      tags: ['en', 'ja'],
    });
    expect(onInteractionEnd).toHaveBeenCalledTimes(1);
  });

  it('reads an empty list as every language and saves that at once, and only once', async () => {
    const user = userEvent.setup();
    const { onChange } = renderPage();

    await user.click(screen.getByRole('button', { name: 'Remove English' }));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText(/You see titles in every language/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Elsewhere' }));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0]?.[0].contentLanguages).toEqual({ kind: 'all' });
  });

  it('announces unknown typed text instead of saving it', async () => {
    const user = userEvent.setup();
    const { onChange } = renderPage();

    const input = screen.getByRole('combobox', { name: 'Add a language' });
    await user.click(input);
    await user.keyboard('zzzz{Enter}');
    expect(screen.getByRole('alert')).toHaveTextContent("isn't a valid language code");
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Remove English' })).toBeInTheDocument();
  });

  it('offers the likely languages one tap away, and saves that tap at once', async () => {
    const user = userEvent.setup();
    const { onChange, onInteractionEnd, rerender } = renderPage({
      ...getDefaultAppSettings(),
      contentLanguages: { kind: 'all' },
    });

    await user.click(screen.getByRole('button', { name: 'Add English' }));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0]?.[0].contentLanguages).toEqual({ kind: 'only', tags: ['en'] });
    expect(onInteractionEnd).toHaveBeenCalledTimes(1);
    rerender(withLanguages(['en']));
    expect(screen.queryByRole('button', { name: 'Add English' })).toBeNull();
  });

  it('shows a list saved from elsewhere in place of a stale draft', async () => {
    const user = userEvent.setup();
    const { rerender } = renderPage();

    await user.click(screen.getByRole('button', { name: 'Remove English' }));
    rerender(withLanguages(['de']));

    expect(screen.getByRole('button', { name: 'Remove German' })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('keeps a stored valid tag outside the common list visible and removable', () => {
    renderPage(withLanguages(['en', 'eo']));

    expect(screen.getByRole('button', { name: 'Remove eo' })).toBeInTheDocument();
  });
});

describe('AppSettingsPage provider errors', () => {
  it('scopes the toggle label to search, the surface it actually controls', () => {
    renderPage();

    expect(screen.getByText('Show shop errors in search')).toBeInTheDocument();
  });
});

describe('AppSettingsPage quiet rows', () => {
  it('Given the defaults, Then Motion and Transparency read as on, with no cost to mention', async () => {
    const user = userEvent.setup();
    const base = getDefaultAppSettings();
    const onChange = vi.fn<(next: AppSettings) => void>();
    const page = (settings: AppSettings) => (
      <AppSettingsPage settings={settings} isLoading={false} isError={false} onChange={onChange} />
    );
    const view = render(page(base));

    expect(screen.getByRole('switch', { name: 'Motion' })).toBeChecked();
    expect(screen.getByRole('switch', { name: 'Transparency' })).toBeChecked();
    expect(screen.queryByText('Screens change at once, without movement.')).toBeNull();

    await user.click(screen.getByRole('switch', { name: 'Motion' }));
    expect(onChange).toHaveBeenCalledWith({ ...base, reduceMotion: true });

    view.rerender(page({ ...base, reduceMotion: true }));
    expect(screen.getByRole('switch', { name: 'Motion' })).not.toBeChecked();
    expect(screen.getByText('Screens change at once, without movement.')).toBeVisible();
  });
});

describe('AppSettingsPage low-memory mode', () => {
  it('Given app settings, When rendered, Then low-memory mode lives only on the reader settings page', () => {
    renderPage();

    expect(screen.queryByRole('switch', { name: 'Low-memory mode' })).not.toBeInTheDocument();
    expect(screen.getByRole('slider', { name: 'Space for covers and pages' })).toBeInTheDocument();
  });
});

describe('AppSettingsPage single-key shortcut suspension', () => {
  it('renders the single-key shortcuts toggle, commits the checked change and wires save feedback and retry', async () => {
    const user = userEvent.setup();
    const base = getDefaultAppSettings();
    const onChange = vi.fn<(next: AppSettings) => void>();
    const onInteractionEnd = vi.fn<() => void>();
    const onRetrySave = vi.fn<() => void>();
    const view = render(
      <AppSettingsPage
        settings={base}
        isLoading={false}
        isError={false}
        onChange={onChange}
        onInteractionEnd={onInteractionEnd}
        saveState="error"
        onRetrySave={onRetrySave}
      />,
    );

    expect(screen.getByRole('switch', { name: 'Suspend single-key shortcuts' })).not.toBeChecked();
    // The help is a screen reader's; the row itself shows only the name.
    expect(
      screen.getByRole('switch', { name: 'Suspend single-key shortcuts' }),
    ).toHaveAccessibleDescription(/Turn off shortcuts that use a single character, such as \/, \?/);

    await user.click(screen.getByRole('switch', { name: 'Suspend single-key shortcuts' }));
    expect(onChange).toHaveBeenCalledWith({ ...base, suspendCharacterShortcuts: true });
    expect(onInteractionEnd).toHaveBeenCalledTimes(1);
    expect(screen.getAllByText("Couldn't save").length).toBeGreaterThan(0);
    await user.click(screen.getAllByRole('button', { name: 'Retry' })[0]!);
    expect(onRetrySave).toHaveBeenCalledTimes(1);

    const saved = { ...base, suspendCharacterShortcuts: true };
    view.rerender(
      <AppSettingsPage
        settings={saved}
        isLoading={false}
        isError={false}
        onChange={onChange}
        onInteractionEnd={onInteractionEnd}
        saveState="saved"
        onRetrySave={onRetrySave}
      />,
    );
    expect(screen.getByRole('switch', { name: 'Suspend single-key shortcuts' })).toBeChecked();
    expect(screen.getAllByText('Saved')).toHaveLength(1);
  });

  it('scopes Saved feedback to the toggled row so unrelated rows do not flash or reflow', async () => {
    const user = userEvent.setup();
    const base = getDefaultAppSettings();
    const onChange = vi.fn<(next: AppSettings) => void>();
    const view = render(
      <AppSettingsPage
        settings={base}
        isLoading={false}
        isError={false}
        onChange={onChange}
        saveState="idle"
      />,
    );

    await user.click(screen.getByRole('switch', { name: 'Explicit content' }));
    view.rerender(
      <AppSettingsPage
        settings={{ ...base, explicitContent: true }}
        isLoading={false}
        isError={false}
        onChange={onChange}
        saveState="saved"
      />,
    );

    expect(screen.getAllByText('Saved')).toHaveLength(1);
    const explicitRow = screen
      .getByRole('switch', { name: 'Explicit content' })
      .closest('[data-setting-row]');
    expect(explicitRow).toHaveTextContent('Saved');
    const motionRow = screen.getByRole('switch', { name: 'Motion' }).closest('[data-setting-row]');
    expect(motionRow).not.toHaveTextContent('Saved');
  });

  it('renders the toggle and its help from the Spanish catalog', async () => {
    await activateLocale('es');
    render(
      <AppSettingsPage
        settings={getDefaultAppSettings()}
        isLoading={false}
        isError={false}
        onChange={vi.fn<(next: AppSettings) => void>()}
      />,
    );

    expect(
      screen.getByRole('switch', { name: 'Suspender atajos de una sola tecla' }),
    ).toBeVisible();
    expect(screen.getByText(/Desactiva los atajos que usan un solo carácter/)).toBeInTheDocument();
  });
});
