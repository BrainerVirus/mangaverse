import { CSS_EASING } from '../tokens/css-easing.js';
import { DURATION } from '../tokens/duration.js';
import { getReducedMotionPreference } from '../utils/reduced-motion-preference.js';

/**
 * The cover travel: one cover moves between a card, its title page and the reader, both ways, on
 * the View Transitions API. Only the outgoing cover is lifted (`cover-travel`); the page under it
 * changes at once and answers from its first frame, because an element that takes part in a view
 * transition hears no press until it ends. The lifted picture flies to where the new page shows
 * the same title, then gives way to the real one. Without the API, with reduced motion, or when
 * the new page does not show that cover on screen, the page just changes.
 */
const NAME = 'cover-travel';
const GROUP = `::view-transition-group(${NAME})`;
const SNAPSHOT = `::view-transition-old(${NAME})`;

const CARD = '[data-flip-id]';
const HERO = '[data-detail-cover]';
const READER = '[data-reader-shell]';
const FOLLOW = '[data-cover-morph-follow]';

/** The cover's own image, painted by the group (globals.css) under the lifted snapshot. */
const IMAGE_PROPERTY = '--cover-travel-image';
/** How it fills the group: like a cover, or whole and centred like a page of the reader. */
const PLACE_PROPERTY = '--cover-travel-place';
/** On the root while the title page's own cover waits for the travelling one (globals.css). */
const WAITING = 'data-cover-landing';
/** Where in the flight the snapshot has given way to that image. */
const SHARP = 0.1;
/** Where in the flight the real cover takes over; the travelling one fades from here on. */
const HANDOVER = 0.5;
const FOLLOW_DELAY_MS = 120;
/** A press that opened nothing must not lift its cover on a later, unrelated navigation. */
const PRESS_LIFE_MS = 5_000;

interface Press {
  readonly element: HTMLElement;
  readonly id: string;
  readonly at: number;
}

interface Origin {
  readonly element: HTMLElement;
  readonly kind: 'card' | 'hero' | 'reader';
  /** The title; the reader does not name its own. */
  readonly id: string | null;
  readonly rect: DOMRect;
  /** Its cover's image, or nothing for the reader. */
  readonly image: string;
}

let press: Press | null = null;
let flight = 0;
/** What the running flight animates on the browser's own layers. */
let layers: readonly Animation[] = [];

/** An ended animation keeps its last frame, and would hide the next flight's cover at once. */
function clearLayers(): void {
  for (const layer of layers) layer.cancel();
  layers = [];
}

/** Remembers the pressed cover, so the navigation it starts can lift it. */
export function pressCover(element: Element): void {
  const id = element.getAttribute('data-flip-id');
  if (id === null || id === '' || !(element instanceof HTMLElement)) return;
  press = { element, id, at: performance.now() };
}

/** A cover still loading or failed is a grey box; nothing worth moving. */
function hasPicture(element: Element): boolean {
  const image = element.querySelector('img');
  return image !== null && image.complete && image.naturalWidth > 0;
}

/** Enough of it on screen to be followed by eye. */
function onScreen(rect: DOMRect): boolean {
  const width = Math.min(rect.right, innerWidth) - Math.max(rect.left, 0);
  const height = Math.min(rect.bottom, innerHeight) - Math.max(rect.top, 0);
  return width > 0 && height > 0 && width * height >= (rect.width * rect.height) / 2;
}

function findOrigin(): Origin | null {
  const pressed = press;
  press = null;
  const make = (element: HTMLElement, kind: Origin['kind'], id: string | null): Origin | null => {
    const rect = element.getBoundingClientRect();
    if (kind !== 'reader' && (!hasPicture(element) || !onScreen(rect))) return null;
    return { element, kind, id, rect, image: kind === 'reader' ? '' : imageOf(element) };
  };
  if (pressed?.element.isConnected === true && performance.now() - pressed.at < PRESS_LIFE_MS) {
    return make(pressed.element, 'card', pressed.id);
  }
  const reader = document.querySelector<HTMLElement>(READER);
  if (reader !== null) return make(reader, 'reader', null);
  const hero = document.querySelector<HTMLElement>(`${HERO}${CARD}`);
  return hero === null ? null : make(hero, 'hero', hero.getAttribute('data-flip-id'));
}

/** The same title on the new page: the reader, the title page, or the card nearest the origin. */
function findLanding(origin: Origin): HTMLElement | null {
  const reader = document.querySelector<HTMLElement>(READER);
  if (reader !== null) return origin.kind === 'reader' ? null : reader;
  const hero = document.querySelector<HTMLElement>(HERO);
  if (hero !== null) {
    const id = hero.getAttribute('data-flip-id');
    // The reader closes onto its own title, and a pressed card opens its own.
    const same = origin.id === null || id === origin.id || (id === null && origin.kind === 'card');
    return same && onScreen(hero.getBoundingClientRect()) ? hero : null;
  }
  if (origin.id === null) return null;
  let nearest: HTMLElement | null = null;
  let distance = Number.POSITIVE_INFINITY;
  for (const card of document.querySelectorAll<HTMLElement>(
    `[data-flip-id="${CSS.escape(origin.id)}"]`,
  )) {
    const rect = card.getBoundingClientRect();
    if (!onScreen(rect)) continue;
    const away = Math.hypot(rect.x - origin.rect.x, rect.y - origin.rect.y);
    if (away < distance) [nearest, distance] = [card, away];
  }
  return nearest;
}

const imageOf = (element: Element) => element.querySelector('img')?.currentSrc ?? '';

const isCard = (element: Element) => !element.matches(`${HERO}, ${READER}`);
const corner = (element: Element) => (isCard(element) ? 'var(--radius-box)' : '0px');

function fly(origin: Origin, landing: HTMLElement): void {
  const root = document.documentElement;
  // A snapshot is only as sharp as the cover was large. The image itself carries the flight, once
  // it is known to be there; closing the reader, the snapshot is the page being read.
  const image = origin.image === '' ? null : origin.image;
  root.style.setProperty(IMAGE_PROPERTY, image === null ? 'none' : `url("${image}")`);
  root.style.setProperty(
    PLACE_PROPERTY,
    landing.matches(READER) ? 'center / contain' : 'top / cover',
  );
  const to = landing.getBoundingClientRect();
  // The browser counts from the top of its own view, which on phones includes the address bar.
  const start = new DOMMatrixReadOnly(getComputedStyle(root, GROUP).transform);
  const [shiftX, shiftY] = [start.m41 - origin.rect.x, start.m42 - origin.rect.y];
  const place = (rect: DOMRect, element: Element): Keyframe => ({
    transform: `translate(${rect.x + shiftX}px, ${rect.y + shiftY}px)`,
    width: `${rect.width}px`,
    height: `${rect.height}px`,
    borderRadius: corner(element),
  });
  const lift = (pseudoElement: string, frames: Keyframe[], easing?: string) =>
    root.animate(frames, {
      duration: DURATION.expressive,
      fill: 'both',
      pseudoElement,
      ...(easing === undefined ? {} : { easing }),
    });
  layers = [
    lift(GROUP, [place(origin.rect, origin.element), place(to, landing)], CSS_EASING.inkOut),
    lift(GROUP, [{ opacity: 1 }, { opacity: 1, offset: HANDOVER }, { opacity: 0 }]),
    ...(image === null
      ? []
      : [lift(SNAPSHOT, [{ opacity: 1 }, { opacity: 0, offset: SHARP }, { opacity: 0 }])]),
  ];
  if (landing.matches(READER)) return;
  // The real cover waits for the lifted one, or there would be two of it.
  const wait = DURATION.expressive * HANDOVER;
  if (isCard(landing)) {
    landing.animate([{ opacity: 0 }, { opacity: 0 }], { duration: wait });
  } else {
    // The title page may swap its loading cover for the loaded one meanwhile; this hides either.
    root.setAttribute(WAITING, '');
    const mine = flight;
    setTimeout(() => {
      if (mine === flight) root.removeAttribute(WAITING);
    }, wait);
  }
  if (origin.kind !== 'card') return;
  for (const element of document.querySelectorAll(FOLLOW)) {
    element.animate(
      [
        { opacity: 0, transform: 'translateY(8px)' },
        { opacity: 1, transform: 'none' },
      ],
      {
        delay: FOLLOW_DELAY_MS,
        duration: DURATION.standard,
        easing: CSS_EASING.settle,
        fill: 'backwards',
      },
    );
  }
}

/**
 * Runs a page change with the cover travel around it. `commit` puts the new page on screen; it runs
 * exactly once, and the returned promise settles with it, never waiting for the flight.
 * `toReader` says whether the page that opens is the reader.
 */
export function withCoverTravel(
  commit: () => Promise<void>,
  { toReader }: { readonly toReader: boolean },
): Promise<void> {
  if (
    typeof document === 'undefined' ||
    typeof document.startViewTransition !== 'function' ||
    getReducedMotionPreference()
  ) {
    press = null;
    return commit();
  }
  const origin = findOrigin();
  // From chapter to chapter nothing travels: the reader stays.
  if (origin === null || (origin.kind === 'reader' && toReader)) return commit();

  const current = ++flight;
  clearLayers();
  document.documentElement.removeAttribute(WAITING);
  const { style } = origin.element;
  style.setProperty('view-transition-name', NAME);
  let landing: HTMLElement | null = null;
  const transition = document.startViewTransition(async () => {
    // The browser has its picture of the cover; the element itself may stay on the next page.
    style.removeProperty('view-transition-name');
    await commit();
    landing = current === flight ? findLanding(origin) : null;
  });
  transition.ready.then(
    () => {
      if (landing === null) transition.skipTransition();
      else fly(origin, landing);
    },
    // Skipped: a newer navigation, a hidden tab. The page is there either way.
    () => style.removeProperty('view-transition-name'),
  );
  transition.finished.catch(() => undefined);
  return transition.updateCallbackDone;
}
