// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { getDefaultReaderSettings, type ReaderSettings } from '@app/shared';

vi.mock('@app/design-system/motion', async () => ({
  ...(await vi.importActual<Record<string, unknown>>('@app/design-system/motion')),
  useReducedMotion: () => true,
  useGsapContext: () => {},
}));

import { readerBackgroundSwatch } from '../core/background-swatches.js';
import { ReaderSettingsSheet } from './reader-settings-sheet.js';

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
  it('Given the sheet open, When a mode control receives pointer events, Then they do not leak to the reader surface', () => {
    const onPointerDown = vi.fn<() => void>();
    const onPointerUp = vi.fn<() => void>();
    render(
      <div onPointerDown={onPointerDown} onPointerUp={onPointerUp}>
        <ReaderSettingsSheet
          open
          settings={getDefaultReaderSettings()}
          onChangeSettings={() => {}}
          onClose={() => {}}
        />
      </div>,
    );
    const dialog = screen.getByRole('dialog', { name: 'Reader settings' });
    const single = within(dialog).getByRole('radio', { name: 'Single' });

    fireEvent.pointerDown(single);
    fireEvent.pointerUp(single);

    expect(onPointerDown).not.toHaveBeenCalled();
    expect(onPointerUp).not.toHaveBeenCalled();
  });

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
    expect(dialog).toHaveTextContent('Changes your defaults for every title.');
    // The title reset belongs to the title scope only.
    expect(within(dialog).queryByRole('button', { name: /Reset title settings/ })).toBeNull();
  });

  it('Given paged reading, Then the sections are headed and the strip gap is absent', () => {
    const { dialog } = renderSheet({ readingMode: 'rtl' });

    expect(
      within(dialog)
        .getAllByRole('heading', { level: 3 })
        .map((h) => h.textContent),
    ).toEqual(['Reading', 'Page fit', 'Background color', 'Keyboard']);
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
    ).toEqual(['Reading', 'Page fit', 'Strip gap', 'Background color', 'Keyboard']);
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
      'Custom',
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

  it('Given a colour outside the swatches, Then Custom is the marked tile and paints that colour', () => {
    const { dialog } = renderSheet({ backgroundColor: '#223344' });

    const group = within(dialog).getByRole('radiogroup', { name: 'Background color' });
    for (const radio of group.querySelectorAll('input[type="radio"]:not([role])')) {
      expect(radio).not.toBeChecked();
    }
    // The custom tile is a radio of the same group, so assistive technology reports it checked.
    expect(within(group).getByRole('radio', { name: 'Custom' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    const customDot = dialog.querySelector<HTMLElement>('[data-reader-swatch="custom"]');
    expect(customDot).toHaveClass('outline-2');
    // The Custom dot previews the saved colour, never the static rainbow.
    expect(customDot?.style.backgroundColor).toMatch(/223344|rgb\(34,\s*51,\s*68\)/);
    expect(customDot?.style.backgroundImage).toBe('none');
    expect(readerBackgroundSwatch('#FFFFFF')).toBe('white');
    expect(readerBackgroundSwatch('#223344')).toBe('custom');
  });

  it('Given a fixed swatch and the background hint, Then the dots stay static and the hint explains the setting', () => {
    const { dialog } = renderSheet({ backgroundColor: '#efe9dd' });

    for (const dot of dialog.querySelectorAll('[data-reader-swatch]')) {
      expect(dot).not.toHaveAttribute('style');
    }
    expect(within(dialog).getByRole('radio', { name: 'Paper' })).toBeChecked();
    expect(dialog.textContent).toContain('Color behind the page, independent of the app theme.');
  });

  it('Given a wide screen, Then the sheet is the right stage sheet without a grab handle', () => {
    const { dialog } = renderSheet();

    expect(dialog).toHaveAttribute('data-reader-settings-side', 'right');
    expect(dialog).toHaveClass('max-w-md');
    expect(dialog.querySelector('[data-testid="reader-settings-grab"]')).toBeNull();
    const surface = dialog.querySelector('[data-sheet-surface="reader"]');
    // A fixed 20px stage radius and its own near-solid fill, never the theme's glass radius.
    expect(surface).toHaveClass('rounded-stage-sheet', 'stage-sheet-fill');
    expect(surface).not.toHaveClass('rounded-glass', 'glass-stage');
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

  it('Given the sheet, Then the header is one row with a 44px close and a full-width scope', () => {
    const { dialog } = renderSheet();

    const header = dialog.querySelector('[data-slot="sheet-header"]')!;
    expect(header).not.toHaveClass('pr-14');
    const close = within(dialog).getByRole('button', { name: 'Close' });
    expect(close).toHaveClass('size-11');
    // Title and close share one flex row.
    expect(close.parentElement).toContainElement(
      screen.getByRole('heading', { name: 'Reader settings' }),
    );
    expect(close.parentElement).toHaveClass('flex', 'items-center');
    const scope = within(dialog).getByRole('radiogroup', { name: 'Applies to' });
    expect(scope.parentElement).toBe(header);
    expect(scope).toHaveClass('w-full');
    // Full-bleed hairlines: the header and the footer carry their own border.
    expect(header).toHaveClass('border-b');
    expect(dialog.querySelector('[data-slot="sheet-footer"]')).toHaveClass('border-t');
  });

  it('Given the choice controls, Then they are separate tiles, not a trough with a pill', () => {
    const { dialog } = renderSheet();

    const layout = within(dialog).getByRole('radiogroup', { name: 'Page layout' });
    expect(
      within(layout)
        .getAllByRole('radio')
        .map((radio) => radio.textContent),
    ).toEqual(['Auto', 'Single', 'Double']);
    expect(layout.querySelector('[data-checked]')).toHaveClass('data-[checked]:bg-stage-selected');
    expect(layout.querySelector('[aria-hidden="true"].absolute')).toBeNull();
    // The four reading modes carry an icon each.
    const modes = within(dialog).getByRole('radiogroup', { name: 'Reading mode' });
    for (const radio of within(modes).getAllByRole('radio')) {
      expect(radio.querySelector('svg')).not.toBeNull();
    }
  });

  it('Given the strip, Then Layout dims as one group and the gap value sits on its heading row', () => {
    const { dialog } = renderSheet({ verticalGapPx: 12 }, { stripMode: true });

    const layout = within(dialog).getByRole('radiogroup', { name: 'Page layout' });
    expect(layout).toHaveClass('opacity-40');
    // One visible "Strip gap": the heading; the slider names itself invisibly.
    expect(
      within(dialog)
        .getAllByText('Strip gap')
        .filter((el) => !el.closest('.sr-only')),
    ).toHaveLength(1);
    expect(within(dialog).getByText('12px', { selector: 'span.tabular-nums' })).toBeInTheDocument();
  });

  it('Given the configured keys, Then the Keyboard section lists them and More settings is its own row', async () => {
    const user = userEvent.setup();
    const onOpenShortcuts = vi.fn<() => void>();
    const { dialog } = renderSheet(
      {},
      { onOpenShortcuts, moreSettingsLink: <a href="/settings/reader">More settings</a> },
    );

    const keys = within(dialog).getByTestId('reader-settings-keys');
    expect(within(keys).getByText('Turn page')).toBeInTheDocument();
    expect(keys.querySelectorAll('kbd').length).toBeGreaterThanOrEqual(4);
    await user.click(within(keys).getByRole('button', { name: /All shortcuts/ }));
    expect(onOpenShortcuts).toHaveBeenCalledOnce();
    expect(keys).not.toContainElement(within(dialog).getByText('More settings'));
  });
});
