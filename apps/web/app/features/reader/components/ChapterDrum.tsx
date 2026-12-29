import { useLingui } from '@lingui/react/macro';
import { useCallback, useId, useLayoutEffect, useRef, type ReactNode } from 'react';
import { cn } from '@app/design-system';
import { createDrum, getReducedMotionPreference, type Drum } from '@app/design-system/motion';
import { direction } from '@/i18n/locale.js';

export interface DrumLanguage {
  readonly tag: string;
  readonly name: string;
}

const RAIL_NAME_CLASS =
  'inline-flex min-h-11 min-w-11 items-center justify-center px-3 type-label whitespace-nowrap';

type DrumKey = Pick<KeyboardEvent, 'key' | 'preventDefault' | 'stopPropagation'>;

/** Scrolls the tab row, and nothing around it, until the chosen language is whole. */
function bringIntoView(tab: HTMLElement | null) {
  const row = tab?.closest('[data-rail-scroll]');
  if (!tab || !row) return;
  const box = row.getBoundingClientRect();
  const chosen = tab.getBoundingClientRect();
  const past =
    chosen.left < box.left ? chosen.left - box.left : Math.max(0, chosen.right - box.right);
  if (past !== 0) row.scrollBy({ left: past });
}

/** The face a key turns to; `undefined` leaves the key to whoever has the focus. */
function keyTarget(
  key: string,
  { index, count, rtl, onTabs }: { index: number; count: number; rtl: boolean; onTabs: boolean },
): number | undefined {
  const step = rtl ? -1 : 1;
  const clamp = (next: number) => Math.max(0, Math.min(count - 1, next));
  if (key === 'ArrowRight') return clamp(index + step);
  if (key === 'ArrowLeft') return clamp(index - step);
  // On the wheel, Home and End mean the first and last chapter.
  if (onTabs && key === 'Home') return 0;
  if (onTabs && key === 'End') return count - 1;
  return undefined;
}

/**
 * The chapter wheels of a title's languages as the sides of one solid (DESIGN.md §7.6): a segmented
 * rail of language tabs above it, and a sideways swipe or Left and Right turn it. The rail's pill
 * follows the same progress as the turn. With one language it is only the wheel.
 */
export function ChapterDrum({
  languages,
  index,
  onSelect,
  renderFace,
}: {
  readonly languages: readonly DrumLanguage[];
  readonly index: number;
  readonly onSelect: (index: number) => void;
  readonly renderFace: (tag: string, front: boolean) => ReactNode;
}) {
  const { t, i18n } = useLingui();
  const id = useId();
  const rtl = direction(i18n.locale) === 'rtl';
  const count = languages.length;
  const turns = count > 1;
  const drum = useRef<Drum | null>(null);
  const rail = useRef<HTMLDivElement>(null);
  /** Where a key press sends the focus once the face it chose is in front. */
  const focusNext = useRef<'tab' | 'face' | null>(null);
  const latest = useRef({ count, rtl, onSelect, onFaceKey: (_event: DrumKey) => {} });

  const attach = useCallback((node: HTMLDivElement | null) => {
    if (node === null) return undefined;
    const created = createDrum(node, {
      reducedMotion: getReducedMotionPreference,
      rtl: () => latest.current.rtl,
      count: () => latest.current.count,
      onTurn: (next) => latest.current.onSelect(next),
      rail: () => rail.current,
    });
    drum.current = created;
    // Left and Right from a wheel reach the drum, which is no control of its own.
    const onKeyDown = (event: KeyboardEvent) => latest.current.onFaceKey(event);
    node.addEventListener('keydown', onKeyDown);
    return () => {
      node.removeEventListener('keydown', onKeyDown);
      drum.current = null;
      created.kill();
    };
  }, []);

  const tabId = (at: number) => `${id}-tab-${at}`;
  const faceId = (at: number) => `${id}-face-${at}`;

  const handleKey = (event: DrumKey, onTabs: boolean) => {
    const next = keyTarget(event.key, { index, count, rtl, onTabs });
    if (next === undefined || !turns) return;
    event.preventDefault();
    event.stopPropagation();
    if (next === index) return;
    // The new face takes no focus until it is the front one: the render below moves it.
    focusNext.current = onTabs ? 'tab' : 'face';
    onSelect(next);
  };

  const moveFocus = () => {
    const to = focusNext.current;
    if (to === null) return;
    focusNext.current = null;
    const face = document.getElementById(faceId(index));
    const target =
      to === 'tab'
        ? document.getElementById(tabId(index))
        : (face?.querySelector<HTMLElement>('[role="listbox"], button') ?? face);
    target?.focus({ preventScroll: true });
  };

  // After every render: the listeners outlive renders and read what the last one said, and the
  // drum (a new one for a new set of languages) is told which face is in front.
  useLayoutEffect(() => {
    latest.current = { count, rtl, onSelect, onFaceKey: (event) => handleKey(event, false) };
    drum.current?.show(index);
    moveFocus();
  });

  return (
    <div className="flex min-w-0 flex-col gap-3">
      {turns ? (
        <div
          data-rail-scroll=""
          className="-m-0.5 min-w-0 overflow-x-auto overscroll-x-contain p-0.5 scrollbar-none"
        >
          <div className="w-max min-w-full rounded-control bg-stage-tile p-0.5">
            <div
              ref={rail}
              role="tablist"
              aria-label={t({ id: 'chapters.language.title', message: 'Chapter language' })}
              tabIndex={-1}
              className="relative grid auto-cols-fr grid-flow-col"
              onKeyDown={(event) => handleKey(event, true)}
            >
              {languages.map((language, at) => (
                <button
                  key={language.tag}
                  ref={at === index ? bringIntoView : undefined}
                  type="button"
                  role="tab"
                  id={tabId(at)}
                  aria-selected={at === index}
                  aria-controls={at === index ? faceId(at) : undefined}
                  tabIndex={at === index ? 0 : -1}
                  onClick={() => onSelect(at)}
                  className={cn(
                    RAIL_NAME_CLASS,
                    'rounded-badge text-stage-foreground outline-none focus-visible:ring-2 focus-visible:ring-stage-foreground',
                  )}
                >
                  {language.name}
                </button>
              ))}
              {/* The pill over the names, with its own copy of them in the pill's ink. */}
              <span
                aria-hidden="true"
                data-drum-pill=""
                className="pointer-events-none absolute inset-y-0 start-0 z-10 overflow-hidden rounded-badge bg-stage-selected"
              >
                <span
                  data-drum-pill-ink=""
                  className="absolute inset-y-0 start-0 grid auto-cols-fr grid-flow-col"
                >
                  {languages.map((language) => (
                    <span
                      key={language.tag}
                      className={cn(RAIL_NAME_CLASS, 'text-stage-selected-foreground')}
                    >
                      {language.name}
                    </span>
                  ))}
                </span>
              </span>
            </div>
          </div>
        </div>
      ) : null}
      {/* A new set of languages is a new drum: it opens on its face without turning. */}
      <div
        key={languages.map((language) => language.tag).join()}
        ref={attach}
        data-chapter-drum=""
        // The box reaches the sheet's edges, so the solid is not cut while it turns.
        className="group/drum relative -mx-5 -my-0.5 grid touch-pan-y overflow-clip px-5 py-0.5"
      >
        {languages.map((language, at) =>
          Math.abs(at - index) > 1 ? null : (
            <div
              key={language.tag}
              id={faceId(at)}
              role={turns ? 'tabpanel' : undefined}
              aria-labelledby={turns ? tabId(at) : undefined}
              tabIndex={turns ? -1 : undefined}
              inert={at !== index}
              data-drum-face={at}
              data-language={language.tag}
              className={cn(
                // While the drum turns, its solid copy stands in for the live face.
                'col-start-1 row-start-1 min-w-0 rounded-control outline-none group-data-drum-turning/drum:opacity-0 focus-visible:ring-2 focus-visible:ring-stage-foreground focus-visible:ring-inset',
                at !== index && 'invisible',
              )}
            >
              {renderFace(language.tag, at === index)}
            </div>
          ),
        )}
      </div>
    </div>
  );
}
