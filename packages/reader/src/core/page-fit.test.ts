import { describe, expect, it } from 'vitest';
import { getDefaultReaderSettings } from '@app/shared';
import { calculateTapZones } from './tap-zones.js';
import { toReaderEngineSettings } from './to-reader-engine-settings.js';
import {
  READER_CHROME_INSETS,
  READER_PHONE_CHROME_INSETS,
  READER_PHONE_DECK_HEIGHT_PX,
  resolvePageFit,
  resolvePagedFitInput,
  resolveReaderChromeInsets,
  resolveStripPageFit,
} from './page-fit.js';

const area = {
  availableWidth: 900,
  availableHeight: 600,
  pageCount: 1,
};

describe('resolvePageFit', () => {
  it('Given fit width, When resolved, Then the box spans the width and the height follows the page ratio', () => {
    const fit = resolvePageFit({ ...area, fitMode: 'width' });

    expect(fit.box.width).toBe(900);
    expect(fit.box.height).toBeCloseTo(1350, 5);
  });

  it('Given fit height, When resolved, Then the box spans the height and the width follows the page ratio', () => {
    const fit = resolvePageFit({ ...area, fitMode: 'height' });

    expect(fit.box.height).toBe(600);
    expect(fit.box.width).toBeCloseTo(400, 5);
  });

  it('Given fit contain, When resolved, Then the whole page fits inside the available area', () => {
    const fit = resolvePageFit({ ...area, fitMode: 'contain' });

    expect(fit.box.width).toBeLessThanOrEqual(area.availableWidth);
    expect(fit.box.height).toBeLessThanOrEqual(area.availableHeight);
    expect(fit.box.width / fit.box.height).toBeCloseTo(2 / 3, 5);
  });

  it('Given fit cover, When resolved, Then the box fills the available area and the image crops', () => {
    const fit = resolvePageFit({ ...area, fitMode: 'cover' });

    expect(fit.box).toEqual({ width: 900, height: 600 });
    expect(fit.objectFit).toBe('cover');
  });

  it('Given a page whose intrinsic size is known, When fit original, Then the box is the natural size', () => {
    const fit = resolvePageFit({
      ...area,
      fitMode: 'original',
      naturalSize: { width: 300, height: 450 },
    });

    expect(fit.box).toEqual({ width: 300, height: 450 });
    expect(fit.objectFit).toBe('none');
  });

  it('Given a natural page larger than the area, When fit original, Then the scrollable box keeps the natural size', () => {
    const fit = resolvePageFit({
      ...area,
      fitMode: 'original',
      naturalSize: { width: 1800, height: 2700 },
    });

    expect(fit.box.width).toBe(1800);
    expect(fit.box.height).toBe(2700);
    expect(fit.box.width / fit.box.height).toBeCloseTo(2 / 3, 5);
  });

  it('Given a spread of two pages, When fit width, Then each page gets half the width', () => {
    const fit = resolvePageFit({ ...area, fitMode: 'width', pageCount: 2 });

    expect(fit.box.width).toBe(450);
  });

  it('Given a 2:1 page and a 900x600 area, When each fit mode resolves, Then the boxes are the documented geometry', () => {
    const modes = ['width', 'height', 'contain', 'cover', 'original'] as const;
    const source = { width: 600, height: 300 };
    const rendered = modes.map((fitMode) => {
      const fit = resolvePageFit({ ...area, fitMode, naturalSize: source });
      return `${fit.box.width}x${fit.box.height}:${fit.objectFit}`;
    });

    expect(rendered).toEqual([
      '900x450:contain', // width: spans the width, ratio drives the height
      '1200x600:contain', // height: spans the height, ratio drives the width
      '900x450:contain', // contain: fits inside, may coincide with width
      '900x600:cover', // cover: fills the area
      '600x300:none', // original: the natural size
    ]);
  });

  it('Given a page narrower than the area, When fit contain, Then the box is bounded by the height', () => {
    const contain = resolvePageFit({ ...area, fitMode: 'contain' });

    // Portrait fallback ratio 2:3: the height binds, so the width is 400.
    expect(contain.box).toEqual({ width: 400, height: 600 });
  });

  it('Given a page wider than it is tall, When fit contain, Then the box is letterboxed by the width', () => {
    const wide = resolvePageFit({
      availableWidth: 900,
      availableHeight: 600,
      pageCount: 1,
      fitMode: 'contain',
      naturalSize: { width: 1600, height: 600 },
    });

    expect(wide.box).toEqual({ width: 900, height: 337.5 });
  });

  it('Given a provider that did not report a page size, When resolved, Then a portrait ratio is assumed', () => {
    const fit = resolvePageFit({ ...area, fitMode: 'width' });

    expect(fit.box.height).toBeCloseTo(1350, 5);
  });

  it('Given fit width for a portrait page, When resolved, Then the box is taller than the area by design', () => {
    const fit = resolvePageFit({ ...area, fitMode: 'width' });

    // Width-first is what the user asked for: the page is read by scrolling.
    expect(fit.box.height).toBeGreaterThan(area.availableHeight);
  });
});

describe('resolveStripPageFit', () => {
  const strip = { stripWidth: 600, viewportHeight: 1000, aspectRatio: 2 / 3 };

  it('Given fit width, When resolved, Then the row spans the column and the height follows the page', () => {
    const fit = resolveStripPageFit({ ...strip, fitMode: 'width' });

    expect(fit.box).toEqual({ width: 600, height: 900 });
    expect(fit.objectFit).toBe('contain');
  });

  it('Given fit height, When resolved, Then the row spans the viewport height and the width follows the page', () => {
    const fit = resolveStripPageFit({ ...strip, fitMode: 'height' });

    expect(fit.box.height).toBe(1000);
    expect(fit.box.width).toBeCloseTo(1000 * (2 / 3), 5);
  });

  it('Given fit contain, When resolved, Then the row fits inside the column and viewport', () => {
    const fit = resolveStripPageFit({ ...strip, fitMode: 'contain' });

    expect(fit.box).toEqual({ width: 600, height: 900 });
  });

  it('Given fit cover, When resolved, Then the row fills the column and viewport and crops', () => {
    const fit = resolveStripPageFit({ ...strip, fitMode: 'cover' });

    expect(fit.box).toEqual({ width: 600, height: 1000 });
    expect(fit.objectFit).toBe('cover');
  });

  it('Given fit original with a known natural size, When resolved, Then the row keeps those pixels', () => {
    const fit = resolveStripPageFit({
      ...strip,
      fitMode: 'original',
      naturalSize: { width: 800, height: 1200 },
    });

    expect(fit.box).toEqual({ width: 800, height: 1200 });
    expect(fit.objectFit).toBe('none');
  });

  it('Given fit original without a natural size, When resolved, Then the column width and page ratio are used', () => {
    const fit = resolveStripPageFit({ ...strip, fitMode: 'original' });

    expect(fit.box).toEqual({ width: 600, height: 900 });
    expect(fit.objectFit).toBe('none');
  });

  it('Given each fit mode, When resolved for a portrait page, Then explicit choices are not inert', () => {
    const modes = ['width', 'height', 'contain', 'cover', 'original'] as const;
    const rendered = modes.map((fitMode) => {
      const fit = resolveStripPageFit({
        ...strip,
        fitMode,
        naturalSize: { width: 800, height: 1200 },
      });
      return `${Math.round(fit.box.width)}x${Math.round(fit.box.height)}:${fit.objectFit}`;
    });

    expect(rendered).toEqual([
      '600x900:contain',
      '667x1000:contain',
      '600x900:contain',
      '600x1000:cover',
      '800x1200:none',
    ]);
  });
});

describe('resolveReaderChromeInsets', () => {
  it('Given a phone width, When resolved, Then the 112px bottom chrome band is reserved', () => {
    expect(resolveReaderChromeInsets(390)).toBe(READER_PHONE_CHROME_INSETS);
    expect(READER_PHONE_CHROME_INSETS.bottom).toBe(112);
  });

  it('Given a phone deck that never hides, When a page is fitted, Then it and the tap zones end above the deck', () => {
    const viewport = { width: 390, height: 844 };
    const insets = resolveReaderChromeInsets(viewport.width, READER_PHONE_DECK_HEIGHT_PX);
    const fit = resolvePageFit(
      resolvePagedFitInput({
        viewport,
        fitMode: 'contain',
        pageCount: 1,
        naturalSize: { width: 600, height: 1100 },
        insets,
      }),
    );
    expect(insets.top + fit.box.height).toBeLessThanOrEqual(844 - READER_PHONE_DECK_HEIGHT_PX);
    // From `md` up there is no deck to reserve.
    expect(resolveReaderChromeInsets(1280, READER_PHONE_DECK_HEIGHT_PX)).toBe(READER_CHROME_INSETS);

    for (const tapZoneLayout of ['leftRight', 'grid', 'lShaped'] as const) {
      const zones = calculateTapZones(
        {
          chapter: { id: 'c', mangaId: 'm', title: 'c', pages: [], pageCount: 0 },
          viewport: { ...viewport, orientation: 'portrait' },
          settings: { ...toReaderEngineSettings(getDefaultReaderSettings()), tapZoneLayout },
        },
        insets,
      );
      expect(Math.max(...zones.map((zone) => zone.y + zone.height))).toBeLessThanOrEqual(648);
    }
  });

  it('Given a desktop width, When resolved, Then the top bar band is reserved', () => {
    expect(resolveReaderChromeInsets(768)).toBe(READER_CHROME_INSETS);
    expect(resolveReaderChromeInsets(1440)).toBe(READER_CHROME_INSETS);
  });

  it('Given phone insets, When the paged fit input resolves, Then the height is the viewport minus both bands', () => {
    const input = resolvePagedFitInput({
      viewport: { width: 390, height: 844 },
      fitMode: 'contain',
      pageCount: 1,
      insets: READER_PHONE_CHROME_INSETS,
    });

    expect(input.availableHeight).toBe(844 - 64 - 112);
    expect(input.availableWidth).toBe(390);
  });
});
