import '@testing-library/dom';
import '@testing-library/jest-dom/vitest';
import { afterEach } from 'vitest';
import { cleanup } from '@testing-library/react';

// jsdom has no top layer and no Web Animations. UI SDK popups (Select) set
// `popover="manual"`, which jsdom's UA sheet hides, and call `getAnimations()`
// on the open popup. Fill both gaps the way `@ui-sdk/core/testing` does, but
// only for popover hosts: Base UI changes its unmount timing when
// `getAnimations` exists, and its families have not migrated yet. A real
// browser needs neither. Node-only test files have no document.
if (typeof document !== 'undefined' && !('getAnimations' in Element.prototype)) {
  const popoverHosts = document.createElement('style');
  popoverHosts.textContent = '[popover][data-open] { display: block !important; }';
  document.head.append(popoverHosts);
  const noAnimations = (): Animation[] => [];
  Object.defineProperty(Element.prototype, 'getAnimations', {
    configurable: true,
    get(this: Element) {
      return this.closest('[popover]') === null ? undefined : noAnimations;
    },
  });
}

afterEach(() => {
  cleanup();
});
