import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  Combobox,
  ComboboxChips,
  ComboboxContent,
  ComboboxInput,
  type ComboboxOption,
} from '../components/ui/combobox.js';
import { Command, CommandInput, CommandItem, CommandList } from '../components/ui/command.js';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../components/ui/select.js';
import {
  listAnnouncement,
  type ListAnnouncementLabels,
} from '../components/ui/list-announcement.js';

const SPANISH: ListAnnouncementLabels = {
  loading: 'Cargando',
  noResults: 'Sin resultados',
  results: (count) => (count === 1 ? '1 resultado' : `${count} resultados`),
  removed: (label) => `Quitado: ${label}`,
};

const OPTIONS: readonly ComboboxOption[] = [
  { value: 'a', label: 'Alfa' },
  { value: 'b', label: 'Beta' },
];

function announcer(): HTMLElement {
  const region = document.querySelector<HTMLElement>('[data-ui-sdk-announcer]');
  if (region === null) throw new Error('missing UI SDK announcer');
  return region;
}

afterEach(() => {
  cleanup();
  const region = document.querySelector<HTMLElement>('[data-ui-sdk-announcer]');
  if (region !== null) region.textContent = '';
});

describe('list announcement labels', () => {
  it('keeps UI SDK English defaults byte-identical when no label is given', () => {
    const english = listAnnouncement();
    expect(english({ type: 'results', count: 0, query: 'z', loading: false })).toBe('No results');
    expect(english({ type: 'results', count: 0, query: 'z', loading: true })).toBe('Loading');
    expect(english({ type: 'results', count: 1, query: 'a', loading: false })).toBe('1 result');
    expect(english({ type: 'results', count: 3, query: 'a', loading: false })).toBe('3 results');
    expect(english({ type: 'removed', label: 'France' })).toBe('France removed');
  });

  it('routes every change shape through the supplied labels', () => {
    const spanish = listAnnouncement(SPANISH);
    expect(spanish({ type: 'results', count: 0, query: 'z', loading: false })).toBe(
      'Sin resultados',
    );
    expect(spanish({ type: 'results', count: 0, query: 'z', loading: true })).toBe('Cargando');
    expect(spanish({ type: 'results', count: 1, query: 'a', loading: false })).toBe('1 resultado');
    expect(spanish({ type: 'results', count: 2, query: 'a', loading: false })).toBe('2 resultados');
    expect(spanish({ type: 'removed', label: 'Alfa' })).toBe('Quitado: Alfa');
  });
});

describe('Combobox announcements', () => {
  it('keeps the English result count and removed notice when no labels are passed', async () => {
    const user = userEvent.setup();
    render(
      <Combobox items={OPTIONS}>
        <ComboboxInput aria-label="Letter" />
        <ComboboxContent />
      </Combobox>,
    );
    await user.type(screen.getByRole('combobox', { name: 'Letter' }), 'a');
    await waitFor(() => expect(announcer()).toHaveTextContent('2 results'), { timeout: 2000 });
    cleanup();

    render(
      <Combobox multiple items={OPTIONS} defaultValue={['a']}>
        <ComboboxChips>
          <ComboboxInput aria-label="Letters" />
        </ComboboxChips>
        <ComboboxContent />
      </Combobox>,
    );
    await user.click(screen.getByRole('button', { name: 'Remove Alfa' }));
    await waitFor(() => expect(announcer()).toHaveTextContent('Alfa removed'));
  });

  it('announces localized result counts and removed chips in Spanish', async () => {
    const user = userEvent.setup();
    render(
      <Combobox items={OPTIONS} labels={SPANISH}>
        <ComboboxInput aria-label="Letra" />
        <ComboboxContent />
      </Combobox>,
    );
    const input = screen.getByRole('combobox', { name: 'Letra' });
    await user.type(input, 'a');
    await waitFor(() => expect(announcer()).toHaveTextContent('2 resultados'), { timeout: 2000 });
    await user.clear(input);
    await user.type(input, 'alf');
    await waitFor(() => expect(announcer()).toHaveTextContent('1 resultado'), { timeout: 2000 });
    cleanup();

    render(
      <Combobox multiple items={OPTIONS} defaultValue={['a']} labels={SPANISH}>
        <ComboboxChips>
          <ComboboxInput aria-label="Letras" />
        </ComboboxChips>
        <ComboboxContent />
      </Combobox>,
    );
    await user.click(screen.getByRole('button', { name: 'Remove Alfa' }));
    await waitFor(() => expect(announcer()).toHaveTextContent('Quitado: Alfa'));
  });
});

describe('Command announcements', () => {
  function Example({
    labels,
    onAction,
  }: {
    labels?: ListAnnouncementLabels | undefined;
    onAction?: (value: string) => unknown;
  }) {
    return (
      <Command labels={labels} {...(onAction !== undefined ? { onAction } : {})} autoHighlight>
        <CommandInput aria-label="Commands" placeholder="Search commands" />
        <CommandList>
          <CommandItem value="a" label="Alfa">
            Alfa
          </CommandItem>
          <CommandItem value="b" label="Beta">
            Beta
          </CommandItem>
        </CommandList>
      </Command>
    );
  }

  it('announces localized results and the no-results notice in Spanish', async () => {
    const user = userEvent.setup();
    render(<Example labels={SPANISH} />);
    const input = screen.getByRole('combobox', { name: 'Commands' });
    await user.type(input, 'zzz');
    await waitFor(() => expect(announcer()).toHaveTextContent('Sin resultados'), { timeout: 2000 });
    await user.clear(input);
    await user.type(input, 'a');
    await waitFor(() => expect(announcer()).toHaveTextContent('2 resultados'), { timeout: 2000 });
  });

  it('announces a pending action with the localized loading label', async () => {
    const user = userEvent.setup();
    let settle: (() => void) | undefined;
    const pending = new Promise<void>((resolve) => {
      settle = resolve;
    });
    const never = new Promise<void>(() => {});
    const onAction = vi.fn<(value: string) => Promise<void>>((value) =>
      value === 'b' ? never : pending,
    );
    render(<Example labels={SPANISH} onAction={onAction} />);
    const input = screen.getByRole('combobox', { name: 'Commands' });
    input.focus();
    await user.keyboard('{Enter}');
    expect(onAction).toHaveBeenCalledWith('a');
    await waitFor(() => expect(announcer()).toHaveTextContent('Cargando'), { timeout: 2500 });
    await act(async () => {
      settle?.();
      await pending;
    });
  });

  it('keeps the English pending announcement when labels omit loading', async () => {
    const user = userEvent.setup();
    const pending = new Promise<void>(() => {});
    render(<Example onAction={() => pending} />);
    screen.getByRole('combobox', { name: 'Commands' }).focus();
    await user.keyboard('{Enter}');
    await waitFor(() => expect(announcer()).toHaveTextContent('Loading'), { timeout: 2500 });
  });
});

describe('Select labels seam', () => {
  it('accepts localized announcement labels without changing selection', async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn<(value: string) => void>();
    render(
      <Select defaultValue="a" labels={SPANISH} onValueChange={onValueChange}>
        <SelectTrigger aria-label="Letter">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="a">Alfa</SelectItem>
          <SelectItem value="b">Beta</SelectItem>
        </SelectContent>
      </Select>,
    );
    const trigger = screen.getByRole('combobox', { name: 'Letter' });
    expect(trigger).toHaveTextContent('Alfa');
    trigger.focus();
    await user.keyboard('{ArrowDown}');
    await user.keyboard('{ArrowDown}{Enter}');
    expect(onValueChange).toHaveBeenCalledWith('b');
  });
});
