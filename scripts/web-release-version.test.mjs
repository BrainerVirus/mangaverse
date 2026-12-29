import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { formatUtcDate, resolveWebReleaseVersion } from "./web-release-version.mjs";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const scriptPath = join(repoRoot, "scripts/web-release-version.mjs");

const { releaseChannelOf } = await import(
  pathToFileURL(join(repoRoot, "packages/shared/src/release-channel.ts")).href
);
const { hostVersionAtLeast, parseHostVersion } = await import(
  pathToFileURL(join(repoRoot, "packages/extensions/src/core/host-version.ts")).href
);

test("tag push preserves the exact semver matching apps/desktop/package.json", () => {
  assert.equal(
    resolveWebReleaseVersion({
      baseVersion: "0.2.3",
      event: "push",
      refType: "tag",
      refName: "v0.2.3",
    }),
    "0.2.3",
  );
  assert.equal(
    resolveWebReleaseVersion({
      baseVersion: "0.2.3-rc.1",
      event: "push",
      refType: "tag",
      refName: "v0.2.3-rc.1",
    }),
    "0.2.3-rc.1",
  );
});

test("tag push rejects non-tags, nightly tags, malformed tags and version mismatches", () => {
  assert.throws(
    () =>
      resolveWebReleaseVersion({
        baseVersion: "0.2.3",
        event: "push",
        refType: "branch",
        refName: "main",
      }),
    /must be a tag/,
  );
  assert.throws(
    () =>
      resolveWebReleaseVersion({
        baseVersion: "0.2.3",
        event: "push",
        refType: "tag",
        refName: "v0.2.3-nightly.20261229.1",
      }),
    /Nightly tag/,
  );
  assert.throws(
    () =>
      resolveWebReleaseVersion({
        baseVersion: "0.2.3",
        event: "push",
        refType: "tag",
        refName: "release-0.2.3",
      }),
    /not vMAJOR\.MINOR\.PATCH/,
  );
  assert.throws(
    () =>
      resolveWebReleaseVersion({
        baseVersion: "0.2.2",
        event: "push",
        refType: "tag",
        refName: "v0.2.3",
      }),
    /does not match/,
  );
});

test("workflow_dispatch with a matching release tag preserves the exact semver", () => {
  assert.equal(
    resolveWebReleaseVersion({
      baseVersion: "0.2.2",
      event: "workflow_dispatch",
      inputRef: "v0.2.2",
      runNumber: 18,
      date: "20261229",
    }),
    "0.2.2",
  );
  assert.equal(
    resolveWebReleaseVersion({
      baseVersion: "0.2.2",
      event: "workflow_dispatch",
      inputRef: "refs/tags/v0.2.2",
      runNumber: 18,
      date: "20261229",
    }),
    "0.2.2",
  );
});

test("workflow_dispatch rejects mismatched or nightly tags", () => {
  assert.throws(
    () =>
      resolveWebReleaseVersion({
        baseVersion: "0.2.2",
        event: "workflow_dispatch",
        inputRef: "v0.2.3",
        runNumber: 18,
        date: "20261229",
      }),
    /does not match/,
  );
  assert.throws(
    () =>
      resolveWebReleaseVersion({
        baseVersion: "0.2.3",
        event: "workflow_dispatch",
        inputRef: "v0.2.3-nightly.20261229.5",
        runNumber: 18,
        date: "20261229",
      }),
    /Nightly tag/,
  );
});

test("workflow_dispatch on main or a commit SHA advances to nextPatch-web.YYYYMMDD.runNumber", () => {
  assert.equal(
    resolveWebReleaseVersion({
      baseVersion: "0.2.2",
      event: "workflow_dispatch",
      inputRef: "main",
      runNumber: 18,
      date: "20261229",
    }),
    "0.2.3-web.20261229.18",
  );
  assert.equal(
    resolveWebReleaseVersion({
      baseVersion: "0.2.2-rc.1",
      event: "workflow_dispatch",
      inputRef: "e84caf6d9f023cc41a9016d09220000000000001",
      runNumber: "42",
      date: "20261229",
    }),
    "0.2.3-web.20261229.42",
  );
});

test("resolved web release versions stay on the stable channel and satisfy host version checks", () => {
  const manualVersion = resolveWebReleaseVersion({
    baseVersion: "0.2.2",
    event: "workflow_dispatch",
    inputRef: "main",
    runNumber: 18,
    date: "20261229",
  });
  assert.equal(manualVersion, "0.2.3-web.20261229.18");
  assert.equal(releaseChannelOf(manualVersion), "stable");
  assert.deepEqual(parseHostVersion(manualVersion), [0, 2, 3]);
  assert.equal(hostVersionAtLeast(manualVersion, "0.2.2"), true);
  assert.equal(hostVersionAtLeast(manualVersion, "0.2.3"), true);
  assert.equal(hostVersionAtLeast(manualVersion, "0.2.4"), false);

  const taggedVersion = resolveWebReleaseVersion({
    baseVersion: "0.2.3",
    event: "push",
    refType: "tag",
    refName: "v0.2.3",
  });
  assert.equal(releaseChannelOf(taggedVersion), "stable");
  assert.deepEqual(parseHostVersion(taggedVersion), [0, 2, 3]);
  assert.equal(hostVersionAtLeast(taggedVersion, "0.2.3"), true);
});

test("rejects invalid base versions, missing refs, bad run numbers, bad dates and unknown events", () => {
  assert.throws(
    () =>
      resolveWebReleaseVersion({
        baseVersion: "0.2",
        event: "workflow_dispatch",
        inputRef: "main",
        runNumber: 1,
        date: "20261229",
      }),
    /Invalid baseVersion/,
  );
  assert.throws(
    () =>
      resolveWebReleaseVersion({
        baseVersion: "0.2.2",
        event: "workflow_dispatch",
        inputRef: "",
        runNumber: 1,
        date: "20261229",
      }),
    /non-empty ref/,
  );
  assert.throws(
    () =>
      resolveWebReleaseVersion({
        baseVersion: "0.2.2",
        event: "workflow_dispatch",
        inputRef: "main",
        runNumber: 0,
        date: "20261229",
      }),
    /positive integer/,
  );
  assert.throws(
    () =>
      resolveWebReleaseVersion({
        baseVersion: "0.2.2",
        event: "workflow_dispatch",
        inputRef: "main",
        runNumber: "18.5",
        date: "20261229",
      }),
    /positive integer/,
  );
  assert.throws(
    () =>
      resolveWebReleaseVersion({
        baseVersion: "0.2.2",
        event: "workflow_dispatch",
        inputRef: "main",
        runNumber: 5,
        date: "20260230",
      }),
    /valid calendar date/,
  );
  assert.throws(
    () =>
      resolveWebReleaseVersion({
        baseVersion: "0.2.2",
        event: "workflow_dispatch",
        inputRef: "main",
        runNumber: 5,
        date: "2026-12-29",
      }),
    /8-digit UTC YYYYMMDD/,
  );
  assert.throws(
    () =>
      resolveWebReleaseVersion({
        baseVersion: "0.2.2",
        event: "pull_request",
      }),
    /Unsupported event/,
  );
});

test("formatUtcDate formats a Date in UTC YYYYMMDD", () => {
  assert.equal(formatUtcDate(new Date("2026-01-05T23:59:59.000Z")), "20260105");
});

test("CLI prints the resolved version and exits 1 with stderr on invalid input", () => {
  const root = mkdtempSync(join(tmpdir(), "web-release-version-"));
  try {
    const pkg = join(root, "package.json");
    writeFileSync(pkg, JSON.stringify({ version: "0.2.2" }));

    const dispatchOut = execFileSync(
      process.execPath,
      [
        scriptPath,
        "--event",
        "workflow_dispatch",
        "--ref-type",
        "branch",
        "--ref-name",
        "main",
        "--input-ref",
        "main",
        "--run-number",
        "18",
        "--date",
        "20261229",
        "--package-json",
        pkg,
      ],
      { encoding: "utf8" },
    );
    assert.equal(dispatchOut.trim(), "0.2.3-web.20261229.18");

    const tagOut = execFileSync(
      process.execPath,
      [
        scriptPath,
        "--event",
        "push",
        "--ref-type",
        "tag",
        "--ref-name",
        "v0.2.2",
        "--input-ref",
        "",
        "--run-number",
        "19",
        "--package-json",
        pkg,
      ],
      { encoding: "utf8" },
    );
    assert.equal(tagOut.trim(), "0.2.2");

    assert.throws(
      () =>
        execFileSync(
          process.execPath,
          [
            scriptPath,
            "--event",
            "push",
            "--ref-type",
            "tag",
            "--ref-name",
            "v0.2.9",
            "--input-ref",
            "",
            "--run-number",
            "19",
            "--package-json",
            pkg,
          ],
          { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
        ),
      (error) => error.status === 1 && /does not match/.test(error.stderr),
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
