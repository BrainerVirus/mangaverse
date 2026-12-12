import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = process.cwd();
const ALLOWED_JS_PREFIXES = [
  "packages/design-system/src/behaviors/",
  "packages/design-system/src/components/",
];
const ALLOWED_CSS = "packages/design-system/src/styles/globals.css";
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
const SOURCE_EXTENSIONS = new Set([
  ".ts",
  ".tsx",
  ".mts",
  ".cts",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".css",
]);
const UI_SDK_IMPORT =
  /(?:from\s*|import\s*\(|require\s*\(|import\s+|export\s+)[\s\S]{0,300}?['"]@ui-sdk\/[^'"]+['"]/g;
const UI_SDK_REFERENCE = "@ui-sdk/";
const ALLOWED_CSS_IMPORT = /@import\s+["']@ui-sdk\/core\/layer\.css["'];?/g;

/** Git paths are POSIX; Windows `path.relative` returns backslashes. */
export function toPosixPath(path) {
  return path.replaceAll("\\", "/").replaceAll(sep, "/");
}

function lineAt(content, index) {
  return content.slice(0, index).split("\n").length;
}

/**
 * UI SDK is a behavior engine, not a second design system. Only the design
 * system's own component/behavior files may import its JavaScript/TypeScript
 * entries (the package is the boundary; features never import it directly);
 * the global stylesheet imports its cascade layer once. Everything else
 * fails the check.
 */
export function findUiSdkViolations(root = ROOT) {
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
      const extension = entry.name.slice(entry.name.lastIndexOf("."));
      if (!SOURCE_EXTENSIONS.has(extension)) continue;

      const relativePath = toPosixPath(relative(root, path));
      const content = readFileSync(path, "utf8");

      if (extension === ".css") {
        if (relativePath === ALLOWED_CSS) {
          // Keep newlines so a later finding reports the original line.
          const remaining = content.replaceAll(ALLOWED_CSS_IMPORT, (match) =>
            match.replace(/[^\n]/g, " "),
          );
          const index = remaining.indexOf(UI_SDK_REFERENCE);
          if (index !== -1) {
            findings.push({
              location: `${relativePath}:${lineAt(remaining, index)}`,
              message: "The global stylesheet may import only @ui-sdk/core/layer.css from UI SDK.",
            });
          }
          continue;
        }
        const index = content.indexOf(UI_SDK_REFERENCE);
        if (index !== -1) {
          findings.push({
            location: `${relativePath}:${lineAt(content, index)}`,
            message:
              "UI SDK CSS is imported only by the global stylesheet as @ui-sdk/core/layer.css.",
          });
        }
        continue;
      }

      if (ALLOWED_JS_PREFIXES.some((prefix) => relativePath.startsWith(prefix))) continue;
      for (const match of content.matchAll(UI_SDK_IMPORT)) {
        findings.push({
          location: `${relativePath}:${lineAt(content, match.index ?? 0)}`,
          message: `UI SDK imports are allowed only under ${ALLOWED_JS_PREFIXES.join(" or ")}.`,
        });
      }
    }
  };

  walk(join(root, "apps"));
  walk(join(root, "packages"));
  return findings;
}

function main() {
  const findings = findUiSdkViolations(ROOT);
  if (findings.length === 0) {
    console.log("ui-sdk boundary: ok");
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
