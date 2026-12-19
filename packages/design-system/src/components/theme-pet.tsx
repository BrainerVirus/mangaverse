import * as React from 'react';
import { cn } from '../lib/cn.js';
import { resolveThemePet, type ThemePetId } from '@app/shared';

/**
 * Sumi & the Theme Pets (owner-approved redesign). One original inline-SVG pet per theme,
 * drawn only with theme tokens (ink, paper, primary, on-primary, edge), sharing one
 * bounding box (x -55..55, y -80..62) and one face system. Scenes put the pet on the
 * left (x 56-152 at .88 scale) and props on the right (x >= 180), balloon top-left with
 * its tail ending above the head, so no prop ever overlaps the face or eyes.
 */
export type ThemePetMood = 'worried' | 'dizzy' | 'curious' | 'content';

export type ThemePetScene =
  | 'pet'
  | 'error'
  | 'crash'
  | 'notfound'
  | 'empty'
  | 'noresults'
  | 'invite'
  | 'welcome'
  | 'ready';

export interface ThemePetProps extends Omit<React.SVGAttributes<SVGSVGElement>, 'children'> {
  /** Active theme id; picks its pet. Unknown/classic/custom themes fall back to Sumi. */
  themeId?: string;
  /** Pin one pet instead of following the theme (`appearance.pet` override). */
  pet?: ThemePetId;
  /** Expression; defaults per scene (worried for error/invite, dizzy for crash, curious for 404/no results, content otherwise). */
  mood?: ThemePetMood;
  /** Scene layout; `pet` is the calm standalone pet. */
  scene?: ThemePetScene;
  /** Standalone size in px (280, 340 or 380). */
  size?: 280 | 340 | 380;
  /** Inline description; a concise default per scene is used when omitted. */
  label?: string;
  /** Decorative (onboarding): aria-hidden with no role. */
  decorative?: boolean;
  /** Animation concept 1 (Peek & Blink); pass false for a static illustration. */
  animated?: boolean;
}

type InternalMood = 'ok' | 'worried' | 'dizzy' | 'curious';

function toInternalMood(mood: ThemePetMood | undefined, scene: ThemePetScene): InternalMood {
  if (mood !== undefined) return mood === 'content' ? 'ok' : mood;
  switch (scene) {
    case 'error':
    case 'invite':
      return 'worried';
    case 'crash':
      return 'dizzy';
    case 'notfound':
    case 'noresults':
      return 'curious';
    default:
      return 'ok';
  }
}

const DEFAULT_MOOD: Readonly<Record<ThemePetScene, ThemePetMood>> = {
  pet: 'content',
  error: 'worried',
  crash: 'dizzy',
  notfound: 'curious',
  empty: 'content',
  noresults: 'curious',
  invite: 'worried',
  welcome: 'content',
  ready: 'content',
};

const SCENE_LABELS: Readonly<Record<Exclude<ThemePetScene, 'pet'>, string>> = {
  error: "Your theme's pet, worried, beside a cracked panel",
  crash: "Your theme's pet, dizzy, beside toppled panels",
  notfound: "Your theme's pet, curious, looking at a torn 404 page",
  empty: "Your theme's pet, content, beside an empty bookshelf",
  noresults: "Your theme's pet with a magnifier beside a blank panel",
  invite: "Your theme's pet, worried, beside an envelope stamped expired",
  welcome: "Your theme's pet saying hi",
  ready: "Your theme's pet stamping a finished seal",
};

function defs(u: string): string {
  return `<defs><pattern id="tone${u}" width="6" height="6" patternUnits="userSpaceOnUse"><circle cx="3" cy="3" r="1.3" class="f-ink" opacity=".28"/></pattern><pattern id="toneA${u}" width="7" height="7" patternUnits="userSpaceOnUse"><circle cx="3.5" cy="3.5" r="1.6" class="f-acc" opacity=".55"/></pattern></defs>`;
}

/**
 * Clip a ray segment from an interior start to the scene viewBox edge. Burst lines keep the
 * book's clipped look without geometry escaping the art box into the page text around it.
 */
function clipRayEnd(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  width: number,
  height: number,
): readonly [number, number] {
  const margin = 3;
  const maxX = Math.max(margin, width - margin);
  const maxY = Math.max(margin, height - margin);
  let t = 1;
  const dx = x2 - x1;
  const dy = y2 - y1;
  if (dx > 0 && x2 > maxX) t = Math.min(t, (maxX - x1) / dx);
  if (dx < 0 && x2 < margin) t = Math.min(t, (margin - x1) / dx);
  if (dy > 0 && y2 > maxY) t = Math.min(t, (maxY - y1) / dy);
  if (dy < 0 && y2 < margin) t = Math.min(t, (margin - y1) / dy);
  const clamped = Math.max(0, Math.min(1, t));
  return [x1 + dx * clamped, y1 + dy * clamped];
}

function lines(
  cx: number,
  cy: number,
  r1: number,
  r2: number,
  n = 18,
  width = 320,
  height = 240,
): string {
  const rays = Array.from({ length: n }, (_, i) => {
    const a = (i / n) * Math.PI * 2 + 0.1;
    const rr = r1 + ((i * 37) % 11);
    const x1 = cx + Math.cos(a) * rr;
    const y1 = cy + Math.sin(a) * rr;
    const [x2, y2] = clipRayEnd(
      x1,
      y1,
      cx + Math.cos(a) * r2,
      cy + Math.sin(a) * r2,
      width,
      height,
    );
    return `<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" class="s-ink" stroke-width="${i % 3 ? 1.5 : 2.5}" stroke-linecap="round" opacity=".5"/>`;
  }).join('');
  return `<g class="il-lines">${rays}</g>`;
}

function balloon(
  x: number,
  y: number,
  w: number,
  h: number,
  text: string,
  tx = 0,
  ty = 1,
  size = 22,
): string {
  return `<g class="il-balloon"><ellipse cx="${x}" cy="${y}" rx="${w / 2}" ry="${h / 2}" class="f-paper s-ink" stroke-width="3"/><path d="M${x + tx * 6 - 8} ${y + h / 2 - 4} L${x + tx * 18} ${y + h / 2 + 16 * ty} L${x + tx * 6 + 6} ${y + h / 2 - 3}" class="f-paper s-ink" stroke-width="3" stroke-linejoin="round"/><rect x="${x + tx * 6 - 10}" y="${y + h / 2 - 7}" width="18" height="6" class="f-paper"/><text x="${x}" y="${y + size * 0.36}" text-anchor="middle" class="f-ink sfx" font-size="${size}">${text}</text></g>`;
}

function sealS(x: number, y: number, s: number, text: string, rot = -8, fs = 0.42): string {
  return `<g class="il-stamp"><g transform="translate(${x} ${y}) rotate(${rot})"><rect x="${-s / 2}" y="${-s / 2}" width="${s}" height="${s}" rx="${s * 0.2}" class="f-acc s-edge" stroke-width="3"/><rect x="${-s / 2 + 5}" y="${-s / 2 + 5}" width="${s - 10}" height="${s - 10}" rx="${s * 0.14}" fill="none" class="s-onacc" stroke-width="1.6" opacity=".8"/><text y="${s * fs * 0.36}" text-anchor="middle" class="f-onacc sfx" font-size="${s * fs}">${text}</text></g></g>`;
}

function drops(pts: readonly (readonly [number, number, number])[]): string {
  return pts
    .map(
      ([x, y, r], i) =>
        `<circle class="il-drop ${i % 2 ? 'f-acc' : 'f-ink'}" style="--i:${i}" cx="${x}" cy="${y}" r="${r}"/>`,
    )
    .join('');
}

function stars(pts: readonly (readonly [number, number, number])[]): string {
  return pts
    .map(
      ([x, y, r]) =>
        `<path class="il-drop f-acc" style="--i:${r}" d="M${x} ${y - 7} l2 5 l5 2 l-5 2 l-2 5 l-2 -5 l-5 -2 l5 -2z"/>`,
    )
    .join('');
}

function face(mood: InternalMood, scheme: 'ink' | 'paper', blush = true): string {
  const lightBody = scheme === 'paper';
  const line = lightBody ? 's-ink' : 's-paper';
  let eyes: string;
  if (mood === 'dizzy') {
    eyes = `<g class="il-eye"><path d="M-25 -6 l10 10 M-15 -6 l-10 10" class="${line}" stroke-width="3.5" stroke-linecap="round"/></g><g class="il-eye"><path d="M15 -6 l10 10 M25 -6 l-10 10" class="${line}" stroke-width="3.5" stroke-linecap="round"/></g>`;
  } else if (lightBody) {
    const dx = mood === 'curious' ? 3 : 0;
    const dy = mood === 'worried' ? 2 : 0;
    eyes = [-20, 20]
      .map(
        (x) =>
          `<g class="il-eye"><ellipse cx="${x + dx}" cy="${dy}" rx="7.5" ry="9.5" class="f-ink"/><circle cx="${x + dx - 2.5}" cy="${dy - 3.5}" r="2.6" class="f-paper"/><circle cx="${x + dx + 2.5}" cy="${dy + 3}" r="1.2" class="f-paper"/></g>`,
      )
      .join('');
  } else {
    const px = mood === 'curious' ? 4 : 1;
    const py = mood === 'worried' ? 3 : 1;
    eyes = [-20, 20]
      .map(
        (x) =>
          `<g class="il-eye"><ellipse cx="${x}" cy="0" rx="9" ry="11" class="f-paper"/><circle cx="${x + px}" cy="${py}" r="5" class="f-ink"/><circle cx="${x - 2}" cy="-4" r="2" class="f-paper"/></g>`,
      )
      .join('');
  }
  const mouth =
    mood === 'ok'
      ? `<path d="M-7 18 q3.5 5 7 0 q3.5 5 7 0" class="${line}" stroke-width="2.5" fill="none" stroke-linecap="round"/>`
      : mood === 'worried'
        ? `<path d="M-6 21 q6 -5 12 0" class="${line}" stroke-width="2.5" fill="none" stroke-linecap="round"/>`
        : `<ellipse cx="0" cy="20" rx="4" ry="5" class="${lightBody ? 'f-ink' : 'f-paper'}"/>`;
  const brows =
    mood === 'worried'
      ? `<path d="M-28 -17 l12 4 M28 -17 l-12 4" class="${line}" stroke-width="2.5" stroke-linecap="round"/>`
      : '';
  const cheeks = blush
    ? `<ellipse cx="-33" cy="14" rx="7" ry="4.5" class="f-acc" opacity=".8"/><ellipse cx="33" cy="14" rx="7" ry="4.5" class="f-acc" opacity=".8"/>`
    : '';
  return eyes + brows + cheeks + mouth;
}

const SHADOW = `<ellipse cx="0" cy="62" rx="46" ry="6" class="f-ink" opacity=".14"/>`;

const PET_BODIES: Readonly<Record<ThemePetId, (mood: InternalMood) => string>> = {
  sumi: (m) =>
    `${SHADOW}<path d="M0 -78 C-22 -45 -50 -20 -50 12 a50 50 0 0 0 100 0 C50 -20 22 -45 0 -78z" class="f-ink"/><ellipse cx="-24" cy="-22" rx="8" ry="13" class="f-paper" opacity=".22" transform="rotate(25 -24 -22)"/>${face(m, 'ink')}`,
  pon: (m) =>
    `${SHADOW}<rect x="-9" y="-54" width="18" height="18" rx="3" class="f-ink"/><ellipse cx="0" cy="-62" rx="20" ry="14" class="f-ink"/><ellipse cx="-6" cy="-66" rx="6" ry="3.5" class="f-paper" opacity=".3"/>
    <rect x="-50" y="-38" width="100" height="90" rx="22" class="f-acc s-edge" stroke-width="4"/><rect x="-42" y="-30" width="84" height="74" rx="16" fill="none" class="s-onacc" stroke-width="2" opacity=".55"/><rect x="-44" y="50" width="88" height="10" rx="4" class="f-ink"/>${face(m, 'ink', false)}<ellipse cx="-33" cy="14" rx="7" ry="4.5" class="f-paper" opacity=".45"/><ellipse cx="33" cy="14" rx="7" ry="4.5" class="f-paper" opacity=".45"/>`,
  kiri: (m) =>
    `${SHADOW}<circle cx="38" cy="-62" r="6" fill="none" class="s-edge" stroke-width="2"/><circle cx="48" cy="-76" r="3.5" fill="none" class="s-edge" stroke-width="1.8"/>
    <circle cx="0" cy="8" r="52" class="f-paper s-edge" stroke-width="3" opacity=".96"/><path d="M-50 18 a50 50 0 0 0 100 0" fill="TONE" opacity=".7"/><path d="M-34 -28 a44 44 0 0 1 30 -16" class="s-edge" stroke-width="4" fill="none" stroke-linecap="round" opacity=".55"/><path d="M22 34 c-4 -6 -12 -2 -8 4 l8 8 l8 -8 c4 -6 -4 -10 -8 -4z" class="f-acc"/>${face(m, 'paper')}`,
  onimaru: (m) =>
    `${SHADOW}<path d="M-34 -36 L-30 -78 L-14 -42z" class="f-acc s-ink" stroke-width="3.5" stroke-linejoin="round"/><path d="M34 -36 L26 -66 L22 -62 L14 -42z" class="f-acc s-ink" stroke-width="3.5" stroke-linejoin="round"/>
    <path d="M-48 -26 q-6 30 2 58 q4 26 46 28 q42 -2 46 -28 q8 -28 2 -58 q-20 -20 -48 -18 q-28 -2 -48 18z" class="f-ink"/><path d="M-44 40 q20 14 44 14" class="s-paper" stroke-width="2" fill="none" opacity=".35"/>${face(m, 'ink', false)}<path d="M-31 -20 l16 6 M31 -20 l-16 6" class="s-paper" stroke-width="5" stroke-linecap="round"/><path d="M-38 10 l4 8 M-32 10 l4 8 M32 10 l-4 8 M38 10 l-4 8" class="s-acc" stroke-width="2.5" stroke-linecap="round"/><path d="M-10 25 l3 6 l3 -6z M4 25 l3 6 l3 -6z" class="f-paper"/>`,
  momo: (m) =>
    `${SHADOW}<g transform="rotate(-12 -20 -44)"><ellipse cx="-20" cy="-54" rx="12" ry="25" class="f-paper s-edge" stroke-width="3"/><ellipse cx="-20" cy="-52" rx="6" ry="17" class="f-acc" opacity=".55"/></g><g transform="rotate(12 20 -44)"><ellipse cx="20" cy="-54" rx="12" ry="25" class="f-paper s-edge" stroke-width="3"/><ellipse cx="20" cy="-52" rx="6" ry="17" class="f-acc" opacity=".55"/></g>
    <circle cx="0" cy="14" r="46" class="f-paper s-edge" stroke-width="3.5"/><g transform="translate(30 -34)">${[0, 72, 144, 216, 288].map((a) => `<ellipse cx="0" cy="-7" rx="5" ry="7" class="f-acc s-edge" stroke-width="1.2" transform="rotate(${a})"/>`).join('')}<circle r="3.5" class="f-paper"/></g>${face(m, 'paper')}<path d="M-12 -24 l2 -5 l2 5 l5 2 l-5 2 l-2 5 l-2 -5 l-5 -2z" class="f-acc" opacity=".8"/>`,
  kon: (m) =>
    `${SHADOW}<circle cx="0" cy="8" r="58" class="f-acc" opacity=".14"/><path d="M-26 -40 L-34 -74 L-8 -46z M26 -40 L34 -74 L8 -46z" class="f-acc s-ink" stroke-width="3" stroke-linejoin="round"/><path d="M-26 -44 L-30 -62 L-16 -46z M26 -44 L30 -62 L16 -46z" class="f-ink" opacity=".45"/>
    <ellipse cx="0" cy="8" rx="50" ry="46" class="f-acc s-ink" stroke-width="3"/>${[-24, 8, 36].map((y) => `<path d="M-46 ${y} q46 ${y < 0 ? -10 : 10} 92 0" class="s-ink" stroke-width="1.8" fill="none" opacity=".3"/>`).join('')}<rect x="-24" y="-46" width="48" height="10" rx="3" class="f-ink"/><rect x="-24" y="50" width="48" height="10" rx="3" class="f-ink"/>${face(m, 'ink', false)}<ellipse cx="-33" cy="14" rx="7" ry="4.5" class="f-paper" opacity=".4"/><ellipse cx="33" cy="14" rx="7" ry="4.5" class="f-paper" opacity=".4"/>`,
  kiko: (m) =>
    `${SHADOW}<path d="M0 -48 v-20" class="s-ink" stroke-width="3"/><circle cx="0" cy="-73" r="5.5" class="f-acc s-ink" stroke-width="2"/><path d="M-58 -46 v80 M-62 -46 h8 M-62 34 h8" class="s-edge" stroke-width="1.5" opacity=".7"/>
    <rect x="-30" y="34" width="16" height="22" rx="3" class="f-ink"/><rect x="14" y="34" width="16" height="22" rx="3" class="f-ink"/><rect x="-48" y="-48" width="96" height="86" rx="14" class="f-paper s-ink" stroke-width="3.5"/><rect x="-48" y="26" width="96" height="8" class="f-acc"/><path d="M-36 34 l8 -8 M-20 34 l8 -8 M-4 34 l8 -8 M12 34 l8 -8 M28 34 l8 -8" class="s-ink" stroke-width="3"/>
    <rect x="-40" y="-24" width="80" height="46" rx="12" class="f-ink"/>${face(m, 'ink', false)}<circle cx="-32" cy="14" r="3" class="f-acc"/><circle cx="32" cy="14" r="3" class="f-acc"/>`,
};

const MAGNIFIER = `<g><path d="M38 -32 l-12 14" class="s-ink" stroke-width="8" stroke-linecap="round"/><circle cx="50" cy="-46" r="18" class="f-paper s-ink" stroke-width="5"/><circle cx="50" cy="-46" r="18" fill="TONE"/></g>`;

const PET_POSITION: readonly [number, number, number] = [104, 150, 0.88];

function petFigure(
  id: ThemePetId,
  x: number,
  y: number,
  s: number,
  mood: InternalMood,
  extra = '',
): string {
  return `<g class="il-fig"><g transform="translate(${x} ${y}) scale(${s})">${PET_BODIES[id](mood)}${extra}</g></g>`;
}

interface SceneArt {
  readonly viewBox: string;
  readonly body: string;
}

function buildScene(scene: ThemePetScene, petId: ThemePetId, mood: InternalMood): SceneArt {
  const pet = (extra = '') => petFigure(petId, ...PET_POSITION, mood, extra);
  switch (scene) {
    case 'pet':
      return {
        viewBox: '0 0 320 240',
        body: `${lines(104, 140, 76, 150, 16)}${pet()}${drops([
          [30, 206, 3.5],
          [162, 214, 3],
        ])}`,
      };
    case 'error':
      return {
        viewBox: '0 0 320 240',
        body: `${lines(104, 140, 76, 150, 16)}
    <g class="il-panel" style="--d:0ms"><rect x="182" y="42" width="118" height="150" rx="4" class="f-paper s-ink" stroke-width="4"/><rect x="190" y="50" width="102" height="50" fill="TONE"/><path d="M244 42 l-10 32 l14 12 l-16 30 l12 14 l-8 28 l6 34" class="s-ink" stroke-width="3.5" fill="none" stroke-linejoin="round"/></g>
    <g class="il-panel" style="--d:60ms"><text x="274" y="180" text-anchor="middle" class="f-ink sfx" font-size="17">PAKI!</text></g>
    ${pet()}${balloon(58, 40, 54, 38, '!?', 1, 1, 20)}${drops([
      [30, 206, 3.5],
      [162, 214, 3],
    ])}`,
      };
    case 'crash':
      return {
        viewBox: '0 0 320 240',
        body: `${lines(104, 140, 76, 150, 18)}
    <g class="il-panel" style="--d:0ms"><g transform="rotate(9 246 124)"><rect x="196" y="58" width="100" height="128" rx="4" class="f-paper s-ink" stroke-width="3.5"/><rect x="204" y="66" width="84" height="40" fill="TONE"/></g></g>
    <g class="il-panel" style="--d:40ms"><g transform="rotate(-8 236 124)"><rect x="184" y="52" width="100" height="128" rx="4" class="f-paper s-ink" stroke-width="4"/><path d="M196 150 h76 M196 162 h52" class="s-ink" stroke-width="4" stroke-linecap="round" opacity=".5"/></g></g>
    <g class="il-panel" style="--d:80ms"><text x="236" y="222" text-anchor="middle" class="f-ink sfx" font-size="18">GURU GURU</text></g>
    ${pet()}${balloon(58, 40, 54, 38, '@_@', 1, 1, 15)}${stars([
      [40, 104, 0],
      [166, 92, 1],
    ])}`,
      };
    case 'notfound':
      return {
        viewBox: '0 0 320 240',
        body: `${lines(104, 140, 76, 150, 16)}
    <g class="il-panel" style="--d:0ms"><g transform="rotate(-5 240 118)"><path d="M184 48 h112 v34 l-9 9 l9 11 l-9 12 l9 11 l-9 12 l9 11 v38 h-112z" class="f-paper s-ink" stroke-width="4" stroke-linejoin="round"/><text x="236" y="134" text-anchor="middle" class="sfx" font-size="40" fill="TONE" stroke="var(--foreground)" stroke-width="2">404</text></g></g>
    <g class="il-panel" style="--d:60ms"><path d="M300 186 l14 -8 l-2 18z" class="f-paper s-ink" stroke-width="3" stroke-linejoin="round"/></g>
    ${pet()}${balloon(58, 40, 50, 38, '?', 1, 1, 24)}${sealS(294, 32, 28, '迷', 10)}${drops([
      [30, 206, 3],
      [164, 216, 3.5],
    ])}`,
      };
    case 'empty':
      return {
        viewBox: '0 0 320 240',
        body: `${lines(104, 140, 76, 150, 14)}
    <g class="il-panel" style="--d:0ms"><rect x="182" y="46" width="118" height="146" rx="6" class="f-paper s-ink" stroke-width="4"/><path d="M182 120 h118" class="s-ink" stroke-width="4"/><rect x="190" y="54" width="102" height="58" fill="TONE" opacity=".6"/></g>
    <g class="il-panel" style="--d:30ms"><rect x="268" y="132" width="14" height="52" rx="2" class="f-acc s-ink" stroke-width="3" transform="rotate(-14 275 158)"/></g>
    ${pet()}${balloon(58, 40, 50, 38, '♪', 1, 1, 22)}${sealS(294, 32, 28, '空', 10)}<g class="il-panel" style="--d:60ms"><text x="242" y="226" text-anchor="middle" class="f-ink sfx" font-size="16">SHIIN…</text></g>${drops(
      [
        [30, 206, 3.5],
        [160, 72, 2.5],
      ],
    )}`,
      };
    case 'noresults':
      return {
        viewBox: '0 0 320 240',
        body: `${lines(104, 140, 76, 150, 16)}
    <g class="il-panel" style="--d:0ms"><rect x="186" y="44" width="114" height="148" rx="4" class="f-paper s-ink" stroke-width="3.5" stroke-dasharray="10 7"/><text x="243" y="134" text-anchor="middle" class="sfx" font-size="44" fill="TONE" stroke="var(--foreground)" stroke-width="2">?</text></g>
    ${pet(MAGNIFIER)}${balloon(58, 40, 56, 38, '…?', 1, 1, 19)}${sealS(294, 32, 28, '無', 10)}${drops(
      [
        [30, 206, 3],
        [166, 214, 3.5],
      ],
    )}`,
      };
    case 'invite':
      return {
        viewBox: '0 0 320 240',
        body: `${lines(104, 140, 76, 150, 18)}
    <g class="il-panel" style="--d:0ms"><g transform="rotate(-6 242 110)"><rect x="186" y="70" width="112" height="78" rx="6" class="f-paper s-ink" stroke-width="4"/><path d="M188 74 l54 40 54 -40" class="s-ink" stroke-width="4" fill="none" stroke-linejoin="round"/></g></g>
    ${pet()}${sealS(278, 160, 44, '期', -14, 0.5)}${balloon(58, 40, 50, 38, '!', 1, 1, 24)}<g class="il-panel" style="--d:60ms"><text x="226" y="222" text-anchor="middle" class="f-ink sfx" font-size="16">GAAN</text></g>${drops(
      [
        [30, 206, 3.5],
        [200, 44, 3],
      ],
    )}`,
      };
    case 'welcome':
      return {
        viewBox: '0 0 210 172',
        body: `${lines(88, 100, 62, 96, 12, 210, 172)}${petFigure(petId, 88, 104, 0.74, mood)}${balloon(166, 40, 56, 38, 'Hi!', -1, 1, 18)}${drops(
          [
            [24, 40, 3.5],
            [40, 22, 2.5],
          ],
        )}`,
      };
    case 'ready':
      return {
        viewBox: '0 0 210 172',
        body: `${lines(86, 100, 62, 96, 14, 210, 172)}${petFigure(petId, 84, 104, 0.74, mood)}${sealS(168, 124, 44, '済', -12, 0.5)}${balloon(164, 36, 48, 34, '♪', -1, 1, 18)}${drops(
          [
            [24, 48, 3],
            [196, 168, 3],
          ],
        )}`,
      };
    default:
      throw new Error(`Unknown theme pet scene: ${String(scene)}`);
  }
}

/**
 * The theme pet pattern: one inline SVG that picks the active theme's pet (Sumi
 * fallback), composes the requested scene, and exposes role hooks (`il-fig`, `il-eye`,
 * `il-balloon`, `il-drop`) for animation concept 1 (Peek & Blink). Motion is CSS
 * transform/opacity only, static under reduced motion; consumers pause it offscreen with
 * `data-paused="true"` (CSS `animation-play-state: paused`).
 */
const ThemePet = React.forwardRef<SVGSVGElement, ThemePetProps>(
  (
    {
      themeId,
      pet,
      mood,
      scene = 'pet',
      size = 340,
      label,
      decorative = false,
      animated = true,
      className,
      ...props
    },
    forwardedRef,
  ) => {
    const rawId = React.useId();
    const uid = rawId.replace(/[^a-zA-Z0-9_-]/g, '');
    const petId = resolveThemePet(themeId, pet);
    const internalMood = toInternalMood(mood, scene);
    const art = buildScene(scene, petId, internalMood);
    const content = `${defs(uid)}${art.body
      .replaceAll('TONE', `url(#tone${uid})`)
      .replaceAll('TACC', `url(#toneA${uid})`)}`;
    const sceneLabel =
      label ??
      (scene === 'pet' ? `Your theme's pet, ${mood ?? DEFAULT_MOOD.pet}` : SCENE_LABELS[scene]);

    // Offscreen pause: an IntersectionObserver is a browser external system, attached and
    // released by the ref itself so no effect is needed. It only flips `data-paused`.
    const setRef = React.useCallback(
      (node: SVGSVGElement | null) => {
        if (typeof forwardedRef === 'function') forwardedRef(node);
        else if (forwardedRef !== null) forwardedRef.current = node;
        if (node === null || typeof IntersectionObserver === 'undefined') return undefined;
        const observer = new IntersectionObserver((entries) => {
          const latest = entries.at(-1);
          if (latest !== undefined) node.dataset.paused = latest.isIntersecting ? 'false' : 'true';
        });
        observer.observe(node);
        return () => observer.disconnect();
      },
      [forwardedRef],
    );

    return (
      <svg
        ref={setRef}
        data-slot="theme-pet"
        data-pet={petId}
        data-scene={scene}
        data-mood={mood ?? DEFAULT_MOOD[scene]}
        data-size={size}
        data-motion={animated ? 'play' : 'still'}
        viewBox={art.viewBox}
        {...(decorative ? { 'aria-hidden': true } : { role: 'img', 'aria-label': sceneLabel })}
        className={cn('block h-auto max-w-full', className)}
        dangerouslySetInnerHTML={{ __html: content }}
        {...props}
      />
    );
  },
);
ThemePet.displayName = 'ThemePet';

export { ThemePet };
