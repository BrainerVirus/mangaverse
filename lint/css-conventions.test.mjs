import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, it } from "node:test";

import {
  findFadeMaskViolations,
  findLayoutTransitionViolations,
  findTransitionAllViolations,
} from "./css-conventions.mjs";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const roots = [];

function fixture(files) {
  const root = mkdtempSync(join(tmpdir(), "css-conventions-"));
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

describe("transition-property: all", () => {
  it("fails transition-property: all and every shorthand that defaults to all", () => {
    const root = fixture({
      "apps/web/app/red.css": [
        ".a { transition-property: all; }",
        ".b { transition: all 300ms ease-out; }",
        ".c { transition: opacity 200ms, all 300ms; }",
        ".d { transition: 300ms ease-out; }",
        "/* .e { transition: all 300ms; } */",
        ".f { transition-property: opacity, all; }",
      ].join("\n"),
    });

    const findings = findTransitionAllViolations(root);
    assert.deepEqual(
      findings.map((finding) => finding.location),
      [
        "apps/web/app/red.css:1",
        "apps/web/app/red.css:2",
        "apps/web/app/red.css:3",
        "apps/web/app/red.css:4",
        "apps/web/app/red.css:6",
      ],
    );
    assert.match(findings[0].message, /transition-property: all/);
  });

  it("passes named properties, none, variables and comments", () => {
    const root = fixture({
      "packages/design-system/src/styles/ok.css": [
        "@utility width-transition {",
        "  transition-property: width;",
        "  transition-duration: 200ms;",
        "}",
        "@utility expandable-box {",
        "  transition:",
        "    height 300ms ease-out,",
        "    --expandable-fade 300ms ease-out;",
        "@media (prefers-reduced-motion: reduce) {",
        "  transition: none;",
        "}",
        "}",
        ".a { transition: var(--x); }",
        ".b { transition: transform 200ms cubic-bezier(0.2, 0.8, 0.2, 1); }",
        ".c { transition-property: opacity, transform; }",
        "/* transition: all 300ms; transition-property: all; */",
      ].join("\n"),
    });

    assert.deepEqual(findTransitionAllViolations(root), []);
  });

  it("fails @apply transition-all, its shorthand and transition-[all] in any case", () => {
    const root = fixture({
      "apps/web/app/apply-red.css": [
        ".a { @apply transition-all; }",
        ".b { @apply transition; }",
        ".c { @apply hover:transition-all; }",
        ".d { @apply TRANSITION-ALL; }",
        ".e { @apply transition-[all]; }",
        ".f { @apply transition-[opacity, ALL]; }",
        ".g { @apply [transition-property:all]; }",
        ".h { @apply [transition-property:ALL]; }",
        ".i { @apply [Transition-Property:All]; }",
        ".j { @apply hover:[transition-property:all]; }",
        ".k { @apply [transition:all_1s]; }",
        ".l { @apply [transition:400ms]; }",
      ].join("\n"),
    });

    const findings = findTransitionAllViolations(root);
    assert.deepEqual(
      findings.map((finding) => finding.location),
      [
        "apps/web/app/apply-red.css:1",
        "apps/web/app/apply-red.css:2",
        "apps/web/app/apply-red.css:3",
        "apps/web/app/apply-red.css:4",
        "apps/web/app/apply-red.css:5",
        "apps/web/app/apply-red.css:6",
        "apps/web/app/apply-red.css:7",
        "apps/web/app/apply-red.css:8",
        "apps/web/app/apply-red.css:9",
        "apps/web/app/apply-red.css:10",
        "apps/web/app/apply-red.css:11",
        "apps/web/app/apply-red.css:12",
      ],
    );
    assert.match(findings[0].message, /@apply/);
  });

  it("passes @apply with named transitions, arbitrary non-all values and comments", () => {
    const root = fixture({
      "packages/design-system/src/styles/apply-ok.css": [
        "@utility smooth { @apply transition-colors transition-opacity; }",
        ".a { @apply transition-[color,background-color]; }",
        ".b { @apply hover:transition-shadow; }",
        ".c { @apply [transition-property:opacity]; }",
        ".d { @apply [transition-property:opacity,transform]; }",
        ".e { @apply [transition:opacity_200ms]; }",
        ".f { @apply [transition:none]; }",
        "/* @apply transition-all; */",
        "/* @apply [transition-property:all]; */",
      ].join("\n"),
    });

    assert.deepEqual(findTransitionAllViolations(root), []);
  });

  it("does not read declarations or @apply out of quoted string values", () => {
    const root = fixture({
      "apps/web/app/strings.css": [
        '@utility x { content: "@apply transition-all "; }',
        '.a::before { content: "transition-property: all;"; }',
        ".b::after { content: '@apply [transition-property:all]'; }",
      ].join("\n"),
    });

    assert.deepEqual(findTransitionAllViolations(root), []);
  });

  it("ignores files outside apps and packages and non-stylesheets", () => {
    const root = fixture({
      "docs/all.css": ".a { transition-property: all; }\n",
      "apps/web/app/notes.ts": "const css = 'transition-property: all;';\n",
    });

    assert.deepEqual(findTransitionAllViolations(root), []);
  });

  it("passes the real tree", () => {
    assert.deepEqual(findTransitionAllViolations(ROOT), []);
  });
});

describe("fades made with a mask", () => {
  it("fails a list that dissolves into its surface, also inside @supports and through a variable", () => {
    const root = fixture({
      "packages/design-system/src/styles/red.css": [
        "@utility scroll-fade-y {",
        "  @supports (animation-timeline: scroll()) {",
        "    mask-image: linear-gradient(to bottom, transparent, #000 2rem);",
        "  }",
        "}",
        '[data-slot="list"] { -webkit-mask: var(--fade); }',
      ].join("\n"),
    });

    assert.deepEqual(
      findFadeMaskViolations(root).map((finding) => finding.location),
      [
        "packages/design-system/src/styles/red.css:3",
        "packages/design-system/src/styles/red.css:6",
      ],
    );
  });

  it("passes the named art, icon masks and comments", () => {
    const root = fixture({
      "apps/web/app/green.css": [
        "@utility peek-art { mask-image: var(--peek-fade); }",
        '[data-slot="status-page-texture"] { mask-image: linear-gradient(#000, transparent); }',
        ".icon { mask-image: url(icon.svg); }",
        "/* .list { mask-image: linear-gradient(#000, transparent); } */",
      ].join("\n"),
    });

    assert.deepEqual(findFadeMaskViolations(root), []);
  });

  it("passes the real tree", () => {
    assert.deepEqual(findFadeMaskViolations(ROOT), []);
  });
});

describe("layout-property transitions (DESIGN.md §5)", () => {
  it("fails CSS transitions animating width, height, position, margin or padding", () => {
    const root = fixture({
      "apps/web/app/layout-red.css": [
        ".card { transition-property: width, opacity; }",
        ".panel { transition: height 200ms ease-out; }",
        ".drawer { transition: left 180ms ease, transform 180ms ease; }",
        ".box { transition-property: padding-top; }",
      ].join("\n"),
    });

    const findings = findLayoutTransitionViolations(root);
    assert.deepEqual(
      findings.map((finding) => finding.location),
      [
        "apps/web/app/layout-red.css:1",
        "apps/web/app/layout-red.css:2",
        "apps/web/app/layout-red.css:3",
        "apps/web/app/layout-red.css:4",
      ],
    );
    assert.match(findings[0].message, /width/);
  });

  it("passes compositor-only transitions and the documented primitive exceptions", () => {
    const root = fixture({
      "packages/design-system/src/styles/layout-ok.css": [
        "@utility tab-line-indicator { transition-property: transform; }",
        "@utility width-transition { transition-property: width; }",
        "@utility expandable-box { transition: height 300ms ease-out; }",
        ".pill { transition: transform 220ms cubic-bezier(0.22, 1, 0.36, 1), opacity 140ms ease; }",
      ].join("\n"),
    });

    assert.deepEqual(findLayoutTransitionViolations(root), []);
  });

  it("passes the real tree", () => {
    assert.deepEqual(findLayoutTransitionViolations(ROOT), []);
  });
});
