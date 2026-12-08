import * as React from 'react';
import { act } from 'react';
import { hydrateRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from '../components/ui/dialog.js';

const tree = (
  <>
    <Dialog>
      <DialogTrigger>Open dialog</DialogTrigger>
      <DialogContent>
        <DialogTitle>Hydration</DialogTitle>
      </DialogContent>
    </Dialog>
    <button type="button">After dialog</button>
  </>
);

/**
 * The production server has no DOM, so hide jsdom's for the synchronous server
 * render and let the adapter take its real SSR branch.
 */
function renderServerHtml(): string {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', { configurable: true, value: undefined });
  try {
    return renderToString(tree);
  } finally {
    if (descriptor === undefined) {
      delete (globalThis as { document?: unknown }).document;
    } else {
      Object.defineProperty(globalThis, 'document', descriptor);
    }
  }
}

describe('Dialog hydration', () => {
  it('Given server HTML for a closed dialog, When it hydrates, Then React reports no mismatch and the portal mounts after hydration', async () => {
    // The server renders the trigger and the sibling after it, but no portal.
    const html = renderServerHtml();
    expect(html).not.toContain('pointer-events-none');

    const container = document.createElement('div');
    container.innerHTML = html;
    document.body.append(container);

    const recoverable: string[] = [];
    const root = hydrateRoot(container, tree, {
      onRecoverableError: (error) => recoverable.push(String(error)),
    });
    await act(async () => {});

    expect(recoverable).toEqual([]);
    // The fixed adapter keeps the portal off the hydration pass, then mounts it
    // once the client snapshot is available, so the demos still work.
    expect(document.body.querySelector('.pointer-events-none.fixed.inset-0.z-50')).not.toBeNull();

    root.unmount();
    container.remove();
  });
});
