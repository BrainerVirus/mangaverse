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
/** How it fills the group: `cover`, or `contain` like a page of the reader. */
const FIT_PROPERTY = '--cover-travel-fit';
/** On the root while the title page's own cover waits for the travelling one (globals.css). */
const WAITING = 'data-cover-landing';
/** Where in the flight the snapshot has given way to that image. */
const SHARP = 0.1;
/**
 * Where in the flight the real cover takes over and the travelling one starts to fade. `inkOut` is
 * within half a percent of its end by then, so the two lie on each other.
 */
const HANDOVER = 2 / 3;
/** How long a cover waits in its place for the list it came from to show its card again. */
const LANDING_WAIT_MS = 200;
/** A press that opened nothing must not lift its cover on a later, unrelated navigation. */
const PRESS_LIFE_MS = 5_000;
/** Horizontal zone along each screen edge where iOS/Android swipe-back or swipe-forward gestures begin. */
const EDGE_SWIPE_ZONE_PX = 44;
/** Horizontal travel past which an edge touch counts as a swipe rather than a tap. */
const EDGE_SWIPE_MIN_DX_PX = 24;
/** How long an edge swipe / touchcancel remains attributable to an ensuing `popstate`. */
const EDGE_SWIPE_LIFE_MS = 3_000;
/** How long a UA visual transition suppresses both view transitions and outlet enter tweens. */
const UA_TRANSITION_LIFE_MS = 1_500;
/** How long an active cover-travel view transition suppresses redundant outlet enter tweens. */
const COVER_TRANSITION_LIFE_MS = 1_000;

interface Press {
  readonly element: HTMLElement;
  readonly id: string;
  readonly at: number;
}

interface EdgeTouch {
  readonly x: number;
  readonly y: number;
  at: number;
  active: boolean;
  cancelled: boolean;
  swiped: boolean;
}

interface UaVisualTransition {
  readonly at: number;
  coverChecked: boolean;
  outletChecked: boolean;
}

interface Origin {
  readonly element: HTMLElement;
  readonly kind: 'card' | 'hero' | 'reader';
  /** The title; unknown for a reader that was opened by its address. */
  readonly id: string | null;
  readonly rect: DOMRect;
  /** Its cover's image, or nothing for the reader. */
  readonly image: string;
  /** Its corners and crop, read while it is on the page. */
  readonly look: Keyframe;
}

let press: Press | null = null;
/** The title whose chapter is open, when its cover led there; the reader does not name it. */
let reading: string | null = null;
/** The page each title was opened from: only there is its card worth waiting for. */
const openedFrom = new Map<string, string>();
let flight = 0;
/** What the running flight animates on the browser's own layers. */
let layers: readonly Animation[] = [];
/** Active or recently ended touch near the left/right screen edge, for browsers without `hasUAVisualTransition`. */
let edgeTouch: EdgeTouch | null = null;
/** Set when the browser itself visually transitioned a history navigation (mobile swipe-back/forward). */
let uaVisualTransition: UaVisualTransition | null = null;
/** Timestamp when a cover-travel view transition started, so the outlet does not double-animate. */
let coverTransitionAt: number | null = null;
/** Element currently carrying `view-transition-name: cover-travel`, always cleared before reuse. */
let activeNamedElement: HTMLElement | null = null;
let installedCount = 0;
let uninstallListeners: (() => void) | null = null;

function clearNamedElement(expected?: HTMLElement): void {
  if (activeNamedElement !== null && (expected === undefined || activeNamedElement === expected)) {
    activeNamedElement.style.removeProperty('view-transition-name');
    activeNamedElement = null;
  }
}

function markUaVisualTransition(now = performance.now()): void {
  uaVisualTransition = { at: now, coverChecked: false, outletChecked: false };
}

function isRecentEdgeSwipe(now: number): boolean {
  return (
    edgeTouch !== null &&
    (edgeTouch.cancelled || edgeTouch.swiped || edgeTouch.active) &&
    now - edgeTouch.at < EDGE_SWIPE_LIFE_MS
  );
}

/**
 * Returns `true` once when the current route change is already animated by a cover-travel
 * View Transition, so `AnimatedRouteOutlet` does not run a competing GSAP enter tween over it.
 */
export function consumeCoverTravelTransition(): boolean {
  if (coverTransitionAt === null) return false;
  const fresh = performance.now() - coverTransitionAt < COVER_TRANSITION_LIFE_MS;
  coverTransitionAt = null;
  return fresh;
}

function consumeUaCoverTransition(): boolean {
  const now = performance.now();
  if (uaVisualTransition === null) {
    // Fallback if a router popstate listener ran before our own popstate listener:
    // an active/recent edge-swipe cancellation still suppresses both cover and outlet enters.
    if (isRecentEdgeSwipe(now)) {
      edgeTouch = null;
      uaVisualTransition = { at: now, coverChecked: true, outletChecked: false };
      return true;
    }
    return false;
  }
  if (uaVisualTransition.coverChecked || now - uaVisualTransition.at >= UA_TRANSITION_LIFE_MS) {
    uaVisualTransition = null;
    return false;
  }
  uaVisualTransition.coverChecked = true;
  if (uaVisualTransition.outletChecked) uaVisualTransition = null;
  return true;
}

/**
 * Returns `true` once when the current route change was already animated visually by the browser
 * (such as an iOS Safari or Android edge-swipe back), so route-enter tweens do not replay after
 * the swipe settles.
 */
export function consumeUaRouteTransition(): boolean {
  if (uaVisualTransition === null) return false;
  if (
    uaVisualTransition.outletChecked ||
    performance.now() - uaVisualTransition.at >= UA_TRANSITION_LIFE_MS
  ) {
    uaVisualTransition = null;
    return false;
  }
  uaVisualTransition.outletChecked = true;
  if (uaVisualTransition.coverChecked) uaVisualTransition = null;
  return true;
}

/**
 * Watches browser-driven visual history transitions (`hasUAVisualTransition` on `popstate` /
 * Navigation API, plus edge-swipe `touchcancel` / horizontal drag fallback on mobile WebKit)
 * so neither View Transitions nor route-enter GSAP tweens replay after a native swipe-back.
 */
export function installCoverTravel(): () => void {
  if (typeof window === 'undefined') return () => undefined;
  installedCount += 1;
  if (uninstallListeners === null) {
    const onTouchStart = (event: TouchEvent) => {
      if (event.touches.length !== 1) {
        edgeTouch = null;
        return;
      }
      const touch = event.touches[0];
      if (touch === undefined) return;
      const nearEdge =
        touch.clientX <= EDGE_SWIPE_ZONE_PX ||
        touch.clientX >= window.innerWidth - EDGE_SWIPE_ZONE_PX;
      edgeTouch = nearEdge
        ? {
            x: touch.clientX,
            y: touch.clientY,
            at: performance.now(),
            active: true,
            cancelled: false,
            swiped: false,
          }
        : null;
    };

    const onTouchMove = (event: TouchEvent) => {
      if (edgeTouch === null || !edgeTouch.active) return;
      const touch = event.touches[0];
      if (touch === undefined) return;
      const dx = Math.abs(touch.clientX - edgeTouch.x);
      const dy = Math.abs(touch.clientY - edgeTouch.y);
      edgeTouch.at = performance.now();
      if (dx > EDGE_SWIPE_MIN_DX_PX && dx > dy) {
        edgeTouch.swiped = true;
      }
    };

    const onTouchCancel = () => {
      if (edgeTouch === null || !edgeTouch.active) return;
      edgeTouch.active = false;
      edgeTouch.cancelled = true;
      edgeTouch.at = performance.now();
    };

    const onTouchEnd = () => {
      if (edgeTouch === null || !edgeTouch.active) return;
      edgeTouch.active = false;
      if (edgeTouch.swiped) edgeTouch.at = performance.now();
      else edgeTouch = null;
    };

    const onPopState = (event: PopStateEvent) => {
      const now = performance.now();
      const hasUa = event.hasUAVisualTransition === true;
      if (hasUa || isRecentEdgeSwipe(now)) {
        markUaVisualTransition(now);
        edgeTouch = null;
        return;
      }
      edgeTouch = null;
      // Preserve a Navigation API UA flag set milliseconds earlier for the same popstate.
      if (uaVisualTransition !== null && now - uaVisualTransition.at >= 100) {
        uaVisualTransition = null;
      }
    };

    const onNavigate = (event: Event) => {
      if ('hasUAVisualTransition' in event && event.hasUAVisualTransition === true) {
        markUaVisualTransition();
      }
    };

    const nav = window.navigation as EventTarget | undefined;
    window.addEventListener('touchstart', onTouchStart, { capture: true, passive: true });
    window.addEventListener('touchmove', onTouchMove, { capture: true, passive: true });
    window.addEventListener('touchcancel', onTouchCancel, { capture: true, passive: true });
    window.addEventListener('touchend', onTouchEnd, { capture: true, passive: true });
    window.addEventListener('popstate', onPopState, { capture: true });
    nav?.addEventListener('navigate', onNavigate);

    uninstallListeners = () => {
      window.removeEventListener('touchstart', onTouchStart, { capture: true });
      window.removeEventListener('touchmove', onTouchMove, { capture: true });
      window.removeEventListener('touchcancel', onTouchCancel, { capture: true });
      window.removeEventListener('touchend', onTouchEnd, { capture: true });
      window.removeEventListener('popstate', onPopState, { capture: true });
      nav?.removeEventListener('navigate', onNavigate);
      edgeTouch = null;
      uaVisualTransition = null;
      coverTransitionAt = null;
      clearNamedElement();
    };
  }

  let active = true;
  return () => {
    if (!active) return;
    active = false;
    installedCount = Math.max(0, installedCount - 1);
    if (installedCount === 0) {
      uninstallListeners?.();
      uninstallListeners = null;
    }
  };
}

/** An ended animation keeps its last frame, and would hide the next flight's cover at once. */
function clearLayers(): void {
  for (const layer of layers) layer.cancel();
  layers = [];
}

/** Remembers the cover of a pressed card or row, so the navigation it starts can lift it. */
export function pressCover(pressed: Element | null): void {
  if (pressed?.closest('[data-swipe-row][data-swipe-start], [data-swipe-row][data-swipe-end]')) {
    press = null;
    return;
  }
  const element = pressed?.matches(CARD) === true ? pressed : pressed?.querySelector(CARD);
  const id = element?.getAttribute('data-flip-id') ?? '';
  if (id === '' || !(element instanceof HTMLElement)) return;
  uaVisualTransition = null;
  press = { element, id, at: performance.now() };
}

/** A cover still loading or failed is a grey box; nothing worth moving. */
function hasPicture(element: Element): boolean {
  for (const image of element.querySelectorAll('img')) {
    if (image.complete && image.naturalWidth > 0) return true;
  }
  return false;
}

/** Enough of it on screen to be followed by eye. */
function onScreen(rect: DOMRect): boolean {
  const width = Math.min(rect.right, innerWidth) - Math.max(rect.left, 0);
  const height = Math.min(rect.bottom, innerHeight) - Math.max(rect.top, 0);
  return width > 0 && height > 0 && width * height >= (rect.width * rect.height) / 2;
}

function findOrigin(title: string | null, toReader: boolean): Origin | null {
  const pressed = press;
  press = null;
  const make = (element: HTMLElement, kind: Origin['kind'], id: string | null): Origin | null => {
    if (
      kind === 'card' &&
      element.closest('[data-swipe-row][data-swipe-start], [data-swipe-row][data-swipe-end]') !==
        null
    ) {
      return null;
    }
    const rect = boxOf(element);
    if (kind !== 'reader' && (!hasPicture(element) || !onScreen(rect))) return null;
    return {
      element,
      kind,
      id,
      rect,
      image: kind === 'reader' ? '' : imageOf(element),
      look: lookOf(element),
    };
  };
  if (
    pressed?.element.isConnected === true &&
    performance.now() - pressed.at < PRESS_LIFE_MS &&
    (toReader || (title !== null && pressed.id === title))
  ) {
    return make(pressed.element, 'card', pressed.id);
  }
  const reader = document.querySelector<HTMLElement>(READER);
  if (reader !== null) return make(reader, 'reader', reading);
  const hero = document.querySelector<HTMLElement>(`${HERO}${CARD}`);
  if (hero !== null) return make(hero, 'hero', hero.getAttribute('data-flip-id'));
  // Opened without a press on it, as Forward or keyboard navigation does.
  const card = title === null ? null : nearestCard(title, new DOMRect(0, 0, 0, 0));
  return card === null ? null : make(card, 'card', title);
}

function nearestCard(id: string, from: DOMRect): HTMLElement | null {
  let nearest: HTMLElement | null = null;
  let distance = Number.POSITIVE_INFINITY;
  for (const card of document.querySelectorAll<HTMLElement>(`[data-flip-id="${CSS.escape(id)}"]`)) {
    const rect = card.getBoundingClientRect();
    if (!onScreen(rect)) continue;
    const away = Math.hypot(rect.x - from.x, rect.y - from.y);
    if (away < distance) [nearest, distance] = [card, away];
  }
  return nearest;
}

/** The same title on the new page: the reader, the title page, or the card nearest the origin. */
function findLanding(origin: Origin): HTMLElement | null {
  const reader = document.querySelector<HTMLElement>(READER);
  if (reader !== null) return origin.kind === 'reader' ? null : reader;
  const hero = document.querySelector<HTMLElement>(HERO);
  const id = hero?.getAttribute('data-flip-id') ?? null;
  // The reader closes onto its own title, and a pressed card opens its own.
  if (
    hero !== null &&
    (origin.id === null || id === origin.id || (id === null && origin.kind === 'card'))
  ) {
    return onScreen(boxOf(hero)) ? hero : null;
  }
  return origin.id === null ? null : nearestCard(origin.id, origin.rect);
}

/** Its largest loaded picture: the title page lays the source's own cover over the small one. */
function imageOf(element: Element): string {
  let best: HTMLImageElement | undefined;
  for (const image of element.querySelectorAll('img')) {
    if (image.complete && image.naturalWidth > (best?.naturalWidth ?? 0)) best = image;
  }
  return best?.currentSrc ?? '';
}

/** Where the picture is drawn; on phones the title page's box is taller than its art. */
function boxOf(element: Element): DOMRect {
  const art = element.matches(HERO) ? element.querySelector('img') : null;
  return (art ?? element).getBoundingClientRect();
}

const isCard = (element: Element) => !element.matches(`${HERO}, ${READER}`);

/** Its corners, which the card around the cover may cut, and the part of the picture it shows. */
function lookOf(element: Element): Keyframe {
  const { width } = element.getBoundingClientRect();
  let borderRadius = '0px';
  let around: Element | null = element;
  while (around !== null && Math.abs(around.getBoundingClientRect().width - width) < 4) {
    const own = getComputedStyle(around).borderTopLeftRadius;
    if (own !== '' && own !== '0px') {
      borderRadius = own;
      break;
    }
    around = around.parentElement;
  }
  const image = element.matches(READER) ? null : element.querySelector('img');
  const backgroundPosition = image === null ? '' : getComputedStyle(image).objectPosition;
  return { borderRadius, backgroundPosition: backgroundPosition || '50% 50%' };
}

/** Draws the flight with this image, once it can be drawn without a blank frame. */
function carryImage(source: string, mine: number): void {
  const image = new Image();
  image.src = source;
  image.decode().then(
    () => {
      if (mine === flight) {
        document.documentElement.style.setProperty(IMAGE_PROPERTY, `url("${source}")`);
      }
    },
    () => undefined,
  );
}

/** The title page often shows a larger picture than the card did; the flight takes it over. */
function sharpen(origin: Origin, landing: HTMLElement, mine: number): () => void {
  if (origin.image === '' || !landing.matches(HERO)) return () => undefined;
  const take = () => {
    const source = imageOf(document.querySelector(HERO) ?? landing);
    if (source !== '' && source !== origin.image) carryImage(source, mine);
  };
  if (hasPicture(landing)) take();
  // `load` does not bubble, and the loading page's cover may be swapped for the loaded one's.
  document.addEventListener('load', take, true);
  return () => document.removeEventListener('load', take, true);
}

const lift = (pseudoElement: string, frames: Keyframe[], options?: KeyframeAnimationOptions) =>
  document.documentElement.animate(frames, {
    duration: DURATION.expressive,
    fill: 'both',
    pseudoElement,
    ...options,
  });

/** Keyframes for the group, which the browser counts from the top of its own view: on phones
    that includes the address bar. */
function placer(origin: Origin): (rect: DOMRect, look: Keyframe) => Keyframe {
  const start = new DOMMatrixReadOnly(getComputedStyle(document.documentElement, GROUP).transform);
  const [shiftX, shiftY] = [start.m41 - origin.rect.x, start.m42 - origin.rect.y];
  return (rect, look) => ({
    transform: `translate(${rect.x + shiftX}px, ${rect.y + shiftY}px)`,
    width: `${rect.width}px`,
    height: `${rect.height}px`,
    ...look,
  });
}

function fly(origin: Origin, landing: HTMLElement, start: Keyframe, place: Placer): void {
  const root = document.documentElement;
  const mine = flight;
  // A snapshot is only as sharp as the cover was large. The image itself carries the flight, once
  // it is known to be there; closing the reader, the snapshot is the page being read.
  const image = origin.image === '' ? null : origin.image;
  root.style.setProperty(IMAGE_PROPERTY, image === null ? 'none' : `url("${image}")`);
  root.style.setProperty(FIT_PROPERTY, landing.matches(READER) ? 'contain' : 'cover');
  let target = landing;
  let targetLook = lookOf(landing);
  let to = boxOf(landing);
  const move = lift(GROUP, [start, place(to, targetLook)], { easing: CSS_EASING.inkOut });
  const held = layers;
  layers = [
    move,
    lift(GROUP, [{ opacity: 1 }, { opacity: 1, offset: HANDOVER }, { opacity: 0 }]),
    ...(image === null
      ? []
      : [lift(SNAPSHOT, [{ opacity: 1 }, { opacity: 0, offset: SHARP }, { opacity: 0 }])]),
  ];
  for (const layer of held) layer.cancel();
  const stopSharpening = sharpen(origin, landing, mine);
  const wait = DURATION.expressive * HANDOVER;
  // The real cover waits for the lifted one, or there would be two of it.
  if (isCard(landing)) {
    landing.animate([{ opacity: 0 }, { opacity: 0 }], { duration: wait });
  } else if (landing.matches(HERO)) {
    // The title page may swap its loading cover for the loaded one meanwhile; this hides either.
    root.setAttribute(WAITING, '');
    setTimeout(() => {
      if (mine === flight) root.removeAttribute(WAITING);
    }, wait);
  }
  // Track target movement only on scroll or resize rather than polling `getBoundingClientRect()`
  // and `getComputedStyle()` every frame, keeping 60–120fps steady on mobile.
  let trackingActive = true;
  let rafId: number | null = null;
  const syncTarget = () => {
    rafId = null;
    if (!trackingActive || mine !== flight) return;
    if (!target.isConnected) {
      const next = findLanding(origin);
      if (next !== null) {
        observer?.disconnect();
        target = next;
        targetLook = lookOf(target);
        observer?.observe(target);
      }
    }
    if (!target.isConnected) return;
    const now = boxOf(target);
    const moved = Math.max(
      Math.abs(now.x - to.x),
      Math.abs(now.y - to.y),
      Math.abs(now.width - to.width),
    );
    if (moved > 0.5) {
      to = now;
      (move.effect as KeyframeEffect | null)?.setKeyframes([start, place(to, targetLook)]);
    }
  };
  const scheduleSync = () => {
    if (!trackingActive || mine !== flight || rafId !== null) return;
    rafId = requestAnimationFrame(syncTarget);
  };
  const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(scheduleSync);
  observer?.observe(target);
  window.addEventListener('scroll', scheduleSync, { capture: true, passive: true });
  window.addEventListener('resize', scheduleSync, { passive: true });
  setTimeout(() => {
    trackingActive = false;
    if (rafId !== null) cancelAnimationFrame(rafId);
    observer?.disconnect();
    window.removeEventListener('scroll', scheduleSync, { capture: true });
    window.removeEventListener('resize', scheduleSync);
    stopSharpening();
  }, DURATION.expressive);
  if (origin.kind !== 'card' || !landing.matches(HERO)) return;
  // The title and buttons lie under the cover on phones, so they rise as it clears.
  for (const element of document.querySelectorAll(FOLLOW)) {
    element.animate(
      [
        { opacity: 0, transform: 'translateY(8px)' },
        { opacity: 1, transform: 'none' },
      ],
      {
        delay: wait,
        duration: DURATION.standard,
        easing: CSS_EASING.settle,
        fill: 'backwards',
      },
    );
  }
}

type Placer = ReturnType<typeof placer>;

/**
 * Holds the cover where it was until its card is back: a long list restores its scroll, and draws
 * the cards there, only after the page has changed. A card that does not come fades the cover out.
 */
function holdFor(origin: Origin, start: Keyframe, place: Placer): void {
  const mine = flight;
  const root = document.documentElement;
  root.style.setProperty(IMAGE_PROPERTY, 'none');
  layers = [lift(GROUP, [start, start], { duration: LANDING_WAIT_MS + DURATION.quick })];
  const until = performance.now() + LANDING_WAIT_MS;
  const look = () => {
    if (mine !== flight) return;
    const landing = findLanding(origin);
    if (landing !== null) fly(origin, landing, start, place);
    else if (performance.now() < until) requestAnimationFrame(look);
    else
      layers = [
        ...layers,
        lift(GROUP, [{ opacity: 1 }, { opacity: 0 }], { duration: DURATION.quick }),
      ];
  };
  requestAnimationFrame(look);
}

export interface CoverTravelRoute {
  /** The addresses of the two pages. */
  readonly from: string;
  readonly to: string;
  /** The title whose page opens, if one does. */
  readonly title: string | null;
  readonly toReader: boolean;
}

/**
 * Runs a page change with the cover travel around it. `commit` puts the new page on screen; it runs
 * exactly once, and the returned promise settles with it, never waiting for the flight.
 */
export function withCoverTravel(
  commit: () => Promise<void>,
  { from, to, title, toReader }: CoverTravelRoute,
): Promise<void> {
  if (from === to) {
    uaVisualTransition = null;
    return commit();
  }
  if (consumeUaCoverTransition()) {
    ++flight;
    clearLayers();
    if (typeof document !== 'undefined') document.documentElement.removeAttribute(WAITING);
    press = null;
    if (!toReader) reading = null;
    return commit();
  }
  if (
    typeof document === 'undefined' ||
    typeof document.startViewTransition !== 'function' ||
    getReducedMotionPreference() ||
    document.documentElement.dataset.motion === 'reduce'
  ) {
    press = null;
    reading = null;
    return commit();
  }
  const origin = findOrigin(title, toReader);
  if (origin?.kind !== 'reader') reading = toReader ? (origin?.id ?? null) : null;
  if (origin?.kind === 'card' && origin.id !== null) {
    openedFrom.set(origin.id, from);
  }
  // From chapter to chapter nothing travels: the reader stays.
  if (origin === null || (origin.kind === 'reader' && toReader)) return commit();

  const current = ++flight;
  clearLayers();
  clearNamedElement();
  document.documentElement.removeAttribute(WAITING);
  const { style } = origin.element;
  style.setProperty('view-transition-name', NAME);
  activeNamedElement = origin.element;
  // Arm before `startViewTransition` runs `commit()` so `AnimatedRouteOutlet` sees the active
  // cover-travel flight during the commit render instead of after `transition.ready`.
  coverTransitionAt = performance.now();
  let landing: HTMLElement | null = null;
  let committed = false;
  const runCommitOnce = () => {
    if (committed) return Promise.resolve();
    committed = true;
    return commit();
  };
  const transition = document.startViewTransition(async () => {
    // The browser has its picture of the cover; clear the name even if `commit` throws.
    clearNamedElement(origin.element);
    await runCommitOnce();
    landing = current === flight ? findLanding(origin) : null;
  });
  transition.ready.then(
    () => {
      const awaited = origin.id !== null && openedFrom.get(origin.id) === to;
      if (current !== flight || (landing === null && !awaited)) {
        if (current === flight) coverTransitionAt = null;
        transition.skipTransition();
        return;
      }
      const place = placer(origin);
      const start = place(origin.rect, origin.look);
      if (landing === null) holdFor(origin, start, place);
      else fly(origin, landing, start, place);
    },
    // Skipped: a newer navigation, a hidden tab, or Safari duplicate/abort. Clean up cleanly.
    () => {
      clearNamedElement(origin.element);
      if (current === flight) coverTransitionAt = null;
    },
  );
  const cleanupOwnName = () => clearNamedElement(origin.element);
  transition.finished.then(cleanupOwnName, cleanupOwnName);
  return transition.updateCallbackDone.catch((error: unknown) => {
    clearNamedElement(origin.element);
    if (current === flight) coverTransitionAt = null;
    if (committed) throw error;
    return runCommitOnce();
  });
}
