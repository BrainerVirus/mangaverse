import { useRef } from 'react';
import { useLingui } from '@lingui/react/macro';
import { fadeIn, useGsapContext, useReducedMotion } from '@app/design-system/motion';
import {
  calculateTapZones,
  resolveReaderPresentation,
  toReaderEngineSettings,
  type ReaderPresentation,
  type ReaderViewport,
} from '@app/reader/core';
import { READER_STRIP_WIDTH_AUTO_PERCENT, type ReaderSettings } from '@app/shared';
import { READER_LAYOUT_DESCRIPTORS, READER_MODE_DESCRIPTORS } from '../reader-vocabulary.js';

/** The two shapes a reader has: a phone held upright and a wide window. */
const LANDSCAPE: ReaderViewport = { width: 320, height: 200, orientation: 'landscape' };
const PORTRAIT: ReaderViewport = { width: 320, height: 220, orientation: 'portrait' };

/** A printed page keeps its own paper and ink in every theme. */
const PAPER = '#fdfcf8';
const INK = '#17130f';
const TONES = ['#ece7db', '#cbc4b4', INK] as const;
/** A page drawn on a 60 by 90 sheet: panels as x, y, width, height and tone. */
type Panel = readonly [number, number, number, number, 0 | 1 | 2];
const PAGES: readonly (readonly Panel[])[] = [
  [
    [4, 4, 52, 30, 0],
    [4, 38, 22, 22, 2],
    [30, 38, 26, 22, 1],
    [4, 64, 52, 22, 0],
  ],
  [
    [4, 4, 24, 42, 1],
    [32, 4, 24, 42, 0],
    [4, 50, 52, 36, 2],
  ],
];
const NO_INSETS = { top: 0, right: 0, bottom: 0, left: 0 } as const;

interface Sheet {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly order: number;
}

function Page({ sheet, mirrored }: { readonly sheet: Sheet; readonly mirrored: boolean }) {
  const scale = sheet.width / 60;
  const panels = PAGES[(sheet.order - 1) % PAGES.length]!;
  return (
    <g transform={`translate(${sheet.x} ${sheet.y}) scale(${scale})`}>
      <rect width={60} height={90} rx={1} fill={PAPER} />
      <g transform={mirrored ? 'translate(60 0) scale(-1 1)' : undefined}>
        {panels.map(([x, y, width, height, tone]) => (
          <g key={`${x}-${y}`}>
            <rect
              x={x}
              y={y}
              width={width}
              height={height}
              fill={TONES[tone]}
              stroke={INK}
              strokeWidth={1}
            />
            {tone === 2 ? (
              <circle
                cx={x + width / 2}
                cy={y + height / 2}
                r={Math.min(width, height) / 3.2}
                className="fill-primary"
              />
            ) : (
              <ellipse
                cx={x + width * 0.7}
                cy={y + height * 0.32}
                rx={width * 0.2}
                ry={height * 0.16}
                fill={PAPER}
                stroke={INK}
                strokeWidth={0.8}
              />
            )}
          </g>
        ))}
      </g>
    </g>
  );
}

/** Where the pages lie, for the mode, layout, fit and strip choices in force. */
function sheetsFor(
  settings: ReaderSettings,
  { readingMode, pageLayout, fitMode }: ReaderPresentation,
  { width, height, orientation }: ReaderViewport,
): readonly Sheet[] {
  if (readingMode === 'vertical') {
    const auto = settings.maxStripWidthPercent === READER_STRIP_WIDTH_AUTO_PERCENT;
    const percent = auto && orientation === 'landscape' ? 70 : settings.maxStripWidthPercent;
    const sheet = (width * percent) / 100;
    // The seam between two pages stands in view, where the gap shows.
    const seam = height * 0.55;
    const x = (width - sheet) / 2;
    return [
      { x, y: seam - sheet * 1.5, width: sheet, order: 1 },
      { x, y: seam + settings.verticalGapPx / 2, width: sheet, order: 2 },
    ];
  }
  const count = pageLayout === 'single' ? 1 : 2;
  const slot = width / count;
  const whole = Math.min(slot, (height * 0.94) / 1.5);
  const sheet =
    fitMode === 'width'
      ? slot
      : fitMode === 'cover'
        ? Math.max(slot, height / 1.5)
        : fitMode === 'original'
          ? whole * 0.8
          : whole;
  const y = Math.max(0, (height - sheet * 1.5) / 2);
  return Array.from({ length: count }, (_, index) => ({
    x: width / 2 - (sheet * count) / 2 + index * sheet,
    y,
    width: sheet,
    order: readingMode === 'rtl' ? count - index : index + 1,
  }));
}

function Stage({
  settings,
  presentation,
  viewport,
  className,
}: {
  readonly settings: ReaderSettings;
  readonly presentation: ReaderPresentation;
  readonly viewport: ReaderViewport;
  readonly className: string;
}) {
  const { width, height } = viewport;
  const sheets = sheetsFor(settings, presentation, viewport);
  const zones = calculateTapZones(
    {
      chapter: { id: 'preview', mangaId: 'preview', title: '', pages: [], pageCount: 0 },
      viewport,
      settings: toReaderEngineSettings(settings, { viewport }),
    },
    NO_INSETS,
  );
  const layoutKey = [presentation.readingMode, presentation.pageLayout, presentation.fitMode].join(
    '-',
  );
  const stage = useRef<HTMLDivElement>(null);
  const reducedMotion = useReducedMotion();
  useGsapContext(stage, () => {
    fadeIn('[data-preview-pages]', { reducedMotion });
  }, [layoutKey, reducedMotion]);
  return (
    <div ref={stage} className={className}>
      <svg aria-hidden viewBox={`0 0 ${width} ${height}`} className="block w-full rounded-box">
        <rect width={width} height={height} fill={settings.backgroundColor} />
        <g data-preview-pages="">
          {sheets.map((sheet) => (
            <Page key={sheet.order} sheet={sheet} mirrored={presentation.readingMode === 'rtl'} />
          ))}
          {presentation.readingMode === 'vertical'
            ? null
            : sheets.map((sheet) => (
                <g
                  key={sheet.order}
                  transform={`translate(${sheet.x + sheet.width / 2} ${height - 18})`}
                >
                  <circle r={9} fill={INK} />
                  <text
                    y={4}
                    textAnchor="middle"
                    fill={PAPER}
                    className="type-meta font-semibold tabular-nums"
                  >
                    {sheet.order}
                  </text>
                </g>
              ))}
        </g>
        {zones.map((zone) => {
          const next = zone.action.type === 'nextPage';
          if (!next && zone.action.type !== 'prevPage') return null;
          const x = zone.x + zone.width / 2;
          const point = x < width / 2 ? -1 : 1;
          return (
            <g key={zone.id}>
              <rect
                x={zone.x + 2}
                y={zone.y + 2}
                width={Math.max(0, zone.width - 4)}
                height={Math.max(0, zone.height - 4)}
                rx={6}
                className={
                  next ? 'fill-primary/20 stroke-primary' : 'fill-transparent stroke-primary/50'
                }
                strokeDasharray={next ? undefined : '4 4'}
              />
              {next ? (
                <g transform={`translate(${x} ${zone.y + zone.height / 2})`}>
                  <circle r={11} className="fill-primary" />
                  <path
                    d={`M${-2.5 * point} -5L${2.5 * point} 0L${-2.5 * point} 5`}
                    fill="none"
                    strokeWidth={2.2}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className="stroke-primary-foreground"
                  />
                </g>
              ) : null}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

/**
 * A small reader that answers each choice at once: the direction, pages, fit and background, and
 * where a tap goes on (filled) or back (dashed). It also says what Auto comes to on this screen.
 */
export function ReaderPreview({ settings }: { readonly settings: ReaderSettings }) {
  const { t, i18n } = useLingui();
  const wide = resolveReaderPresentation({ settings, viewport: LANDSCAPE });
  const tall = resolveReaderPresentation({ settings, viewport: PORTRAIT });
  const strip = wide.readingMode === 'vertical';
  const mode = i18n._(READER_MODE_DESCRIPTORS[wide.readingMode]);
  const says = (presentation: ReaderPresentation) =>
    strip ? mode : `${mode} · ${i18n._(READER_LAYOUT_DESCRIPTORS[presentation.pageLayout])}`;
  return (
    <figure
      aria-label={t({ id: 'readerSettings.preview', message: 'Preview' })}
      data-reader-preview=""
      className="flex flex-col gap-2"
    >
      <Stage
        settings={settings}
        presentation={tall}
        viewport={PORTRAIT}
        className="tablet:hidden"
      />
      <Stage
        settings={settings}
        presentation={wide}
        viewport={LANDSCAPE}
        className="max-tablet:hidden"
      />
      <figcaption className="type-meta text-muted-foreground">
        <span className="tablet:hidden">{says(tall)}</span>
        <span className="max-tablet:hidden">{says(wide)}</span>
      </figcaption>
    </figure>
  );
}
