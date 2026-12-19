import { balloon, drops, lines, sealS } from './status-art-kit.js';

/**
 * Broken Koma (owner-approved alternate status style): panel grammar instead of a character.
 * Each error page is a small manga page where something broke in the layout (a cracked
 * panel, a missing 404 panel, knocked-loose panels), with a close-up "eyes" panel for
 * emotion. Dashed outlines mean "missing"; screentone fills mean emphasis. The whole page
 * is one `il-fig`, each panel an `il-panel`, so the three animation concepts drive it.
 */
function eyesPanel(x: number, y: number, w: number, h: number, look = 0): string {
  const eye = (left: number, centre: number, glint: number) =>
    `<g class="il-eye"><path d="M${x + w * left} ${y + h * 0.58} q${w * 0.16} -${h * 0.3} ${w * 0.32} 0 q-${w * 0.16} ${h * 0.22} -${w * 0.32} 0z" class="f-paper s-ink" stroke-width="3"/><circle cx="${x + w * (centre + look)}" cy="${y + h * 0.58}" r="${h * 0.1}" class="f-ink"/><circle cx="${x + w * (glint + look)}" cy="${y + h * 0.54}" r="${h * 0.03}" class="f-paper"/></g>`;
  return `<g class="il-panel" style="--d:30ms"><rect x="${x}" y="${y}" width="${w}" height="${h}" class="f-paper s-ink" stroke-width="3.5"/><rect x="${x}" y="${y}" width="${w}" height="${h * 0.42}" fill="TONE"/>
  ${eye(0.12, 0.28, 0.26)}${eye(0.56, 0.72, 0.7)}
  <path d="M${x + w * 0.14} ${y + h * 0.32} l${w * 0.26} ${h * 0.08} M${x + w * 0.86} ${y + h * 0.32} l-${w * 0.26} ${h * 0.08}" class="s-ink" stroke-width="3" stroke-linecap="round"/></g>`;
}

/** The page sheet: a ghost sheet behind, then the page itself (one figure for motion). */
function page(inner: string): string {
  return `<g class="il-fig"><rect x="18" y="16" width="284" height="208" rx="4" class="f-paper s-ink" stroke-width="2" opacity=".6" transform="rotate(-3 160 120)"/><rect x="22" y="12" width="276" height="216" rx="3" class="f-paper s-ink" stroke-width="4"/>${inner}</g>`;
}

export type KomaScene = 'error' | 'crash' | 'notfound' | 'invite';

export const KOMA_BODIES: Readonly<Record<KomaScene, () => string>> = {
  error: () =>
    page(`<g class="il-panel" style="--d:0ms"><rect x="34" y="24" width="140" height="88" class="f-paper s-ink" stroke-width="3.5"/>${lines(104, 68, 20, 70, 16)}<text x="104" y="80" text-anchor="middle" class="f-ink sfx" font-size="30">BAKI!</text></g>
    ${eyesPanel(184, 24, 102, 88, 0.02)}
    <g class="il-panel" style="--d:60ms"><path d="M34 122 h252 v94 H34z" class="f-paper s-ink" stroke-width="3.5"/><path d="M150 122 l-12 26 18 14 -16 22 10 32" class="s-acc" stroke-width="5" fill="none" stroke-linejoin="round"/><path d="M44 196 l92 -60" class="s-ink" stroke-width="2" opacity=".4"/><rect x="170" y="132" width="106" height="74" fill="TONE"/></g>
    ${balloon(226, 168, 96, 50, '!?', -1, -1, 24)}${drops([
      [262, 44, 3.5],
      [274, 56, 2.5],
    ])}${sealS(46, 206, 26, '再', -8)}`),
  crash: () =>
    `<g class="il-fig">${lines(160, 120, 90, 160, 28)}
    <g class="il-panel" style="--d:0ms"><rect x="28" y="30" width="120" height="84" class="f-paper s-ink" stroke-width="4" transform="rotate(-10 88 72)"/><text x="88" y="84" text-anchor="middle" class="f-ink sfx" font-size="26" transform="rotate(-10 88 72)">DOKAN</text></g>
    <g class="il-panel" style="--d:30ms"><rect x="168" y="22" width="124" height="96" class="f-paper s-ink" stroke-width="4" transform="rotate(9 230 70)"/><rect x="176" y="30" width="108" height="40" fill="TONE" transform="rotate(9 230 70)"/></g>
    <g class="il-panel" style="--d:60ms"><g transform="rotate(-4 160 176)">${eyesPanel(70, 132, 180, 84, 0)}</g></g>
    ${balloon(262, 176, 70, 44, '…', -1, -1, 26)}${drops([
      [40, 160, 4],
      [54, 182, 3],
    ])}${sealS(42, 214, 28, '再', -12)}</g>`,
  notfound: () =>
    page(`<g class="il-panel" style="--d:0ms"><rect x="34" y="24" width="110" height="192" class="f-paper s-ink" stroke-width="3.5"/><rect x="44" y="34" width="90" height="80" fill="TONE"/><path d="M50 140 h70 M50 154 h52" class="s-ink" stroke-width="3" opacity=".4"/></g>
    <g class="il-panel" style="--d:30ms"><rect x="154" y="24" width="132" height="110" class="s-ink" fill="none" stroke-width="3.5" stroke-dasharray="11 8"/><text x="220" y="96" text-anchor="middle" class="sfx" font-size="46" fill="TONE" stroke="var(--foreground)" stroke-width="2.5">404</text></g>
    ${eyesPanel(154, 144, 132, 72, 0.08)}${balloon(96, 112, 70, 46, '?', 1, 1, 28)}${drops([[278, 30, 3]])}${sealS(268, 36, 24, '迷', 10)}`),
  invite: () =>
    page(`<g class="il-panel" style="--d:0ms"><rect x="34" y="24" width="252" height="112" class="f-paper s-ink" stroke-width="3.5"/><g transform="rotate(-6 150 80)"><rect x="96" y="44" width="110" height="72" rx="5" class="f-paper s-ink" stroke-width="4"/><path d="M98 48 l53 36 53 -36" class="s-ink" stroke-width="4" fill="none"/></g>${lines(160, 80, 60, 120, 14)}</g>
    ${eyesPanel(34, 146, 140, 70, 0)}<g class="il-panel" style="--d:60ms"><rect x="184" y="146" width="102" height="70" fill="TONE" class="s-ink" stroke-width="3.5"/><rect x="184" y="146" width="102" height="70" fill="none" class="s-ink" stroke-width="3.5"/></g>
    ${sealS(232, 92, 50, '期', -14, 0.5)}${balloon(234, 182, 50, 36, '!', 0, -1, 22)}${drops([[60, 40, 3]])}`),
};
