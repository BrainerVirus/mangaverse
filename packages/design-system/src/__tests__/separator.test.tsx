import * as React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { Separator } from '../components/ui/separator.js';

describe('Separator', () => {
  it('is announced as a horizontal separator by default, on an <hr> with its classes', () => {
    render(<Separator className="my-2" />);

    const line = screen.getByRole('separator');
    expect(line.tagName).toBe('HR');
    expect(line).toHaveAttribute('aria-orientation', 'horizontal');
    expect(line).toHaveAttribute('data-orientation', 'horizontal');
    expect(line.className).toBe('shrink-0 border-0 bg-border h-0.25 w-full my-2');
  });

  it('announces a vertical separator with the vertical size classes', () => {
    render(<Separator orientation="vertical" />);

    const line = screen.getByRole('separator');
    expect(line).toHaveAttribute('aria-orientation', 'vertical');
    expect(line).toHaveAttribute('data-orientation', 'vertical');
    expect(line.className).toBe('shrink-0 border-0 bg-border h-full w-0.25');
  });

  it('hides a decorative line from assistive technology but keeps its styling hooks', () => {
    render(<Separator decorative orientation="vertical" data-testid="line" />);

    expect(screen.queryByRole('separator')).toBeNull();
    const line = screen.getByTestId('line');
    expect(line).toHaveAttribute('role', 'none');
    expect(line).not.toHaveAttribute('aria-orientation');
    expect(line).toHaveAttribute('data-orientation', 'vertical');
    expect(line.className).toBe('shrink-0 border-0 bg-border h-full w-0.25');
  });

  it('forwards its ref and native props to the <hr>, and never takes focus', async () => {
    const user = userEvent.setup();
    const ref = React.createRef<HTMLHRElement>();
    const onClick = vi.fn<() => void>();
    render(
      <>
        <button type="button">Before</button>
        <Separator ref={ref} id="rule" title="Chapters" onClick={onClick} />
        <button type="button">After</button>
      </>,
    );

    const line = screen.getByRole('separator');
    expect(ref.current).toBe(line);
    expect(line).toHaveAttribute('id', 'rule');
    expect(line).toHaveAttribute('title', 'Chapters');
    await user.click(line);
    expect(onClick).toHaveBeenCalledOnce();

    await user.click(screen.getByRole('button', { name: 'Before' }));
    await user.tab();
    expect(screen.getByRole('button', { name: 'After' })).toHaveFocus();
  });
});
