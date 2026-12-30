// Red and green fixtures for lint/ui-conventions.cjs and for the @shadcn/lint rules that guard the
// same patterns, run through oxlint the way `pnpm lint` runs them. Each rule has a fixture that must
// fail and one that must pass; the last block checks the tree against lint/ui-baseline.json.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { after, before, describe, it } from "node:test";
import { ROOT, selectProfile } from "./state-baseline.mjs";

const OXLINT_BIN = join(ROOT, "node_modules/oxlint/bin/oxlint");
const BASELINE_CONFIG = JSON.parse(
  readFileSync(join(ROOT, ".oxlintrc.ui-baseline.json"), "utf8").replace(/^\s*\/\/.*$/gm, ""),
);

function oxlint(config, targets) {
  const { status, stdout, stderr, error } = spawnSync(
    process.execPath,
    [OXLINT_BIN, "-c", config, "--disable-nested-config", "--format", "json", ...targets],
    { cwd: ROOT, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
  );
  if (error) throw error;
  assert.ok(status === 0 || status === 1, `oxlint exited ${status}:\n${stderr}${stdout}`);
  return JSON.parse(stdout).diagnostics.map((diagnostic) => ({
    rule: diagnostic.code,
    file: diagnostic.filename,
    line: diagnostic.labels[0]?.span.line ?? 0,
    message: diagnostic.message,
  }));
}

// One JSX element per line from the fourth line on (inside a fragment), so a test can name a case
// by its index.
const elements = (cases) =>
  `export function A() {\n  return (\n    <>\n${cases.map((c) => `      ${c}`).join("\n")}\n    </>\n  );\n}\n`;
const lineOf = (cases, wanted) => wanted.map((c) => cases.indexOf(c) + 4);

const BORDER_RED = [
  `<div className={cn('border', 'ring-1')} />`,
  `<div className={cn(['border', 'ring-1'])} />`,
  "<div className={`border ${gap} ring-1`} />",
  `<div className={cn('border', cn('ring-1'))} />`,
  `<div className={clsx('rounded-box', ['p-4', 'border-b'], 'outline-2')} />`,
  `<div className={cva('p-4', { variants: { size: { sm: 'border', lg: 'p-2' }, tone: { x: 'ring-1', y: 'p-4' } } })} />`,
  `<div className={cva('border', { variants: { tone: { x: 'ring-1' } } })} />`,
  `<div className={tv({ base: 'p-4', variants: { size: { sm: 'border' }, tone: { x: 'outline-2' } } })} />`,
];
const BORDER_GREEN = [
  `<div className={open ? 'border' : 'ring-1'} />`,
  `<div className={cn(open ? 'border' : 'ring-1', 'p-4')} />`,
  `<div className={cn(open && 'border', !open && 'ring-1')} />`,
  `<div className={cn('border', open && 'ring-1')} />`,
  `<div className={cn('border', open ? 'ring-1' : 'ring-2')} />`,
  `<div className={cn('border', { 'ring-1': active })} />`,
  `<div className={cn(['border', open && 'ring-1'])} />`,
  "<div className={`border ${open ? 'ring-1' : ''}`} />",
  `<div className={cn(a || 'border', b || 'ring-1')} />`,
  `<div className={cn((open && 'border') || 'ring-1')} />`,
  `<div className={cn('border', variant === 'outline' && 'p-2')} />`,
  `<div className={cva('p-4', { variants: { tone: { a: 'border', b: 'ring-1' } } })} />`,
  `<div className={cn('border', 'focus-visible:ring-2', { 'hover:ring-1': active })} />`,
];
const HOVER_RED = [
  `<button className="hover:bg-accent focus:outline-none" />`,
  `<a className={cn('hover:bg-accent', className)} />`,
  `<a className={className ?? 'hover:underline'} />`,
  `<Link className="hover:text-foreground focus-visible:ring-0" />`,
  `<button className="hover:bg-accent focus-visible:outline-none focus-visible:ring-offset-2" />`,
  `<a className={cn(cva('hover:bg-accent'), className)} />`,
  `<button className="hover:bg-accent focus:ring-red-500" />`,
  `<button className="hover:bg-accent group-focus:ring-2" />`,
  `<button className="hover:bg-accent peer-focus-visible:ring-2" />`,
  `<button className="hover:bg-accent focus-visible:outline-0 focus:ring-offset-2" />`,
  `<a className={cn(tv({ base: 'hover:bg-accent' }), className)} />`,
  `<a className={cn(variants({ size }), 'hover:bg-accent')} />`,
];
const HOVER_GREEN = [
  `<button className="hover:bg-accent focus-visible:ring-2" />`,
  `<a className={cn(buttonVariants({ variant: 'ghost' }), className)} />`,
  `<a className={cn(buttonVariants.outline, 'hover:bg-accent')} />`,
  `<a className={cn(cva('focus-visible:ring-2 hover:bg-accent'), className)} />`,
  `<a className={cn(tv({ base: 'hover:bg-accent focus-visible:ring-2' }), className)} />`,
  `<button className="hover:bg-accent focus:bg-accent" />`,
  `<button className="hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring" />`,
  `<button className="hover:bg-accent focus-within:ring focus-visible:ring-[3px]" />`,
  `<button className="p-2 focus:outline-none" />`,
];

// `space-x|y-*` margin stacks. The red lines carry two offenders on 7 and 8, so they report twice.
const SPACE_RED = [
  `<div className="space-y-2" />`,
  `<div className="flex space-x-1" />`,
  `<CardHeader className="space-y-1.5" />`,
  `<ul className={cn('flex flex-col', ['sm:space-x-2', open && 'space-y-reverse'])} />`,
  `<div className="space-y-0 hover:space-x-[3px]" />`,
  `<div className={cva('p-4', { variants: { gap: { a: 'space-y-3' } } })} />`,
];
const SPACE_GREEN = [
  `<div className="flex flex-col gap-2" />`,
  `<div className="flex gap-x-1" />`,
  `<ul className="divide-y divide-border" />`,
  `<ul className="flex flex-col gap-1.5 divide-y" />`,
  `<div className="justify-between content-between mt-2 mb-3" />`,
  `<div className="gap-x-2 gap-y-4" />`,
];

describe("ui-conventions rules", () => {
  let dir;
  let rel;

  // path -> source, under the fixture root so the path-scoped rules see apps/, packages/reader/, ...
  const files = {
    "apps/web/app/nested-card.tsx": `import { Card, CardContent, SettingsSection } from '@app/design-system';
function Inner() {
  return <Card>inner</Card>;
}
export function A() {
  return (
    <Card>
      <CardContent>
        <Card>direct</Card>
        <SettingsSection title="t">section</SettingsSection>
        <Inner />
      </CardContent>
    </Card>
  );
}
`,
    "apps/web/app/flat-cards.tsx": `import { Card, CardContent, CardHeader } from '@app/design-system';
function Inner() {
  return <p>no card here</p>;
}
export function A() {
  return (
    <>
      <Card>
        <CardHeader>one</CardHeader>
        <CardContent>
          <Inner />
        </CardContent>
      </Card>
      <Card>two</Card>
    </>
  );
}
`,
    "apps/web/app/glass.tsx": `export function A() {
  return (
    <div className="backdrop-blur-md">
      <p className="bg-black/80 text-foreground" />
      <p className={cn('bg-white/10', 'p-4')} />
    </div>
  );
}
`,
    "packages/reader/src/fade-list.tsx": `export function A() {
  return (
    <div>
      <ol className="max-h-40 overflow-y-auto mask-b-from-80%" />
      <ol className={cn('overflow-y-auto', 'mask-y-from-90%')} />
      <ol className="overflow-y-auto mask-[linear-gradient(to_bottom,#000,transparent)]" />
    </div>
  );
}
`,
    "apps/web/app/fade-ok.tsx": `export function A() {
  return (
    <div>
      <ol className="scroll-fade-overlay-y overflow-y-auto" />
      <div aria-hidden className="pointer-events-none mask-b-from-30%" />
      <div className="overflow-x-auto mask-r-from-90%" />
    </div>
  );
}
`,
    "packages/reader/src/stage.tsx": `export function A() {
  return <div className="h-2 bg-white/25 backdrop-blur-sm" />;
}
`,
    "apps/web/app/solid.tsx": `export function A() {
  return <div className="bg-black p-4 text-white" />;
}
`,
    "apps/web/app/border-ring.tsx": `export function A() {
  return (
    <>
      <div className="rounded-box border border-border ring-1 ring-border" />
      <div className="border outline-2" />
    </>
  );
}
`,
    "apps/web/app/border-focus.tsx": `export function A() {
  return (
    <>
      <input className="border border-border focus-visible:ring-2 focus-visible:ring-ring" />
      <div className="ring-1 ring-border" />
      <div className="border-b border-border" />
    </>
  );
}
`,
    "apps/web/app/scales.tsx": `export function A() {
  return (
    <>
      <div className="rounded-lg shadow-2xl" />
      <div className="rounded shadow drop-shadow-md" />
      <div className="h-4 w-4 md:h-6 md:w-6" />
      <h2 className="text-lg font-semibold">Heading</h2>
    </>
  );
}
`,
    "apps/web/app/list-row.tsx": `import { ListRow } from '@app/design-system';
export function A() {
  return (
    <>
      <ListRow className="bg-muted/40 p-8" />
      <ListRow className="border border-border px-3 py-2" />
      <ListRow className="rounded-box shadow-md" />
      <ListRow className="hover:bg-muted/40" />
      <ListRow className="flex gap-3 space-y-2 text-sm min-w-0" />
    </>
  );
}
`,
    "apps/web/app/outlined-row-in-card.tsx": `import { Card, ListRow, SettingsSection } from '@app/design-system';
export function A() {
  return (
    <>
      <Card><ListRow tone="outline" /></Card>
      <SettingsSection title="t"><ListRow tone="outline" /></SettingsSection>
      <Card><ListRow tone="muted" /></Card>
      <div><ListRow tone="outline" /></div>
    </>
  );
}
`,
    "apps/web/app/filled-row-in-settings.tsx": `import { ListRow, SettingsSection } from '@app/design-system';
export function A() {
  return <>
    <SettingsSection title="t"><ListRow /></SettingsSection>
    <SettingsSection title="t"><div><ListRow tone="muted" /></div></SettingsSection>
    <SettingsSection title="t"><ListRow tone="plain" /></SettingsSection>
    <SettingsSection title="t"><ListRow tone="warning" /></SettingsSection>
    <div><ListRow tone="muted" /></div>
  </>;
}
`,
    "apps/web/app/scales-ok.tsx": `export function A() {
  return (
    <>
      <div className="rounded-box shadow-md rounded-full rounded-none" />
      <div className="size-4 h-4 w-6 w-full h-full" />
      <h2 className="type-heading">Heading</h2>
      <h3 className="type-body-lg font-medium">Role with a weight</h3>
      <p className="text-lg">not a heading</p>
    </>
  );
}
`,
    "apps/web/app/panels.tsx": `export function A() {
  return (
    <>
      <p className="rounded-box border border-border px-4 py-6 text-sm">Nothing here</p>
      <li className="rounded-control bg-muted/40 p-3" />
    </>
  );
}
`,
    "apps/web/app/panels-ok.tsx": `export function A() {
  return (
    <>
      <div className="rounded-box bg-muted" />
      <div className="p-4" />
      <button className="rounded-control border border-border p-2" />
      <label className="rounded-control border border-border p-2" />
    </>
  );
}
`,
    "packages/design-system/src/components/panel-in-primitive.tsx": `export function A() {
  return <div className="rounded-box border border-border p-4" />;
}
`,
    "apps/web/app/transition-red.tsx": elements([
      `<div className="transition-all" />`,
      `<div className="transition" />`,
      `<div className={cn('hover:transition-all', 'focus:transition')} />`,
      `<div className="transition-[all]" />`,
      `<div className="transition-[opacity,all]" />`,
      // CSS property values are case-insensitive, so `ALL` names every property too.
      `<div className="transition-[ALL]" />`,
      `<div className="transition-[opacity,All]" />`,
      `<div className={cn(open && 'transition-[all]')} />`,
      // The arbitrary-property spelling compiles to the same declaration.
      `<div className="[transition-property:all]" />`,
      `<div className="[transition-property:ALL]" />`,
      `<div className="[Transition-Property:All]" />`,
      `<div className="hover:[transition-property:all]" />`,
      `<div className={cn(open && '[transition:all_1s]')} />`,
      `<div className="[transition:400ms]" />`,
      `<div className="[transition:all_1s]" />`,
      `<div className={cn(open ? '[transition-property:all]' : 'transition-colors')} />`,
    ]),
    "apps/web/app/transition-green.tsx": elements([
      `<div className="transition-colors transition-transform transition-opacity transition-shadow transition-[width]" />`,
      `<div className="transition-none transition-[color,background-color,box-shadow]" />`,
      `<div className="transition-[COLOR,background-color]" />`,
      `<div className="[transition-property:opacity] [transition-property:opacity,transform]" />`,
      `<div className="[transition:opacity_200ms] [transition:none] transition-property" />`,
    ]),
    "packages/design-system/src/components/ui/transition-variants.ts": `export const base = 'inline-flex transition-colors';
export const red = '[transition-property:all]';
export const shorthand = 'hover:[transition:400ms]';
`,
    "packages/design-system/src/components/ui/transition-ok-variants.ts": `export const base = 'transition-colors [transition-property:opacity]';
export const shorthand = 'hover:[transition:opacity_200ms]';
`,
    "apps/web/app/space-stacks.tsx": elements(SPACE_RED),
    "apps/web/app/space-gap.tsx": elements(SPACE_GREEN),
    // The Card/Dialog/Sheet header stacks are gap-based too: no primitive is exempt.
    "packages/design-system/src/components/ui/card.tsx": `export const CardHeader = (p) => <div className={cn('flex flex-col space-y-1.5 p-6', p.className)} />;\n`,
    "apps/web/app/border-composed.tsx": elements(BORDER_RED),
    "apps/web/app/border-exclusive.tsx": elements(BORDER_GREEN),
    "apps/web/app/hover-invisible.tsx": elements(HOVER_RED),
    "apps/web/app/hover-visible.tsx": elements(HOVER_GREEN),
    "apps/web/app/nested-deep.tsx": `import { Card } from '@app/design-system';
function Inner() {
  return <Card>inner</Card>;
}
function Middle() {
  return <Inner />;
}
function Ping() {
  return <Pong />;
}
function Pong() {
  return <Ping />;
}
export function A() {
  return (
    <Card>
      <Middle />
      <Ping />
    </Card>
  );
}
`,
    "apps/web/app/hover.tsx": `export function A() {
  return (
    <>
      <a className="rounded-control px-3 hover:bg-accent" />
      <button className="hover:text-foreground focus-visible:ring-2" />
      <a className={cn(buttonVariants.outline)} />
      <Link className="hover:underline" />
    </>
  );
}
`,
    "apps/web/app/gsap.tsx": `import { gsap } from 'gsap';
import { Flip } from 'gsap/Flip';
export const a = [gsap, Flip];
`,
    "packages/design-system/src/motion/helper.ts": `import { gsap } from 'gsap';
export const a = gsap;
`,
    "packages/design-system/src/components/ui/thing-variants.ts": `export const base = 'inline-flex rounded-[var(--radius-btn)] ring-[var(--ring)] [&_svg]:size-4';
export const sizes = { sm: \`h-9 \${base} border-[var(--border)]\` } as const;
`,
    "packages/design-system/src/components/ui/clean-variants.ts": `export const base = 'inline-flex rounded-btn ring-ring [&_svg]:size-4 data-[side=top]:p-4';
`,
  };

  const found = new Map();
  const at = (name, rule) =>
    (found.get(name) ?? []).filter((d) => d.rule === `ui-conventions(${rule})`).map((d) => d.line);

  before(() => {
    dir = mkdtempSync(join(ROOT, "lint/.fixture-ui-"));
    rel = relative(ROOT, dir);
    for (const [name, source] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, name)), { recursive: true });
      writeFileSync(join(dir, name), source);
    }
    const everything = {
      ...BASELINE_CONFIG,
      rules: {
        ...BASELINE_CONFIG.rules,
        "ui-conventions/no-nested-card": "error",
        "ui-conventions/no-hand-rolled-glass": "error",
        "ui-conventions/no-vertical-fade-mask": "error",
        "ui-conventions/no-border-ring-doubling": "error",
        "ui-conventions/no-list-row-overrides": "error",
        "ui-conventions/no-outlined-row-in-card": "error",
        "ui-conventions/no-filled-row-in-settings": "error",
        "ui-conventions/no-space-utilities": "error",
        "ui-conventions/no-transition-all": "error",
      },
      jsPlugins: [join(ROOT, "lint/ui-conventions.cjs")],
    };
    writeFileSync(join(dir, "oxlintrc.json"), JSON.stringify(everything));
    for (const diagnostic of oxlint(join(dir, "oxlintrc.json"), [rel])) {
      const name = relative(dir, diagnostic.file);
      found.set(name, [...(found.get(name) ?? []), diagnostic]);
    }
  });

  after(() => rmSync(dir, { recursive: true, force: true }));

  it("no-nested-card fails a Card, a SettingsSection and a same-file wrapper inside a Card", () => {
    assert.deepEqual(at("apps/web/app/nested-card.tsx", "no-nested-card"), [9, 10, 11]);
  });

  it("no-nested-card passes sibling cards and a component that renders no card", () => {
    assert.deepEqual(at("apps/web/app/flat-cards.tsx", "no-nested-card"), []);
  });

  it("no-hand-rolled-glass fails backdrop filters and translucent black or white fills", () => {
    assert.deepEqual(at("apps/web/app/glass.tsx", "no-hand-rolled-glass"), [3, 4, 5]);
  });

  it("no-hand-rolled-glass leaves the reader stage and solid fills alone", () => {
    assert.deepEqual(at("packages/reader/src/stage.tsx", "no-hand-rolled-glass"), []);
    assert.deepEqual(at("apps/web/app/solid.tsx", "no-hand-rolled-glass"), []);
  });

  it("no-vertical-fade-mask fails a list that dissolves into its surface", () => {
    assert.deepEqual(at("packages/reader/src/fade-list.tsx", "no-vertical-fade-mask"), [4, 5, 6]);
  });

  it("no-vertical-fade-mask passes the shared shadow, decorative art and sideways rows", () => {
    assert.deepEqual(at("apps/web/app/fade-ok.tsx", "no-vertical-fade-mask"), []);
  });

  it("no-border-ring-doubling fails a resting border with a resting ring or outline", () => {
    assert.deepEqual(at("apps/web/app/border-ring.tsx", "no-border-ring-doubling"), [4, 5]);
  });

  it("no-border-ring-doubling fails a border and a ring that are unconditional in one carrier, or chosen together by cva/tv axes", () => {
    assert.deepEqual(
      at("apps/web/app/border-composed.tsx", "no-border-ring-doubling"),
      lineOf(BORDER_RED, BORDER_RED),
    );
  });

  it("no-border-ring-doubling passes anything conditional: complementary && operands, ternaries, ||, object keys, same-axis options", () => {
    assert.deepEqual(at("apps/web/app/border-exclusive.tsx", "no-border-ring-doubling"), []);
  });

  it("no-border-ring-doubling passes a focus ring, a ring alone and a one-sided border", () => {
    assert.deepEqual(at("apps/web/app/border-focus.tsx", "no-border-ring-doubling"), []);
  });

  it("no-off-scale-radius, no-off-scale-shadow, prefer-size-utility and no-hand-rolled-heading fail", () => {
    const name = "apps/web/app/scales.tsx";
    assert.deepEqual(at(name, "no-off-scale-radius"), [4, 5]);
    assert.deepEqual(at(name, "no-off-scale-shadow"), [4, 5, 5]);
    assert.deepEqual(at(name, "prefer-size-utility"), [6, 6]);
    assert.deepEqual(at(name, "no-hand-rolled-heading"), [7]);
  });

  it("the scale rules pass tokens, rounded-full, unequal h/w pairs, roles and non-headings", () => {
    const diagnostics = found.get("apps/web/app/scales-ok.tsx") ?? [];
    assert.deepEqual(
      diagnostics.map((d) => `${d.line} ${d.rule}`),
      [],
    );
  });

  it("no-hand-built-panel fails a host element with radius, fill or border and padding", () => {
    assert.deepEqual(at("apps/web/app/panels.tsx", "no-hand-built-panel"), [4, 5]);
  });

  it("no-hand-built-panel passes controls, unpadded boxes and the design-system primitives", () => {
    assert.deepEqual(at("apps/web/app/panels-ok.tsx", "no-hand-built-panel"), []);
    assert.deepEqual(
      at("packages/design-system/src/components/panel-in-primitive.tsx", "no-hand-built-panel"),
      [],
    );
  });

  it("no-list-row-overrides fails fill, border, radius, shadow and padding; passes layout, gap, space and typography", () => {
    assert.deepEqual(at("apps/web/app/list-row.tsx", "no-list-row-overrides"), [5, 6, 7, 8]);
  });

  it("no-outlined-row-in-card fails an outlined row inside a Card or SettingsSection and passes muted or standalone rows", () => {
    assert.deepEqual(
      at("apps/web/app/outlined-row-in-card.tsx", "no-outlined-row-in-card"),
      [5, 6],
    );
  });

  it("Given a settings section, when a default or muted tile is nested inside, then lint rejects it but permits plain rows and warnings", () => {
    assert.deepEqual(
      at("apps/web/app/filled-row-in-settings.tsx", "no-filled-row-in-settings"),
      [4, 5],
    );
  });

  it("no-transition-all rejects catch-all utilities, including arbitrary-property spellings and case variants, but permits explicit transitions", () => {
    assert.deepEqual(
      at("apps/web/app/transition-red.tsx", "no-transition-all"),
      [4, 5, 6, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19],
    );
    assert.deepEqual(at("apps/web/app/transition-green.tsx", "no-transition-all"), []);
    assert.deepEqual(
      at("packages/design-system/src/components/ui/transition-variants.ts", "no-transition-all"),
      [2, 3],
    );
    assert.deepEqual(
      at("packages/design-system/src/components/ui/transition-ok-variants.ts", "no-transition-all"),
      [],
    );
  });

  it("no-space-utilities fails stacks, resets, variants, arrays, cva options and CardHeader", () => {
    assert.deepEqual(
      at("apps/web/app/space-stacks.tsx", "no-space-utilities"),
      [4, 5, 6, 7, 7, 8, 8, 9],
    );
    assert.deepEqual(
      at("packages/design-system/src/components/ui/card.tsx", "no-space-utilities"),
      [1],
    );
  });

  it("no-space-utilities passes gap, divide and look-alike utilities", () => {
    assert.deepEqual(at("apps/web/app/space-gap.tsx", "no-space-utilities"), []);
  });

  it("no-space-utilities names the gap replacement", () => {
    const messages = found.get("apps/web/app/space-stacks.tsx").map((d) => d.message);
    assert.match(messages[0], /flex flex-col gap-2/);
    assert.match(messages[1], /flex gap-1/);
    assert.match(
      messages.find((m) => m.includes("sm:space-x-2")),
      /flex sm:gap-2/,
    );
    assert.match(
      messages.find((m) => m.includes("space-y-reverse")),
      /flex-col-reverse/,
    );
  });

  it("no-hover-without-focus fails invisible focus and a className prop that proves nothing", () => {
    assert.deepEqual(
      at("apps/web/app/hover-invisible.tsx", "no-hover-without-focus"),
      lineOf(HOVER_RED, HOVER_RED),
    );
  });

  it("no-hover-without-focus passes a styled focus state and variant helpers", () => {
    assert.deepEqual(at("apps/web/app/hover-visible.tsx", "no-hover-without-focus"), []);
  });

  it("no-nested-card follows wrappers transitively and ends on a render cycle", () => {
    assert.deepEqual(at("apps/web/app/nested-deep.tsx", "no-nested-card"), [17]);
    assert.match(
      found.get("apps/web/app/nested-deep.tsx")[0].message,
      /<Middle> renders a Card \(via Middle > Inner\)/,
    );
  });

  it("no-hover-without-focus fails a hand-built control and passes one with a focus state or variants", () => {
    assert.deepEqual(at("apps/web/app/hover.tsx", "no-hover-without-focus"), [4, 7]);
  });

  it("no-direct-gsap-import fails gsap and its subpaths outside the motion module", () => {
    assert.deepEqual(at("apps/web/app/gsap.tsx", "no-direct-gsap-import"), [1, 2]);
    assert.deepEqual(
      at("packages/design-system/src/motion/helper.ts", "no-direct-gsap-import"),
      [],
    );
  });

  it("no-arbitrary-in-variant-maps reads plain string constants in *-variants.ts files", () => {
    const name = "packages/design-system/src/components/ui/thing-variants.ts";
    assert.deepEqual(at(name, "no-arbitrary-in-variant-maps"), [1, 1, 2]);
    assert.deepEqual(
      at(
        "packages/design-system/src/components/ui/clean-variants.ts",
        "no-arbitrary-in-variant-maps",
      ),
      [],
    );
  });
});

// The repo config is what `pnpm lint` runs, so these fixtures prove the rules are wired in and at
// error, including the @shadcn/lint ones the audit relies on.
describe("the repo oxlint config", () => {
  let dir;
  let rel;
  let diagnostics;
  const red = `import { Button, Card, ListRow, SettingsSection } from '@app/design-system';
export function Red() {
  return (
    <Card>
      <div className="space-y-2" />
      <div className="transition-all" />
      <Card className="bg-white/10 backdrop-blur-md border ring-1" />
      <Button className="p-[13px] bg-red-500 bg-[#fff]" style={{ padding: 13, color: '#fff' }} />
      <SettingsSection title="t"><ListRow /></SettingsSection>
    </Card>
  );
}
`;
  const green = `import { Button, Card, CardContent } from '@app/design-system';
export function Green() {
  return (
    <Card className="mt-4">
      <CardContent>
        <ul className="flex flex-col gap-2 divide-y">
          <Button className="mt-2" size="sm">Save</Button>
        </ul>
      </CardContent>
    </Card>
  );
}
`;

  before(() => {
    dir = mkdtempSync(join(ROOT, "lint/.fixture-ui-repo-"));
    rel = relative(ROOT, dir);
    mkdirSync(join(dir, "apps/web/app"), { recursive: true });
    writeFileSync(join(dir, "apps/web/app/red.tsx"), red);
    writeFileSync(join(dir, "apps/web/app/green.tsx"), green);
    mkdirSync(join(dir, "packages/reader/src/core"), { recursive: true });
    mkdirSync(join(dir, "packages/cache/src"), { recursive: true });
    writeFileSync(
      join(dir, "packages/reader/src/core/boundary-red.ts"),
      [
        `export type { ReactNode } from 'react';`,
        `export type { AppDrizzleDb } from '@app/db/browser';`,
        `export { Button } from '@app/design-system';`,
        `export { ReaderScreen } from '../react/index.js';`,
        `export { Search } from 'lucide-react';`,
        `export { useGSAP } from '@gsap/react';`,
      ].join("\n"),
    );
    writeFileSync(
      join(dir, "packages/reader/src/core/boundary-green.ts"),
      `export type { ChapterId } from '@app/shared';\n`,
    );
    writeFileSync(
      join(dir, "packages/cache/src/boundary-cache.ts"),
      [
        `export type { AppDrizzleDb } from '@app/db';`,
        `export { DURATION } from '@app/design-system/motion';`,
      ].join("\n"),
    );
    diagnostics = oxlint(".oxlintrc.json", [rel]);
  });

  after(() => rmSync(dir, { recursive: true, force: true }));

  const rulesOf = (name) =>
    new Set(diagnostics.filter((d) => d.file.endsWith(name)).map((d) => d.rule));

  it("fails the red fixture on the enforced ui-conventions rules", () => {
    const rules = rulesOf("red.tsx");
    for (const rule of [
      "no-nested-card",
      "no-hand-rolled-glass",
      "no-border-ring-doubling",
      "no-space-utilities",
      "no-filled-row-in-settings",
      "no-transition-all",
    ]) {
      assert.ok(rules.has(`ui-conventions(${rule})`), `${rule} missing from ${[...rules]}`);
    }
  });

  it("fails the red fixture on the shadcn restyle, arbitrary value, raw colour and inline style rules", () => {
    const rules = rulesOf("red.tsx");
    for (const rule of ["no-restyle", "no-arbitrary-values", "no-raw-colors", "no-inline-styles"]) {
      assert.ok(rules.has(`shadcn(${rule})`), `${rule} missing from ${[...rules]}`);
    }
  });

  it("passes the green fixture", () => {
    assert.deepEqual(
      diagnostics.filter((d) => d.file.endsWith("green.tsx")).map((d) => d.rule),
      [],
    );
  });

  it("blocks core and cache imports that cross their package boundaries", () => {
    const restrictedLines = (name) =>
      [
        ...new Set(
          diagnostics
            .filter(
              (d) => d.file.endsWith(`/${name}.ts`) && d.rule.endsWith("(no-restricted-imports)"),
            )
            .map((d) => d.line),
        ),
      ].sort((left, right) => left - right);
    assert.deepEqual(restrictedLines("boundary-red"), [1, 2, 3, 4, 5, 6]);
    assert.deepEqual(restrictedLines("boundary-green"), []);
    assert.deepEqual(restrictedLines("boundary-cache"), [2]);
  });
});

// Runs the real script with --profile ui in a throwaway repo: a new use fails, a fixed one asks for
// a shrink, and the committed baseline cannot be raised.
describe("the ui profile, through the script", () => {
  const SOURCE = 'export const A = () => <div className="rounded-lg" />;\n';
  let dir;
  let base;

  const git = (...args) => {
    const { status, stderr, stdout } = spawnSync(
      "git",
      ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...args],
      { cwd: dir, encoding: "utf8" },
    );
    assert.equal(status, 0, stderr);
    return stdout.trim();
  };

  function write(baseline, source = SOURCE) {
    writeFileSync(join(dir, "lint/ui-baseline.json"), JSON.stringify(baseline));
    writeFileSync(join(dir, "apps/a.tsx"), source);
  }

  function check(...args) {
    const env = { ...process.env, WORKIT_BASELINE_BASE: base };
    delete env.GITHUB_BASE_REF;
    return spawnSync(process.execPath, ["lint/state-baseline.mjs", "--profile", "ui", ...args], {
      cwd: dir,
      env,
      encoding: "utf8",
    });
  }

  const frozen = { "apps/a.tsx": { "no-off-scale-radius": 1 } };

  before(() => {
    dir = mkdtempSync(join(tmpdir(), "ui-baseline-run-"));
    for (const sub of ["lint", "apps", "packages"]) mkdirSync(join(dir, sub));
    for (const file of [
      "lint/state-baseline.mjs",
      "lint/ui-conventions.cjs",
      ".oxlintrc.ui-baseline.json",
    ]) {
      copyFileSync(join(ROOT, file), join(dir, file));
    }
    symlinkSync(join(ROOT, "node_modules"), join(dir, "node_modules"));
    writeFileSync(join(dir, ".gitignore"), "node_modules\n");
    writeFileSync(join(dir, "vitest.config.ts"), "export default {};\n");
    git("init", "-q");
    write(frozen);
    git("add", "-A");
    git("commit", "-qm", "base");
    base = git("rev-parse", "HEAD");
  });

  after(() => rmSync(dir, { recursive: true, force: true }));

  it("passes the frozen use", () => {
    const { status, stdout } = check();
    assert.equal(status, 0);
    assert.match(stdout, /1 frozen uses in 1 files match/);
  });

  it("fails a use the baseline does not hold, naming the file and the rule", () => {
    write({}, 'export const A = () => <div className="rounded-lg" />;\n');
    const { status, stderr } = check();
    assert.equal(status, 1);
    assert.match(stderr, /apps\/a\.tsx: 1 no-off-scale-radius, baseline allows 0/);
  });

  it("fails a fixed use until the baseline is shrunk, with the ui script named", () => {
    write(frozen, 'export const A = () => <div className="rounded-box" />;\n');
    const { status, stderr } = check();
    assert.equal(status, 1);
    assert.match(stderr, /baseline still says 1\. Run: pnpm lint:ui-baseline --shrink/);
    assert.equal(check("--shrink").status, 0);
    assert.deepEqual(JSON.parse(readFileSync(join(dir, "lint/ui-baseline.json"), "utf8")), {});
  });

  it("fails a raised count against the committed baseline", () => {
    write(
      { "apps/a.tsx": { "no-off-scale-radius": 2 } },
      `${SOURCE}${SOURCE.replace("A =", "B =")}`,
    );
    const { status, stderr } = check();
    assert.equal(status, 1);
    assert.match(
      stderr,
      /lint\/ui-baseline\.json: apps\/a\.tsx no-off-scale-radius is 2, \w+ has 1\./,
    );
  });

  it("ignores a disable comment for a baselined rule and reports it", () => {
    write(
      frozen,
      '// oxlint-disable-next-line ui-conventions/no-off-scale-radius\nexport const A = () => <div className="rounded-lg" />;\n',
    );
    const { status, stderr } = check();
    assert.equal(status, 1);
    assert.match(stderr, /disable comment hides/);
  });
});

describe("lint/ui-baseline.json", () => {
  it("matches the tree, so a new use of a baselined rule or a stale count fails", () => {
    selectProfile("ui");
    const { status, stdout, stderr } = spawnSync(
      process.execPath,
      [join(ROOT, "lint/state-baseline.mjs"), "--profile", "ui"],
      { cwd: ROOT, encoding: "utf8" },
    );
    assert.equal(status, 0, `${stdout}${stderr}`);
    assert.match(stdout, /state-baseline: \d+ frozen uses in \d+ files match\./);
  });

  it("rejects an unknown profile and refuses to overwrite an existing baseline", () => {
    const unknown = spawnSync(
      process.execPath,
      [join(ROOT, "lint/state-baseline.mjs"), "--profile", "nope"],
      { cwd: ROOT, encoding: "utf8" },
    );
    assert.equal(unknown.status, 1);
    assert.match(unknown.stderr, /unknown profile nope/);
    const init = spawnSync(
      process.execPath,
      [join(ROOT, "lint/state-baseline.mjs"), "--profile", "ui", "--init"],
      { cwd: ROOT, encoding: "utf8" },
    );
    assert.equal(init.status, 1);
    assert.match(init.stderr, /--init only writes a missing baseline/);
  });
});
