function hidden(element: HTMLElement) {
  if (!element.isConnected) return true;
  const style = getComputedStyle(element);
  return style.display === 'none' || style.visibility === 'hidden';
}

/**
 * Compare EasyList cosmetic bait classes with an identical neutral control.
 * Only selective hiding counts: offline mode, DNS failures, provider errors or a
 * whole-page rule hiding both nodes are not evidence of an ad blocker. No
 * network request is made; the bait stays same-document and CSP-safe.
 */
export function probeContentFilter(report: (filtered: boolean) => void) {
  function probe(extraClasses: readonly string[]) {
    const element = document.createElement('div');
    element.className = 'pointer-events-none fixed top-0 left-0 size-px';
    element.setAttribute('aria-hidden', 'true');
    element.classList.add(...extraClasses);
    return element;
  }
  const control = probe([]);
  // The canonical generic cosmetic targets used by EasyList, AdGuard and uBlock.
  const bait = probe(['ad-slot', 'ad-unit', 'ad-wrapper', 'adsbygoogle']);
  document.body.append(control, bait);

  function cleanup() {
    control.remove();
    bait.remove();
  }

  // Extensions can inject their rules asynchronously after discovering the new classes.
  const timer = window.setTimeout(() => {
    const filtered = !hidden(control) && hidden(bait);
    cleanup();
    report(filtered);
  }, 1500);
  return () => {
    window.clearTimeout(timer);
    cleanup();
  };
}
