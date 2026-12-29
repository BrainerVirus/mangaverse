# Adding a source

From a site address to a source in the nightly store. Agents follow the same steps with the `add-source` skill. Nothing here publishes by itself: a source goes out through pull requests the owner approves.

## 1. Draft it

```sh
pnpm recipe:new https://site.example
```

It opens a few pages of the site, one request every 2 seconds, and writes `.recipe-drafts/<id>/`:

| File               | What it is                                                                        |
| ------------------ | --------------------------------------------------------------------------------- |
| `<id>.recipe.json` | The recipe                                                                        |
| `<id>.source.json` | The store text in English and Spanish, and the colours when the site declares one |
| `pictures/`        | The covers and pages the check downloaded                                         |

Then it runs the parity check (step 2). Look at every `LOOK:` line:

- **Pictures.** Open them. A page cut in pieces and shuffled downloads fine, and no check can see it. Do not publish such a site.
- **Adult content.** The draft is marked as adult. Change `contentFlags` only after looking at the site's lists.
- **Store text.** The draft is one plain sentence. Say what is special about the site, in both languages.

A site with a bot check, a sign-in or locked chapters is reported and left alone. Do not work around it here.

### Site types with a template

| Type                 | Recognized by                              | Checked against                                |
| -------------------- | ------------------------------------------ | ---------------------------------------------- |
| Madara               | The `madara` theme                         | ApollComics, Mangasushi, MangaOwl, Arthur Scan |
| MangaBox, new layout | `2xstorage.com` pictures                   | MangaGoku                                      |
| YiiMadara            | `page-item-detail` cards without WordPress | Manhwaus                                       |

The templates are in `scripts/recipe-families.mjs`. For a new type, write the recipe of one site by hand, make it pass, then turn it into a template when a second site needs it.

### What a list and a title can say

A v2 recipe can also map what readers look for before they open a title. In a list (`search` and every
`browse…` operation): `tags`, `status`, `releaseYear`, `demographic`, `communityScore`, `chapterCount`.
On the title's page (`detail`): `tags`, `status`, `releaseYear`,
`demographic`, `authors` and `artists`. Map a field only when the site prints it: the
app shows nothing for a missing one, and a word it does not know as a status counts as missing. An app older
than these fields rejects a recipe that uses them, so publish such a recipe only after the release that has
them.

## 2. Check it works like the built-in source

```sh
pnpm recipe:test .recipe-drafts/<id>/<id>.recipe.json --parity
```

| Check               | Fails when                                                                                                                                             |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `operations`        | Search, latest, popular, details, chapters or pages is missing                                                                                         |
| `latest`, `popular` | Discover would have no list                                                                                                                            |
| `covers`, `pages`   | A picture does not download with the app's own headers, is cut short, is a spacer, or they are all the same one                                        |
| `chapters`          | Only part of the list loads, or the numbers do not match the titles. A round number of chapters with no paging gives a warning: look for a second page |
| `ids`               | An id is an address, repeats, or changes on a second look                                                                                              |
| `languages`         | Chapters come in a language the recipe does not list                                                                                                   |

Do not publish a source that fails one. Try more than one title with `--query`.

## 3. Check the web app can use it

The gateway only allows addresses in its signed policy, so this comes after the owner signs the entry for nightly:

```sh
pnpm gateway:policy draft <recipe.json> --channel nightly
# the owner signs and publishes it: gateway/README.md
MANGAVERSE_GATEWAY_TOKEN=<sign-in token> pnpm recipe:test <recipe.json> --parity --gateway nightly
```

The token is the access token of an invited nightly account. It is only sent to the gateway and never printed. A recipe with a POST request is desktop only: leave `webReleases` empty and skip this step.

## 4. Publish

1. Put the recipe in its family repository (`mv-recipes-*`), sign it there and open the pull request.
2. In `mv-recipes-directory`, add `sources/<id>.json` from the draft, with the right `bundleUrl`, and follow [its steps](https://github.com/BrainerVirus/mv-recipes-directory#add-a-source-or-a-new-version). It starts as a `draft` in nightly, which only developer mode shows.
3. After the owner has read a chapter on nightly, make it `available`, then do the same for stable.

## What the recipe engine cannot do yet

Checked on 2026-12-25 against the sites of [#804](https://github.com/BrainerVirus/mangaverse/issues/804), most sites first.

| Gap                                                          | Sites it holds back                                                                                                              |
| ------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------- |
| Pass a bot check once and keep the pass, on desktop          | About 18, among them Toonily, Manhwa-Latino, VerManhwa. Seen today: Manga-Scantrad, SaiyanManga (chapters) and Mangabat (search) |
| Read a list written inside a script (`ts_reader.run({...})`) | The 5 MangaThemesia sites: Thunder Scans, MadaraScans, SushiScan, LelManga, Tsundoku                                             |
| POST through the web gateway                                 | Mangasushi, MangaOwl and Arthur Scan work, but only on desktop                                                                   |
| Read a date from an attribute when the text says "new"       | None held back. The newest chapters of MangaOwl and Arthur Scan show no date                                                     |

Not covered by a template: MadaraDex and Kami Sama use Madara with their own search page, and Submanhwa is not Madara. Pantheon did not answer. Grouple, Iken, YiiManga and the TMO clones were not tried.
