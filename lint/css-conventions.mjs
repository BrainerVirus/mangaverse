import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { toPosixPath } from "./ui-sdk-boundary.mjs";

const ROOT = process.cwd();
const SKIP = new Set([
  "node_modules",
  "dist",
  "build",
  "release",
  ".turbo",
  ".output",
  "test-results",
  "coverage",
  ".git",
]);

/**
 * `transition-property: all` (and the shorthand that defaults to it) animates every
 * property a frame changes, so an element driven by GSAP or an inline style chases its own
 * writes. The token rule in `ui-conventions.cjs` catches the Tailwind spellings
 * (`transition-all`, `transition`, `transition-[all]`), but oxlint does not parse CSS, so this
 * companion check covers stylesheets in the same `pnpm lint` run. That includes Tailwind's
 * `@apply`, which applies the same class without writing a declaration oxlint could see.
 */

function lineAt(content, index) {
  return content.slice(0, index).split("\n").length;
}

/**
 * Blanks comment and string contents while keeping their newlines, so a finding still reports
 * its source line. A quoted `content: "@apply transition-all "` value is text, not a rule, and
 * must not read as one.
 */
function stripCommentsAndStrings(css) {
  let out = "";
  let i = 0;
  while (i < css.length) {
    const char = css[i];
    if (char === "/" && css[i + 1] === "*") {
      const end = css.indexOf("*/", i + 2);
      const stop = end === -1 ? css.length : end + 2;
      out += css.slice(i, stop).replace(/[^\n]/g, " ");
      i = stop;
      continue;
    }
    if (char === '"' || char === "'") {
      let j = i + 1;
      while (j < css.length) {
        if (css[j] === "\\") {
          j += 2;
          continue;
        }
        if (css[j] === char) {
          j += 1;
          break;
        }
        j += 1;
      }
      out += css.slice(i, j).replace(/[^\n]/g, " ");
      i = j;
      continue;
    }
    out += char;
    i += 1;
  }
  return out;
}

/** Splits a declaration value on top-level commas, ignoring commas inside functions. */
function splitTopLevel(value) {
  const parts = [];
  let depth = 0;
  let start = 0;
  let quote = null;
  for (let i = 0; i < value.length; i += 1) {
    const char = value[i];
    if (quote !== null) {
      if (char === quote && value[i - 1] !== "\\") quote = null;
      continue;
    }
    if (char === '"' || char === "'") quote = char;
    else if (char === "(" || char === "[") depth += 1;
    else if (char === ")" || char === "]") depth = Math.max(0, depth - 1);
    else if (char === "," && depth === 0) {
      parts.push(value.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(value.slice(start));
  return parts;
}

/** Whitespace-separated words of one transition item, ignoring spaces inside functions. */
function splitWords(item) {
  const words = [];
  let depth = 0;
  let start = -1;
  for (let i = 0; i < item.length; i += 1) {
    const char = item[i];
    if (char === "(") depth += 1;
    else if (char === ")") depth = Math.max(0, depth - 1);
    const space = /\s/.test(char) && depth === 0;
    if (space) {
      if (start !== -1) {
        words.push(item.slice(start, i));
        start = -1;
      }
    } else if (start === -1) start = i;
  }
  if (start !== -1) words.push(item.slice(start));
  return words.map((word) => word.toLowerCase());
}

/** Splits an `@apply` value into class tokens on whitespace, ignoring spaces inside `[...]`. */
function splitClassTokens(value) {
  const tokens = [];
  let depth = 0;
  let start = -1;
  for (let i = 0; i < value.length; i += 1) {
    const char = value[i];
    if (char === "[") depth += 1;
    else if (char === "]") depth = Math.max(0, depth - 1);
    const space = /\s/.test(char) && depth === 0;
    if (space) {
      if (start !== -1) {
        tokens.push(value.slice(start, i));
        start = -1;
      }
    } else if (start === -1) start = i;
  }
  if (start !== -1) tokens.push(value.slice(start));
  return tokens;
}

/** The utility of an `@apply` token: variant prefixes and the important marker removed. */
function applyUtility(token) {
  let depth = 0;
  let start = 0;
  for (let i = 0; i < token.length; i += 1) {
    const char = token[i];
    if (char === "[") depth += 1;
    else if (char === "]") depth = Math.max(0, depth - 1);
    else if (char === ":" && depth === 0) start = i + 1;
  }
  return token
    .slice(start)
    .replace(/^[!-]+/, "")
    .replace(/!$/, "");
}

const TIME = /^[+-]?(?:\d+|\d*\.\d+)(?:ms|s)$/;
const EASING = /^(?:ease|ease-in|ease-out|ease-in-out|linear|step-start|step-end)$/;
const GLOBAL = /^(?:none|inherit|initial|unset|revert|revert-layer)$/;
const DECLARATION = /(?:^|[;{])\s*((?:-[a-z]+-)?transition(?:-property)?)\s*:\s*([^;{}]*)/gim;
const APPLY = /@apply\s+([^;{}]*)/gi;

/**
 * A shorthand item with no property name and a duration runs as `property: all`: the
 * browser default. Items are skipped when they are a global keyword or a function the
 * linter cannot resolve (`var(...)`, `calc(...)`), and only a bare time/easing item counts.
 */
function shorthandNamesAll(value) {
  for (const part of splitTopLevel(value)) {
    const item = part.trim();
    if (item === "" || GLOBAL.test(item.toLowerCase())) continue;
    const words = splitWords(item);
    if (words.includes("all")) return true;
    const properties = words.filter(
      (word) =>
        !TIME.test(word) && !EASING.test(word) && !word.includes("(") && word !== "!important",
    );
    if (properties.length === 0 && words.some((word) => TIME.test(word))) return true;
  }
  return false;
}

/**
 * Tailwind's arbitrary-property spelling (`[transition-property:all]`) compiles to the same
 * declaration the rule bans, with underscores standing in for spaces and the property name
 * case-insensitive like every CSS property. Returns true for `transition-property: all` and for
 * a `transition` shorthand that names `all` or omits the property (defaulting to all).
 */
function arbitraryPropertyNamesAll(utility) {
  const arbitrary = utility.match(/^\[\s*(?:-[a-z]+-)?([a-z-]+)\s*:\s*(.*)\]$/i);
  if (arbitrary === null) return false;
  const property = arbitrary[1].toLowerCase();
  const value = arbitrary[2].replace(/_/g, " ");
  if (property === "transition-property") {
    return splitTopLevel(value).some(
      (part) =>
        part
          .trim()
          .replace(/\s*!important\s*$/i, "")
          .toLowerCase() === "all",
    );
  }
  if (property === "transition") return shorthandNamesAll(value);
  return false;
}

/**
 * Tailwind's `@apply` is CSS, so the token rule never sees it. Applies the same test to the
 * class tokens: `transition-all`, the bare `transition` utility, `transition-[all]` and the
 * arbitrary-property form `[transition-property:all]` with any case or extra properties
 * (`transition-[opacity, ALL]`). Only the utility is compared, so variant prefixes such as
 * `hover:transition-all` do not hide it.
 */
function applyNamesAll(value) {
  for (const token of splitClassTokens(value)) {
    const utility = applyUtility(token);
    if (/^transition(-all)?$/i.test(utility)) return true;
    if (arbitraryPropertyNamesAll(utility)) return true;
    const arbitrary = utility.match(/^transition-\[(.*)\]$/i);
    if (
      arbitrary !== null &&
      splitTopLevel(arbitrary[1]).some((part) => part.trim().toLowerCase() === "all")
    )
      return true;
  }
  return false;
}

/** Every `transition-property: all` / `transition: all` declaration under apps/ and packages/. */
export function findTransitionAllViolations(root = ROOT) {
  const findings = [];

  const walk = (dir) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      if (SKIP.has(entry.name)) continue;
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(path);
        continue;
      }
      if (!entry.name.endsWith(".css")) continue;

      const relativePath = toPosixPath(relative(root, path));
      const content = stripCommentsAndStrings(readFileSync(path, "utf8"));
      for (const match of content.matchAll(DECLARATION)) {
        const property = match[1].toLowerCase().replace(/^-[a-z]+-/, "");
        const value = match[2];
        const location = `${relativePath}:${lineAt(content, match.index + match[0].indexOf(match[1]))}`;
        if (property === "transition-property") {
          const namesAll = splitTopLevel(value).some(
            (part) =>
              part
                .trim()
                .replace(/\s*!important\s*$/i, "")
                .toLowerCase() === "all",
          );
          if (namesAll) {
            findings.push({
              location,
              message:
                "transition-property: all transitions every property. Name the properties that change.",
            });
          }
          continue;
        }
        if (shorthandNamesAll(value)) {
          findings.push({
            location,
            message:
              "this transition animates every property (explicit `all`, or no property name so the browser defaults to all). Name the properties that change.",
          });
        }
      }
      for (const match of content.matchAll(APPLY)) {
        if (!applyNamesAll(match[1])) continue;
        findings.push({
          location: `${relativePath}:${lineAt(content, match.index)}`,
          message:
            "this @apply includes transition-all (or its shorthand), which transitions every property. Name the properties that change.",
        });
      }
    }
  };

  walk(join(root, "apps"));
  walk(join(root, "packages"));
  return findings;
}

/**
 * The only stylesheet rules that may fade with a mask, each because it is art or a clamped text,
 * not the edge of a scroller. A scroller uses `scroll-fade-overlay-y`: a mask dissolves its content
 * into the surface behind it, which reads as a white smear on a light popup (DESIGN.md "Scroll
 * fades"). Adding a name here needs the same reason.
 */
const FADE_MASK_RULES = [
  /^@utility genre-tile$/, // the screentone of a tile
  /^@utility peek-art$/, // the cover above a peek sheet
  /^@utility expandable-box$/, // text folded behind Show more; it does not scroll
  /^\[data-slot="?status-page-texture"?\]$/, // a decorative band
  /^\[data-chapter-wheel\]$/, // a wheel picker, whose rows turn away on the dark stage
];
const MASK = /(?:^|[;{])\s*((?:-webkit-)?mask(?:-image)?)\s*:\s*([^;{}]*)/gim;

/** The prelude of the outermost rule that encloses `index`, skipping `@layer` and `@media`. */
function enclosingRule(css, index) {
  const open = [];
  let start = 0;
  for (let i = 0; i < index; i += 1) {
    if (css[i] === "{") {
      open.push(css.slice(start, i).trim().replace(/\s+/g, " "));
      start = i + 1;
    } else if (css[i] === "}") {
      open.pop();
      start = i + 1;
    } else if (css[i] === ";") start = i + 1;
  }
  return open.find((prelude) => !/^@(?:layer|media|supports|container)\b/.test(prelude)) ?? "";
}

function stylesheets(root) {
  const files = [];
  const walk = (dir) => {
    if (!existsSync(dir)) return;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (SKIP.has(entry.name)) continue;
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.name.endsWith(".css")) files.push(path);
    }
  };
  walk(join(root, "apps"));
  walk(join(root, "packages"));
  return files;
}

/** Every gradient mask outside the named art and text rules under apps/ and packages/. */
export function findFadeMaskViolations(root = ROOT) {
  const findings = [];
  for (const path of stylesheets(root)) {
    const raw = readFileSync(path, "utf8");
    const content = stripCommentsAndStrings(raw);
    for (const match of content.matchAll(MASK)) {
      if (!/gradient|var\(/i.test(match[2])) continue;
      const at = match.index + match[0].indexOf(match[1]);
      // Attribute values are blanked with the strings, so the rule's name is read from the source.
      const rule = enclosingRule(
        raw.replace(/\/\*[\s\S]*?\*\//g, (text) => text.replace(/[^\n]/g, " ")),
        at,
      );
      if (FADE_MASK_RULES.some((allowed) => allowed.test(rule))) continue;
      findings.push({
        location: `${toPosixPath(relative(root, path))}:${lineAt(content, at)}`,
        message: `"${rule}" fades with a mask, which dissolves content into its surface. Use scroll-fade-overlay-y, the shared dark edge shadow.`,
      });
    }
  }
  return findings;
}

/**
 * DESIGN.md §5 — animating layout geometry (`width`, `height`, `top`, `left`, `right`, `bottom`,
 * `margin`, `padding`, `min-*`, `max-*`) triggers layout/paint every frame and drops 120Hz mobile
 * frame rates. Only the two documented shared primitives below are permitted.
 */
const LAYOUT_TRANSITION_PROPERTIES = new Set([
  "width",
  "height",
  "min-width",
  "max-width",
  "min-height",
  "max-height",
  "top",
  "right",
  "bottom",
  "left",
  "inset",
  "inset-block",
  "inset-inline",
  "margin",
  "margin-top",
  "margin-right",
  "margin-bottom",
  "margin-left",
  "padding",
  "padding-top",
  "padding-right",
  "padding-bottom",
  "padding-left",
]);
const LAYOUT_TRANSITION_RULES = [/^@utility width-transition$/, /^@utility expandable-box$/];

/** Every CSS `transition` / `transition-property` animating layout geometry outside allowed rules. */
export function findLayoutTransitionViolations(root = ROOT) {
  const findings = [];
  for (const path of stylesheets(root)) {
    const raw = readFileSync(path, "utf8");
    const content = stripCommentsAndStrings(raw);
    const relativePath = toPosixPath(relative(root, path));
    for (const match of content.matchAll(DECLARATION)) {
      const property = match[1].toLowerCase().replace(/^-[a-z]+-/, "");
      const value = match[2];
      const at = match.index + match[0].indexOf(match[1]);
      const rule = enclosingRule(
        raw.replace(/\/\*[\s\S]*?\*\//g, (text) => text.replace(/[^\n]/g, " ")),
        at,
      );
      if (LAYOUT_TRANSITION_RULES.some((allowed) => allowed.test(rule))) continue;

      const offending = [];
      for (const part of splitTopLevel(value)) {
        const trimmed = part.trim().replace(/\s*!important\s*$/i, "");
        if (trimmed === "" || GLOBAL.test(trimmed.toLowerCase())) continue;
        if (property === "transition-property") {
          const prop = trimmed.toLowerCase();
          if (LAYOUT_TRANSITION_PROPERTIES.has(prop)) offending.push(prop);
        } else {
          for (const word of splitWords(trimmed)) {
            if (LAYOUT_TRANSITION_PROPERTIES.has(word)) offending.push(word);
          }
        }
      }
      if (offending.length > 0) {
        findings.push({
          location: `${relativePath}:${lineAt(content, at)}`,
          message: `"${rule}" transitions layout property (${offending.join(", ")}). Animate transform/opacity instead (DESIGN.md §5).`,
        });
      }
    }
  }
  return findings;
}

function main() {
  const findings = [
    ...findTransitionAllViolations(ROOT),
    ...findLayoutTransitionViolations(ROOT),
    ...findFadeMaskViolations(ROOT),
  ];
  if (findings.length === 0) {
    console.log("css conventions: ok");
    return;
  }
  for (const finding of findings) {
    console.error(`${finding.location}: ${finding.message}`);
  }
  process.exitCode = 1;
}

const invokedAsScript =
  process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (invokedAsScript) main();
