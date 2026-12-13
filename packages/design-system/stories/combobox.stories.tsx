import * as React from 'react';
import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, screen, userEvent, waitFor, within } from 'storybook/test';
import {
  Combobox,
  ComboboxChips,
  ComboboxContent,
  ComboboxInput,
  ComboboxItem,
  type ComboboxOption,
} from '../src/components/ui/combobox.js';
import { Field, FieldDescription, FieldError, FieldLabel } from '../src/components/ui/field.js';
import { setInAppReducedMotionPreference } from '../src/motion/index.js';

/*
 * The language list is the caller's concern (proposal N12): this demo builds it the way the Search
 * filter will, with `Intl.DisplayNames` naming each code in English and the code itself matched as a
 * keyword and shown as the meta token. The DS only receives options.
 */
const CODES = [
  'en',
  'es',
  'es-419',
  'fr',
  'de',
  'it',
  'ja',
  'ko',
  'pt-BR',
  'ru',
  'zh-Hans',
  'zh-Hant',
];
const names = new Intl.DisplayNames(['en'], { type: 'language' });
const LANGUAGES: readonly ComboboxOption[] = CODES.map((code) => ({
  value: code,
  label: names.of(code) ?? code,
  keywords: [code],
  meta: code,
}));

interface LanguageProps {
  readonly onValueChange?: (value: string | null) => void;
  readonly defaultValue?: string;
}

/** Single choice: the migration target's language, or one preferred language. */
function LanguagePicker({ onValueChange, defaultValue }: LanguageProps) {
  return (
    <Field className="w-72">
      <FieldLabel>Language</FieldLabel>
      <Combobox
        items={LANGUAGES}
        {...(defaultValue !== undefined ? { defaultValue } : {})}
        {...(onValueChange !== undefined ? { onValueChange } : {})}
      >
        <ComboboxInput placeholder="Search languages" />
        <ComboboxContent />
      </Combobox>
      <FieldDescription>Type a name or a code such as pt-BR.</FieldDescription>
    </Field>
  );
}

const meta = {
  title: 'Primitives/Combobox',
  component: LanguagePicker,
  args: { onValueChange: fn() },
  render: (args) => (
    <div className="flex min-h-120 justify-center">
      <LanguagePicker {...args} />
    </div>
  ),
} satisfies Meta<typeof LanguagePicker>;

export default meta;
type Story = StoryObj<typeof meta>;

const languageInput = (canvasElement: HTMLElement) =>
  within(canvasElement).getByRole('combobox', { name: 'Language' });

/**
 * Keyboard: typing filters and highlights the first match (the code works as well as the name),
 * Enter takes it; Escape closes, restores the chosen label and keeps focus in the field.
 */
export const Default: Story = {
  play: async ({ args, canvasElement }) => {
    const input = languageInput(canvasElement);
    await userEvent.click(input);
    await userEvent.type(input, 'jap');
    const listbox = await screen.findByRole('listbox');
    await waitFor(() =>
      expect(within(listbox).getByRole('option', { name: /Japanese/ })).toHaveAttribute(
        'data-highlighted',
      ),
    );
    await userEvent.keyboard('{Enter}');
    await expect(args.onValueChange).toHaveBeenLastCalledWith('ja');
    await expect(input).toHaveValue('Japanese');

    await userEvent.clear(input);
    await userEvent.type(input, 'pt-b');
    await waitFor(() =>
      expect(screen.getByRole('option', { name: /Portuguese/ })).toHaveAttribute(
        'data-highlighted',
      ),
    );
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull());
    await expect(input).toHaveFocus();
  },
};

/** The open list (light): a typed query, the bold matched run, code tokens and the highlight. */
export const Open: Story = {
  args: { defaultValue: 'es' },
  play: async ({ canvasElement }) => {
    const input = languageInput(canvasElement);
    await userEvent.click(input);
    await userEvent.clear(input);
    await userEvent.type(input, 'ch');
    await waitFor(() => expect(screen.getAllByRole('option').length).toBeGreaterThan(1));
    await userEvent.keyboard('{ArrowDown}');
  },
};

/** The open list under the dark token set. */
export const OpenDark: Story = { ...Open, globals: { theme: 'dark' } };

/** Several values: the chips sit in the field like TokenInput's; the list stays open as they toggle. */
function LanguageChips({ onValueChange }: { onValueChange?: (value: string[]) => void }) {
  return (
    <Field className="w-80">
      <FieldLabel>Preferred languages</FieldLabel>
      <Combobox
        multiple
        items={LANGUAGES}
        defaultValue={['en', 'ja']}
        {...(onValueChange !== undefined ? { onValueChange } : {})}
      >
        <ComboboxChips>
          <ComboboxInput placeholder="Add a language" />
        </ComboboxChips>
        <ComboboxContent />
      </Combobox>
    </Field>
  );
}

/** Typeahead adds a chip, the list stays open; a chip's button and Backspace remove chips. */
export const Multiple: Story = {
  render: (args) => (
    <div className="flex min-h-120 justify-center">
      <LanguageChips
        {...(args.onValueChange !== undefined ? { onValueChange: args.onValueChange } : {})}
      />
    </div>
  ),
  play: async ({ args, canvasElement }) => {
    const input = within(canvasElement).getByRole('combobox', { name: 'Preferred languages' });
    await userEvent.click(input);
    await userEvent.type(input, 'kor');
    await waitFor(() =>
      expect(screen.getByRole('option', { name: /Korean/ })).toHaveAttribute('data-highlighted'),
    );
    await userEvent.keyboard('{Enter}');
    await expect(args.onValueChange).toHaveBeenLastCalledWith(['en', 'ja', 'ko']);
    await waitFor(() => expect(screen.getByRole('listbox')).toBeVisible());

    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Remove Japanese' }));
    await expect(args.onValueChange).toHaveBeenLastCalledWith(['en', 'ko']);
    input.focus();
    await userEvent.keyboard('{Backspace}');
    await expect(args.onValueChange).toHaveBeenLastCalledWith(['en']);
  },
};

/** The chips field with its list open, dark. */
export const MultipleDark: Story = {
  render: () => (
    <div className="flex min-h-120 justify-center">
      <LanguageChips />
    </div>
  ),
  globals: { theme: 'dark' },
  play: async ({ canvasElement }) => {
    const input = within(canvasElement).getByRole('combobox', { name: 'Preferred languages' });
    await userEvent.click(input);
    await userEvent.type(input, 'chin');
  },
};

/** The search filter's validation: an unknown code is refused and named in a FieldError. */
function ValidatedLanguage({ onUnknownValue }: { onUnknownValue?: (text: string) => void }) {
  const [rejected, dispatch] = React.useReducer(
    (_: string | null, next: string | null) => next,
    null,
  );
  return (
    <Field className="w-72" invalid={rejected !== null}>
      <FieldLabel>Language</FieldLabel>
      <Combobox
        items={LANGUAGES}
        invalid={rejected !== null}
        onQueryChange={() => dispatch(null)}
        onUnknownValue={(text) => {
          dispatch(text);
          onUnknownValue?.(text);
        }}
      >
        <ComboboxInput placeholder="Search languages" />
        <ComboboxContent />
      </Combobox>
      <FieldError>{`“${rejected ?? ''}” isn't a language we know. Pick one from the list.`}</FieldError>
    </Field>
  );
}

/** Enter on an unknown code keeps the text, marks the field invalid and shows the error. */
export const UnknownCode: Story = {
  render: () => (
    <div className="flex min-h-120 justify-center">
      <ValidatedLanguage />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const input = languageInput(canvasElement);
    await userEvent.click(input);
    await userEvent.type(input, 'xx-YY{Enter}');
    await waitFor(() => expect(input).toHaveAttribute('aria-invalid', 'true'));
    await expect(input).toHaveValue('xx-YY');
    await expect(within(canvasElement).getByText(/“xx-YY” isn't a language we know/)).toBeVisible();
    await expect(input).toHaveAccessibleDescription(/isn't a language we know/);
  },
};

/** The refused code in the dark token set. */
export const UnknownCodeDark: Story = { ...UnknownCode, globals: { theme: 'dark' } };

/** Composed items: a short fixed list written as children, no data array. */
export const ComposedItems: Story = {
  render: () => (
    <div className="flex min-h-96 justify-center">
      <Field className="w-72">
        <FieldLabel>Move to source</FieldLabel>
        <Combobox defaultValue="mangadex">
          <ComboboxInput placeholder="Search sources" />
          <ComboboxContent emptyMessage="No installed source matches">
            <ComboboxItem value="mangadex" meta="en, ja">
              MangaDex
            </ComboboxItem>
            <ComboboxItem value="local" meta="files">
              Local library
            </ComboboxItem>
            <ComboboxItem value="broken" disabled meta="disabled">
              Broken source
            </ComboboxItem>
          </ComboboxContent>
        </Combobox>
      </Field>
    </div>
  ),
  play: async ({ canvasElement }) => {
    const input = within(canvasElement).getByRole('combobox', { name: 'Move to source' });
    await expect(input).toHaveValue('MangaDex');
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Show options' }));
    await expect(await screen.findByRole('option', { name: /Broken source/ })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    await userEvent.clear(input);
    await userEvent.type(input, 'zzz');
    // The empty-state row mounts before the popup's entry animation settles;
    // wait for it to actually be visible (CI containers measure slower).
    const emptyState = await screen.findByText('No installed source matches');
    await waitFor(() => expect(emptyState).toBeVisible());
  },
};

/** With reduced motion on (in-app), the list opens and closes without its scale and fade. */
export const ReducedMotion: Story = {
  beforeEach: () => {
    setInAppReducedMotionPreference(true);
    return () => setInAppReducedMotionPreference(false);
  },
  play: async ({ canvasElement }) => {
    const input = languageInput(canvasElement);
    await userEvent.click(input);
    await userEvent.keyboard('{ArrowDown}');
    const listbox = await screen.findByRole('listbox');
    const popup = listbox.closest('[data-slot="combobox-content"]');
    await expect(popup).not.toBeNull();
    await expect(getComputedStyle(popup ?? listbox).animationName).toBe('none');
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull());
    await expect(input).toHaveFocus();
  },
};
