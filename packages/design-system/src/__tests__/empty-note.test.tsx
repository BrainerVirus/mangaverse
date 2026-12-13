import { describe, expect, it, afterEach } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { EmptyNote } from '../components/empty-note.js';

describe('EmptyNote', () => {
  afterEach(() => {
    cleanup();
  });

  it('renders the inline empty note as one cue: a muted fill and no border', () => {
    render(<EmptyNote>No provider source is attached.</EmptyNote>);

    const note = screen.getByText('No provider source is attached.');
    expect(note.tagName).toBe('P');
    expect(note).toHaveClass('rounded-box', 'bg-muted', 'type-meta', 'text-muted-foreground');
    expect(note.className).not.toMatch(/(?:^|\s)border(?:-|\s|$)/);
  });

  it('puts an optional action at the end of the note, inside the paragraph', () => {
    render(
      <EmptyNote action={<button type="button">Clear filter</button>}>
        No unread chapters.
      </EmptyNote>,
    );

    const action = screen.getByRole('button', { name: 'Clear filter' });
    const note = action.closest('p');
    expect(note).toHaveTextContent('No unread chapters.');
    expect(note).toHaveClass('flex', 'flex-wrap', 'justify-between');
  });
});
