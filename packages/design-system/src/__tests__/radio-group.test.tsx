import type * as React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { Radio, RadioCard, RadioGroup } from '../components/ui/radio-group.js';

type Mode = 'paged' | 'scroll' | 'webtoon';

function ModeGroup(props: Partial<React.ComponentProps<typeof RadioGroup<Mode>>>) {
  return (
    <RadioGroup<Mode> aria-label="Reading mode" {...props}>
      <Radio id="mode-paged" value="paged" />
      <label htmlFor="mode-paged">Paged</label>
      <Radio id="mode-scroll" value="scroll" disabled />
      <label htmlFor="mode-scroll">Scroll</label>
      <Radio id="mode-webtoon" value="webtoon" />
      <label htmlFor="mode-webtoon">Webtoon</label>
    </RadioGroup>
  );
}

describe('RadioGroup', () => {
  it('checks nothing for a null value and checks the matching radio otherwise', () => {
    const { rerender } = render(<ModeGroup value={null} />);
    expect(screen.getByRole('radiogroup', { name: 'Reading mode' })).toBeInTheDocument();
    for (const radio of screen.getAllByRole('radio')) {
      expect(radio).toHaveAttribute('aria-checked', 'false');
    }

    rerender(<ModeGroup value="webtoon" />);
    expect(screen.getByRole('radio', { name: 'Webtoon' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('radio', { name: 'Paged' })).toHaveAttribute('aria-checked', 'false');
  });

  it('is one tab stop; arrow keys move and check, skipping disabled radios', async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn<(value: string | null) => void>();
    render(
      <>
        <ModeGroup onValueChange={onValueChange} />
        <button type="button">After</button>
      </>,
    );
    const paged = screen.getByRole('radio', { name: 'Paged' });
    const webtoon = screen.getByRole('radio', { name: 'Webtoon' });

    await user.tab();
    expect(paged).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(webtoon).toHaveFocus();
    expect(webtoon).toHaveAttribute('aria-checked', 'true');
    expect(onValueChange.mock.calls.at(-1)?.[0]).toBe('webtoon');

    await user.tab();
    expect(screen.getByRole('button', { name: 'After' })).toHaveFocus();
    await user.tab({ shift: true });
    expect(webtoon).toHaveFocus();
  });

  it('submits its value under its name, and required blocks an empty group', () => {
    const { container } = render(
      <form>
        <ModeGroup name="mode" required />
      </form>,
    );
    const form = container.querySelector('form');
    if (form === null) throw new Error('form missing');

    expect(form.checkValidity()).toBe(false);
    expect(screen.getByRole('radiogroup')).toHaveAttribute('data-required');
    fireEvent.click(screen.getByRole('radio', { name: 'Paged' }));
    expect([...new FormData(form)]).toEqual([['mode', 'paged']]);
    expect(form.checkValidity()).toBe(true);
  });

  it('a read-only group moves focus but checks nothing; a disabled group ignores presses', async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn<(value: string | null) => void>();
    const { unmount } = render(
      <ModeGroup readOnly defaultValue="paged" onValueChange={onValueChange} />,
    );
    const paged = screen.getByRole('radio', { name: 'Paged' });
    paged.focus();
    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('radio', { name: 'Webtoon' })).toHaveFocus();
    expect(paged).toHaveAttribute('aria-checked', 'true');
    expect(onValueChange).not.toHaveBeenCalled();
    unmount();

    render(<ModeGroup disabled onValueChange={onValueChange} />);
    fireEvent.click(screen.getByRole('radio', { name: 'Paged' }));
    expect(onValueChange).not.toHaveBeenCalled();
    expect(screen.getByRole('radiogroup')).toHaveAttribute('data-disabled');
  });

  it('draws a token-coloured dot that scales in and keeps a coarse-pointer target', () => {
    render(<ModeGroup defaultValue="paged" />);
    const paged = screen.getByRole('radio', { name: 'Paged' });
    const dot = paged.querySelector('[data-slot="radio-indicator"]');
    expect(dot).toHaveClass(
      'bg-primary',
      'data-starting-style:scale-0',
      'motion-reduce:transition-none',
    );
    expect(paged).toHaveClass('size-5', 'after:-inset-3', 'pointer-coarse:min-h-0');
  });
});

describe('RadioCard', () => {
  it('makes the whole card the target and names the radio by its content', async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn<(value: string | null) => void>();
    render(
      <RadioGroup aria-label="Theme" onValueChange={onValueChange}>
        <RadioCard value="paper">
          <span>Warm paper</span>
          <span>Cream pages for long sessions</span>
        </RadioCard>
        <RadioCard value="ink" disabled>
          <span>Ink</span>
        </RadioCard>
      </RadioGroup>,
    );

    await user.click(screen.getByText('Cream pages for long sessions'));
    const paper = screen.getByRole('radio', { name: /Warm paper/ });
    expect(paper).toHaveAttribute('aria-checked', 'true');
    expect(onValueChange.mock.calls.at(-1)?.[0]).toBe('paper');
    // Rest: an interactive surface (edge + ink offset); checked: soft fill, raised offset and a
    // check glyph in the radio, so the choice never rests on colour alone.
    const card = paper.closest('label');
    expect(card).toHaveClass(
      'edge',
      'shadow-sm',
      'has-data-checked:bg-primary-soft',
      'has-data-checked:shadow-md',
      'has-data-checked:ring-2',
      'has-data-checked:ring-primary',
      'not-has-data-disabled:pointer-fine:hover:shadow-md',
    );
    expect(card).not.toHaveClass('border-border');
    const glyph = paper.querySelector('[data-slot="radio-indicator"] svg');
    expect(glyph).not.toBeNull();
    expect(glyph).toHaveAttribute('aria-hidden', 'true');

    await user.click(screen.getByText('Ink'));
    expect(screen.getByRole('radio', { name: 'Ink' })).toHaveAttribute('aria-checked', 'false');
  });
});
