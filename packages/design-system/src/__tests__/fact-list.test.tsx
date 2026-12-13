import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';

import { Fact, FactList } from '../components/fact-list.js';

describe('FactList', () => {
  afterEach(() => {
    cleanup();
  });

  it('pairs each term with its value in a valid dl, with no surface', () => {
    render(
      <FactList aria-label="Reading">
        <Fact term="Unread">12</Fact>
        <Fact term="Last read">Ch. 41</Fact>
      </FactList>,
    );
    const list = document.querySelector('dl');
    expect(list).not.toBeNull();
    expect(list?.className).not.toMatch(/\b(border|bg-|shadow|rounded)/);
    // Every direct child is a div holding exactly one dt and one dd.
    for (const group of Array.from(list?.children ?? [])) {
      expect(group.tagName).toBe('DIV');
      expect(Array.from(group.children).map((child) => child.tagName)).toEqual(['DT', 'DD']);
    }
    const terms = screen.getAllByRole('term');
    const values = screen.getAllByRole('definition');
    expect(terms.map((term) => term.textContent)).toEqual(['Unread', 'Last read']);
    expect(values.map((value) => value.textContent)).toEqual(['12', 'Ch. 41']);
    expect(terms[0]).toHaveClass('type-meta', 'text-muted-foreground');
    expect(values[0]).toHaveClass('type-label', 'tabular-nums');
  });

  it('wraps facts in a row by default and lays them in two columns as a grid', () => {
    const { rerender } = render(
      <FactList>
        <Fact term="Titles">218</Fact>
      </FactList>,
    );
    expect(document.querySelector('dl')).toHaveClass('flex', 'flex-wrap');
    rerender(
      <FactList layout="grid">
        <Fact term="Titles">218</Fact>
      </FactList>,
    );
    expect(document.querySelector('dl')).toHaveClass('grid', 'grid-cols-2');
  });
});
