import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ActionMenu,
  Combobox,
  ComboboxContent,
  ComboboxInput,
  Dialog,
  DialogContent,
  DialogTitle,
  Menu,
  MenuContent,
  MenuItem,
  MenuTrigger,
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
  Sheet,
  SheetContent,
  SheetTitle,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../index.js';

/*
 * On a phone every popup is a sheet from the bottom of the screen, and a caller does not have to
 * ask for it. Each family renders here with no presentation at all, so a new one, or a changed
 * default, that falls back to a dropdown on a phone fails.
 */

const OPTIONS = [{ value: 'es', label: 'Español' }];

/** The engine part each family is built on, and the family opened with its defaults. */
const FAMILIES: Record<string, ReactElement> = {
  select: (
    <Select defaultOpen>
      <SelectTrigger aria-label="Language">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="es">Español</SelectItem>
      </SelectContent>
    </Select>
  ),
  combobox: (
    <Combobox defaultOpen items={OPTIONS}>
      <ComboboxInput aria-label="Language" />
      <ComboboxContent />
    </Combobox>
  ),
  menu: (
    <Menu defaultOpen>
      <MenuTrigger>More</MenuTrigger>
      <MenuContent>
        <MenuItem value="remove">Remove</MenuItem>
      </MenuContent>
    </Menu>
  ),
  popover: (
    <Popover defaultOpen>
      <PopoverTrigger>Theme</PopoverTrigger>
      <PopoverContent>
        <PopoverTitle>Theme</PopoverTitle>
      </PopoverContent>
    </Popover>
  ),
  dialog: (
    <Dialog defaultOpen>
      <DialogContent size="md">
        <DialogTitle>Edit shelf</DialogTitle>
      </DialogContent>
    </Dialog>
  ),
  'side panel': (
    <Sheet defaultOpen>
      <SheetContent>
        <SheetTitle>Filters</SheetTitle>
      </SheetContent>
    </Sheet>
  ),
};

const SHEET =
  '[data-presentation="sheet"], [data-dialog-presentation="drawer"], [data-sheet-surface="solid"]';

function stubScreen(phone: boolean) {
  // The engine's sheet watches its own size and scroll with these, and jsdom has none of them.
  class Observer {
    observe() {}
    unobserve() {}
    disconnect() {}
    takeRecords() {
      return [];
    }
  }
  vi.stubGlobal('IntersectionObserver', Observer);
  vi.stubGlobal('ResizeObserver', Observer);
  Object.assign(Element.prototype, {
    animate: () => ({
      cancel: () => undefined,
      pause: () => undefined,
      play: () => undefined,
      finish: () => undefined,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      finished: Promise.resolve(),
    }),
  });
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: phone && /max-width|pointer: coarse/.test(query),
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
    onchange: null,
  }));
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(Element.prototype, 'animate');
});

describe('Given a phone', () => {
  beforeEach(() => stubScreen(true));

  it.each(Object.keys(FAMILIES))('Then a %s opens as a bottom sheet by default', async (family) => {
    render(FAMILIES[family]!);
    await waitFor(() => expect(document.querySelector(SHEET)).not.toBeNull());
  });

  it('Then an action menu opens as a bottom sheet by default', async () => {
    render(
      <ActionMenu
        label="Actions"
        items={[{ value: 'remove', label: 'Remove' }]}
        onAction={() => undefined}
        trigger={<button type="button">More</button>}
      />,
    );
    screen.getByRole('button', { name: 'More' }).click();
    await waitFor(() => expect(document.querySelector(SHEET)).not.toBeNull());
  });
});

describe('Given a phone and a list where several things can be chosen', () => {
  beforeEach(() => stubScreen(true));

  it('Then its sheet has a Done button that closes it', async () => {
    render(
      <Combobox multiple items={[{ value: 'en', label: 'English' }]} defaultOpen>
        <ComboboxInput aria-label="Languages" />
        <ComboboxContent />
      </Combobox>,
    );
    await waitFor(() => expect(document.querySelector(SHEET)).not.toBeNull());
    // jsdom has no stylesheet: the button is there, and CSS shows it only in a sheet.
    screen.getByRole('button', { name: 'Done', hidden: true }).click();
    await waitFor(() =>
      expect(screen.getByLabelText('Languages')).toHaveAttribute('aria-expanded', 'false'),
    );
  });
});

describe('Given a computer', () => {
  beforeEach(() => stubScreen(false));

  it.each(Object.keys(FAMILIES))('Then a %s is not a sheet', async (family) => {
    render(FAMILIES[family]!);
    await waitFor(() =>
      expect(document.querySelector('[data-presentation], [role="dialog"]')).not.toBeNull(),
    );
    expect(document.querySelector(SHEET)).toBeNull();
  });
});

describe('Given we adopt another engine popup', () => {
  it('Then every engine popup the design system ships is covered above', () => {
    const src = join(import.meta.dirname, '../components');
    const used = new Set<string>();
    for (const file of readdirSync(src, { recursive: true, encoding: 'utf8' })) {
      if (!file.endsWith('.tsx')) continue;
      for (const [, part] of readFileSync(join(src, file), 'utf8').matchAll(
        /from '@ui-sdk\/react\/([a-z-]+)'/g,
      )) {
        used.add(part!);
      }
    }
    const docs = join(import.meta.dirname, '../../node_modules/@ui-sdk/react/docs/components');
    const canBeSheet = readdirSync(docs)
      .filter((file) => readFileSync(join(docs, file), 'utf8').includes('- `presentation?`'))
      .map((file) => file.replace(/\.md$/, ''));
    expect(canBeSheet).toContain('combobox');
    const missing = canBeSheet.filter((part) => used.has(part) && !(part in FAMILIES));
    expect(missing).toEqual([]);
  });
});
