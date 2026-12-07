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
// on the open popup; UI SDK tab panels call it as they exit. Fill both gaps
// the way `@ui-sdk/core/testing` does, but only for popover hosts and tab
// panels: Base UI changes its unmount timing when `getAnimations` exists.
// Kept in step with the design-system test setup.
if (typeof document !== 'undefined' && !('getAnimations' in Element.prototype)) {
  const popoverHosts = document.createElement('style');
  popoverHosts.textContent = '[popover][data-open] { display: block !important; }';
  document.head.append(popoverHosts);
  const noAnimations = (): Animation[] => [];
  Object.defineProperty(Element.prototype, 'getAnimations', {
    configurable: true,
    get(this: Element) {
      return this.closest('[popover], [data-slot="tabs-panel"]') === null
        ? undefined
        : noAnimations;
    },
  });
}

afterEach(() => {
  cleanup();
});
