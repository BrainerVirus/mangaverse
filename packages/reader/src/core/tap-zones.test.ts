import { describe, it, expect } from 'vitest';
import { toChapterPageId } from '@app/shared';
import {
  calculateTapZones,
  createTapZoneDebugModel,
  findTapZone,
  resolveTapZoneAction,
  tapZoneHintKey,
} from './tap-zones';
import type {
  ReaderChapter,
  ReaderEngineSettings,
  ReaderPage,
  ReaderSessionInput,
  ZoomStateSummary,
} from './types';

const mockPages: readonly ReaderPage[] = [
  { id: toChapterPageId('p1'), index: 0, image: { url: 'http://example.com/1.jpg' } },
  { id: toChapterPageId('p2'), index: 1, image: { url: 'http://example.com/2.jpg' } },
  { id: toChapterPageId('p3'), index: 2, image: { url: 'http://example.com/3.jpg' } },
  { id: toChapterPageId('p4'), index: 3, image: { url: 'http://example.com/4.jpg' } },
];

const mockChapter: ReaderChapter = {
  id: 'ch1',
  mangaId: 'm1',
  title: 'Chapter 1',
  pages: mockPages,
  pageCount: 4,
};

const mockViewport = { width: 800, height: 600, orientation: 'landscape' as const };

const defaultSettings: ReaderEngineSettings = {
  readingMode: 'ltr',
  pageLayout: 'single',
  tapZoneLayout: 'leftRight',
  fitMode: 'width',
  navigationDirection: 'default',
  tapZoneDebugOverlay: false,
  minZoom: 1,
  maxZoom: 3,
  doubleTapZoom: 1.5,
  gestureSensitivity: 1,
  treatFirstPageAsCover: false,
  preloadAhead: 2,
  lowMemoryMode: false,
  wheelBehavior: 'scroll',
  verticalGapPx: 0,
};

function makeInput(overrides: Partial<ReaderEngineSettings> = {}): ReaderSessionInput {
  return {
    chapter: mockChapter,
    viewport: mockViewport,
    settings: { ...defaultSettings, ...overrides },
  };
}

describe('calculateTapZones', () => {
  it('should return left/right zones for leftRight layout', () => {
    const input = makeInput();
    const zones = calculateTapZones(input, { top: 0, right: 0, bottom: 0, left: 0 });

    expect(zones).toHaveLength(3);
    expect(zones.find((z) => z.id === 'left')).toBeDefined();
    expect(zones.find((z) => z.id === 'right')).toBeDefined();
    expect(zones.find((z) => z.id === 'center')?.action.type).toBe('toggleChrome');
  });

  it('should return 9 zones for grid layout', () => {
    const input = makeInput({ tapZoneLayout: 'grid' });
    const zones = calculateTapZones(input, { top: 0, right: 0, bottom: 0, left: 0 });

    expect(zones).toHaveLength(9);
  });

  it('Given the lShaped layout, When the centre is tapped, Then the controls toggle', () => {
    const input = makeInput({ tapZoneLayout: 'lShaped' });
    const zones = calculateTapZones(input, { top: 0, right: 0, bottom: 0, left: 0 });

    expect(findTapZone(zones, 400, 300)?.action.type).toBe('toggleChrome');
    expect(findTapZone(zones, 10, 300)?.action.type).toBe('prevPage');
    expect(findTapZone(zones, 790, 300)?.action.type).toBe('nextPage');
    // The rows above and below the centre stay split in half.
    expect(findTapZone(zones, 399, 10)?.action.type).toBe('prevPage');
    expect(findTapZone(zones, 400, 590)?.action.type).toBe('nextPage');
  });

  it('Given the lShaped layout at odd sizes, When any point is tapped, Then exactly one zone owns it', () => {
    const insets = { top: 64, right: 0, bottom: 112, left: 0 };
    const input = {
      ...makeInput({ tapZoneLayout: 'lShaped' }),
      viewport: { width: 361, height: 641, orientation: 'portrait' as const },
    };
    const zones = calculateTapZones(input, insets);
    const wrong: string[] = [];

    for (let x = 0; x < 361; x += 1) {
      for (let y = insets.top; y < 641 - insets.bottom; y += 1) {
        const owners = zones.filter(
          (zone) =>
            x >= zone.x && x < zone.x + zone.width && y >= zone.y && y < zone.y + zone.height,
        );
        if (owners.length !== 1) wrong.push(`${x},${y} has ${owners.length} zones`);
      }
    }
    expect(wrong).toEqual([]);
  });

  it('should reduce tappable area when overlay insets provided', () => {
    const input = makeInput();
    const insetsWithoutOverlay = calculateTapZones(input, { top: 0, right: 0, bottom: 0, left: 0 });
    const insetsWithOverlay = calculateTapZones(input, {
      top: 50,
      right: 10,
      bottom: 80,
      left: 10,
    });

    const leftZoneNoOverlay = insetsWithoutOverlay.find((z) => z.id === 'left')!;
    const leftZoneWithOverlay = insetsWithOverlay.find((z) => z.id === 'left')!;

    expect(leftZoneWithOverlay.width).toBeLessThan(leftZoneNoOverlay.width);
    expect(leftZoneWithOverlay.y).toBe(50);
  });

  it('should map left tap to prevPage in LTR default direction', () => {
    const input = makeInput({ readingMode: 'ltr', navigationDirection: 'default' });
    const zones = calculateTapZones(input, { top: 0, right: 0, bottom: 0, left: 0 });
    const leftZone = zones.find((z) => z.id === 'left')!;

    expect(leftZone.action.type).toBe('prevPage');
  });

  it('should map right tap to nextPage in LTR default direction', () => {
    const input = makeInput({ readingMode: 'ltr', navigationDirection: 'default' });
    const zones = calculateTapZones(input, { top: 0, right: 0, bottom: 0, left: 0 });
    const rightZone = zones.find((z) => z.id === 'right')!;

    expect(rightZone.action.type).toBe('nextPage');
  });

  it('should invert navigation in RTL mode', () => {
    const input = makeInput({ readingMode: 'rtl', navigationDirection: 'default' });
    const zones = calculateTapZones(input, { top: 0, right: 0, bottom: 0, left: 0 });
    const leftZone = zones.find((z) => z.id === 'left')!;
    const rightZone = zones.find((z) => z.id === 'right')!;

    expect(leftZone.action.type).toBe('nextPage');
    expect(rightZone.action.type).toBe('prevPage');
  });

  it('should return toggleChrome action for center zone in grid layout', () => {
    const input = makeInput({ tapZoneLayout: 'grid' });
    const zones = calculateTapZones(input, { top: 0, right: 0, bottom: 0, left: 0 });
    const centerZone = zones.find((z) => z.id === 'center')!;

    expect(centerZone.action.type).toBe('toggleChrome');
  });

  it('should disable tap navigation when zoomed', () => {
    const input = makeInput();
    const zoomState: ZoomStateSummary = {
      scale: 2,
      translateX: 0,
      translateY: 0,
      minZoom: 1,
      maxZoom: 3,
    };

    const zones = calculateTapZones(input, { top: 0, right: 0, bottom: 0, left: 0 }, zoomState);

    const sideZones = zones.filter((zone) => zone.id !== 'center');
    for (const zone of sideZones) {
      expect(zone.action.type).toBe('none');
    }
  });

  it('should return none for side zones in vertical mode', () => {
    const input = makeInput({ readingMode: 'vertical' });
    const zones = calculateTapZones(input, { top: 0, right: 0, bottom: 0, left: 0 });

    const leftZone = zones.find((z) => z.id === 'left');
    const rightZone = zones.find((z) => z.id === 'right');

    expect(leftZone?.action.type).toBe('none');
    expect(rightZone?.action.type).toBe('none');
  });
});

describe('resolveTapZoneAction', () => {
  it('should return prevPage for left zone tap', () => {
    const input = makeInput();
    const action = resolveTapZoneAction(input, { zoneId: 'left', pageIndex: 1 });

    expect(action.type).toBe('prevPage');
  });

  it('should return nextPage for right zone tap', () => {
    const input = makeInput();
    const action = resolveTapZoneAction(input, { zoneId: 'right', pageIndex: 1 });

    expect(action.type).toBe('nextPage');
  });

  it('should return toggleChrome for center zone in grid layout', () => {
    const input = makeInput({ tapZoneLayout: 'grid' });
    const action = resolveTapZoneAction(input, { zoneId: 'center', pageIndex: 1 });

    expect(action.type).toBe('toggleChrome');
  });
});

describe('createTapZoneDebugModel', () => {
  it('should create debug model with regions', () => {
    const input = makeInput();
    const zones = calculateTapZones(input, { top: 0, right: 0, bottom: 0, left: 0 });
    const model = createTapZoneDebugModel(input, zones);

    expect(model.regions).toHaveLength(3);
    expect(model.viewport).toBeDefined();
    expect(model.overlayInsets).toBeDefined();
    expect(model.readingMode).toBe('ltr');
  });

  it('should include zoom state in debug model', () => {
    const input = makeInput();
    const zones = calculateTapZones(input, { top: 0, right: 0, bottom: 0, left: 0 });
    const zoomState: ZoomStateSummary = {
      scale: 1.5,
      translateX: 10,
      translateY: 20,
      minZoom: 1,
      maxZoom: 3,
    };
    const model = createTapZoneDebugModel(input, zones, zoomState);

    expect(model.zoomState.scale).toBe(1.5);
  });

  it('should preserve non-zero overlay insets in debug model', () => {
    const input = makeInput();
    const zones = calculateTapZones(input, { top: 0, right: 0, bottom: 0, left: 0 });
    const insets = { top: 12, right: 16, bottom: 20, left: 24 };
    const model = createTapZoneDebugModel(input, zones, undefined, insets);

    expect(model.overlayInsets).toEqual(insets);
  });
});

describe('tapZoneHintKey', () => {
  const key = (overrides: Partial<ReaderEngineSettings>) =>
    tapZoneHintKey({ ...defaultSettings, ...overrides });

  it('Given a new mode, direction or layout, When keyed, Then the hint is due again', () => {
    const keys = [
      key({}),
      key({ readingMode: 'rtl' }),
      key({ navigationDirection: 'inverted' }),
      key({ tapZoneLayout: 'grid' }),
      key({ tapZoneLayout: 'lShaped' }),
    ];
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('Given the strip, When the layout changes, Then the key stays: its sides never act', () => {
    expect(key({ readingMode: 'vertical', tapZoneLayout: 'grid' })).toBe(
      key({ readingMode: 'vertical', navigationDirection: 'inverted' }),
    );
  });
});
