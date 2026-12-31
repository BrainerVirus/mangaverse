import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { HeartMark } from '../components/heart-mark.js';

describe('HeartMark', () => {
  it('When its control goes on, Then the filled heart grows over the outline, and leaves with it', () => {
    const { container, rerender } = render(<HeartMark filled={false} />);
    const fill = () => container.querySelector('.fill-current');
    expect(container.querySelectorAll('svg')).toHaveLength(2);
    expect(fill()).toHaveClass('scale-0');
    rerender(<HeartMark filled />);
    expect(fill()).toHaveClass('scale-100');
    expect(fill()).not.toHaveClass('scale-0');
  });
});
