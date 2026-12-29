#!/usr/bin/env node
/**
 * Resolve the baked web app version for `.github/workflows/web-release.yml`.
 *
 * - Tag push (`vX.Y.Z[-suffix]`, never `*-nightly.*`): requires an exact match with
 *   `apps/desktop/package.json` and preserves the exact semver string.
 * - `workflow_dispatch` with a release tag (`vX.Y.Z[-suffix]`): requires an exact match
 *   with `apps/desktop/package.json` (so re-deploying a release tag keeps its exact version)
 *   and refuses nightly or mismatched tags.
 * - `workflow_dispatch` on a branch or commit SHA (e.g. `main`): advances to the next patch
 *   version (`X.Y.(Z+1)-web.YYYYMMDD.<runNumber>`), matching `nightly.yml`'s next-patch
 *   progression while remaining on the `stable` channel (`releaseChannelOf` -> `'stable'`).
 *
 * Usage:
 *   node scripts/web-release-version.mjs \
 *     --event <push|workflow_dispatch> \
 *     --ref-type <tag|branch> \
 *     --ref-name <name> \
 *     --input-ref <ref> \
 *     --run-number <positive-int> \
 *     [--date YYYYMMDD] \
 *     [--package-json apps/desktop/package.json]
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const SEMVER_RE = /^(\d+)\.(\d+)\.(\d+)(?:-[0-9A-Za-z.-]+)?$/;
const RELEASE_TAG_RE = /^v\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const POSITIVE_INT_RE = /^[1-9]\d*$/;
const DATE_RE = /^(\d{4})(\d{2})(\d{2})$/;

function isNightlyTag(tag) {
  return tag.includes("-nightly.");
}

function parseBaseVersion(baseVersion) {
  if (typeof baseVersion !== "string") {
    throw new Error(`Invalid baseVersion: expected a semver string, got ${typeof baseVersion}.`);
  }
  const trimmed = baseVersion.trim();
  const match = SEMVER_RE.exec(trimmed);
  if (match === null) {
    throw new Error(
      `Invalid baseVersion "${baseVersion}": expected MAJOR.MINOR.PATCH[-prerelease].`,
    );
  }
  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]);
  if (
    !Number.isSafeInteger(major) ||
    !Number.isSafeInteger(minor) ||
    !Number.isSafeInteger(patch)
  ) {
    throw new Error(`Invalid baseVersion "${baseVersion}": version segments must be safe integers.`);
  }
  return { raw: trimmed, major, minor, patch };
}

function parseRunNumber(runNumber) {
  if (typeof runNumber === "number") {
    if (!Number.isSafeInteger(runNumber) || runNumber < 1) {
      throw new Error(`runNumber must be a positive integer, got ${runNumber}.`);
    }
    return runNumber;
  }
  if (typeof runNumber === "string" && POSITIVE_INT_RE.test(runNumber.trim())) {
    const parsed = Number(runNumber.trim());
    if (Number.isSafeInteger(parsed) && parsed >= 1) return parsed;
  }
  throw new Error(`runNumber must be a positive integer, got ${JSON.stringify(runNumber)}.`);
}

function parseUtcDate(date) {
  if (typeof date !== "string") {
    throw new Error(`date must be an 8-digit UTC YYYYMMDD string, got ${JSON.stringify(date)}.`);
  }
  const trimmed = date.trim();
  const match = DATE_RE.exec(trimmed);
  if (match === null) {
    throw new Error(`date must be an 8-digit UTC YYYYMMDD string, got ${JSON.stringify(date)}.`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const check = new Date(Date.UTC(year, month - 1, day));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    throw new Error(`date "${date}" is not a valid calendar date.`);
  }
  return trimmed;
}

/** Formats a Date as 8-digit UTC `YYYYMMDD`. */
export function formatUtcDate(now = new Date()) {
  const year = String(now.getUTCFullYear()).padStart(4, "0");
  const month = String(now.getUTCMonth() + 1).padStart(2, "0");
  const day = String(now.getUTCDate()).padStart(2, "0");
  return `${year}${month}${day}`;
}

/** Resolves the production web app version for a `web-release.yml` invocation. */
export function resolveWebReleaseVersion({
  baseVersion,
  event,
  refType,
  refName,
  inputRef,
  runNumber,
  date,
}) {
  const base = parseBaseVersion(baseVersion);

  if (event === "push") {
    if (refType !== "tag") {
      throw new Error(`A tag push must be a tag, not ${refType ?? "unknown"} ${refName ?? ""}.`);
    }
    if (typeof refName !== "string" || !RELEASE_TAG_RE.test(refName)) {
      throw new Error(`Tag ${refName ?? ""} is not vMAJOR.MINOR.PATCH[-suffix].`);
    }
    if (isNightlyTag(refName)) {
      throw new Error(`Nightly tag ${refName} is deployed by nightly.yml, never by web-release.yml.`);
    }
    if (refName !== `v${base.raw}`) {
      throw new Error(
        `Tag ${refName} does not match apps/desktop/package.json version v${base.raw}.`,
      );
    }
    return base.raw;
  }

  if (event === "workflow_dispatch") {
    const trimmedRef = typeof inputRef === "string" ? inputRef.trim() : "";
    if (trimmedRef === "") {
      throw new Error("workflow_dispatch needs a non-empty ref input (default main).");
    }

    const explicitTagRef = trimmedRef.startsWith("refs/tags/");
    const candidateTag = explicitTagRef ? trimmedRef.slice("refs/tags/".length) : trimmedRef;
    if (explicitTagRef || RELEASE_TAG_RE.test(candidateTag)) {
      if (!RELEASE_TAG_RE.test(candidateTag)) {
        throw new Error(`Tag ${trimmedRef} is not vMAJOR.MINOR.PATCH[-suffix].`);
      }
      if (isNightlyTag(candidateTag)) {
        throw new Error(
          `Nightly tag ${trimmedRef} is deployed by nightly.yml, never by web-release.yml.`,
        );
      }
      if (candidateTag !== `v${base.raw}`) {
        throw new Error(
          `Tag ${trimmedRef} does not match apps/desktop/package.json version v${base.raw}.`,
        );
      }
      return base.raw;
    }

    const validRun = parseRunNumber(runNumber);
    const validDate = parseUtcDate(date);
    const nextPatch = `${base.major}.${base.minor}.${base.patch + 1}`;
    return `${nextPatch}-web.${validDate}.${validRun}`;
  }

  throw new Error(
    `Unsupported event ${event ?? ""}; production web deploys require a release tag or workflow_dispatch.`,
  );
}

function parseCliArgs(args) {
  const options = {
    event: undefined,
    refType: undefined,
    refName: undefined,
    inputRef: undefined,
    runNumber: undefined,
    date: undefined,
    packageJson: "apps/desktop/package.json",
  };
  for (let i = 0; i < args.length; i += 1) {
    const flag = args[i];
    if (i + 1 >= args.length) {
      throw new Error(`Missing value for ${flag}.`);
    }
    const value = args[i + 1];
    i += 1;
    switch (flag) {
      case "--event":
        options.event = value;
        break;
      case "--ref-type":
        options.refType = value;
        break;
      case "--ref-name":
        options.refName = value;
        break;
      case "--input-ref":
        options.inputRef = value;
        break;
      case "--run-number":
        options.runNumber = value;
        break;
      case "--date":
        options.date = value;
        break;
      case "--package-json":
        options.packageJson = value;
        break;
      default:
        throw new Error(`Unknown option ${flag}.`);
    }
  }
  return options;
}

function main(args) {
  try {
    const options = parseCliArgs(args);
    const pkgPath = resolve(options.packageJson);
    const { version: baseVersion } = JSON.parse(readFileSync(pkgPath, "utf8"));
    const resolved = resolveWebReleaseVersion({
      baseVersion,
      event: options.event,
      refType: options.refType,
      refName: options.refName,
      inputRef: options.inputRef,
      runNumber: options.runNumber,
      date: options.date ?? formatUtcDate(),
    });
    console.log(resolved);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}

const invokedDirectly =
  process.argv[1] !== undefined && pathToFileURL(resolve(process.argv[1])).href === import.meta.url;
if (invokedDirectly) main(process.argv.slice(2));
