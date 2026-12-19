import { balloon, drops, lines } from './status-art-kit.js';

/**
 * Hanko-kun Seal (owner-approved alternate status style): typographic and bold. A big
 * primary seal with a tiny face carries the code (500, 404, 再起動, 期限) over halftone
 * circles and a brush stroke. The seal is the `il-fig` and also the `il-stamp`, so Stamp
 * Impact lands the whole seal; the halftone circles are `il-panel` layers.
 */
type HankoMood = 'worried' | 'dizzy';

function codeFontSize(code: string): number {
  if (code.length > 3) return 30;
  // Three glyphs of CJK are wider than three digits; keep them inside the seal's inner frame.
  return code.length === 3 && /\D/.test(code) ? 36 : 42;
}

function hanko(code: string, sub: string, mood: HankoMood): string {
  const eyes =
    mood === 'dizzy'
      ? `<g class="il-eye"><path d="M-30 -2 l10 10 M-20 -2 l-10 10" class="s-onacc" stroke-width="3.5" stroke-linecap="round"/></g><g class="il-eye"><path d="M20 -2 l10 10 M30 -2 l-10 10" class="s-onacc" stroke-width="3.5" stroke-linecap="round"/></g>`
      : `<g class="il-eye"><ellipse cx="-25" cy="4" rx="5" ry="7" class="f-onacc"/></g><g class="il-eye"><ellipse cx="25" cy="4" rx="5" ry="7" class="f-onacc"/></g>`;
  return `<g class="il-fig"><g class="il-stamp"><g transform="translate(160 118) rotate(-6)"><rect x="-74" y="-74" width="148" height="148" rx="30" class="f-acc s-edge" stroke-width="5"/><rect x="-62" y="-62" width="124" height="124" rx="22" fill="none" class="s-onacc" stroke-width="2.5" opacity=".75"/><text y="-22" text-anchor="middle" class="f-onacc sfx" font-size="${codeFontSize(code)}">${code}</text>${eyes}<path d="M-10 30 q10 -8 20 0" class="s-onacc" stroke-width="3.5" fill="none" stroke-linecap="round"/><ellipse cx="-42" cy="22" rx="8" ry="5" class="f-onacc" opacity=".3"/><ellipse cx="42" cy="22" rx="8" ry="5" class="f-onacc" opacity=".3"/><text y="58" text-anchor="middle" class="f-onacc sfx" font-size="12" opacity=".9">${sub}</text></g></g></g>`;
}

const TONE_BG = `<g class="il-panel" style="--d:0ms"><circle cx="96" cy="96" r="78" fill="TONE"/></g><g class="il-panel" style="--d:40ms"><circle cx="236" cy="150" r="64" fill="TACC"/></g>`;
const BRUSH = `<path class="il-lines s-ink" d="M30 206 C 90 192, 170 220, 292 198" stroke-width="7" stroke-linecap="round" fill="none" opacity=".85"/>`;

export type HankoScene = 'error' | 'crash' | 'notfound' | 'invite';

export const HANKO_BODIES: Readonly<Record<HankoScene, () => string>> = {
  error: () =>
    `${TONE_BG}${BRUSH}${hanko('500', 'OOPS', 'worried')}${balloon(268, 46, 58, 40, '!?', -1, 1, 22)}${drops(
      [
        [60, 40, 4],
        [280, 214, 3],
      ],
    )}`,
  crash: () =>
    `${TONE_BG}${lines(160, 118, 96, 150, 22)}${BRUSH}${hanko('再起動', 'RELOAD', 'dizzy')}${balloon(268, 46, 54, 40, '…', -1, 1, 24)}${drops(
      [
        [56, 44, 4],
        [70, 30, 3],
      ],
    )}`,
  notfound: () =>
    `${TONE_BG}${BRUSH}${hanko('404', 'NOT FOUND', 'worried')}${balloon(266, 46, 52, 42, '?', -1, 1, 28)}${drops([[60, 210, 3.5]])}`,
  invite: () =>
    `${TONE_BG}${BRUSH}${hanko('期限', 'EXPIRED', 'worried')}${balloon(266, 46, 50, 40, '!', -1, 1, 26)}${drops([[60, 40, 4]])}`,
};
