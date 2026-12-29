import * as React from 'react';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  Combobox,
  ComboboxChips,
  ComboboxContent,
  ComboboxInput,
  ComboboxItem,
  type ComboboxOption,
} from '../components/ui/combobox.js';
import { Field, FieldError, FieldLabel } from '../components/ui/field.js';

// jsdom has no layout: the engine scrolls the highlighted option into view.
beforeAll(() => {
  if (typeof Element.prototype.scrollIntoView !== 'function') {
    Element.prototype.scrollIntoView = () => {};
  }
});

const LANGUAGES: readonly ComboboxOption[] = [
  { value: 'en', label: 'English', keywords: ['en'], meta: 'en' },
  { value: 'es', label: 'Spanish', keywords: ['es'], meta: 'es' },
  { value: 'ja', label: 'Japanese', keywords: ['ja'], meta: 'ja' },
  { value: 'pt-BR', label: 'Portuguese (Brazil)', keywords: ['pt-BR'], meta: 'pt-BR' },
];

function SingleLanguage({
  onValueChange,
  defaultValue,
}: {
  onValueChange?: (value: string | null) => void;
  defaultValue?: string;
}) {
  return (
    <Combobox
      items={LANGUAGES}
      {...(defaultValue !== undefined ? { defaultValue } : {})}
      {...(onValueChange !== undefined ? { onValueChange } : {})}
    >
      <ComboboxInput aria-label="Language" placeholder="Search languages" />
      <ComboboxContent />
    </Combobox>
  );
}

describe('Combobox (single)', () => {
  it('filters the provided options as the user types and takes the highlighted match on Enter', async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn<(value: string | null) => void>();
    render(<SingleLanguage onValueChange={onValueChange} />);
    const input = screen.getByRole('combobox', { name: 'Language' });

    await user.type(input, 'jap');
    const listbox = await screen.findByRole('listbox');
    expect(
      within(listbox)
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toEqual(['Japaneseja']);
    // autoHighlight: the first match is highlighted, so Enter takes it.
    expect(within(listbox).getByRole('option', { name: /Japanese/ })).toHaveAttribute(
      'data-highlighted',
    );
    await user.keyboard('{Enter}');
    expect(onValueChange).toHaveBeenLastCalledWith('ja');
    expect(input).toHaveValue('Japanese');
    await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull());
  });

  it('matches an option by a keyword (its code) as well as its label', async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn<(value: string | null) => void>();
    render(<SingleLanguage onValueChange={onValueChange} />);
    await user.type(screen.getByRole('combobox', { name: 'Language' }), 'pt-BR');
    expect(await screen.findByRole('option', { name: /Portuguese/ })).toHaveAttribute(
      'data-highlighted',
    );
    await user.keyboard('{Enter}');
    expect(onValueChange).toHaveBeenLastCalledWith('pt-BR');
  });

  it('moves the highlight with the arrow keys while focus stays in the input', async () => {
    const user = userEvent.setup();
    render(<SingleLanguage />);
    const input = screen.getByRole('combobox', { name: 'Language' });
    input.focus();
    await user.keyboard('{ArrowDown}');
    await screen.findByRole('listbox');
    await user.keyboard('{ArrowDown}');
    const highlighted = screen
      .getAllByRole('option')
      .find((option) => option.hasAttribute('data-highlighted'));
    expect(highlighted).toBeDefined();
    expect(input).toHaveFocus();
    expect(input).toHaveAttribute('aria-activedescendant', highlighted?.id);
  });

  it('closes on Escape, restores the chosen label and keeps focus in the input', async () => {
    const user = userEvent.setup();
    render(<SingleLanguage defaultValue="es" />);
    const input = screen.getByRole('combobox', { name: 'Language' });
    expect(input).toHaveValue('Spanish');
    await user.clear(input);
    await user.type(input, 'ja');
    await screen.findByRole('listbox');
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull());
    expect(input).toHaveFocus();
  });

  it('shows the empty message when nothing matches', async () => {
    const user = userEvent.setup();
    render(<SingleLanguage />);
    await user.type(screen.getByRole('combobox', { name: 'Language' }), 'zzz');
    expect(await screen.findByText('No matches')).toBeVisible();
  });

  it('reads the options from composed items when no `items` are given', async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn<(value: string | null) => void>();
    render(
      <Combobox defaultValue="b" onValueChange={onValueChange}>
        <ComboboxInput aria-label="Sort" />
        <ComboboxContent>
          <ComboboxItem value="a">Newest</ComboboxItem>
          <ComboboxItem value="b">Oldest</ComboboxItem>
        </ComboboxContent>
      </Combobox>,
    );
    // The chosen label shows before the list has opened.
    expect(screen.getByRole('combobox', { name: 'Sort' })).toHaveValue('Oldest');
    await user.click(screen.getByRole('button', { name: 'Show options' }));
    await user.click(await screen.findByRole('option', { name: 'Newest' }));
    expect(onValueChange).toHaveBeenLastCalledWith('a');
  });

  it('matches the Input box: edge, surface, control radius and the coarse-pointer height', () => {
    render(<SingleLanguage />);
    const input = screen.getByRole('combobox', { name: 'Language' });
    for (const token of [
      'edge',
      'bg-surface',
      'rounded-control',
      'h-10',
      'text-base',
      'md:pointer-fine:text-sm',
      'pointer-coarse:min-h-11',
    ]) {
      expect(input.className.split(' ')).toContain(token);
    }
    // The chevron is a pointer affordance only: the input opens the list from the keyboard.
    expect(screen.getByRole('button', { name: 'Show options', hidden: true })).toHaveAttribute(
      'tabindex',
      '-1',
    );
  });
});

describe('Combobox unknown values', () => {
  function Validated({ onUnknown }: { onUnknown: (text: string) => void }) {
    const [rejected, dispatch] = React.useReducer(
      (_: string | null, next: string | null) => next,
      null,
    );
    return (
      <Field invalid={rejected !== null}>
        <FieldLabel>Preferred language</FieldLabel>
        <Combobox
          items={LANGUAGES}
          invalid={rejected !== null}
          onQueryChange={() => dispatch(null)}
          onUnknownValue={(text) => {
            dispatch(text);
            onUnknown(text);
          }}
        >
          <ComboboxInput />
          <ComboboxContent />
        </Combobox>
        <FieldError>{`“${rejected ?? ''}” is not a language code. Pick one from the list.`}</FieldError>
      </Field>
    );
  }

  it('refuses text that matches no option and reports it through an invalid field', async () => {
    const user = userEvent.setup();
    const onUnknown = vi.fn<(text: string) => void>();
    render(<Validated onUnknown={onUnknown} />);
    const input = screen.getByRole('combobox', { name: 'Preferred language' });
    expect(input).not.toHaveAttribute('aria-invalid');

    await user.type(input, 'xx{Enter}');
    expect(onUnknown).toHaveBeenCalledWith('xx');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input.className.split(' ')).toContain('border-destructive');
    // The refused text stays in the field to be corrected.
    expect(input).toHaveValue('xx');
    const error = await screen.findByText(/“xx” is not a language code/);
    expect(input.getAttribute('aria-describedby')?.split(' ')).toContain(error.closest('[id]')?.id);

    // Typing again clears the error.
    await user.type(input, '{Backspace}{Backspace}ja');
    expect(input).not.toHaveAttribute('aria-invalid');
  });

  it('refuses unmatched text when the field is left, too', async () => {
    const user = userEvent.setup();
    const onUnknown = vi.fn<(text: string) => void>();
    render(<Validated onUnknown={onUnknown} />);
    const input = screen.getByRole('combobox', { name: 'Preferred language' });
    await user.type(input, 'klingon');
    await user.tab();
    expect(onUnknown).toHaveBeenCalledWith('klingon');
    expect(input).toHaveAttribute('aria-invalid', 'true');
  });

  it('still takes a known option typed in full', async () => {
    const user = userEvent.setup();
    const onUnknown = vi.fn<(text: string) => void>();
    render(<Validated onUnknown={onUnknown} />);
    await user.type(screen.getByRole('combobox', { name: 'Preferred language' }), 'English{Enter}');
    expect(onUnknown).not.toHaveBeenCalled();
    expect(screen.getByRole('combobox', { name: 'Preferred language' })).not.toHaveAttribute(
      'aria-invalid',
    );
  });
});

describe('Combobox (multiple)', () => {
  function Languages({ onValueChange }: { onValueChange: (value: string[]) => void }) {
    return (
      <Combobox multiple items={LANGUAGES} defaultValue={['en']} onValueChange={onValueChange}>
        <ComboboxChips>
          <ComboboxInput aria-label="Languages" placeholder="Add a language" />
        </ComboboxChips>
        <ComboboxContent />
      </Combobox>
    );
  }

  it('shows chips inside the field, adds by typeahead and keeps the list open', async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn<(value: string[]) => void>();
    render(<Languages onValueChange={onValueChange} />);
    expect(screen.getByText('English')).toBeVisible();
    const input = screen.getByRole('combobox', { name: 'Languages' });
    await user.type(input, 'span{Enter}');
    expect(onValueChange).toHaveBeenLastCalledWith(['en', 'es']);
    expect(screen.getByRole('listbox')).toBeVisible();
    // The query empties after each choice.
    expect(input).toHaveValue('');
  });

  it('removes a chip with its button, and the last chip with Backspace in the empty input', async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn<(value: string[]) => void>();
    render(<Languages onValueChange={onValueChange} />);
    await user.type(screen.getByRole('combobox', { name: 'Languages' }), 'ja{Enter}');
    expect(onValueChange).toHaveBeenLastCalledWith(['en', 'ja']);

    await user.click(screen.getByRole('button', { name: 'Remove English' }));
    expect(onValueChange).toHaveBeenLastCalledWith(['ja']);

    screen.getByRole('combobox', { name: 'Languages' }).focus();
    await user.keyboard('{Backspace}');
    expect(onValueChange).toHaveBeenLastCalledWith([]);
  });

  it('gives the bare input inside the chips no box of its own', () => {
    render(<Languages onValueChange={() => {}} />);
    const input = screen.getByRole('combobox', { name: 'Languages' });
    expect(input.className.split(' ')).not.toContain('edge');
    expect(input).toHaveClass('text-base', 'md:pointer-fine:text-sm');
    const field = input.closest('[data-slot="combobox-chips"]');
    expect(field?.className.split(' ')).toEqual(
      expect.arrayContaining([
        'edge',
        'bg-surface',
        'rounded-control',
        'text-base',
        'md:pointer-fine:text-sm',
        'pointer-coarse:min-h-11',
      ]),
    );
  });

  it('refuses an unknown code in multiple mode without dropping the chosen chips', async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn<(value: string[]) => void>();
    const onUnknownValue = vi.fn<(text: string) => void>();
    render(
      <Combobox
        multiple
        items={LANGUAGES}
        defaultValue={['en']}
        onValueChange={onValueChange}
        onUnknownValue={onUnknownValue}
      >
        <ComboboxChips>
          <ComboboxInput aria-label="Languages" />
        </ComboboxChips>
        <ComboboxContent />
      </Combobox>,
    );
    const input = screen.getByRole('combobox', { name: 'Languages' });
    await user.type(input, 'qq{Enter}');
    expect(onUnknownValue).toHaveBeenCalledWith('qq');
    expect(onValueChange).not.toHaveBeenCalled();
    expect(input).toHaveValue('qq');
    const chips = input.closest<HTMLElement>('[data-slot="combobox-chips"]');
    if (chips === null) throw new Error('missing chips field');
    expect(within(chips).getByText('English')).toBeVisible();
  });
});
