// Honest install/storage guidance (W11): iOS Safari deletes an un-installed site's
// storage after seven days without a visit, and the app cannot change that. The banner
// explains it, offers the browser's install prompt where one exists, and asks for
// persistent storage opportunistically. A module store keeps the app free of a new
// useState/useEffect pair.
type GuidanceKind = 'none' | 'ios' | 'prompt';

export interface InstallGuidanceState {
  readonly kind: GuidanceKind;
  readonly dismissed: boolean;
}

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
}

const DISMISS_KEY = 'mangaverse.install-guidance.dismissed';

const listeners = new Set<() => void>();
let deferred: BeforeInstallPromptEvent | null = null;

/**
 * The state the server renders and hydration must agree on. `navigator.userAgent`
 * and localStorage are browser facts: reading them while this module is imported
 * (as the first version did) made the client's first render differ from the
 * server's tree, so React threw #418 and discarded the SSR output (#485).
 */
const SERVER_STATE: InstallGuidanceState = { kind: 'none', dismissed: false };
let state: InstallGuidanceState = SERVER_STATE;
let resolution: Promise<void> | undefined;

function isStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  if (window.matchMedia?.('(display-mode: standalone)').matches === true) return true;
  return (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

function isIos(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent;
  if (/iPad|iPhone|iPod/.test(ua)) return true;
  // iPadOS 13+ reports a desktop Mac user agent; touch points tell them apart.
  return navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1;
}

/** The browser-only facts, read after hydration has committed. */
function resolveIfNeeded(): void {
  if (typeof window === 'undefined') return;
  resolution ??= Promise.resolve()
    .then(() => localStorage.getItem(DISMISS_KEY) === '1')
    .catch(() => false)
    .then((dismissed) => {
      const kind = isStandalone()
        ? 'none'
        : isIos()
          ? 'ios'
          : deferred === null
            ? 'none'
            : 'prompt';
      state = { kind, dismissed: state.dismissed || dismissed };
      emit();
    });
}

function emit(): void {
  for (const listener of [...listeners]) listener();
}

export function getInstallGuidance(): InstallGuidanceState {
  return state;
}

/** The stable tree both the server render and hydration read. */
export function getServerInstallGuidance(): InstallGuidanceState {
  return SERVER_STATE;
}

export function subscribeToInstallGuidance(listener: () => void): () => void {
  // React subscribes in an effect after hydration, so this is the first point
  // where the browser facts can safely change the rendered tree.
  listeners.add(listener);
  resolveIfNeeded();
  return () => {
    listeners.delete(listener);
  };
}

export function dismissInstallGuidance(): void {
  state = { ...state, dismissed: true };
  emit();
  void Promise.resolve()
    .then(() => localStorage.setItem(DISMISS_KEY, '1'))
    .catch(() => undefined);
}

/** Shows the browser's own install prompt when it handed us one. */
export async function promptInstall(): Promise<void> {
  if (deferred === null) return;
  await deferred
    .prompt()
    .catch(() => undefined)
    .finally(() => {
      deferred = null;
      state = { ...state, kind: 'none' };
      emit();
    });
}

/** Registers the listeners early, before hydration, so the deferred prompt is not missed. */
export function startInstallGuidance(): void {
  if (typeof window === 'undefined') return;

  // Best-effort: installed PWAs are usually granted without a prompt, and a refusal
  // only leaves the existing storage behaviour unchanged. The Storage page shows the result.
  void navigator.storage?.persist?.().catch(() => undefined);

  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferred = event as BeforeInstallPromptEvent;
    // While storage/hydration is pending, resolveIfNeeded reads the deferred event.
    void resolution?.then(() => {
      if (deferred === null || state.dismissed || state.kind !== 'none' || isStandalone()) return;
      state = { ...state, kind: 'prompt' };
      emit();
    });
  });
}
