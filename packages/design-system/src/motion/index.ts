export { registerGsapPlugins, loadGesturePlugins, type GesturePlugins } from './plugins.js';

export { useGsapContext, type GsapContextOptions } from './hooks/use-gsap-context.js';
export { useReducedMotion } from './hooks/use-reduced-motion.js';
export {
  getReducedMotionPreference,
  setInAppReducedMotionPreference,
} from './utils/reduced-motion-preference.js';
export { withThemeSwitchGuard } from './utils/theme-switch-guard.js';
export { useIsClient } from './hooks/use-is-client.js';
export { useGridStaggerReveal } from './hooks/use-grid-stagger-reveal.js';
export { useCoverMorph } from './hooks/use-cover-morph.js';
export { useSkeletonReveal } from './hooks/use-skeleton-reveal.js';
export {
  actionBarEnter,
  actionBarExit,
  actionBarHide,
  type ActionBarMotionOptions,
} from './shell/action-bar.js';
export {
  stickyHeaderEnter,
  stickyHeaderExit,
  stickyHeaderHide,
  type StickyHeaderMotionOptions,
} from './shell/sticky-header.js';
export {
  cancelCoverMorph,
  captureCoverFlip,
  consumeCoverFlip,
  playCoverMorph,
  type CoverMorphCapture,
  type CoverMorphOptions,
} from './shell/cover-morph.js';
export {
  captureFlipReflow,
  flipReflowChangeCount,
  playFlipReflow,
  FLIP_REFLOW_MAX_CHANGES,
} from './shell/flip-reflow.js';
export {
  createDrawerDrag,
  drawerReleaseOutcome,
  DRAWER_DISMISS,
  type DrawerDrag,
  type DrawerDragOptions,
  type DrawerRelease,
  type DrawerReleaseOutcome,
} from './shell/drawer-drag.js';

export {
  createSwipeRows,
  SWIPE_ACTION_PX,
  swipeOutcome,
  type SwipeOutcome,
  type SwipeRelease,
  type SwipeRows,
  type SwipeRowsOptions,
  type SwipeSide,
} from './shell/swipe-row.js';

export { createDrum, type Drum, type DrumOptions } from './shell/drum.js';

export {
  createPullToRefresh,
  HOLD_EVENT,
  pullOffset,
  PULL_HOLD_PX,
  type PullToRefresh,
  type PullToRefreshOptions,
} from './shell/pull-to-refresh.js';

export { DURATION } from './tokens/duration.js';
export { EASING } from './tokens/easing.js';
export { CSS_EASING } from './tokens/css-easing.js';
export { STAGGER, cappedStagger } from './tokens/stagger.js';

export { fadeIn, fadeOut } from './helpers/fade.js';
export { slideUp, slideDown } from './helpers/slide.js';
export { scaleIn } from './helpers/scale.js';
export { staggerIn } from './helpers/stagger.js';
export { createTimeline } from './helpers/timeline.js';

export { chromeShow, chromeHide } from './reader-safe/chrome.js';
export {
  createReaderDeckMotion,
  READER_DECK_TIMING,
  READER_DECK_TRAVEL_PX,
  type ReaderDeckMotion,
  type ReaderDeckMotionFrame,
  type ReaderDeckMotionOptions,
  type ReaderDeckMotionParts,
} from './reader-safe/bottom-deck.js';
export {
  createReaderBackPillMotion,
  READER_BACK_PILL_TIMING,
  type ReaderBackPillMotion,
  type ReaderBackPillMotionFrame,
  type ReaderBackPillMotionOptions,
  type ReaderBackPillMotionParts,
} from './reader-safe/back-pill.js';
export { pageTurn } from './reader-safe/page-turn.js';
export {
  readerPageEnter,
  type ReaderPageEnterOptions,
  type ReaderPageTransition,
} from './reader-safe/page-enter.js';
export { settingsDrawerTransition } from './reader-safe/settings-drawer.js';
export {
  PANEL_SKETCH_TIMING,
  panelSketchDissolve,
  panelSketchDraw,
  panelSketchParts,
  type PanelSketchDrawOptions,
  type PanelSketchParts,
} from './reader-safe/panel-sketch.js';

export {
  routeEnter,
  routeExit,
  type RouteDirection,
  type RouteTransitionOptions,
  type RouteTransitionVariant,
} from './route-transitions/route-enter-exit.js';
export { labelArrive, posterLift, togglePop, type PosterMotionOptions } from './shell/poster.js';
export { sliderFollow, type SliderFollowOptions } from './shell/slider-follow.js';
export { landingRise, type LandingRiseOptions } from './shell/landing-rise.js';
export { createParallaxLayer } from './shell/parallax.js';
export { pillGlide, type PillGlideOptions, type PillRect } from './shell/pill-glide.js';
export {
  commandPaletteEnter,
  commandPaletteExit,
  type CommandPaletteMotionOptions,
} from './shell/command-palette.js';
export { gridStaggerReveal, type GridStaggerRevealOptions } from './shell/grid-stagger-reveal.js';
export {
  createUpdatePillMotion,
  UPDATE_PILL_TIMING,
  type UpdatePillFrame,
  type UpdatePillIcon,
  type UpdatePillKind,
  type UpdatePillMotion,
  type UpdatePillMotionOptions,
  type UpdatePillParts,
} from './shell/update-pill.js';
