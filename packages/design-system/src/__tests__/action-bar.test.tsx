import { gsap } from 'gsap';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  ActionBar,
  ActionBarButton,
  ActionBarCount,
  ActionBarGroup,
  type ActionBarPlacement,
} from '../components/action-bar.js';
import { describeMotionModes } from './motion-modes.js';

function BulkBar({
  open = true,
  count = 3,
  placement,
  onRemove,
}: {
  open?: boolean;
  count?: number;
  placement?: ActionBarPlacement;
  onRemove?: () => void;
}) {
  return (
    <>
      <button type="button">Before</button>
      <ActionBar label="Selection actions" open={open} {...(placement ? { placement } : {})}>
        <ActionBarCount>{count} selected</ActionBarCount>
        <ActionBarGroup label="Edit selection">
          <ActionBarButton>Mark read</ActionBarButton>
          <ActionBarButton>Categories</ActionBarButton>
          <ActionBarButton variant="destructive" {...(onRemove ? { onClick: onRemove } : {})}>
            Remove
          </ActionBarButton>
        </ActionBarGroup>
        <ActionBarGroup label="Selection">
          <ActionBarButton>Select all</ActionBarButton>
          <ActionBarButton>Done</ActionBarButton>
        </ActionBarGroup>
      </ActionBar>
      <button type="button">After</button>
    </>
  );
}

const bar = () => document.querySelector<HTMLElement>('[data-slot="action-bar"]')!;

/** Finishes every running tween, so the bar sits at its end state. */
function settle(): void {
  for (const tween of gsap.getTweensOf(bar())) tween.progress(1);
}

afterEach(() => {
  gsap.killTweensOf('*');
});

describe('ActionBar (proposal N11)', () => {
  it('Given an open bar, When it renders, Then it is a named region holding two named toolbars and a polite count', () => {
    render(<BulkBar />);
    settle();

    const region = screen.getByRole('region', { name: 'Selection actions' });
    expect(within(region).getByRole('toolbar', { name: 'Edit selection' })).toBeInTheDocument();
    expect(within(region).getByRole('toolbar', { name: 'Selection' })).toBeInTheDocument();
    const count = within(region).getByText('3 selected');
    expect(count).toHaveAttribute('aria-live', 'polite');
    expect(count).toHaveAttribute('aria-atomic', 'true');
  });

  it('Given an open bar, When Tab walks through it, Then each group is one tab stop and the arrows rove inside a group', async () => {
    const user = userEvent.setup();
    render(<BulkBar />);
    settle();
    screen.getByRole('button', { name: 'Before' }).focus();

    await user.tab();
    expect(screen.getByRole('button', { name: 'Mark read' })).toHaveFocus();
    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('button', { name: 'Categories' })).toHaveFocus();
    await user.keyboard('{End}');
    expect(screen.getByRole('button', { name: 'Remove' })).toHaveFocus();

    await user.tab();
    expect(screen.getByRole('button', { name: 'Select all' })).toHaveFocus();
    await user.tab();
    expect(screen.getByRole('button', { name: 'After' })).toHaveFocus();
  });

  it('Given a bar button, When it is activated, Then its handler runs', async () => {
    const user = userEvent.setup();
    const onRemove = vi.fn<() => void>();
    render(<BulkBar onRemove={onRemove} />);
    settle();

    await user.click(screen.getByRole('button', { name: 'Remove' }));

    expect(onRemove).toHaveBeenCalledOnce();
  });

  it('Given a closed bar, When it renders, Then it is hidden, inert and out of the tab order', async () => {
    const user = userEvent.setup();
    render(<BulkBar open={false} />);

    expect(bar().style.visibility).toBe('hidden');
    expect(document.querySelector('[data-slot="action-bar-positioner"]')).toHaveAttribute('inert');
    screen.getByRole('button', { name: 'Before' }).focus();
    await user.tab();
    expect(screen.getByRole('button', { name: 'After' })).toHaveFocus();
  });

  it('Given the docked placement, When it renders, Then the bar spans the width with only a top edge', () => {
    render(<BulkBar placement="bottom-docked" />);

    expect(bar()).toHaveAttribute('data-placement', 'bottom-docked');
    expect(bar()).toHaveClass(
      'w-full',
      'rounded-t-none',
      'rounded-b-none',
      'border-x-0',
      'border-b-0',
    );
  });

  it('Given the floating placement, When it renders, Then it keeps 12px from the edges and reserves the nav and safe inset', () => {
    render(<BulkBar />);

    const positioner = document.querySelector('[data-slot="action-bar-positioner"]')!;
    expect(positioner).toHaveClass('fixed', 'bottom-0', 'px-3', 'gap-3');
    expect(positioner.querySelector('.safe-area-bottom > .h-14.md\\:hidden')).not.toBeNull();
  });
});

/** The running tweens on the bar, as the parts a reader of the motion spec checks. */
function barTweens() {
  return gsap.getTweensOf(bar()).map((tween) => ({
    y: tween.vars.y,
    autoAlpha: tween.vars.autoAlpha,
    ease: tween.vars.ease,
    duration: Math.round(tween.duration() * 1000),
  }));
}

describeMotionModes('ActionBar presence (proposal m15)', (mode) => {
  it('Given a closed bar, When it opens, Then it rises from 24px below in 220ms on settle (at once when reduced)', () => {
    const { rerender } = render(<BulkBar open={false} />);
    expect(gsap.getProperty(bar(), 'y')).toBe(24);

    rerender(<BulkBar open />);

    expect(barTweens()).toEqual(
      mode.reduced ? [] : [{ y: 0, autoAlpha: 1, ease: 'expo.out', duration: 220 }],
    );
    settle();
    expect(gsap.getProperty(bar(), 'y')).toBe(0);
    expect(gsap.getProperty(bar(), 'opacity')).toBe(1);
  });

  it('Given an open bar, When it closes, Then it leaves downward in 140ms on decisive (at once when reduced)', () => {
    const { rerender } = render(<BulkBar open />);
    settle();

    rerender(<BulkBar open={false} />);

    expect(barTweens()).toEqual(
      mode.reduced ? [] : [{ y: 24, autoAlpha: 0, ease: 'power2.in', duration: 140 }],
    );
    settle();
    expect(bar().style.visibility).toBe('hidden');
  });
});

describe('ActionBar reserveNav', () => {
  it('reserves the phone bottom-nav height by default and drops it when reserveNav is false', () => {
    const { rerender } = render(
      <ActionBar label="Selection actions">
        <ActionBarGroup label="Selection">
          <ActionBarButton>Share</ActionBarButton>
        </ActionBarGroup>
      </ActionBar>,
    );
    expect(document.querySelector('.safe-area-bottom > .h-14')).not.toBeNull();

    rerender(
      <ActionBar label="Selection actions" reserveNav={false}>
        <ActionBarGroup label="Selection">
          <ActionBarButton>Share</ActionBarButton>
        </ActionBarGroup>
      </ActionBar>,
    );
    expect(document.querySelector('.safe-area-bottom')).not.toBeNull();
    expect(document.querySelector('.safe-area-bottom > .h-14')).toBeNull();
  });
});
