import '@testing-library/dom';
import '@testing-library/jest-dom/vitest';
import { afterEach } from 'vitest';
import { cleanup } from '@testing-library/react';

// jsdom has no top layer and no Web Animations. UI SDK popups (Select) set
// `popover="manual"`, which jsdom's UA sheet hides, and call `getAnimations()`
// on the open popup; UI SDK tab panels call it as they exit, and so do the
// inline dialog's scrim and content. Fill both gaps the way
// `@ui-sdk/core/testing` does, but only for those UI SDK hosts: Base UI
// changes its unmount timing when `getAnimations` exists, and its families
// have not migrated yet. A real browser needs neither. Node-only test files
// have no document.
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

// jsdom has no layout either, so `getClientRects()` is empty and UI SDK's
// focus trap finds nothing tabbable inside a modal popup (the Sheet). Give
// elements inside a popover host the `checkVisibility` `@ui-sdk/core/testing`
// fills; everything else keeps jsdom's behavior.
if (typeof document !== 'undefined' && !('checkVisibility' in Element.prototype)) {
  const visible = (element: Element): boolean => {
    if (!element.isConnected) return false;
    for (let node: Element | null = element; node !== null; node = node.parentElement) {
      if (node instanceof HTMLElement && node.hidden) return false;
      const style = getComputedStyle(node);
      if (style.display === 'none' || style.visibility === 'hidden') return false;
    }
    return true;
  };
  function checkVisibility(this: Element): boolean {
    return visible(this);
  }
  Object.defineProperty(Element.prototype, 'checkVisibility', {
    configurable: true,
    get(this: Element) {
      return this.closest('[popover]') === null ? undefined : checkVisibility;
    },
  });
}

afterEach(() => {
  cleanup();
});
