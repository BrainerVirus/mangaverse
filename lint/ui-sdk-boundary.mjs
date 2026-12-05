import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = process.cwd();
const ALLOWED_JS_PREFIX = `packages/design-system/src/behaviors${sep}`;
const ALLOWED_CSS = `packages/design-system/src/styles/globals.css`;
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
const IMPORT_UI_SDK = /(?:from\s*|import\s*\(|require\s*\(|import\s+)['"]@ui-sdk\//;
const CSS_LAYER_IMPORT = /@import\s+["']@ui-sdk\/core\/layer\.css["']/;

/**
 * UI SDK is a behavior engine, not a second design system. Only the adapter
 * folder may import its JavaScript/TypeScript entries; the global stylesheet
 * imports its cascade layer once. Everything else fails the check.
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

      const relativePath = relative(root, path);
      const lines = readFileSync(path, "utf8").split("\n");
      for (const [index, line] of lines.entries()) {
        if (!line.includes("@ui-sdk/")) continue;
        const location = `${relativePath}:${index + 1}`;
        if (extension === ".css") {
          if (relativePath === ALLOWED_CSS && CSS_LAYER_IMPORT.test(line)) continue;
          findings.push({
            location,
            message:
              "UI SDK CSS is imported only by the global stylesheet as @ui-sdk/core/layer.css.",
          });
          continue;
        }
        if (!relativePath.startsWith(ALLOWED_JS_PREFIX) && IMPORT_UI_SDK.test(line)) {
          findings.push({
            location,
            message: `UI SDK imports are allowed only under ${ALLOWED_JS_PREFIX.replaceAll(sep, "/")}.`,
          });
        }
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
