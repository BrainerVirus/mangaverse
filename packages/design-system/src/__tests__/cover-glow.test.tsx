import { describe, it, expect, afterEach } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { CoverGlow } from '../components/cover-glow.js';

describe('CoverGlow', () => {
  afterEach(cleanup);

  it('Given a resolved cover, Then it renders a clipped decorative enlargement of it', () => {
    const { container } = render(<CoverGlow src="blob:cover" />);

    const wrapper = container.querySelector<HTMLElement>('[data-cover-glow]');
    expect(wrapper).not.toBeNull();
    expect(wrapper).toHaveAttribute('aria-hidden', 'true');
    expect(wrapper).toHaveClass('pointer-events-none', 'overflow-hidden');

    const image = wrapper!.querySelector('img');
    expect(image).not.toBeNull();
    expect(image).toHaveAttribute('src', 'blob:cover');
    expect(image).toHaveAttribute('alt', '');
    expect(image).toHaveClass('cover-glow');
  });

  it('Given no resolved cover yet, Then it renders nothing', () => {
    const { container } = render(<CoverGlow />);
    expect(container.querySelector('[data-cover-glow]')).toBeNull();
  });
});
