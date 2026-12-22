import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach, vi } from 'vitest';

class ResizeObserverMock {
  private readonly callback: ResizeObserverCallback;

  constructor(callback: ResizeObserverCallback) {
    this.callback = callback;
  }

  observe = (target: Element) => {
    const element = target as HTMLElement;
    const width =
      element.clientWidth ||
      element.parentElement?.clientWidth ||
      element.getBoundingClientRect().width ||
      1200;

    Object.defineProperty(element, 'clientWidth', {
      configurable: true,
      value: width,
    });

    this.callback(
      [
        {
          target,
          contentRect: {
            width,
            height: 0,
          } as DOMRectReadOnly,
        } as ResizeObserverEntry,
      ],
      this,
    );
  };

  unobserve = vi.fn<(...args: unknown[]) => void>();
  disconnect = vi.fn<(...args: unknown[]) => void>();
}

vi.stubGlobal('ResizeObserver', ResizeObserverMock);

// jsdom has no top layer and no Web Animations. UI SDK popups (Select) set
// `popover="manual"`, which jsdom's UA sheet hides, and call `getAnimations()`
// on the open popup; UI SDK tab panels call it as they exit, and so do the
// inline dialog's scrim and content and a checkbox's indicator. Fill both gaps the way
// `@ui-sdk/core/testing` does, but only for those UI SDK hosts: Base UI
// changes its unmount timing when `getAnimations` exists, and its families
// have not migrated yet. A real browser needs neither. Node-only test files
// have no document. Kept in step with the design-system test setup.
if (typeof document !== 'undefined' && !('getAnimations' in Element.prototype)) {
  const popoverHosts = document.createElement('style');
  popoverHosts.textContent = '[popover][data-open] { display: block !important; }';
  document.head.append(popoverHosts);
  const noAnimations = (): Animation[] => [];
  const uiSdkHosts =
    '[popover], [data-slot="tabs-panel"], [data-slot="dialog-backdrop"], [data-slot="dialog-content"], [data-slot="checkbox-indicator"]';
  Object.defineProperty(Element.prototype, 'getAnimations', {
    configurable: true,
    get(this: Element) {
      return this.closest(uiSdkHosts) === null ? undefined : noAnimations;
    },
  });
}

// jsdom has no layout, so UI SDK's tab trap finds nothing tabbable inside a
// dialog and parks focus on the content. Answer `checkVisibility()` from the
// computed style, as `@ui-sdk/core/testing` does, only inside a UI SDK
// dialog, so Base UI's own focus code sees the jsdom it was written against.
if (typeof document !== 'undefined' && !('checkVisibility' in Element.prototype)) {
  const visibleByStyle = (el: Element): boolean => {
    if (!el.isConnected) return false;
    for (let node: Element | null = el; node; node = node.parentElement) {
      if (node instanceof HTMLElement && node.hidden) return false;
      const style = getComputedStyle(node);
      if (style.display === 'none' || style.visibility === 'hidden') return false;
    }
    return true;
  };
  Object.defineProperty(Element.prototype, 'checkVisibility', {
    configurable: true,
    get(this: Element) {
      return this.closest('[data-slot="dialog-content"]') === null
        ? undefined
        : () => visibleByStyle(this);
    },
  });
}

afterEach(async () => {
  cleanup();
  // `@ui-sdk/core` `guardFrames` schedules an uncancelled `setTimeout(watch)` on
  // `blur`/`focusout` that reads `HTMLIFrameElement`. Drain it before jsdom tears down.
  if (typeof document !== 'undefined' && !vi.isFakeTimers()) {
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 0);
    });
  }
});
