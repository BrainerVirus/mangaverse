import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { LandingCoverStrip } from '../LandingCovers.js';

describe('LandingCoverStrip', () => {
  it('paints five illustrated, decorative covers with the theme halftone and a title each', () => {
    const { container } = render(<LandingCoverStrip />);
    const strip = container.firstElementChild!;
    expect(strip).toHaveAttribute('aria-hidden', 'true');
    const covers = Array.from(strip.children);
    expect(covers).toHaveLength(5);
    for (const cover of covers) {
      expect(cover.querySelector('svg')).not.toBeNull();
      expect(cover.querySelector('.texture-cover')).not.toBeNull();
      expect(cover.querySelectorAll('text tspan').length).toBeGreaterThan(0);
    }
    expect(strip.textContent).toContain('Inkbound');
    expect(strip.textContent).toContain('Tanuki');
    // Art is tokenised: no image loads and no raw colours in the markup.
    expect(strip.querySelector('image, img')).toBeNull();
    expect(strip.innerHTML).not.toMatch(/#[0-9a-f]{3,8}\b/i);
  });
});
