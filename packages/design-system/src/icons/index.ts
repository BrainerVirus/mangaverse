import { createIcon } from './create-icon.js';

export type { IconComponent, IconMotion, IconProps } from './create-icon.js';

/*
 * The app's own icons (DESIGN.md §7.8). They share one hand: a 24px grid, a 2px line with round ends,
 * and one filled dab of ink on the part that means something.
 */

/** A circle as a path, so that every stroke is one. */
const o = (x: number, y: number, r: number) =>
  `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0-${2 * r} 0z`;
/** The smallest dab: one touch of the pen. */
const dot = (x: number, y: number) => `M${x} ${y}h.01`;
const RING = o(12, 12, 9);
const DASHES =
  'M9.2 3.45a9 9 0 0 1 5.6 0M18.9 6.2a9 9 0 0 1 2.05 5.2M20.2 15.7a9 9 0 0 1-3.8 4.15M12.4 21a9 9 0 0 1-5.4-1.5M4 16.2a9 9 0 0 1-.9-5.5M4.9 6.5l.6-.7';
const LENS = `${o(10.5, 10.5, 6.5)}M15.4 15.4 21 21`;
const CLOUD = 'M7 18.5a4.6 4.6 0 0 1 .6-9.1A6 6 0 0 1 19 10.6a4 4 0 0 1-.6 7.9z';
const SHIELD = 'M12 2.8 4.5 5.6v5.8c0 4.7 3.1 7.8 7.5 9.8 4.4-2 7.5-5.1 7.5-9.8V5.6z';
const TRIANGLE = 'M12 3.6 2.6 20h18.8z';
const STAR = 'm12 3 2.7 5.8 6.3.8-4.6 4.4 1.2 6.3L12 17.2l-5.6 3.1L7.6 14 3 9.6l6.3-.8z';
const BOOK = 'M12 6.6C10 5.1 7 4.6 3 4.9v13c4-.3 7 .2 9 1.7 2-1.5 5-2 9-1.7v-13c-4-.3-7 .2-9 1.7z';
const PADLOCK = 'M5 10.5h14v10H5z';
const PIN = 'M8.5 3.5h7l-1 6 3.5 4H6l3.5-4z';
const FOLDER = 'M3 5.5h6.5l2 2.5H21v11.5H3z';
const PAGE = 'M6 3h8.5L19 7.5V21H6z';
const FLAG = 'M7 3h10v17.5l-5-4-5 4z';

/* Places */
export const Compass = /* @__PURE__ */ createIcon('compass', 'needle', RING, [
  'a ink',
  'M15.8 8.2 13.4 13.4 8.2 15.8 10.6 10.6Z',
]);
export const Library = /* @__PURE__ */ createIcon(
  'library',
  'lean',
  'M3.5 4H8v16H3.5zM8 7h4.2v13H8z',
  ['a ink', 'm14.3 5.6 3.6-1 3.8 14.3-3.6 1z'],
);
export const LibraryBig = /* @__PURE__ */ createIcon(
  'library-big',
  'lean',
  'M3 3.5h8v17H3zM7 3.5v17',
  ['a ink', 'm13.6 5.4 3.6-1 4 15-3.6 1z'],
);
export const Search = /* @__PURE__ */ createIcon('search', 'look', [
  'a',
  `${LENS}M7.6 10.5a2.9 2.9 0 0 1 2.9-2.9`,
]);
export const History = /* @__PURE__ */ createIcon(
  'history',
  'turn-back',
  'M4.4 7.2A9 9 0 1 1 3 12M4 2.8v4.6h4.6',
  ['a', 'M12 7v5l3.4 2'],
);
export const Menu = /* @__PURE__ */ createIcon(
  'menu',
  'hop',
  ['a', 'M3.5 6.5h17'],
  ['b', 'M3.5 12h17'],
  ['c', 'M3.5 17.5h17'],
);
export const Store = /* @__PURE__ */ createIcon(
  'store',
  'hop',
  'M4.5 10v10.5h15V10',
  ['a', 'M3 8.5 5 3h14l2 5.5a3 1.6 0 0 1-6 0 3 1.6 0 0 1-6 0 3 1.6 0 0 1-6 0z'],
  ['ink', 'M10.5 20.5v-5h3v5z'],
);
/** Toothed gear for Settings across navigation and reader chrome. A ring with rays reads as a sun (#892). */
export const Settings = /* @__PURE__ */ createIcon(
  'settings',
  'turn',
  ['ink', o(12, 12, 2.4)],
  [
    'a',
    'M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z',
  ],
);
export const Settings2 = /* @__PURE__ */ createIcon(
  'settings-2',
  'knobs',
  'M3 7h18M3 17h18',
  ['b ink', o(15.5, 7, 2.6)],
  ['a ink', o(8.5, 17, 2.6)],
);
export const SlidersHorizontal = /* @__PURE__ */ createIcon(
  'sliders-horizontal',
  'knobs',
  'M3 5.5h18M3 12h18M3 18.5h18',
  ['a ink', o(8, 5.5, 2)],
  ['b ink', o(16, 12, 2)],
  ['a ink', o(10, 18.5, 2)],
);
export const House = /* @__PURE__ */ createIcon(
  'house',
  'grow',
  'M3 11.5 12 3.5l9 8M5.5 9.5v11h13v-11',
  ['a ink', 'M10 20.5v-6h4v6z'],
);

/* Reading */
export const BookOpen = /* @__PURE__ */ createIcon('book-open', 'page', `${BOOK}M12 6.6v13`, [
  'a',
  'M12 6.6c2-1.5 5-2 9-1.7v13c-4-.3-7 .2-9 1.7z',
]);
export const BookCheck = /* @__PURE__ */ createIcon('book-check', 'draw', `${BOOK}M12 6.6v13`, [
  'a',
  'm14.5 11.6 1.6 1.6 2.7-3',
]);
export const BookX = /* @__PURE__ */ createIcon('book-x', 'draw', `${BOOK}M12 6.6v13`, [
  'a',
  'm15 10 3 3.2m0-3.2-3 3.2',
]);
export const Bookmark = /* @__PURE__ */ createIcon('bookmark', 'drop', ['a', FLAG]);
export const BookmarkPlus = /* @__PURE__ */ createIcon(
  'bookmark-plus',
  'drop',
  ['a', FLAG],
  ['a', 'M12 6.5v5M9.5 9h5'],
);
export const Heart = /* @__PURE__ */ createIcon('heart', 'beat', [
  'a',
  'M12 20.5C6 16.6 3 13 3 9.1 3 6.2 5.2 4 7.8 4c1.8 0 3.3.9 4.2 2.4C12.9 4.9 14.4 4 16.2 4 18.8 4 21 6.2 21 9.1c0 3.9-3 7.5-9 11.4z',
]);
export const Star = /* @__PURE__ */ createIcon('star', 'beat', ['a', STAR]);
export const StarOff = /* @__PURE__ */ createIcon('star-off', 'draw', STAR, ['a', 'M3.5 3 21 21']);
export const Rows3 = /* @__PURE__ */ createIcon(
  'rows-3',
  'hop',
  'M3.5 3.5h17v17h-17zM3.5 9.2h17M3.5 14.8h17',
  ['a ink', 'M3.5 3.5h17v5.7h-17z'],
);
export const ScrollStrip = /* @__PURE__ */ createIcon(
  'scroll-strip',
  'up',
  'M6.5 2.5v19M17.5 2.5v19',
  ['a', 'M6.5 8h11M6.5 15.5h11'],
  ['a ink', 'M10 10.6h4V13h-4z'],
);
export const Columns2 = /* @__PURE__ */ createIcon(
  'columns-2',
  'fan',
  ['a', 'M12 5H3.5v14H12z'],
  ['a ink', 'M12 5h8.5v14H12z'],
);
export const RectangleVertical = /* @__PURE__ */ createIcon(
  'rectangle-vertical',
  'fan',
  ['a', 'M6 3h12v18H6z'],
  ['a ink', 'M9 6.5h6v4H9z'],
);
export const Languages = /* @__PURE__ */ createIcon(
  'languages',
  'hop',
  ['a', 'M3 5.5h10M8 3v2.5M10.5 5.5C9.8 9 7.5 12 4 13.5M5.5 8.5c1 2 2.8 3.7 5 4.7'],
  ['b', 'm12.5 21 4.25-10L21 21M14 17.8h5.5'],
);

/* Marks */
export const Check = /* @__PURE__ */ createIcon('check', 'draw', ['a', 'm5 12.5 4.6 4.6L19.5 7']);
export const CheckCheck = /* @__PURE__ */ createIcon(
  'check-check',
  'draw',
  ['a', 'm2.5 12.5 4.5 4.5 9-9.5'],
  ['b', 'm12.5 15.5 1.5 1.5 8-9.5'],
);
export const CircleCheck = /* @__PURE__ */ createIcon('circle-check', 'draw', RING, [
  'a',
  'm8 12.3 2.8 2.8L16 9.6',
]);
export const CheckSquare = /* @__PURE__ */ createIcon('check-square', 'draw', 'M4 4h16v16H4z', [
  'a',
  'm8 12.3 2.8 2.8L16 9.6',
]);
export const ListChecks = /* @__PURE__ */ createIcon(
  'list-checks',
  'draw',
  ['a', 'm3 6.5 1.8 1.8L8 4.8M3 16.5l1.8 1.8L8 14.8'],
  'M12 7h9M12 17h9',
);
export const X = /* @__PURE__ */ createIcon('x', 'turn', ['a', 'M6 6l12 12M18 6 6 18']);
export const Plus = /* @__PURE__ */ createIcon('plus', 'turn', ['a', 'M12 4.5v15M4.5 12h15']);
export const Minus = /* @__PURE__ */ createIcon('minus', null, 'M4.5 12h15');
export const Circle = /* @__PURE__ */ createIcon('circle', null, RING);
export const CircleDashed = /* @__PURE__ */ createIcon('circle-dashed', 'turn', ['a', DASHES]);
export const CircleDotDashed = /* @__PURE__ */ createIcon(
  'circle-dot-dashed',
  'turn',
  ['a', DASHES],
  ['ink', o(12, 12, 2.2)],
);
export const CirclePause = /* @__PURE__ */ createIcon(
  'circle-pause',
  'hop',
  RING,
  ['a', 'M9.8 9v6'],
  ['b', 'M14.2 9v6'],
);
export const CircleSlash = /* @__PURE__ */ createIcon('circle-slash', 'draw', RING, [
  'a',
  'm5.7 5.7 12.6 12.6',
]);
export const CircleAlert = /* @__PURE__ */ createIcon(
  'circle-alert',
  'hop',
  RING,
  ['a', 'M12 7v5.5'],
  ['a ink', dot(12, 16.3)],
);
export const Info = /* @__PURE__ */ createIcon(
  'info',
  'hop',
  RING,
  ['a', 'M12 11.5V17'],
  ['a ink', dot(12, 7.7)],
);
export const TriangleAlert = /* @__PURE__ */ createIcon(
  'triangle-alert',
  'hop',
  TRIANGLE,
  ['a', 'M12 9.5v4.3'],
  ['a ink', dot(12, 16.9)],
);
export const Shield = /* @__PURE__ */ createIcon('shield', 'grow', SHIELD, [
  'a ink',
  'M12 7v9c2.5-1.3 4-3.2 4-5.5V8.5z',
]);
export const ShieldAlert = /* @__PURE__ */ createIcon(
  'shield-alert',
  'hop',
  SHIELD,
  ['a', 'M12 7.5v4.5'],
  ['a ink', dot(12, 15.8)],
);
export const ShieldCheck = /* @__PURE__ */ createIcon('shield-check', 'draw', SHIELD, [
  'a',
  'm8.5 11.8 2.5 2.5 4.5-5',
]);
export const LoaderCircle = /* @__PURE__ */ createIcon(
  'loader-circle',
  null,
  'M12 3a9 9 0 1 0 9 9',
);

/* Arrows */
export const ChevronDown = /* @__PURE__ */ createIcon('chevron-down', 'down', [
  'a',
  'm6 9.5 6 6 6-6',
]);
export const ChevronUp = /* @__PURE__ */ createIcon('chevron-up', 'up', ['a', 'm6 14.5 6-6 6 6']);
export const ChevronLeft = /* @__PURE__ */ createIcon('chevron-left', 'left', [
  'a',
  'm14.5 6-6 6 6 6',
]);
export const ChevronRight = /* @__PURE__ */ createIcon('chevron-right', 'right', [
  'a',
  'm9.5 6 6 6-6 6',
]);
export const ChevronsLeft = /* @__PURE__ */ createIcon(
  'chevrons-left',
  'left',
  ['a', 'm11.5 6-6 6 6 6'],
  ['a', 'm18.5 6-6 6 6 6'],
);
export const ChevronsRight = /* @__PURE__ */ createIcon(
  'chevrons-right',
  'right',
  ['a', 'm5.5 6 6 6-6 6'],
  ['a', 'm12.5 6 6 6-6 6'],
);
export const ArrowLeft = /* @__PURE__ */ createIcon('arrow-left', 'left', [
  'a',
  'M20 12H4.5M11 5.5 4.5 12l6.5 6.5',
]);
export const ArrowRight = /* @__PURE__ */ createIcon('arrow-right', 'right', [
  'a',
  'M4 12h15.5M13 5.5l6.5 6.5-6.5 6.5',
]);
export const ArrowUp = /* @__PURE__ */ createIcon('arrow-up', 'up', [
  'a',
  'M12 20V4.5M5.5 11 12 4.5l6.5 6.5',
]);
export const ArrowDown = /* @__PURE__ */ createIcon('arrow-down', 'down', [
  'a',
  'M12 4v15.5M5.5 13l6.5 6.5 6.5-6.5',
]);
export const ArrowUpToLine = /* @__PURE__ */ createIcon('arrow-up-to-line', 'up', 'M5 3.5h14', [
  'a',
  'M12 20.5V8M6.5 13.5 12 8l5.5 5.5',
]);
export const ArrowDownToLine = /* @__PURE__ */ createIcon(
  'arrow-down-to-line',
  'down',
  'M5 20.5h14',
  ['a', 'M12 3.5V16M6.5 10.5 12 16l5.5-5.5'],
);
export const ArrowDownUp = /* @__PURE__ */ createIcon(
  'arrow-down-up',
  'swap',
  ['a', 'M7.5 4v16M3.5 16l4 4 4-4'],
  ['b', 'M16.5 20V4M12.5 8l4-4 4 4'],
);
export const ArrowRightLeft = /* @__PURE__ */ createIcon(
  'arrow-right-left',
  'swap',
  ['b', 'M4 7.5h16M16 3.5l4 4-4 4'],
  ['a', 'M20 16.5H4M8 12.5l-4 4 4 4'],
);
export const MoveHorizontal = /* @__PURE__ */ createIcon(
  'move-horizontal',
  null,
  'M3 12h18M6.5 8.5 3 12l3.5 3.5M17.5 8.5 21 12l-3.5 3.5',
);
export const MoveVertical = /* @__PURE__ */ createIcon(
  'move-vertical',
  null,
  'M12 3v18M8.5 6.5 12 3l3.5 3.5M8.5 17.5 12 21l3.5-3.5',
);
export const RefreshCw = /* @__PURE__ */ createIcon('refresh-cw', 'turn', [
  'a',
  'M20 11A8 8 0 0 0 6 6.4L4 8.5M4 4v4.5h4.5M4 13a8 8 0 0 0 14 4.6l2-2.1M20 20v-4.5h-4.5',
]);
export const RotateCw = /* @__PURE__ */ createIcon('rotate-cw', 'turn', [
  'a',
  'M19.6 7.2A9 9 0 1 0 21 12M20 2.8v4.6h-4.6',
]);
export const RotateCcw = /* @__PURE__ */ createIcon('rotate-ccw', 'turn-back', [
  'a',
  'M4.4 7.2A9 9 0 1 1 3 12M4 2.8v4.6h4.6',
]);
export const Undo2 = /* @__PURE__ */ createIcon('undo-2', 'left', [
  'a',
  'M8 4.5 3.5 9 8 13.5M3.5 9H14a5.6 5.6 0 0 1 0 11.2H9',
]);
export const ExternalLink = /* @__PURE__ */ createIcon(
  'external-link',
  'grow',
  'M10.5 5H4v15h15v-6.5',
  ['a', 'M14.5 3.5h6v6M20 4l-8.5 8.5'],
);
export const Expand = /* @__PURE__ */ createIcon('expand', 'grow', [
  'a',
  'M9 4H4v5M15 4h5v5M9 20H4v-5M15 20h5v-5M4 4l5.5 5.5M20 4l-5.5 5.5M4 20l5.5-5.5M20 20l-5.5-5.5',
]);
export const Shrink = /* @__PURE__ */ createIcon('shrink', 'grow', [
  'a',
  'M4 9h5V4M20 9h-5V4M4 15h5v5M20 15h-5v5M3.5 3.5 9 9M20.5 3.5 15 9M3.5 20.5 9 15M20.5 20.5 15 15',
]);
export const Maximize2 = /* @__PURE__ */ createIcon(
  'maximize-2',
  'grow',
  ['a', 'M14.5 3.5h6v6M20 4l-6.5 6.5'],
  ['a', 'M9.5 20.5h-6v-6M4 20l6.5-6.5'],
);
export const Scan = /* @__PURE__ */ createIcon(
  'scan',
  'grow',
  ['a', 'M8 4H4v4M16 4h4v4M8 20H4v-4M16 20h4v-4'],
  ['ink', 'M9 9h6v6H9z'],
);

/* Doing */
export const Download = /* @__PURE__ */ createIcon('download', 'down', 'M4 15.5v4.7h16v-4.7', [
  'a',
  'M12 3v11.3M7.5 9.8l4.5 4.5 4.5-4.5',
]);
export const Upload = /* @__PURE__ */ createIcon('upload', 'up', 'M4 15.5v4.7h16v-4.7', [
  'a',
  'M12 14.3V3M7.5 7.5 12 3l4.5 4.5',
]);
export const Trash2 = /* @__PURE__ */ createIcon(
  'trash-2',
  'lid',
  ['a', 'M4 6.5h16M9 6.5V3.8h6v2.7'],
  'm6 6.5 1 13.7h10l1-13.7M10.2 11v5M13.8 11v5',
);
export const Pencil = /* @__PURE__ */ createIcon(
  'pencil',
  'write',
  ['a', 'm14.5 4.5 4 4L8.6 18.4 4 19.5l1.1-4.6z'],
  ['b', 'M12 20.5h8'],
);
export const Brush = /* @__PURE__ */ createIcon(
  'brush',
  'write',
  ['a', 'M20.5 3.5 11 11l2.5 2.5z'],
  [
    'a ink',
    'M10.5 12.5c-3-.5-4.5 1.5-4.5 4 0 1.5-1 2.5-2.5 2.7 1.5 1 3.5 1.5 5.5 1 3-.7 4-3 3.8-5.2z',
  ],
);
export const Copy = /* @__PURE__ */ createIcon('copy', 'grow', 'M15.5 8.5v-5h-12v12h5', [
  'a',
  'M8.5 8.5h12v12h-12z',
]);
export const Share = /* @__PURE__ */ createIcon('share', 'up', 'M8 9.5H5v11h14v-11h-3', [
  'a',
  'M12 15V3M8 7l4-4 4 4',
]);
export const Share2 = /* @__PURE__ */ createIcon(
  'share-2',
  'grow',
  'm8.3 10.7 7.4-4M8.3 13.3l7.4 4',
  ['a ink', o(6, 12, 2.6)],
  ['a', o(18, 5.5, 2.6)],
  ['a', o(18, 18.5, 2.6)],
);
export const Link = /* @__PURE__ */ createIcon(
  'link',
  'swap',
  ['b', 'M10 14a4.5 4.5 0 0 0 6.5.3l3-3a4.5 4.5 0 0 0-6.4-6.4L11.5 6.5'],
  ['a', 'M14 10a4.5 4.5 0 0 0-6.5-.3l-3 3a4.5 4.5 0 0 0 6.4 6.4l1.6-1.6'],
);
export const Link2 = /* @__PURE__ */ createIcon(
  'link-2',
  'swap',
  ['a', 'M9.5 7.5H7a4.5 4.5 0 0 0 0 9h2.5'],
  ['b', 'M14.5 7.5H17a4.5 4.5 0 0 1 0 9h-2.5'],
  'M8.5 12h7',
);
export const Ellipsis = /* @__PURE__ */ createIcon(
  'ellipsis',
  'hop',
  ['a ink', o(5, 12, 1.1)],
  ['b ink', o(12, 12, 1.1)],
  ['c ink', o(19, 12, 1.1)],
);
export const Play = /* @__PURE__ */ createIcon('play', 'right', ['a ink', 'M7 4.5v15l12-7.5z']);
export const Pause = /* @__PURE__ */ createIcon(
  'pause',
  'hop',
  ['a', 'M8.5 5v14'],
  ['b', 'M15.5 5v14'],
);
export const SkipBack = /* @__PURE__ */ createIcon('skip-back', 'left', 'M5 5v14', [
  'a ink',
  'M19 5v14L9 12z',
]);
export const SkipForward = /* @__PURE__ */ createIcon('skip-forward', 'right', 'M19 5v14', [
  'a ink',
  'M5 5v14l10-7z',
]);
export const Pin = /* @__PURE__ */ createIcon('pin', 'drop', ['a', `${PIN}M12 13.5V21`]);
export const PinOff = /* @__PURE__ */ createIcon('pin-off', 'draw', `${PIN}M12 13.5V21`, [
  'a',
  'M3.5 3 21 20.5',
]);
export const SquarePlus = /* @__PURE__ */ createIcon('square-plus', 'turn', 'M4 4h16v16H4z', [
  'a',
  'M12 8.2v7.6M8.2 12h7.6',
]);

/* Things */
export const Bell = /* @__PURE__ */ createIcon(
  'bell',
  'ring',
  ['a', 'M6 17v-6a6 6 0 0 1 12 0v6M4 17h16M12 5V3'],
  ['b ink', 'M10 20a2 2 0 0 0 4 0z'],
);
export const Eye = /* @__PURE__ */ createIcon(
  'eye',
  'blink',
  'M2.5 12C5 7.7 8.2 5.5 12 5.5s7 2.2 9.5 6.5c-2.5 4.3-5.7 6.5-9.5 6.5S5 16.3 2.5 12z',
  ['a ink', o(12, 12, 2.4)],
);
export const EyeOff = /* @__PURE__ */ createIcon(
  'eye-off',
  'draw',
  'M2.5 12C5 7.7 8.2 5.5 12 5.5s7 2.2 9.5 6.5c-2.5 4.3-5.7 6.5-9.5 6.5S5 16.3 2.5 12z',
  ['a', 'M4 3.5 20.5 20.5'],
);
export const Lock = /* @__PURE__ */ createIcon(
  'lock',
  'down',
  PADLOCK,
  ['a', 'M8 10.5V7.5a4 4 0 0 1 8 0v3'],
  ['ink', o(12, 15.5, 0.8)],
);
export const KeyRound = /* @__PURE__ */ createIcon('key-round', 'turn', [
  'a',
  `${o(8, 15.5, 4.7)}M11.5 12 20 3.5M16 7.5l3 3`,
]);
export const Clock = /* @__PURE__ */ createIcon('clock', 'turn', RING, ['a', 'M12 7v5l3.4 2']);
export const Cloud = /* @__PURE__ */ createIcon('cloud', 'right', ['a', CLOUD]);
export const CloudOff = /* @__PURE__ */ createIcon('cloud-off', 'draw', CLOUD, [
  'a',
  'M4 3.5 20.5 21',
]);
export const WifiOff = /* @__PURE__ */ createIcon(
  'wifi-off',
  'draw',
  'M2.8 9.3a13.5 13.5 0 0 1 18.4 0M6.3 13a8.5 8.5 0 0 1 11.4 0',
  ['ink', o(12, 18, 1)],
  ['a', 'M4 3.5 20.5 20.5'],
);
export const Globe = /* @__PURE__ */ createIcon('globe', 'sway', RING, 'M3 12h18', [
  'a',
  'M12 3c-5 5.3-5 12.7 0 18 5-5.3 5-12.7 0-18z',
]);
export const Mail = /* @__PURE__ */ createIcon('mail', 'lid', 'M3 5.5h18v13H3z', [
  'a',
  'm3.5 6.5 8.5 7 8.5-7',
]);
export const Monitor = /* @__PURE__ */ createIcon(
  'monitor',
  'grow',
  'M3 4h18v12.5H3zM12 16.5v4M8 20.5h8',
  ['a ink', 'M7 8h5v4.5H7z'],
);
export const Laptop = /* @__PURE__ */ createIcon('laptop', 'grow', 'M5 5h14v10.5H5zM2.5 19.5h19', [
  'a ink',
  'M9 8.5h4V12H9z',
]);
export const Keyboard = /* @__PURE__ */ createIcon(
  'keyboard',
  'hop',
  'M2.5 6h19v12.5h-19z',
  ['a', 'M6.5 10h.01M12 10h.01M17.5 10h.01'],
  ['b', 'M8 14.5h8'],
);
export const HardDrive = /* @__PURE__ */ createIcon(
  'hard-drive',
  'blink',
  'M6 5h12l3 8v6H3v-6zM3 13h18',
  ['a ink', o(16.5, 16, 0.8)],
);
export const Database = /* @__PURE__ */ createIcon(
  'database',
  'hop',
  ['a', 'M4.5 6c0-1.7 3.4-3 7.5-3s7.5 1.3 7.5 3-3.4 3-7.5 3-7.5-1.3-7.5-3z'],
  'M4.5 6v12c0 1.7 3.4 3 7.5 3s7.5-1.3 7.5-3V6M4.5 12c0 1.7 3.4 3 7.5 3s7.5-1.3 7.5-3',
);
export const Archive = /* @__PURE__ */ createIcon(
  'archive',
  'lid',
  ['a', 'M3 4h18v4.5H3z'],
  'M5 8.5v12h14v-12M10 13h4',
);
export const Image = /* @__PURE__ */ createIcon(
  'image',
  'hop',
  'M3.5 4h17v16h-17zM3.5 17l5-5.5 4.5 5 2.5-2.7 5 5.2',
  ['a ink', o(15.8, 8.6, 1.3)],
);
export const File = /* @__PURE__ */ createIcon('file', 'grow', PAGE, ['a ink', 'M14.5 3v4.5H19z']);
export const FileBraces = /* @__PURE__ */ createIcon('file-braces', 'grow', PAGE, [
  'a',
  'M10.8 11c-2 0-.5 2.6-2 3 1.5.4 0 3 2 3M14.2 11c2 0 .5 2.6 2 3-1.5.4 0 3-2 3',
]);
export const FolderPlus = /* @__PURE__ */ createIcon('folder-plus', 'turn', FOLDER, [
  'a',
  'M12 11v5.5M9.25 13.75h5.5',
]);
export const FolderInput = /* @__PURE__ */ createIcon('folder-input', 'right', FOLDER, [
  'a',
  'M7.5 13.75h8M12.8 11l2.7 2.75-2.7 2.75',
]);
export const ClipboardList = /* @__PURE__ */ createIcon(
  'clipboard-list',
  'draw',
  'M8.5 5H5v16h14V5h-3.5',
  ['ink', 'M8.5 3h7v3.5h-7z'],
  ['a', 'M9 11.5h6M9 16h6'],
);
export const List = /* @__PURE__ */ createIcon(
  'list',
  'hop',
  ['a', 'M9 6h12'],
  ['b', 'M9 12h12'],
  ['c', 'M9 18h12'],
  ['ink', `${o(4, 6, 0.8)}${o(4, 12, 0.8)}${o(4, 18, 0.8)}`],
);
export const Grid3x3 = /* @__PURE__ */ createIcon(
  'grid-3x3',
  'grow',
  ['a ink', 'M4 4h6v6H4z'],
  ['b', 'M14 4h6v6h-6z'],
  ['c', 'M4 14h6v6H4z'],
  'M14 14h6v6h-6z',
);
export const Tags = /* @__PURE__ */ createIcon(
  'tags',
  'sway',
  ['a', 'M3 4.5h7l7 7-6.5 6.5L3 11z'],
  ['a ink', o(6.8, 8.2, 0.6)],
  'm14.5 5.5 6.5 6.3-6.5 7',
);
export const Palette = /* @__PURE__ */ createIcon(
  'palette',
  'hop',
  'M12 3a9 9 0 1 0 0 18c1.6 0 2.3-1 2-2.3-.4-1.6.5-2.7 2.2-2.7H18c2 0 3-1.7 3-4 0-5-4-9-9-9z',
  ['a ink', o(7.8, 12, 0.9)],
  ['b ink', o(10, 7.8, 0.9)],
  ['c ink', o(14.8, 7.8, 0.9)],
);
export const Puzzle = /* @__PURE__ */ createIcon('puzzle', 'grow', [
  'a',
  'M4 7.5h4.5c-1.2-4 5.2-4 4 0H17V12c4-1.2 4 5.2 0 4v4.5H4V16c3.5 1 3.5-5 0-4z',
]);
export const Shapes = /* @__PURE__ */ createIcon(
  'shapes',
  'hop',
  ['a ink', 'm12 3 4.2 7H7.8z'],
  ['b', 'M3.5 14h7v7h-7z'],
  ['c', o(17.2, 17.5, 3.5)],
);
export const Sparkles = /* @__PURE__ */ createIcon(
  'sparkles',
  'grow',
  ['a', 'M10.5 5c.8 4.5 2.5 6.2 7 7-4.5.8-6.2 2.5-7 7-.8-4.5-2.5-6.2-7-7 4.5-.8 6.2-2.5 7-7z'],
  [
    'a ink',
    'M18.5 2.8c.3 1.7 1 2.4 2.7 2.7-1.7.3-2.4 1-2.7 2.7-.3-1.7-1-2.4-2.7-2.7 1.7-.3 2.4-1 2.7-2.7z',
  ],
);
export const Zap = /* @__PURE__ */ createIcon('zap', 'beat', [
  'a',
  'M13.5 2.8 4.5 14H11l-.7 7.2L19.5 10H13z',
]);
export const Activity = /* @__PURE__ */ createIcon('activity', 'draw', [
  'a',
  'M2.5 12.5h4L9.5 4l5 16 3-7.5h4',
]);
export const Sun = /* @__PURE__ */ createIcon(
  'sun',
  'turn',
  ['ink', o(12, 12, 3.6)],
  [
    'a',
    'M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.5 1.5M17.2 17.2l1.5 1.5M5.3 18.7l1.5-1.5M17.2 6.8l1.5-1.5',
  ],
);
export const Moon = /* @__PURE__ */ createIcon('moon', 'lean', [
  'a',
  'M20 14.3A8.5 8.5 0 1 1 9.7 4a7 7 0 0 0 10.3 10.3z',
]);
export const PanelLeftOpen = /* @__PURE__ */ createIcon(
  'panel-left-open',
  'right',
  'M3 4h18v16H3zM9 4v16',
  ['a', 'm13 9 3 3-3 3'],
);
export const PanelLeftClose = /* @__PURE__ */ createIcon(
  'panel-left-close',
  'left',
  'M3 4h18v16H3zM9 4v16',
  ['a', 'm16 9-3 3 3 3'],
);

/* The phone sheets' own icons, with the paths of the approved mockups (#840). */
export const SparkIcon = /* @__PURE__ */ createIcon('spark', 'turn', [
  'a',
  'M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M6 18l2.5-2.5M15.5 8.5 18 6',
]);
export const CubeIcon = /* @__PURE__ */ createIcon(
  'cube',
  'grow',
  ['a', 'M12 3 4 7v10l8 4 8-4V7z'],
  ['a', 'm4 7 8 4 8-4M12 11v10'],
);
export const Funnel = /* @__PURE__ */ createIcon('funnel', 'drop', [
  'a',
  'M3 5h18l-7 8v6l-4 2v-8z',
]);
export const Code = /* @__PURE__ */ createIcon(
  'code',
  'swap',
  ['b', 'M7.5 7 2.5 12l5 5'],
  ['a', 'm16.5 7 5 5-5 5'],
  'M13.5 5l-3 14',
);
export const User = /* @__PURE__ */ createIcon(
  'user',
  'grow',
  ['a', 'M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z'],
  'M5 20a7 7 0 0 1 14 0',
);
