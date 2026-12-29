/**
 * @vitest-environment jsdom
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { DockPicker, type DockPickerProps } from '../components/dock-picker.js';

const labels = { name: 'Source', search: 'Search sources…', empty: 'No source matches' };
const few = ['MangaDex', 'Señal', 'Weeb Central'].map((label) => ({ value: label, label }));
const many = [...few, ...['Alpha', 'Beta', 'Gamma'].map((label) => ({ value: label, label }))];

function renderPicker(props: Partial<DockPickerProps> = {}) {
  const onValueChange = vi.fn<(value: string) => void>();
  render(
    <DockPicker
      value="MangaDex"
      options={few}
      labels={labels}
      onValueChange={onValueChange}
      {...props}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Source: MangaDex' }));
  return { onValueChange, list: within(screen.getByRole('dialog', { name: 'Source' })) };
}

function stubPointer(fine: boolean) {
  vi.stubGlobal(
    'matchMedia',
    vi.fn<(query: string) => MediaQueryList>(
      (query) =>
        ({
          matches: fine && query.includes('pointer: fine'),
          addEventListener: () => {},
          removeEventListener: () => {},
        }) as unknown as MediaQueryList,
    ),
  );
}

describe('DockPicker', () => {
  const { matchMedia } = globalThis;
  afterEach(() => vi.stubGlobal('matchMedia', matchMedia));

  it('Given up to five options, Then the list marks the current one, has no search, and a pick closes it', async () => {
    const { list, onValueChange } = renderPicker();
    expect(list.getByRole('button', { name: 'MangaDex' })).toHaveAttribute('aria-current', 'true');
    expect(list.queryByRole('searchbox')).toBeNull();
    fireEvent.click(list.getByRole('button', { name: 'Señal' }));
    expect(onValueChange).toHaveBeenCalledExactlyOnceWith('Señal');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('Given the current option, When it is picked again, Then nothing changes', () => {
    const { list, onValueChange } = renderPicker();
    fireEvent.click(list.getByRole('button', { name: 'MangaDex' }));
    expect(onValueChange).not.toHaveBeenCalled();
  });

  it('Given more than five options, When a name is typed without its accent, Then Enter takes the first match', () => {
    const { list, onValueChange } = renderPicker({
      options: many,
      action: { label: 'More', onSelect: () => {} },
    });
    const field = list.getByRole('searchbox', { name: 'Search sources…' });
    fireEvent.change(field, { target: { value: 'senal' } });
    expect(list.queryByRole('button', { name: 'Alpha' })).toBeNull();
    expect(list.getByRole('button', { name: 'More' })).toBeInTheDocument();
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(onValueChange).toHaveBeenCalledExactlyOnceWith('Señal');
  });

  it('Given no match or an empty field, Then Enter picks nothing, and no match says so', () => {
    const { list, onValueChange } = renderPicker({ options: many });
    const field = list.getByRole('searchbox');
    // 16px body size keeps iOS Safari from auto-zooming when focusing the dock search field.
    expect(field).toHaveClass('type-body-lg');
    fireEvent.keyDown(field, { key: 'Enter' });
    fireEvent.change(field, { target: { value: 'zzz' } });
    expect(list.getByRole('status')).toHaveTextContent('No source matches');
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(onValueChange).not.toHaveBeenCalled();
  });

  it.each([
    [true, 'searchbox'],
    [false, 'button'],
  ] as const)('Given a fine pointer is %s, Then opening focuses the %s', async (fine, role) => {
    stubPointer(fine);
    const { list } = renderPicker({ options: many });
    const target =
      role === 'searchbox'
        ? list.getByRole('searchbox')
        : list.getByRole('button', { name: 'MangaDex' });
    await waitFor(() => expect(target).toHaveFocus());
  });

  it('Given the arrow keys, Then focus walks the options and wraps', async () => {
    stubPointer(false);
    const { list } = renderPicker();
    const first = list.getByRole('button', { name: 'MangaDex' });
    await waitFor(() => expect(first).toHaveFocus());
    fireEvent.keyDown(first, { key: 'ArrowUp' });
    expect(list.getByRole('button', { name: 'Weeb Central' })).toHaveFocus();
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    expect(first).toHaveFocus();
  });

  it('Given the store row, When it is pressed, Then the list closes before it leads away', async () => {
    const onSelect = vi.fn<() => void>(() => expect(screen.queryByRole('dialog')).toBeNull());
    const { list, onValueChange } = renderPicker({ action: { label: 'More', onSelect } });
    fireEvent.click(list.getByRole('button', { name: 'More' }));
    await waitFor(() => expect(onSelect).toHaveBeenCalledOnce());
    expect(onValueChange).not.toHaveBeenCalled();
  });

  it('Given defaultOption, Then a house toggle sits left of each option and marks home without switching or closing', () => {
    const onSetDefault = vi.fn<(value: string) => void>();
    const { list, onValueChange } = renderPicker({
      defaultOption: {
        value: 'MangaDex',
        onSelect: onSetDefault,
        label: (option, isDefault) =>
          isDefault ? `${option.label} is home` : `Set ${option.label} as home`,
      },
    });
    const home = list.getByRole('button', { name: 'MangaDex is home' });
    const other = list.getByRole('button', { name: 'Set Señal as home' });
    expect(home).toHaveAttribute('aria-pressed', 'true');
    expect(home.querySelector('svg')).toHaveClass('fill-current');
    expect(other).toHaveAttribute('aria-pressed', 'false');
    expect(other.querySelector('svg')).not.toHaveClass('fill-current');
    // The house button precedes the source button in the same row.
    expect(home.nextElementSibling).toBe(list.getByRole('button', { name: 'MangaDex' }));

    fireEvent.click(other);
    expect(onSetDefault).toHaveBeenCalledExactlyOnceWith('Señal');
    expect(onValueChange).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog', { name: 'Source' })).toBeInTheDocument();
  });

  it('keeps the open wisp behind the list panel so it never crosses over rows', () => {
    renderPicker();
    const dialog = screen.getByRole('dialog', { name: 'Source' });
    const wisp = dialog.querySelector('svg[data-wisp="open"]');
    const panel = dialog.querySelector('[data-dock-panel]');
    expect(wisp).toHaveClass('-z-10');
    expect(wisp?.compareDocumentPosition(panel!)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });
});
