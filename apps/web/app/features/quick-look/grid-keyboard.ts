import { isImeComposingEvent } from '@app/shared';

interface QuickLookKeyEvent {
  readonly key: string;
  readonly metaKey: boolean;
  readonly ctrlKey: boolean;
  readonly altKey: boolean;
  readonly shiftKey: boolean;
  readonly repeat: boolean;
  readonly defaultPrevented: boolean;
  readonly nativeEvent: {
    readonly isComposing?: boolean;
    readonly keyCode?: number;
  };
}

/**
 * Grid Space shortcut: unmodified, non-repeat, non-composing keydown on the card itself.
 * The caller prevents the default so the native button Space click never opens the detail route.
 */
export function isQuickLookToggleKey(event: QuickLookKeyEvent): boolean {
  if (event.key !== ' ' && event.key !== 'Spacebar') return false;
  if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return false;
  if (event.repeat || event.defaultPrevented) return false;
  return !isImeComposingEvent({
    isComposing: event.nativeEvent.isComposing,
    keyCode: event.nativeEvent.keyCode,
    key: event.key,
  });
}
