# Asura Scans 1.1.0, not yet published (#894)

The released 1.0.0 cannot open a title or a chapter: the details answer changed shape, and the chapter web page now
sits behind a Cloudflare check. 1.1.0 reads both from the source's JSON API. The details answer has been seen both
at the top level and under `data`, so `items` lists both paths. That list needs an app and recipe tooling built from
this change; older builds refuse the recipe. Publishing needs the owner's keys:

1. `asurascans.recipe.json` into `mv-recipes-asura`, signed with its publisher key.
2. `gateway-descriptor.unsigned.json` as a signed gateway entry with a higher policy revision. Keep the 1.0.0 entry
   while a shipped web build pins it.
3. Pin the new release and plan digest in `packages/extensions/src/core/official-web.ts`, or list it in the signed
   source catalogue.
