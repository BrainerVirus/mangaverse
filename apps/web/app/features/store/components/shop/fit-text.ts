/**
 * Fits text on a painted sign. SVG text neither wraps nor shrinks, and measuring it would need a
 * second paint, so widths are estimated on the wide side.
 */
const LINE_HEIGHT = 1.15;
const WIDE =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\u3000-\u30ff\uff00-\uffef]/u;
/** Han and Hiragana wrap anywhere; Katakana runs and words in other scripts stay whole. */
const WORDS =
  /\s*(?:[\p{Script=Han}\p{Script=Hiragana}]|[\p{Script=Katakana}ー]+|[^\s\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー]+)/gu;
const ELLIPSIS = '…';

interface TextBox {
  readonly width: number;
  readonly height: number;
  readonly maxSize: number;
  readonly minSize: number;
  /** Width of the face against Inter bold; the widest display face needs about 1.3. */
  readonly face?: number;
}

interface FittedText {
  readonly size: number;
  readonly lineHeight: number;
  readonly lines: readonly string[];
}

function charWidth(char: string): number {
  if (/\p{M}/u.test(char)) return 0;
  if (WIDE.test(char) || /\p{Extended_Pictographic}/u.test(char)) return 1.05;
  if (/[MW@%…—]/u.test(char)) return 0.95;
  if (/\p{Lu}/u.test(char)) return 0.74;
  if (/[\s.,:;'’!|iIjl·]/u.test(char)) return 0.33;
  return /[mw]/u.test(char) ? 0.92 : 0.62;
}

function textWidth(text: string): number {
  let width = 0;
  for (const char of text) width += charWidth(char);
  return width;
}

/** `null` when one word alone is wider than the line. */
function wrap(words: readonly string[], width: number): string[] | null {
  const lines: string[] = [];
  let line = '';
  for (const word of words) {
    if (textWidth(word.trim()) > width) return null;
    if (textWidth((line + word).trim()) > width) {
      lines.push(line.trim());
      line = '';
    }
    line += word;
  }
  return [...lines, line.trim()];
}

function clip(text: string, width: number): string {
  let kept = '';
  for (const char of text) {
    if (textWidth(kept + char + ELLIPSIS) > width) break;
    kept += char;
  }
  return kept.trimEnd() + ELLIPSIS;
}

/** Fills the lines at the smallest size and cuts the rest, breaking a word that is too long. */
function truncate(words: readonly string[], width: number, maxLines: number): string[] {
  const lines: string[] = [];
  let rest = words.join('').trim();
  while (lines.length < maxLines - 1 && textWidth(rest) > width) {
    let line = '';
    for (const word of rest.match(WORDS) ?? []) {
      if (textWidth(line + word) > width) break;
      line += word;
    }
    if (line === '') line = clip(rest, width + textWidth(ELLIPSIS)).slice(0, -ELLIPSIS.length);
    lines.push(line.trim());
    rest = rest.slice(line.length).trim();
  }
  return [...lines, textWidth(rest) > width ? clip(rest, width) : rest];
}

/** The largest size at which the whole text fits, over as many lines as the box holds. */
export function fitText(text: string, box: TextBox): FittedText {
  const words = text.replaceAll(/\s+/gu, ' ').trim().match(WORDS) ?? [];
  const face = box.face ?? 1;
  const linesAt = (size: number) => Math.max(1, Math.floor(box.height / (size * LINE_HEIGHT)));
  for (let size = box.maxSize; size >= box.minSize; size -= 1) {
    const lines = wrap(words, box.width / (size * face));
    if (lines !== null && lines.length <= linesAt(size)) {
      return { size, lineHeight: size * LINE_HEIGHT, lines };
    }
  }
  const size = box.minSize;
  return {
    size,
    lineHeight: size * LINE_HEIGHT,
    lines: truncate(words, box.width / (size * face), linesAt(size)),
  };
}
