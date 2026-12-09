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

function wasDismissed(): boolean {
  return globalThis.localStorage?.getItem?.(DISMISS_KEY) === '1';
}

function initialKind(): GuidanceKind {
  if (typeof window === 'undefined') return 'none';
  if (isStandalone()) return 'none';
  return isIos() ? 'ios' : 'none';
}

let state: InstallGuidanceState = {
  kind: initialKind(),
  dismissed: wasDismissed(),
};

function emit(): void {
  for (const listener of [...listeners]) listener();
}

export function getInstallGuidance(): InstallGuidanceState {
  return state;
}

export function subscribeToInstallGuidance(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function dismissInstallGuidance(): void {
  globalThis.localStorage?.setItem?.(DISMISS_KEY, '1');
  state = { ...state, dismissed: true };
  emit();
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
    if (!state.dismissed && state.kind === 'none' && !isStandalone()) {
      state = { ...state, kind: 'prompt' };
      emit();
    }
  });
}
