import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, cleanup, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderToString } from 'react-dom/server';
import * as React from 'react';
import { useState } from 'react';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../components/ui/select.js';

const PROVIDERS = [
  { id: 'mangadex', name: 'MangaDex' },
  { id: 'comick', name: 'ComicK' },
];

const LONG_OPTIONS = [
  { value: 'a', label: 'Alpha' },
  { value: 'b', label: 'Bravo' },
  { value: 'c', label: 'Charlie' },
  { value: 'd', label: 'Delta' },
  { value: 'e', label: 'Echo' },
  { value: 'f', label: 'Foxtrot' },
  { value: 'g', label: 'Golf' },
  { value: 'h', label: 'Hotel' },
] as const;

function Harness({ onValueChange }: { onValueChange?: (value: string) => void }) {
  const [value, setValue] = useState('mangadex');
  return (
    <Select
      value={value}
      onValueChange={(next) => {
        setValue(next);
        onValueChange?.(next);
      }}
    >
      <SelectTrigger aria-label="Source provider">
        <SelectValue placeholder="Select source provider" />
      </SelectTrigger>
      <SelectContent>
        <SelectGroup>
          {PROVIDERS.map((provider) => (
            <SelectItem key={provider.id} value={provider.id}>
              {provider.name}
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  );
}

function LongHarness({ onValueChange }: { onValueChange?: (value: string) => void }) {
  const [value, setValue] = useState('a');
  return (
    <Select
      value={value}
      onValueChange={(next) => {
        setValue(next);
        onValueChange?.(next);
      }}
    >
      <SelectTrigger aria-label="Long list">
        <SelectValue placeholder="Pick a letter" />
      </SelectTrigger>
      <SelectContent>
        <SelectGroup>
          {LONG_OPTIONS.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  );
}

describe('Select', () => {
  beforeEach(() => {
    cleanup();
  });

  it('keeps the 40px trigger on a fine pointer and lifts it to 44px on a coarse one', () => {
    render(<Harness />);

    const trigger = screen.getByRole('combobox', { name: 'Source provider' });
    expect(trigger).toHaveClass(
      'h-10',
      'text-base',
      'md:pointer-fine:text-sm',
      'pointer-coarse:min-h-11',
    );
  });

  it('shows the selected item text, not the raw value', () => {
    render(<Harness />);

    expect(screen.getByLabelText('Source provider')).toHaveTextContent('MangaDex');
    expect(screen.getByLabelText('Source provider')).not.toHaveTextContent('mangadex');
  });

  it('shows the placeholder while no value is selected', () => {
    render(
      <Select>
        <SelectTrigger aria-label="Target provider">
          <SelectValue placeholder="Select target provider" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="comick">ComicK</SelectItem>
        </SelectContent>
      </Select>,
    );

    expect(screen.getByLabelText('Target provider')).toHaveTextContent('Select target provider');
  });

  it('opens with the keyboard and selects the highlighted item', async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn<(value: string) => void>();
    render(<Harness onValueChange={onValueChange} />);

    const trigger = screen.getByLabelText('Source provider');
    trigger.focus();
    await user.keyboard('{ArrowDown}');

    expect(screen.getByRole('listbox')).toBeInTheDocument();

    await user.keyboard('{ArrowDown}{Enter}');

    expect(onValueChange).toHaveBeenCalledWith('comick');
    expect(screen.getByLabelText('Source provider')).toHaveTextContent('ComicK');
  });

  it('closes on Escape and keeps the focus on the trigger', async () => {
    const user = userEvent.setup();
    render(<Harness />);

    const trigger = screen.getByLabelText('Source provider');
    trigger.focus();
    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('listbox')).toBeInTheDocument();

    await user.keyboard('{Escape}');

    expect(screen.queryByRole('option')).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it('bounds the popper popup to the viewport and lets the list scroll', async () => {
    const user = userEvent.setup();
    render(<LongHarness />);

    const trigger = screen.getByLabelText('Long list');
    trigger.focus();
    await user.keyboard('{ArrowDown}');

    const list = screen.getByRole('listbox');
    expect(list.className).toContain('overflow-y-auto');
    expect(list.className).toContain('min-h-0');
    expect(list.className).toContain('select-list-min');

    const popup = list.parentElement;
    expect(popup).not.toBeNull();
    expect(popup!.className).toContain('flex');
    expect(popup!.className).toContain('select-popup-max');
    // Reduced motion shows the opened popup at once instead of zooming it in.
    expect(popup!.className).toContain('motion-reduce:data-open:animate-none');
    expect(popup!.className).toContain('motion-reduce:data-closed:animate-none');
  });

  it('holds the closing popup on its last exit frame until it is hidden', async () => {
    const user = userEvent.setup();
    render(<Harness />);

    const trigger = screen.getByLabelText('Source provider');
    trigger.focus();
    await user.keyboard('{ArrowDown}');
    const popup = screen.getByRole('listbox').parentElement!;

    // Without the forwards fill, the finished exit repaints the popup at rest for a
    // frame before the engine hides it: the select reads as reopening (the frame
    // sampler in e2e-production/select-close-frame.spec.ts measures it).
    const classes = popup.className.split(/\s+/);
    expect(classes).toContain('data-closed:animate-out');
    expect(classes).toContain('data-closed:fill-mode-forwards');
    expect(classes.filter((name) => name.startsWith('data-closed:duration-'))).toHaveLength(1);
  });

  it('reaches and selects the last item of a long list with the keyboard', async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn<(value: string) => void>();
    render(<LongHarness onValueChange={onValueChange} />);

    const trigger = screen.getByLabelText('Long list');
    trigger.focus();
    // Opening leaves the selection on the first item; one key press per move lets
    // the list re-render, so the walk reaches the last item even when the list
    // scrolls inside the bounded popup.
    await user.keyboard('{ArrowDown}');
    await screen.findByRole('listbox');
    for (let move = 0; move < LONG_OPTIONS.length - 1; move += 1) {
      await user.keyboard('{ArrowDown}');
    }
    // The final highlight commits after the key event; wait for it so Enter
    // cannot pick the previous item.
    await waitFor(() => {
      expect(screen.getByRole('option', { name: 'Hotel' })).toHaveAttribute('data-highlighted');
    });
    await user.keyboard('{Enter}');

    expect(onValueChange).toHaveBeenCalledWith('h');
    expect(screen.getByLabelText('Long list')).toHaveTextContent('Hotel');
  });

  it('exposes a named combobox, a listbox and options with the selected state', async () => {
    const user = userEvent.setup();
    render(<Harness />);

    const trigger = screen.getByRole('combobox', { name: 'Source provider' });
    expect(trigger).toHaveAttribute('aria-expanded', 'false');

    await user.click(trigger);

    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    const listbox = screen.getByRole('listbox');
    expect(trigger).toHaveAttribute('aria-controls', listbox.id);
    expect(screen.getByRole('option', { name: 'MangaDex' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(screen.getByRole('option', { name: 'ComicK' })).toHaveAttribute(
      'aria-selected',
      'false',
    );
  });

  it('shows the check only on the selected item', async () => {
    const user = userEvent.setup();
    render(<Harness />);

    await user.click(screen.getByLabelText('Source provider'));

    const selected = screen.getByRole('option', { name: 'MangaDex' });
    const other = screen.getByRole('option', { name: 'ComicK' });
    expect(selected.querySelector('svg.lucide-check')).not.toBeNull();
    expect(other.querySelector('svg.lucide-check')).toBeNull();
  });

  it('opens with ArrowUp and Enter too, and moves up with ArrowUp', async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn<(value: string) => void>();
    render(<LongHarness onValueChange={onValueChange} />);

    const trigger = screen.getByLabelText('Long list');
    trigger.focus();
    await user.keyboard('{Enter}');
    expect(await screen.findByRole('listbox')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    });

    await user.keyboard('{ArrowUp}');
    await screen.findByRole('listbox');
    await user.keyboard('{End}{ArrowUp}');
    await waitFor(() => {
      expect(screen.getByRole('option', { name: 'Golf' })).toHaveAttribute('data-highlighted');
    });
    await user.keyboard('{Enter}');

    expect(onValueChange).toHaveBeenCalledWith('g');
    expect(trigger).toHaveFocus();
  });

  it('closes on Tab and moves focus on', async () => {
    const user = userEvent.setup();
    render(
      <>
        <Harness />
        <button type="button">After</button>
      </>,
    );

    const trigger = screen.getByLabelText('Source provider');
    trigger.focus();
    await user.keyboard('{ArrowDown}');
    await screen.findByRole('listbox');

    await user.tab();

    await waitFor(() => {
      expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    });
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
  });

  it('selects by typing on the closed trigger', async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn<(value: string) => void>();
    render(<LongHarness onValueChange={onValueChange} />);

    screen.getByLabelText('Long list').focus();
    await user.keyboard('e');

    expect(onValueChange).toHaveBeenCalledWith('e');
    expect(screen.getByLabelText('Long list')).toHaveTextContent('Echo');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });

  it('does not open while the select is disabled', async () => {
    const user = userEvent.setup();
    render(
      <Select value="mangadex" disabled>
        <SelectTrigger aria-label="Locked provider">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="mangadex">MangaDex</SelectItem>
          <SelectItem value="comick">ComicK</SelectItem>
        </SelectContent>
      </Select>,
    );

    const trigger = screen.getByLabelText('Locked provider');
    expect(trigger).toBeDisabled();
    await user.click(trigger);

    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    expect(trigger).toHaveTextContent('MangaDex');
  });

  it('does not open from a disabled trigger', async () => {
    const user = userEvent.setup();
    render(
      <Select value="mangadex">
        <SelectTrigger aria-label="Reading status" disabled>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="mangadex">MangaDex</SelectItem>
        </SelectContent>
      </Select>,
    );

    await user.click(screen.getByLabelText('Reading status'));

    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });

  it('skips and refuses a disabled item, and still labels it when it is the value', async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn<(value: string) => void>();
    function DisabledHarness() {
      const [value, setValue] = useState('legacy');
      return (
        <Select
          value={value}
          onValueChange={(next) => {
            setValue(next);
            onValueChange(next);
          }}
        >
          <SelectTrigger aria-label="Prefetch budget">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              <SelectItem value="small">Small</SelectItem>
              <SelectItem value="legacy" disabled>
                Legacy budget
              </SelectItem>
              <SelectItem value="large">Large</SelectItem>
            </SelectGroup>
          </SelectContent>
        </Select>
      );
    }
    render(<DisabledHarness />);

    const trigger = screen.getByLabelText('Prefetch budget');
    expect(trigger).toHaveTextContent('Legacy budget');

    await user.click(trigger);
    const disabled = screen.getByRole('option', { name: 'Legacy budget' });
    expect(disabled).toHaveAttribute('aria-disabled', 'true');
    await user.click(disabled);
    expect(onValueChange).not.toHaveBeenCalled();

    trigger.focus();
    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    });
    await user.keyboard('{ArrowDown}');
    await screen.findByRole('listbox');
    await user.keyboard('{Home}{ArrowDown}');
    await waitFor(() => {
      expect(screen.getByRole('option', { name: 'Large' })).toHaveAttribute('data-highlighted');
    });
    await user.keyboard('{Enter}');

    expect(onValueChange).toHaveBeenCalledWith('large');
    expect(onValueChange).not.toHaveBeenCalledWith('legacy');
  });

  it('labels the trigger from items nested in groups and wrappers', () => {
    function Wrapper({ children }: { children: React.ReactNode }) {
      return <>{children}</>;
    }
    render(
      <Select value="comick">
        <SelectTrigger aria-label="Nested provider">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>
            <Wrapper>
              <SelectItem value="mangadex">MangaDex</SelectItem>
              <SelectItem value="comick">ComicK</SelectItem>
            </Wrapper>
          </SelectGroup>
        </SelectContent>
      </Select>,
    );

    expect(screen.getByLabelText('Nested provider')).toHaveTextContent('ComicK');
  });

  it('renders the selected label in the first markup, before any item mounts', () => {
    const html = renderToString(
      <Select value="comick">
        <SelectTrigger aria-label="Static provider">
          <SelectValue placeholder="Pick one" />
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>
            <SelectItem value="mangadex">MangaDex</SelectItem>
            <SelectItem value="comick">ComicK</SelectItem>
          </SelectGroup>
        </SelectContent>
      </Select>,
    );

    const host = document.createElement('div');
    host.innerHTML = html;
    document.body.append(host);
    const trigger = within(host).getByRole('combobox', { name: 'Static provider' });
    expect(trigger).toHaveTextContent('ComicK');
    expect(trigger).not.toHaveTextContent('Pick one');
    host.remove();
  });

  it('keeps the item-aligned placement without the bounded popper classes', async () => {
    const user = userEvent.setup();
    render(
      <Select defaultValue="b">
        <SelectTrigger aria-label="Aligned">
          <SelectValue />
        </SelectTrigger>
        <SelectContent position="item-aligned">
          <SelectItem value="a">Alpha</SelectItem>
          <SelectItem value="b">Bravo</SelectItem>
        </SelectContent>
      </Select>,
    );

    await user.click(screen.getByLabelText('Aligned'));

    const list = screen.getByRole('listbox');
    expect(list.className).toContain('p-1');
    expect(list.className).not.toContain('overflow-y-auto');
    expect(list.parentElement!.className).not.toContain('select-popup-max');
    await user.click(screen.getByRole('option', { name: 'Alpha' }));
    expect(screen.getByLabelText('Aligned')).toHaveTextContent('Alpha');
  });
});
