// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { getDefaultReaderSettings, type ReaderSettings } from '@app/shared';

vi.mock('@app/design-system/motion', async () => ({
  ...(await vi.importActual<Record<string, unknown>>('@app/design-system/motion')),
  useReducedMotion: () => true,
  useGsapContext: () => {},
}));

import { ReaderSettingsSheet, readerBackgroundSwatch } from './reader-settings-sheet.js';

afterEach(cleanup);

function renderSheet(
  overrides: Partial<ReaderSettings> = {},
  props: Partial<Parameters<typeof ReaderSettingsSheet>[0]> = {},
) {
  const onChangeSettings = vi.fn<(patch: Partial<ReaderSettings>, scope: string) => void>();
  const onClose = vi.fn<() => void>();
  render(
    <ReaderSettingsSheet
      open
      settings={{ ...getDefaultReaderSettings(), ...overrides }}
      seriesTitle="Inkbound Ronin"
      onChangeSettings={onChangeSettings}
      onResetTitleSettings={() => {}}
      onOpenShortcuts={() => {}}
      onClose={onClose}
      {...props}
    />,
  );
  return {
    dialog: screen.getByRole('dialog', { name: 'Reader settings' }),
    onChangeSettings,
    onClose,
  };
}

describe('ReaderSettingsSheet (Split Plates)', () => {
  it('Given the sheet opens, Then the scope comes first and its help names the series per scope', async () => {
    const user = userEvent.setup();
    const { dialog } = renderSheet();

    const groups = within(dialog).getAllByRole('radiogroup');
    expect(groups[0]).toHaveAccessibleName('Applies to');
    // The scope sits in the sticky header, above the scrolling body.
    expect(groups[0]!.closest('[data-slot="sheet-header"]')).not.toBeNull();
    expect(dialog.querySelector('[data-slot="sheet-body"]')).not.toBeNull();
    expect(dialog.querySelector('[data-slot="sheet-footer"]')).not.toBeNull();
    expect(within(dialog).getByRole('radio', { name: 'This title' })).toBeChecked();
    expect(dialog).toHaveTextContent('Changes apply to Inkbound Ronin only.');
    expect(dialog).not.toHaveTextContent('Quick choices for this title');

    await user.click(within(dialog).getByRole('radio', { name: 'All titles' }));
    expect(dialog).toHaveTextContent('Changes update your defaults for every title.');
    // The title reset belongs to the title scope only.
    expect(within(dialog).queryByRole('button', { name: /Reset title settings/ })).toBeNull();
  });

  it('Given paged reading, Then the sections are headed and the strip gap is absent', () => {
    const { dialog } = renderSheet({ readingMode: 'rtl' });

    expect(
      within(dialog)
        .getAllByRole('heading', { level: 3 })
        .map((h) => h.textContent),
    ).toEqual(['Reading', 'Page fit', 'Background color', 'Keyboard shortcuts']);
    expect(within(dialog).queryByRole('slider')).toBeNull();
    const layout = within(dialog).getByRole('radiogroup', { name: 'Page layout' });
    for (const radio of within(layout).getAllByRole('radio')) expect(radio).toBeEnabled();
    expect(dialog).not.toHaveTextContent('Layout applies to paged reading.');
  });

  it('Given the strip, Then the strip gap shows its px value and Layout is disabled with a reason', () => {
    const { dialog } = renderSheet(
      { readingMode: 'vertical', verticalGapPx: 12 },
      { stripMode: true },
    );

    expect(
      within(dialog)
        .getAllByRole('heading', { level: 3 })
        .map((h) => h.textContent),
    ).toEqual(['Reading', 'Page fit', 'Strip gap', 'Background color', 'Keyboard shortcuts']);
    expect(within(dialog).getByRole('slider', { name: 'Strip gap' })).toHaveAttribute(
      'aria-valuetext',
      '12px',
    );
    // The gap slider paints from stage tokens (no app primary or ring).
    expect(dialog.querySelector('.slider-track')).toHaveClass('slider-track-stage');
    expect(dialog.querySelector('[data-slot="slider-indicator"]')).toHaveClass(
      'bg-stage-foreground',
    );
    const layout = within(dialog).getByRole('radiogroup', { name: 'Page layout' });
    for (const radio of within(layout).getAllByRole('radio')) {
      expect(radio.hasAttribute('data-disabled') || (radio as HTMLButtonElement).disabled).toBe(
        true,
      );
    }
    expect(dialog).toHaveTextContent(
      'Layout applies to paged reading. The strip shows one page after another.',
    );
  });

  it('Given the direction and fit, Then they are radio groups and picking one writes the setting to the scope', async () => {
    const user = userEvent.setup();
    const { dialog, onChangeSettings } = renderSheet({ readingMode: 'auto', fitMode: 'auto' });

    const direction = within(dialog).getByRole('radiogroup', { name: 'Reading mode' });
    expect(
      within(direction)
        .getAllByRole('radio')
        .map((r) => r.textContent),
    ).toEqual(['Auto', 'Right to left', 'Left to right', 'Strip']);
    await user.click(within(direction).getByRole('radio', { name: 'Right to left' }));
    expect(onChangeSettings).toHaveBeenLastCalledWith({ readingMode: 'rtl' }, 'title');

    const fit = within(dialog).getByRole('radiogroup', { name: 'Page fit' });
    expect(fit).toHaveClass('grid', 'grid-cols-3');
    const tiles = within(fit).getAllByRole('radio');
    expect(tiles).toHaveLength(6);
    // Each tile is an icon plus its label: the whole tile is the target.
    for (const tile of tiles) expect(tile.closest('label')?.querySelector('svg')).not.toBeNull();
    await user.click(within(fit).getByRole('radio', { name: 'Fit width' }));
    expect(onChangeSettings).toHaveBeenLastCalledWith({ fitMode: 'width' }, 'title');
  });

  it('Given the background, Then it is a swatch radio group plus a hidden native custom colour', async () => {
    const user = userEvent.setup();
    const { dialog, onChangeSettings } = renderSheet({ backgroundColor: '#000000' });

    const swatches = within(dialog).getByRole('radiogroup', { name: 'Background color' });
    const radios = within(swatches).getAllByRole('radio');
    expect(radios.map((radio) => radio.closest('label')?.textContent)).toEqual([
      'Black',
      'Stage',
      'Graphite',
      'Paper',
      'White',
    ]);
    expect(within(swatches).getByRole('radio', { name: 'Black' })).toBeChecked();
    // Static CSS fills, never an inline style; no themed Input border on the stage.
    for (const dot of dialog.querySelectorAll('[data-reader-swatch]')) {
      expect(dot).not.toHaveAttribute('style');
    }
    const custom = within(dialog).getByLabelText('Custom');
    expect(custom).toHaveAttribute('type', 'color');
    expect(custom).toHaveClass('sr-only');
    expect(custom.className).not.toMatch(/border|edge/);

    await user.click(within(swatches).getByRole('radio', { name: 'Paper' }));
    expect(onChangeSettings).toHaveBeenLastCalledWith({ backgroundColor: '#efe9dd' }, 'title');
  });

  it('Given a colour outside the swatches, Then Custom is the marked tile and no swatch is checked', () => {
    const { dialog } = renderSheet({ backgroundColor: '#223344' });

    for (const radio of within(dialog)
      .getByRole('radiogroup', { name: 'Background color' })
      .querySelectorAll('input')) {
      expect(radio).not.toBeChecked();
    }
    expect(dialog.querySelector('[data-reader-swatch="custom"]')).toHaveClass('outline-2');
    expect(readerBackgroundSwatch('#FFFFFF')).toBe('white');
    expect(readerBackgroundSwatch('#223344')).toBe('custom');
  });

  it('Given a wide screen, Then the sheet is the right stage sheet without a grab handle', () => {
    const { dialog } = renderSheet();

    expect(dialog).toHaveAttribute('data-reader-settings-side', 'right');
    expect(dialog).toHaveClass('max-w-md');
    expect(dialog.querySelector('[data-testid="reader-settings-grab"]')).toBeNull();
    const surface = dialog.querySelector('[data-glass-tier]');
    expect(surface).toHaveAttribute('data-glass-tier', 'stage');
  });

  it('Given a phone, Then the sheet is a bottom sheet with a grab handle', () => {
    const { dialog } = renderSheet({}, { phoneLayout: true });

    expect(dialog).toHaveAttribute('data-reader-settings-side', 'bottom');
    expect(dialog.className).toContain('bottom-0');
    expect(dialog.querySelector('[data-testid="reader-settings-grab"]')).toHaveAttribute(
      'aria-hidden',
      'true',
    );
  });

  it('Given Done, When pressed, Then the sheet closes (at once under reduced motion)', async () => {
    const user = userEvent.setup();
    const { dialog, onClose } = renderSheet();

    await user.click(within(dialog).getByRole('button', { name: 'Done' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
