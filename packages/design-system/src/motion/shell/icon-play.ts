import { getReducedMotionPreference } from '../utils/reduced-motion-preference.js';

const CONTROL =
  'a, button, summary, [role="button"], [role="tab"], [role="radio"], [role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"], [role="switch"]';
/** A control with more icons than this is a whole card or list, not a button with its icon. */
const MOST_ICONS = 2;
/** Longer than any move in the icon styles, so none is cut. */
const PLAY_MS = 750;

/**
 * Plays the icon of a control once when a mouse comes over it, and when it is pressed by touch or
 * keyboard. One pair of listeners serves every icon of the page; the moves themselves are CSS.
 * Returns what takes the listeners away.
 */
export function installIconPlay(root: Document = document): () => void {
  const ends = new Map<Element, ReturnType<typeof setTimeout>>();

  const play = (control: Element) => {
    if (
      getReducedMotionPreference() ||
      root.documentElement?.dataset.motion === 'reduce' ||
      control.matches(':disabled, [aria-disabled="true"]')
    )
      return;
    const icons = [...control.querySelectorAll('svg[data-icon-motion]')].filter(
      (icon) => icon.closest(CONTROL) === control,
    );
    if (icons.length > MOST_ICONS) return;
    for (const icon of icons) {
      if (ends.has(icon)) continue;
      icon.setAttribute('data-playing', '');
      ends.set(
        icon,
        setTimeout(() => {
          icon.removeAttribute('data-playing');
          ends.delete(icon);
        }, PLAY_MS),
      );
    }
  };
  const controlOf = (target: EventTarget | null) =>
    target instanceof Element ? target.closest(CONTROL) : null;

  const over = (event: PointerEvent) => {
    if (event.pointerType !== 'mouse') return;
    const control = controlOf(event.target);
    if (control === null) return;
    // Moving between the parts of one control is not a new visit.
    if (event.relatedTarget instanceof Node && control.contains(event.relatedTarget)) return;
    play(control);
  };
  const press = (event: MouseEvent) => {
    const control = controlOf(event.target);
    if (control !== null) play(control);
  };

  root.addEventListener('pointerover', over, { passive: true });
  root.addEventListener('click', press, { passive: true, capture: true });
  return () => {
    root.removeEventListener('pointerover', over);
    root.removeEventListener('click', press, { capture: true });
    for (const [icon, end] of ends) {
      clearTimeout(end);
      icon.removeAttribute('data-playing');
    }
    ends.clear();
  };
}
