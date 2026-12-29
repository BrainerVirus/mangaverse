import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Chip, ChipGroup, type ChipTriState } from '../components/chip-group.js';

const CATEGORIES = [
  { value: 'reading', label: 'Reading', count: 12 },
  { value: 'plan', label: 'Plan to read', count: 40 },
  { value: 'done', label: 'Completed', count: 166 },
];

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

function SingleHarness({
  onChange,
  layout,
}: {
  onChange?: (value: string | null) => void;
  layout?: 'wrap' | 'scroll';
}) {
  const [value, setValue] = React.useReducer((_: string | null, next: string | null) => next, null);
  return (
    <>
      <button type="button">Before</button>
      <ChipGroup
        label="Categories"
        selection="single"
        all={{ label: 'All', count: 218 }}
        {...(layout ? { layout } : {})}
        value={value}
        onValueChange={(next) => {
          setValue(next);
          onChange?.(next);
        }}
      >
        {CATEGORIES.map((category) => (
          <Chip key={category.value} value={category.value} count={category.count}>
            {category.label}
          </Chip>
        ))}
      </ChipGroup>
      <button type="button">After</button>
    </>
  );
}

function MultipleHarness({ onChange }: { onChange?: (value: string[]) => void }) {
  const [value, setValue] = React.useReducer((_: string[], next: string[]) => next, []);
  return (
    <>
      <button type="button">Before</button>
      <ChipGroup
        label="Providers"
        selection="multiple"
        all={{ label: 'All' }}
        value={value}
        onValueChange={(next) => {
          setValue(next);
          onChange?.(next);
        }}
      >
        <Chip value="mangadex">MangaDex</Chip>
        <Chip value="comick">Comick</Chip>
        <Chip value="bato">Bato</Chip>
      </ChipGroup>
      <button type="button">After</button>
    </>
  );
}

function TriStateHarness({
  onChange,
}: {
  onChange?: (value: Record<string, ChipTriState>) => void;
}) {
  const [value, setValue] = React.useReducer(
    (_: Record<string, ChipTriState>, next: Record<string, ChipTriState>) => next,
    {},
  );
  return (
    <ChipGroup
      label="Tags"
      selection="tri-state"
      value={value}
      onValueChange={(next) => {
        setValue(next);
        onChange?.(next);
      }}
    >
      <Chip value="romance">Romance</Chip>
      <Chip value="horror">Horror</Chip>
    </ChipGroup>
  );
}

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', ResizeObserverStub);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('ChipGroup single', () => {
  it('is a named radio group whose pinned "All" is chosen while nothing else is', () => {
    render(<SingleHarness />);
    const group = screen.getByRole('radiogroup', { name: 'Categories' });
    const all = within(group).getByRole('radio', { name: /^All/ });
    expect(all).toHaveAttribute('aria-checked', 'true');
    expect(all).toHaveClass('bg-primary', 'text-primary-foreground');
    expect(within(group).getByRole('radio', { name: /^Reading/ })).toHaveClass('bg-surface');
  });

  it('is one tab stop; arrows rove (wrapping) and choose; choosing All reports null', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn<(value: string | null) => void>();
    render(<SingleHarness onChange={onChange} />);
    await user.click(screen.getByRole('button', { name: 'Before' }));
    await user.tab();
    expect(screen.getByRole('radio', { name: /^All/ })).toHaveFocus();
    await user.keyboard('{ArrowRight}');
    const reading = screen.getByRole('radio', { name: /^Reading/ });
    expect(reading).toHaveFocus();
    expect(reading).toHaveAttribute('aria-checked', 'true');
    expect(onChange).toHaveBeenLastCalledWith('reading');
    await user.keyboard('{ArrowRight}{ArrowRight}');
    expect(onChange).toHaveBeenLastCalledWith('done');
    // Roving wraps: past the last chip comes the pinned "All", which reports null.
    await user.keyboard('{ArrowRight}');
    expect(onChange).toHaveBeenLastCalledWith(null);
    await user.tab();
    expect(screen.getByRole('button', { name: 'After' })).toHaveFocus();
    await user.tab({ shift: true });
    expect(screen.getByRole('radio', { name: /^All/ })).toHaveFocus();
  });

  it('shows the count in tabular figures and a check on the chosen chip', async () => {
    const user = userEvent.setup();
    render(<SingleHarness />);
    const done = screen.getByRole('radio', { name: /^Completed/ });
    const count = within(done).getByText('166');
    expect(count).toHaveClass('tabular-nums');
    expect(done.querySelector('svg')).toBeNull();
    await user.click(done);
    expect(done).toHaveAttribute('data-state', 'on');
    expect(done.querySelector('svg')).not.toBeNull();
  });

  it('keeps the pinned chip outside the scroller in the scroll layout', () => {
    render(<SingleHarness layout="scroll" />);
    const scroller = document.querySelector('[data-slot="chip-group-scroll"]');
    if (!(scroller instanceof HTMLElement)) throw new Error('no chip scroller');
    expect(scroller.className).toContain('mask-l-from-');
    expect(scroller).not.toContainElement(screen.getByRole('radio', { name: /^All/ }));
    expect(scroller).toContainElement(screen.getByRole('radio', { name: /^Reading/ }));
  });
});

describe('ChipGroup multiple', () => {
  it('is one tab stop; arrows move focus only and Space presses', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn<(value: string[]) => void>();
    render(<MultipleHarness onChange={onChange} />);
    expect(screen.getByRole('group', { name: 'Providers' })).toBeInTheDocument();
    const all = screen.getByRole('button', { name: 'All' });
    expect(all).toHaveAttribute('aria-pressed', 'true');

    await user.click(screen.getByRole('button', { name: 'Before' }));
    await user.tab();
    expect(all).toHaveFocus();
    await user.keyboard('{ArrowRight}');
    const mangadex = screen.getByRole('button', { name: 'MangaDex' });
    expect(mangadex).toHaveFocus();
    expect(onChange).not.toHaveBeenCalled();
    await user.keyboard(' ');
    expect(onChange).toHaveBeenLastCalledWith(['mangadex']);
    expect(all).toHaveAttribute('aria-pressed', 'false');
    await user.keyboard('{ArrowRight} ');
    expect(onChange).toHaveBeenLastCalledWith(['mangadex', 'comick']);
    await user.tab();
    expect(screen.getByRole('button', { name: 'After' })).toHaveFocus();
  });

  it('clears the selection when All is pressed', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn<(value: string[]) => void>();
    render(<MultipleHarness onChange={onChange} />);
    await user.click(screen.getByRole('button', { name: 'Bato' }));
    expect(onChange).toHaveBeenLastCalledWith(['bato']);
    await user.click(screen.getByRole('button', { name: 'All' }));
    expect(onChange).toHaveBeenLastCalledWith([]);
    expect(screen.getByRole('button', { name: 'All' })).toHaveAttribute('aria-pressed', 'true');
  });
});

describe('ChipGroup tri-state', () => {
  it('cycles a tag off → include (+) → exclude (−) → off, and says which way', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn<(value: Record<string, ChipTriState>) => void>();
    render(<TriStateHarness onChange={onChange} />);
    const romance = () => screen.getByRole('button', { name: /^Romance/ });

    await user.click(romance());
    expect(onChange).toHaveBeenLastCalledWith({ romance: 'include' });
    expect(romance()).toHaveAccessibleName('Romance, included');
    expect(romance()).toHaveAttribute('data-state', 'include');

    await user.click(romance());
    expect(onChange).toHaveBeenLastCalledWith({ romance: 'exclude' });
    expect(romance()).toHaveAccessibleName('Romance, excluded');
    expect(romance()).toHaveClass('bg-foreground', 'text-background');

    await user.click(romance());
    expect(onChange).toHaveBeenLastCalledWith({});
    expect(romance()).toHaveAccessibleName('Romance');
    expect(romance()).toHaveAttribute('aria-pressed', 'false');
  });

  it('keeps one tag state independent of another', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn<(value: Record<string, ChipTriState>) => void>();
    render(<TriStateHarness onChange={onChange} />);
    await user.click(screen.getByRole('button', { name: /^Romance/ }));
    await user.click(screen.getByRole('button', { name: /^Horror/ }));
    await user.click(screen.getByRole('button', { name: /^Horror/ }));
    expect(onChange).toHaveBeenLastCalledWith({ romance: 'include', horror: 'exclude' });
  });
});

it('sizes chips to the spec: 36px, a 44px coarse floor, a badge radius and a 1px edge', () => {
  render(<SingleHarness />);
  expect(screen.getByRole('radio', { name: /^Reading/ })).toHaveClass(
    'h-9',
    'pointer-coarse:min-h-11',
    'rounded-badge',
    'border',
    'border-edge',
    'type-label',
    'press-stamp',
  );
});

it('refuses a Chip outside a ChipGroup', () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  expect(() => render(<Chip value="x">X</Chip>)).toThrow('inside a ChipGroup');
});

it('keeps scrollable chip rows Y-scroll friendly for mobile touch scrolling', () => {
  render(
    <ChipGroup
      selection="single"
      layout="scroll"
      label="Language"
      all={{ label: 'All' }}
      value={null}
      onValueChange={() => {}}
    >
      <Chip value="en">English</Chip>
      <Chip value="es">Spanish</Chip>
    </ChipGroup>,
  );
  const frame = document.querySelector('[data-slot="chip-group-scroll"]');
  const scroller = frame?.firstElementChild as HTMLElement | null;
  expect(scroller).not.toBeNull();
  expect(scroller).toHaveClass(
    'overflow-x-auto',
    'overflow-y-hidden',
    'touch-pan-x',
    'touch-pan-y',
  );
});
