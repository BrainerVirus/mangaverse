import { readdirSync, readFileSync } from "node:fs";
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

function main() {
  const findings = findTransitionAllViolations(ROOT);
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
