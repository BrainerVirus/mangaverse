import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, it } from "node:test";

import { findUiSdkViolations, toPosixPath } from "./ui-sdk-boundary.mjs";

const roots = [];

function fixture(files) {
  const root = mkdtempSync(join(tmpdir(), "ui-sdk-boundary-"));
  roots.push(root);
  for (const [path, content] of Object.entries(files)) {
    const file = join(root, path);
    mkdirSync(join(file, ".."), { recursive: true });
    writeFileSync(file, content);
  }
  return root;
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe("ui-sdk boundary", () => {
  it("allows behaviors and components/ui files and the one global layer import", () => {
    const root = fixture({
      "packages/design-system/src/behaviors/dialog.tsx":
        "import { Dialog } from '@ui-sdk/react/dialog';\n",
      "packages/design-system/src/components/ui/switch.tsx":
        "import { Switch } from '@ui-sdk/react/switch';\n",
      "packages/design-system/src/styles/globals.css":
        '@import "@ui-sdk/core/layer.css";\n@import "tailwindcss";\n',
    });

    assert.deepEqual(findUiSdkViolations(root), []);
  });

  it("fails a feature import, including a dynamic import", () => {
    const root = fixture({
      "apps/web/app/features/reader/bad.ts":
        "import { Switch } from '@ui-sdk/react/switch';\nvoid import('@ui-sdk/react/toast');\n",
    });

    const findings = findUiSdkViolations(root);
    assert.equal(findings.length, 2);
    assert.match(findings[0].location, /bad\.ts:1$/);
    assert.match(findings[1].location, /bad\.ts:2$/);
  });

  it("fails a UI SDK CSS import outside the global stylesheet", () => {
    const root = fixture({
      "apps/web/app/globals.css": '@import "@ui-sdk/core/layer.css";\n',
    });

    const findings = findUiSdkViolations(root);
    assert.equal(findings.length, 1);
    assert.match(findings[0].location, /globals\.css:1$/);
  });

  it("does not flag an app-owned wrapper import", () => {
    const root = fixture({
      "apps/web/app/lib/ui-agent.ts":
        "import type { UiAgent } from '@app/design-system/behaviors';\n",
    });

    assert.deepEqual(findUiSdkViolations(root), []);
  });

  it("fails multiline static and dynamic imports", () => {
    const root = fixture({
      "apps/web/app/features/reader/bad.ts":
        "import {\n  Switch,\n} from '@ui-sdk/react/switch';\nvoid import(\n  '@ui-sdk/react/toast'\n);\n",
    });

    const findings = findUiSdkViolations(root);
    assert.equal(findings.length, 2);
    assert.match(findings[0].location, /bad\.ts:1$/);
    assert.match(findings[1].location, /bad\.ts:4$/);
  });

  it("normalizes Windows separators for the CSS exception", () => {
    assert.equal(
      toPosixPath("packages\\design-system\\src\\styles\\globals.css"),
      "packages/design-system/src/styles/globals.css",
    );
  });
});
