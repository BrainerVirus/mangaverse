/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import * as icons from '../index.js';
import { installIconPlay, setInAppReducedMotionPreference } from '../../motion/index.js';

const styles = readFileSync('src/styles/icons.css', 'utf8');
const all = Object.entries(icons);
const { Heart, Trash2, X, Check, Plus } = icons;

const hover = (target: Element, from: Element | null = null) => {
  const event = new MouseEvent('pointerover', { bubbles: true, relatedTarget: from });
  Object.defineProperty(event, 'pointerType', { value: 'mouse' });
  fireEvent(target, event);
};

afterEach(cleanup);

describe('the icon set', () => {
  it.each(all)('draws %s on the shared grid, with a move the styles know', (_, Icon) => {
    const { container } = render(<Icon />);
    const svg = container.querySelector('svg')!;
    expect(svg).toHaveAttribute('viewBox', '0 0 24 24');
    expect(svg).toHaveAttribute('aria-hidden', 'true');
    expect(svg.querySelectorAll('path').length).toBeGreaterThan(0);
    const motion = svg.getAttribute('data-icon-motion');
    if (motion === null) return;
    expect(styles).toContain(`[data-icon-motion="${motion}"]`);
    expect(svg.querySelector('.icon-a, .icon-b')).not.toBeNull();
  });

  it('gives every icon its own drawing', () => {
    const drawings = all.map(
      ([, Icon]) => render(<Icon />).container.querySelector('svg')!.innerHTML,
    );
    expect(new Set(drawings).size).toBe(all.length);
  });

  it('is read aloud only when it has a name, and takes a size and a class', () => {
    const { container } = render(<Heart aria-label="Saved" size={16} className="fill-current" />);
    const svg = container.querySelector('svg')!;
    expect(svg).not.toHaveAttribute('aria-hidden');
    expect(svg).toHaveAttribute('width', '16');
    expect(svg).toHaveClass('icon', 'icon-heart', 'fill-current');
  });
});

describe('icons that move', () => {
  let stop: () => void;
  beforeEach(() => {
    vi.useFakeTimers();
    stop = installIconPlay();
  });
  afterEach(() => {
    stop();
    setInAppReducedMotionPreference(false);
    vi.useRealTimers();
  });
  const playing = () => document.querySelectorAll('svg[data-playing]').length;

  it('plays once when the mouse comes to a control, and not again inside it', () => {
    render(
      <button type="button">
        <Trash2 />
        <span>Delete</span>
      </button>,
    );
    const button = screen.getByRole('button');
    hover(button, document.body);
    expect(playing()).toBe(1);
    vi.advanceTimersByTime(800);
    expect(playing()).toBe(0);
    hover(screen.getByText('Delete'), button);
    expect(playing()).toBe(0);
  });

  it('plays when a control is pressed', () => {
    render(
      <button type="button">
        <Trash2 />
      </button>,
    );
    fireEvent.click(screen.getByRole('button'));
    expect(playing()).toBe(1);
  });

  it('stays still with reduced motion, on a disabled control and on a card full of icons', () => {
    render(
      <>
        <button type="button" disabled>
          <X />
        </button>
        <a href="#card">
          <Heart /> <Check /> <Plus />
        </a>
        <button type="button">
          <Trash2 />
        </button>
      </>,
    );
    const [disabled, plain] = screen.getAllByRole('button');
    hover(disabled!);
    hover(screen.getByRole('link'));
    expect(playing()).toBe(0);
    setInAppReducedMotionPreference(true);
    hover(plain!);
    expect(playing()).toBe(0);
    setInAppReducedMotionPreference(false);
    document.documentElement.dataset.motion = 'reduce';
    hover(plain!);
    expect(playing()).toBe(0);
    delete document.documentElement.dataset.motion;
  });
});
