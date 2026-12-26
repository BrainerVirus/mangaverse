---
name: add-source
description: "Add a manga, manhwa or comic site to MangaVerse as a source (provider). Use when asked to add, draft, check or fix a source, provider or recipe, or when given a site address to support. Covers pnpm recipe:new, the parity check, the gateway check and the pull requests the owner approves."
---

# Add a source

Read [`docs/adding-a-source.md`](../../../docs/adding-a-source.md) first. It has the commands, what each check means, the site types with a template and what the engine cannot do. This file is only how to work through it.

1. Look for the site in issue #804. Stop if it is listed as dead or unsafe.
2. Run `pnpm recipe:new <address>`.
   - Exit 0: the draft passes. Go on.
   - Exit 1 with "bot check" or "refuses the app": report it and stop. Never copy cookies, change the user agent or use a proxy.
   - Exit 1 with "No template": write the recipe by hand, starting from the closest one in `packages/extensions-sdk/src/recipe/examples/`, and repeat `pnpm recipe:test <file> --parity`.
   - Exit 2: the site did not answer. Try later, not in a loop.
3. Open every file in `pictures/`. If a page is cut and shuffled, stop: the source cannot be published.
4. Look at the site's lists and set `contentFlags`. Keep it adult when in doubt.
5. Run the parity check again with two more `--query` words, one of them a title with many chapters.
6. Write the store text in English and Spanish in `<id>.source.json`: a short pitch and what the site is good for. No promises about completeness.
7. Open the pull requests of step 4 in the guide, as a `draft` in nightly. Include the parity output and the pictures you looked at.

Leave to the owner: signing, publishing a catalogue, the gateway policy and approving the pull requests. Do not run those commands, even when a key is available.

Make at most one request every 2 seconds to a site. The commands already do.
