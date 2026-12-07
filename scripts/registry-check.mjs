#!/usr/bin/env node
/**
 * Validates the in-repo shadcn source registry (`registry.json`).
 *
 * The registry points at the vendored component files the app actually ships.
 * This check is the license/provenance gate: every item records its snapshot
 * commit, source, license and notice, every file stays inside the repository,
 * declared npm dependencies exist in the design-system package, and every
 * component file under `packages/design-system/src/components` is registered
 * exactly once. No third-party dependency: plain Node.
 */
import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const componentsDir = join(repoRoot, "packages/design-system/src/components");
const packageJsonPath = join(repoRoot, "packages/design-system/package.json");
const registryPath = join(repoRoot, "registry.json");
const licensesDir = join(repoRoot, "registry/licenses");

const ITEM_TYPES = new Set([
  "registry:lib",
  "registry:block",
  "registry:component",
  "registry:ui",
  "registry:hook",
  "registry:theme",
  "registry:page",
  "registry:file",
  "registry:style",
  "registry:base",
  "registry:font",
  "registry:item",
]);
const PROVENANCE = new Set(["local", "shadcn", "ui-sdk"]);
const IMPLICIT_PACKAGES = new Set(["react", "react-dom"]);
const INTERNAL_PREFIXES = ["@app/", "@design-system/"];
const NAME_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const COMMIT_PATTERN = /^[0-9a-f]{7,40}$/;

const errors = [];
const fail = (message) => errors.push(message);

const toPosix = (path) => path.split(sep).join("/");

function repoPath(displayPath, base = repoRoot) {
  if (typeof displayPath !== "string" || displayPath.length === 0) {
    fail(`expected a non-empty repository path, got ${JSON.stringify(displayPath)}`);
    return null;
  }
  if (displayPath.startsWith("/") || /^[a-zA-Z]:/.test(displayPath) || displayPath.includes("\0")) {
    fail(`path must be repository-relative: ${displayPath}`);
    return null;
  }
  const normalised = displayPath.replaceAll("\\", "/");
  const segments = normalised.split("/");
  if (segments.some((segment) => segment === "..")) {
    fail(`path must not escape the repository: ${displayPath}`);
    return null;
  }
  const absolute = resolve(base, normalised);
  const rel = toPosix(relative(repoRoot, absolute));
  if (rel.startsWith("..") || rel === "") {
    fail(`path escapes the repository: ${displayPath}`);
    return null;
  }
  if (!existsSync(absolute)) {
    fail(`missing file: ${displayPath}`);
    return null;
  }
  let real;
  try {
    real = realpathSync(absolute);
  } catch {
    fail(`cannot resolve file: ${displayPath}`);
    return null;
  }
  if (real !== repoRoot && !real.startsWith(repoRoot + sep)) {
    fail(`path resolves outside the repository: ${displayPath}`);
    return null;
  }
  return { path: toPosix(normalised), absolute };
}

function walk(directory) {
  const found = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const absolute = join(directory, entry.name);
    if (entry.isDirectory()) found.push(...walk(absolute));
    else if (entry.isFile() && /\.(?:ts|tsx)$/.test(entry.name))
      found.push(toPosix(relative(repoRoot, absolute)));
  }
  return found;
}

function packageFromSpecifier(specifier) {
  if (
    specifier.startsWith(".") ||
    INTERNAL_PREFIXES.some((prefix) => specifier.startsWith(prefix))
  ) {
    return null;
  }
  const parts = specifier.split("/");
  return specifier.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0];
}

function importsOf(absolute) {
  const source = readFileSync(absolute, "utf8");
  const specifiers = new Set();
  const patterns = [
    /\bfrom\s+['"]([^'"]+)['"]/g,
    /\bimport\s+['"]([^'"]+)['"]/g,
    /\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
    /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
  ];
  for (const pattern of patterns) {
    for (const match of source.matchAll(pattern)) specifiers.add(match[1]);
  }
  return specifiers;
}

if (!existsSync(registryPath)) {
  console.error("registry check failed:\n  registry.json is missing");
  process.exit(1);
}

let registry;
try {
  registry = JSON.parse(readFileSync(registryPath, "utf8"));
} catch (error) {
  console.error(`registry check failed:\n  registry.json is not valid JSON: ${error.message}`);
  process.exit(1);
}

if (typeof registry.name !== "string" || !NAME_PATTERN.test(registry.name)) {
  fail("registry.name must be a lowercase slug");
}
if (typeof registry.homepage !== "string" || !/^https?:\/\//.test(registry.homepage)) {
  fail("registry.homepage must be an http(s) URL");
}

const items = Array.isArray(registry.items) ? registry.items : [];
if (items.length === 0) fail("registry.items must list at least one item");

const packageJson = JSON.parse(readFileSync(packageJsonPath, "utf8"));
const packageDependencies = new Set([
  ...Object.keys(packageJson.dependencies ?? {}),
  ...Object.keys(packageJson.devDependencies ?? {}),
]);

const declaredNames = new Set(items.map((item) => item?.name));
const names = new Set();
const registered = new Map();
const licenseNotices = new Set();
let fileCount = 0;
let upstreamCount = 0;

for (const [index, item] of items.entries()) {
  const where = `items[${index}]${item && typeof item.name === "string" ? ` (${item.name})` : ""}`;

  if (!item || typeof item !== "object") {
    fail(`${where}: must be an object`);
    continue;
  }
  if (typeof item.name !== "string" || !NAME_PATTERN.test(item.name)) {
    fail(`${where}: name must be a lowercase slug`);
    continue;
  }
  if (names.has(item.name)) fail(`${where}: duplicate item name`);
  names.add(item.name);
  if (!ITEM_TYPES.has(item.type)) fail(`${where}: unknown item type ${JSON.stringify(item.type)}`);
  if (typeof item.title !== "string" || item.title.trim() === "")
    fail(`${where}: title is required`);
  if (typeof item.description !== "string" || item.description.trim() === "") {
    fail(`${where}: description is required`);
  }

  if (!Array.isArray(item.files) || item.files.length === 0) {
    fail(`${where}: files must be a non-empty array`);
  } else {
    for (const [fileIndex, file] of item.files.entries()) {
      const fileWhere = `${where}.files[${fileIndex}]`;
      if (!file || typeof file !== "object") {
        fail(`${fileWhere}: must be an object`);
        continue;
      }
      if (!ITEM_TYPES.has(file.type))
        fail(`${fileWhere}: unknown file type ${JSON.stringify(file.type)}`);
      const resolved = repoPath(file.path);
      if (!resolved) continue;
      if (!resolved.path.startsWith("packages/design-system/src/components/")) {
        fail(
          `${fileWhere}: registry payload must live under packages/design-system/src/components (${resolved.path})`,
        );
      }
      if (registered.has(resolved.path)) {
        fail(
          `${fileWhere}: ${resolved.path} is already registered by ${registered.get(resolved.path)}`,
        );
      } else {
        registered.set(resolved.path, item.name);
      }
      const isUi = resolved.path.startsWith("packages/design-system/src/components/ui/");
      const expectedType = isUi ? "registry:ui" : "registry:component";
      if (file.type !== expectedType) {
        fail(`${fileWhere}: ${resolved.path} must use ${expectedType}, got ${file.type}`);
      }
      fileCount += 1;
    }
  }

  if (!Array.isArray(item.dependencies ?? [])) {
    fail(`${where}: dependencies must be an array when present`);
  }
  const itemDependencies = new Set(item.dependencies ?? []);
  for (const dependency of itemDependencies) {
    if (typeof dependency !== "string" || dependency.trim() === "") {
      fail(`${where}: dependency names must be non-empty strings`);
      continue;
    }
    if (!packageDependencies.has(dependency)) {
      fail(
        `${where}: dependency ${dependency} is not declared in packages/design-system/package.json`,
      );
    }
  }

  if (!Array.isArray(item.registryDependencies ?? [])) {
    fail(`${where}: registryDependencies must be an array when present`);
  }
  for (const dependency of item.registryDependencies ?? []) {
    if (typeof dependency !== "string" || dependency.trim() === "") {
      fail(`${where}: registryDependencies entries must be non-empty strings`);
    } else if (!/^https?:\/\//.test(dependency) && !declaredNames.has(dependency)) {
      fail(`${where}: registryDependencies names unknown item ${dependency}`);
    }
  }

  const meta = item.meta;
  if (!meta || typeof meta !== "object") {
    fail(`${where}: meta is required (version, source, license, licensePath, provenance)`);
    continue;
  }
  if (typeof meta.version !== "string" || !COMMIT_PATTERN.test(meta.version)) {
    fail(`${where}: meta.version must record the source snapshot commit`);
  }
  if (typeof meta.source !== "string" || !/^https?:\/\//.test(meta.source)) {
    fail(`${where}: meta.source must be the upstream or repository source URL`);
  }
  if (typeof meta.license !== "string" || meta.license.trim() === "") {
    fail(`${where}: meta.license must record an SPDX license identifier`);
  }
  if (!PROVENANCE.has(meta.provenance)) {
    fail(`${where}: meta.provenance must be one of local, shadcn, ui-sdk`);
  }
  if (meta.provenance === "shadcn") {
    const upstream = meta.upstream;
    if (!upstream || typeof upstream !== "object") {
      fail(`${where}: shadcn items must record meta.upstream provenance`);
    } else {
      upstreamCount += 1;
      if (typeof upstream.name !== "string" || upstream.name.trim() === "") {
        fail(`${where}: meta.upstream.name is required`);
      }
      if (typeof upstream.source !== "string" || !/^https?:\/\//.test(upstream.source)) {
        fail(`${where}: meta.upstream.source must be an https URL`);
      }
      if (typeof upstream.version !== "string" || upstream.version.trim() === "") {
        fail(`${where}: meta.upstream.version is required`);
      }
      if (typeof upstream.license !== "string" || upstream.license.trim() === "") {
        fail(`${where}: meta.upstream.license is required`);
      }
      const notice = repoPath(upstream.licensePath);
      if (notice) licenseNotices.add(notice.path);
    }
  }
  const notice = repoPath(meta.licensePath);
  if (notice) licenseNotices.add(notice.path);

  // Declared dependencies must cover every third-party import in the item's files.
  for (const file of item.files ?? []) {
    const resolved = repoPath(file.path);
    if (!resolved) continue;
    for (const specifier of importsOf(resolved.absolute)) {
      const dependency = packageFromSpecifier(specifier);
      if (!dependency || IMPLICIT_PACKAGES.has(dependency)) continue;
      if (!itemDependencies.has(dependency)) {
        fail(
          `${where}: ${resolved.path} imports ${dependency}, but item.dependencies does not list it`,
        );
      }
    }
  }
}

// Coverage: every component source file is registered exactly once.
const componentFiles = walk(componentsDir);
const unregistered = componentFiles.filter((file) => !registered.has(file));
const missing = [...registered.keys()].filter((file) => !componentFiles.includes(file));
if (unregistered.length > 0) fail(`unregistered component files: ${unregistered.join(", ")}`);
if (missing.length > 0) fail(`registered files are not component sources: ${missing.join(", ")}`);

const notices = existsSync(licensesDir)
  ? readdirSync(licensesDir).filter((entry) => statSync(join(licensesDir, entry)).isFile())
  : [];
if (upstreamCount > 0 && notices.length === 0) {
  fail("vendored upstream items exist, but registry/licenses has no notice text");
}
if (licenseNotices.size === 0) fail("no license notices are referenced by the registry");

if (errors.length > 0) {
  console.error(`registry check failed (${errors.length}):`);
  for (const error of errors) console.error(`  - ${error}`);
  process.exit(1);
}

console.log(
  `registry: ${items.length} items, ${fileCount} files, ${upstreamCount} upstream, ` +
    `${registered.size} source files covered, ${notices.length} license notices verified`,
);
