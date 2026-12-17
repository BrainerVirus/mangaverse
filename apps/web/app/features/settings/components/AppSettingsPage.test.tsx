/**
 * @vitest-environment jsdom
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { getDefaultAppSettings, type AppSettings } from '@app/shared';
import { activateLocale } from '@/i18n/runtime';

import { AppSettingsPage } from './AppSettingsPage.js';

afterEach(async () => {
  cleanup();
  await activateLocale('en');
});

function renderPage(settings: AppSettings = withLanguages(['en'])) {
  const onChange = vi.fn<(next: AppSettings) => void>();
  const onInteractionEnd = vi.fn<() => void>();
  const view = render(
    <>
      <AppSettingsPage
        settings={settings}
        isLoading={false}
        isError={false}
        onChange={onChange}
        onInteractionEnd={onInteractionEnd}
      />
      <button type="button">Elsewhere</button>
    </>,
  );
  return {
    onChange,
    onInteractionEnd,
    rerender: (next: AppSettings) =>
      view.rerender(
        <>
          <AppSettingsPage
            settings={next}
            isLoading={false}
            isError={false}
            onChange={onChange}
            onInteractionEnd={onInteractionEnd}
          />
          <button type="button">Elsewhere</button>
        </>,
      ),
    editor: screen.getByRole('textbox', { name: 'Content languages' }),
  };
}

function withLanguages(tags: string[]): AppSettings {
  return { ...getDefaultAppSettings(), contentLanguages: { kind: 'only', tags } };
}

function chips(): string[] {
  return [...document.querySelectorAll('[data-slot="token-input-token"]')].map(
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

/** A chip's remove control; the editor's children are presentational to the role tree. */
function removeControl(label: string): HTMLElement {
  const control = document.querySelector(
    `[data-slot="token-input-token-remove"][title="Remove ${label}"]`,
  );
  if (!(control instanceof HTMLElement)) throw new Error(`no remove control for ${label}`);
  return control;
}

async function focusAtEnd(user: ReturnType<typeof userEvent.setup>, editor: HTMLElement) {
  await user.click(editor);
  caretAtEnd(editor);
}

describe('AppSettingsPage content languages', () => {
  it('shows the saved list as removable chips', () => {
    renderPage(withLanguages(['en', 'ja']));

    expect(chips()).toEqual(['en', 'ja']);
    expect(removeControl('ja')).toBeInTheDocument();
  });

  it('keeps chips made by a typed comma as a draft instead of saving every separator', async () => {
    const user = userEvent.setup();
    const { editor, onChange, onInteractionEnd } = renderPage();

    await focusAtEnd(user, editor);
    await user.keyboard('ja,ko,');

    expect(chips()).toEqual(['en', 'ja', 'ko']);
    expect(onChange).not.toHaveBeenCalled();
    expect(onInteractionEnd).not.toHaveBeenCalled();
    expect(editor).toHaveFocus();
  });

  it('commits the draft on Enter once and ends the interaction', async () => {
    const user = userEvent.setup();
    const { editor, onChange, onInteractionEnd } = renderPage();

    await focusAtEnd(user, editor);
    await user.keyboard('ja,ko{Enter}');

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({ contentLanguages: { kind: 'only', tags: ['en', 'ja', 'ko'] } }),
    );
    expect(onInteractionEnd).toHaveBeenCalledTimes(1);
    expect(chips()).toEqual(['en', 'ja', 'ko']);
  });

  it('commits a pasted list on blur', async () => {
    const user = userEvent.setup();
    const { editor, onChange } = renderPage();

    await focusAtEnd(user, editor);
    await user.paste('ja, pt-BR');
    expect(onChange).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Elsewhere' }));

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({ contentLanguages: { kind: 'only', tags: ['en', 'ja', 'pt-BR'] } }),
    );
  });

  it('commits the typed draft with the chips once when the field is left mid-word', async () => {
    const user = userEvent.setup();
    const { editor, onChange, onInteractionEnd } = renderPage();

    await focusAtEnd(user, editor);
    await user.keyboard('ja,es');
    await user.click(screen.getByRole('button', { name: 'Elsewhere' }));

    expect(chips()).toEqual(['en', 'ja', 'es']);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({ contentLanguages: { kind: 'only', tags: ['en', 'ja', 'es'] } }),
    );
    expect(onInteractionEnd).toHaveBeenCalledTimes(1);
  });

  it('announces an invalid code instead of saving it, and keeps the valid list', async () => {
    const user = userEvent.setup();
    const { editor, onChange, onInteractionEnd } = renderPage();

    await focusAtEnd(user, editor);
    // `zzz` would be a legal three-letter language code; this shape is not.
    await user.keyboard('zz9{Enter}');

    expect(chips()).toEqual(['en']);
    expect(onChange).not.toHaveBeenCalled();
    expect(onInteractionEnd).toHaveBeenCalled();
    expect(
      screen
        .getAllByRole('status')
        .find((status) => status.textContent?.includes('Not language codes')),
    ).toHaveTextContent('Not language codes, not added: zz9. Use codes like en or pt-BR.');
    expect(editor).toHaveAttribute('aria-invalid', 'true');
  });

  it('restores the saved list when every chip is removed and the field is left', async () => {
    const user = userEvent.setup();
    const { editor, onChange } = renderPage(withLanguages(['en', 'ja']));

    await focusAtEnd(user, editor);
    await user.keyboard('{Backspace}{Backspace}');
    expect(chips()).toEqual([]);
    expect(onChange).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Elsewhere' }));

    expect(chips()).toEqual(['en', 'ja']);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('saves a chip removed while editing with the next blur, not on the click', async () => {
    const user = userEvent.setup();
    const { editor, onChange } = renderPage(withLanguages(['en', 'ja']));

    await focusAtEnd(user, editor);
    await user.click(removeControl('en'));
    expect(chips()).toEqual(['ja']);
    expect(onChange).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Elsewhere' }));

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({ contentLanguages: { kind: 'only', tags: ['ja'] } }),
    );
  });

  it('saves a chip removed without focusing the field at once, since no blur follows', async () => {
    const user = userEvent.setup();
    const { editor, onChange, onInteractionEnd } = renderPage(withLanguages(['en', 'ja']));

    await user.click(removeControl('en'));

    expect(editor).not.toHaveFocus();
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({ contentLanguages: { kind: 'only', tags: ['ja'] } }),
    );
    expect(onInteractionEnd).toHaveBeenCalledTimes(1);
  });

  it('does not save when the committed list is unchanged', async () => {
    const user = userEvent.setup();
    const { editor, onChange, onInteractionEnd } = renderPage();

    await user.click(editor);
    await user.click(screen.getByRole('button', { name: 'Elsewhere' }));

    expect(onChange).not.toHaveBeenCalled();
    expect(onInteractionEnd).toHaveBeenCalled();
  });

  it('does not commit on Enter while an input method is composing', async () => {
    const user = userEvent.setup();
    const { editor, onChange } = renderPage();

    await focusAtEnd(user, editor);
    await user.keyboard('ja');
    fireEvent.compositionStart(editor);
    fireEvent.keyDown(editor, { key: 'Enter', isComposing: true, keyCode: 229 });

    expect(chips()).toEqual(['en']);
    expect(onChange).not.toHaveBeenCalled();

    fireEvent.compositionEnd(editor);
    await user.keyboard('{Enter}');
    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({ contentLanguages: { kind: 'only', tags: ['en', 'ja'] } }),
    );
  });

  it('switches the atomic value to all languages and back to a list', async () => {
    const user = userEvent.setup();
    const { onChange, onInteractionEnd, rerender } = renderPage();

    await user.click(screen.getByRole('combobox', { name: 'Content language scope' }));
    await user.click(await screen.findByRole('option', { name: 'All languages' }));

    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({ contentLanguages: { kind: 'all' } }),
    );
    expect(onInteractionEnd).toHaveBeenCalledTimes(1);

    rerender({ ...getDefaultAppSettings(), contentLanguages: { kind: 'all' } });
    expect(screen.queryByRole('textbox', { name: 'Content languages' })).not.toBeInTheDocument();
    // A fresh profile starts on all languages, not an implicit English list.
    expect(getDefaultAppSettings().contentLanguages).toEqual({ kind: 'all' });

    onChange.mockClear();
    await user.click(screen.getByRole('combobox', { name: 'Content language scope' }));
    await user.click(await screen.findByRole('option', { name: 'Selected languages' }));

    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({ contentLanguages: { kind: 'only', tags: ['en'] } }),
    );
  });

  it('shows a list saved from elsewhere in place of a stale draft', async () => {
    const user = userEvent.setup();
    const { editor, rerender } = renderPage();

    await focusAtEnd(user, editor);
    await user.keyboard('ja,');
    expect(chips()).toEqual(['en', 'ja']);

    rerender(withLanguages(['fr']));

    expect(chips()).toEqual(['fr']);
  });
});

describe('AppSettingsPage provider errors', () => {
  it('scopes the toggle label to search, the surface it actually controls', () => {
    renderPage();

    expect(screen.getByText('Show provider errors in search')).toBeInTheDocument();
  });
});

describe('AppSettingsPage low-memory mode', () => {
  it('Given app settings, When rendered, Then low-memory mode lives only on the reader settings page', () => {
    renderPage();

    expect(screen.queryByRole('switch', { name: 'Low-memory mode' })).not.toBeInTheDocument();
    expect(screen.getByLabelText('Local cache limit')).toBeInTheDocument();
  });
});

describe('AppSettingsPage single-key shortcut suspension', () => {
  it('renders the Accessibility toggle, commits the checked change and wires save feedback and retry', async () => {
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

    expect(screen.getByRole('heading', { name: 'Accessibility' })).toBeVisible();
    expect(screen.getByRole('switch', { name: 'Suspend single-key shortcuts' })).not.toBeChecked();
    expect(
      screen.getByText(/Turn off shortcuts that use a single character, such as \/, \?/),
    ).toBeVisible();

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
    expect(screen.getAllByText('Saved').length).toBeGreaterThan(0);
  });

  it('renders the Accessibility toggle and help from the Spanish catalog', async () => {
    await activateLocale('es');
    render(
      <AppSettingsPage
        settings={getDefaultAppSettings()}
        isLoading={false}
        isError={false}
        onChange={vi.fn<(next: AppSettings) => void>()}
      />,
    );

    expect(screen.getByRole('heading', { name: 'Accesibilidad' })).toBeVisible();
    expect(
      screen.getByRole('switch', { name: 'Suspender atajos de una sola tecla' }),
    ).toBeVisible();
    expect(screen.getByText(/Desactiva los atajos que usan un solo carácter/)).toBeVisible();
  });
});
