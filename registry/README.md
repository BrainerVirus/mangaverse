# MangaVerse shadcn registry

The root [`registry.json`](../registry.json) is the **source registry**. Its files are the vendored
sources the app actually uses in `packages/design-system/src`, not second copies. The running
`/design-system` route is the visual showcase, not a second source catalog. The registry is internal:
targets preserve workspace paths, `@mangaverse/...` dependencies name other items in this manifest,
and the workspace already provides package, TypeScript and Tailwind setup. We do not serve or
support installing these items into unrelated projects.

## Adding or updating an item

1. Prefer composing an existing item. If adopting upstream code, review its license and record
   the exact upstream version (tag or commit), immutable source URL, SPDX identifier and local notice
   before committing the copy. Do not overwrite the workspace components with a stock shadcn item.
2. Add or update the item entry: `files` includes private companions; `dependencies` lists direct
   npm dependencies and `registryDependencies` lists direct cross-item dependencies. Attribute
   upstream material under `meta.upstream`; `meta` itself describes the MangaVerse snapshot, names its
   provenance (`local`, `shadcn` or `ui-sdk`) and points to the repository's [`License.md`](../License.md).
3. Preserve each upstream copyright and full license text in `registry/licenses/` and point
   `licensePath` to it. An upstream license not yet understood by the checker needs an explicit
   review and a checker update before incorporation. Build or redistribute with the attached notices.
4. Run `pnpm registry:check` (also part of `pnpm lint`). It validates item metadata, declared
   dependencies, notices, repo-local files and complete coverage under `src/components/`. A local
   `pnpm exec shadcn build registry.json --output node_modules/.cache/mangaverse-registry` checks
   shadcn schema compatibility and produces throwaway payloads; no generated JSON is committed.

## Item fields the check enforces

Every item records its provenance, not just its payload. The check fails when any of these lines is
missing, so a vendor update cannot land anonymously:

- `meta.version` — the in-repo snapshot commit the entry describes.
- `meta.source` — the repository URL for the recorded source file.
- `meta.license` and `meta.licensePath` — the SPDX identifier and the committed notice (`License.md`).
- `meta.provenance` — `local`, `shadcn` or `ui-sdk`.
- `meta.upstream` (required for `shadcn` items) — upstream `name`, `source` URL, `version`, license
  and a `licensePath` under `registry/licenses/`.
- `files` — repository-relative, existing, inside the repository, under
  `packages/design-system/src/components`, and registered exactly once.
- `dependencies` — declared in `packages/design-system/package.json` and sufficient for every
  third-party import in the item's files; `registryDependencies` name existing items.

Icons: `components.json` keeps `iconLibrary: lucide` because the tool needs a value. After vendoring, replace each
`lucide-react` import with the same name from `@app/design-system/icons` (`../icons` inside the package).

## What the recorded versions mean

- **MangaVerse:** the commit in `meta.version` is the in-repo source snapshot used to record the
  item, not a release or claim that its source cannot evolve. The files in the current checkout
  are authoritative.
- **shadcn/ui:** the `base-nova` configuration provides the upstream reference for the original
  `components/ui` families. The existing files are adaptations, and the exact original template
  revisions were not recorded. For those families we retain the upstream MIT notice and pin the
  closest `base-nova` reference, from `shadcn@4.22.0` (`ad0a097d…`); it is **not** a claimed
  historical import version or a byte-for-byte match. UI SDK behavior adapters are local; their
  engine is an npm dependency, not a source copy. The local ToggleGroup was built over UI SDK
  rather than vendored from shadcn.
- **Animation CSS:** npm marks `@midudev/tailwind-animations` deprecated in favor of the unscoped
  MIT package `tailwind-animations`. V8 adopts its Tailwind 4 CSS at exactly `1.0.2`. Keep the
  existing `tw-animate-css` import for shadcn `animate-in`/`animate-out` and their fade/slide
  modifiers; they are not equivalent to the new library's standalone animations. `tailwind-animations`
  redefines Tailwind's `pulse` with the same timing and keyframes, so the shipped `animate-pulse`
  skeleton (and every other consumer) is unchanged and no local keyframe override is needed: the
  built stylesheet emits one `@keyframes pulse`. Utilities from the package are generated on demand,
  so the import adds no CSS until a component uses one. No component switches animation classes with
  this registry.
