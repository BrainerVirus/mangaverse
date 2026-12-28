#!/usr/bin/env node
/**
 * Drafts a source from a site address, when the site uses software there is a template for.
 *
 *   pnpm recipe:new <https address> [--id slug] [--name text] [--language code] [--out dir]
 *
 * It opens a few pages of the site, writes the recipe and the store text to `.recipe-drafts/<id>/`
 * and runs the parity check on it. Nothing is published: docs/adding-a-source.md has the rest.
 *
 * It asks the way the app does: one request every 2 seconds, the app's own user agent and address
 * checks. A site with a bot check or a sign-in is reported and left alone.
 *
 * Exit codes: 0 the draft passes, 1 it needs work or the site has no template, 2 site unreachable.
 */
import { realpathSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

import { webTrafficHeaders } from "../packages/shared/dist/index.js";
import {
  normalizeRecipeDomain,
  validateRecipeDocument,
} from "../packages/extensions-sdk/dist/index.js";
import { readImageHeader } from "../packages/extensions-sdk/dist/image-header.js";
import {
  createRecipeTestGate,
  waitForRecipeTestTurn,
} from "../packages/extensions-sdk/dist/recipe-test.js";
import { FAMILIES, readHtml, SiteStop, UNSUPPORTED } from "./recipe-families.mjs";
import { createLiveSend, main as testRecipe, userAgent } from "./recipe-test.mjs";

const USAGE = `Usage: pnpm recipe:new <https address> [options]

  --id <slug>        The source id (default: from the address)
  --name <text>      The name in the store (default: from the page title)
  --language <code>  The language of the chapters (default: what the page says)
  --out <dir>        Where to write (default: .recipe-drafts/<id>)

Templates: ${FAMILIES.map(({ name }) => name).join(", ")}
Exit codes: 0 the draft passes, 1 it needs work, 2 site unreachable`;

class CommandError extends Error {}
class Unreachable extends Error {}

const BOT_CHECK = /just a moment|cf-chl|challenge-form|ddos-guard|captcha|attention required/i;

export function parseCommand(argv) {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        id: { type: "string" },
        name: { type: "string" },
        language: { type: "string" },
        out: { type: "string" },
        help: { type: "boolean", short: "h", default: false },
      },
    });
  } catch (error) {
    throw new CommandError(error.message);
  }
  const { values, positionals } = parsed;
  if (values.help) return values;
  const [address] = positionals;
  if (positionals.length !== 1 || !URL.canParse(address) || !address.startsWith("https://")) {
    throw new CommandError("Name one https address.");
  }
  const { hostname, port, username } = new URL(address);
  if (port !== "" || username !== "")
    throw new CommandError("Use an address with no port or user.");
  const id =
    values.id ??
    hostname
      .replace(/^www\./, "")
      .split(".")[0]
      .replace(/[^a-z0-9]/g, "");
  if (!/^[a-z0-9][a-z0-9-]{1,40}$/.test(id))
    throw new CommandError("Use --id with a-z, 0-9 and -.");
  const base = process.env.INIT_CWD ?? process.cwd();
  return {
    ...values,
    id,
    origin: `https://${hostname}`,
    out: path.resolve(base, values.out ?? path.join(".recipe-drafts", id)),
  };
}

const bareHost = (origin) => new URL(origin).hostname.replace(/^www\./, "");

/** Opens a page of the site, or stops with the reason it cannot. */
function createAsk(send, waitForTurn, agent) {
  return async (url, { method = "GET" } = {}) => {
    await waitForTurn();
    const answer = await send(
      {
        url,
        method,
        headers: {
          ...webTrafficHeaders("html", { userAgent: agent }),
          ...(method === "POST" ? { "content-type": "application/x-www-form-urlencoded" } : {}),
        },
        ...(method === "POST" ? { body: "action=manga_get_chapters" } : {}),
        timeoutMs: 20_000,
      },
      waitForTurn,
    );
    if (!answer.ok) {
      if (answer.error.code === "network.blocked-url") {
        throw new SiteStop(`${url} sends to another site. Run this again with its new address.`);
      }
      throw new Unreachable(`${url} did not answer: ${answer.error.message}`);
    }
    const { status, bodyText, finalUrl } = answer.value;
    if ([401, 403, 429, 503].includes(status) && BOT_CHECK.test(bodyText)) {
      throw new SiteStop(`${url} has a bot check, so the app cannot read it. Nothing was forced.`);
    }
    if (status === 429 || status >= 500) throw new Unreachable(`${url} answered HTTP ${status}.`);
    if (status === 401 || status === 403) {
      throw new SiteStop(`${url} refuses the app (HTTP ${status}). It may need an account.`);
    }
    if (status !== 200) throw new SiteStop(`${url} answered HTTP ${status}.`);
    return { text: bodyText, url: finalUrl || url };
  };
}

/** Exact hosts, or every host next to it when the name is numbered, like `cdn2.example.com`. */
export function declareHosts(origin, urls) {
  const site = new URL(origin).hostname;
  const hosts = new Set();
  for (const url of urls) {
    if (typeof url !== "string" || !URL.canParse(url)) continue;
    const parsed = new URL(url);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") continue;
    if (parsed.hostname && parsed.hostname !== site) hosts.add(parsed.hostname);
  }
  const declared = [];
  for (const host of hosts) {
    const [first, ...rest] = host.split(".");
    const wildcard = /\d$/.test(first) && rest.length >= 2 ? `*.${rest.join(".")}` : undefined;
    const picked = wildcard !== undefined && normalizeRecipeDomain(wildcard).ok ? wildcard : host;
    if (normalizeRecipeDomain(picked).ok) declared.push(picked);
  }
  return [site, ...new Set(declared)];
}

const LANGUAGE_NAMES = {
  en: { en: "English", es: "inglés" },
  es: { en: "Spanish", es: "español" },
  pt: { en: "Portuguese", es: "portugués" },
  fr: { en: "French", es: "francés" },
  ru: { en: "Russian", es: "ruso" },
  id: { en: "Indonesian", es: "indonesio" },
};

const hex = (channels) =>
  `#${channels.map((value) => Math.round(value).toString(16).padStart(2, "0")).join("")}`;
const mix = (colour, other, amount) =>
  colour.map((value, index) => value + (other[index] - value) * amount);

/** A stall's five colours from the site's own one. Undefined lets the app pick them from the id. */
export function draftPalette(themeColour) {
  const digits = /^#([0-9a-f]{6})$/i.exec(themeColour?.trim() ?? "")?.[1];
  if (digits === undefined) return undefined;
  const glow = [0, 2, 4].map((at) => Number.parseInt(digits.slice(at, at + 2), 16));
  // Black, white and grey say nothing about the site.
  if (Math.max(...glow) - Math.min(...glow) < 40) return undefined;
  const [black, white] = [
    [0, 0, 0],
    [255, 255, 255],
  ];
  return {
    sky: hex(mix(glow, black, 0.8)),
    glow: hex(glow),
    light: hex(mix(glow, white, 0.8)),
    mid: hex(mix(glow, black, 0.4)),
    ink: hex(mix(glow, black, 0.9)),
  };
}

function draftListing({ id, name, language, palette }) {
  const spoken = LANGUAGE_NAMES[language] ?? { en: language, es: language };
  const now = `${new Date().toISOString().slice(0, 10)}T00:00:00Z`;
  return {
    id,
    name,
    kind: "manga",
    pitch: { en: `Manga in ${spoken.en}`, es: `Manga en ${spoken.es}` },
    description: {
      en: `Manga in ${spoken.en} from ${name}.\nSearch, latest and popular lists, and full chapters.`,
      es: `Manga en ${spoken.es} de ${name}.\nBúsqueda, novedades, populares y capítulos completos.`,
    },
    releaseNotes: { en: "First version.", es: "Primera versión." },
    ...(palette !== undefined ? { palette } : {}),
    publishedAt: now,
    updatedAt: now,
    bundleUrl: `https://brainervirus.github.io/mv-recipes-FAMILY/signed/${id}.json`,
    channels: { nightly: { status: "draft", release: "1.0.0", webReleases: [] } },
  };
}

function siteName(home, fallback) {
  const title =
    home.querySelector('meta[property="og:site_name"]')?.getAttribute("content") ??
    home.querySelector("title")?.text.split(/\s[|–—-]\s/)[0];
  const name = title?.replace(/\p{C}/gu, "").trim().slice(0, 60);
  return name ? name : fallback;
}

const writeJson = (file, value) => writeFile(file, `${JSON.stringify(value, null, 2)}\n`);

/** Keeps the pictures of the check, for a person to look at: a scrambled page still downloads. */
function keepPictures(send, directory) {
  const saved = [];
  const wrapped = (...args) => send(...args);
  wrapped.fetchImage = async (request, waitForTurn) => {
    const answer = await send.fetchImage(request, waitForTurn);
    const header = answer.ok ? readImageHeader(answer.value.body) : null;
    if (header !== null) {
      const file = path.join(directory, `${request.kind}-${saved.length + 1}.${header.format}`);
      await mkdir(directory, { recursive: true });
      await writeFile(file, answer.value.body);
      saved.push(file);
    }
    return answer;
  };
  return { send: wrapped, saved };
}

export async function main(
  argv,
  { print = console.log, printError = console.error, transport } = {},
) {
  try {
    const command = parseCommand(argv);
    if (command.help) {
      print(USAGE);
      return 0;
    }
    const gate =
      transport?.paceMs === 0 ? undefined : createRecipeTestGate({ paceMs: transport?.paceMs });
    const waitForTurn = async () => {
      if (gate !== undefined) await waitForRecipeTestTurn(gate);
    };
    const bare = bareHost(command.origin);
    const siteSend = await createLiveSend([bare, `*.${bare}`], transport);
    const askSite = createAsk(siteSend, waitForTurn, userAgent());

    const { text: homeText, url: homeUrl } = await askSite(`${command.origin}/`);
    const { origin } = new URL(homeUrl);
    const family = FAMILIES.find(({ matches }) => matches(homeText));
    if (family === undefined) {
      const known = UNSUPPORTED.find(({ matches }) => matches(homeText));
      throw new SiteStop(
        known !== undefined
          ? `This is a ${known.name} site. ${known.reason}`
          : "No template fits this site. Write its recipe by hand: docs/adding-a-source.md.",
      );
    }
    print(`${origin} is a ${family.name} site.`);
    const home = readHtml(homeText);
    const language = (command.language ?? home.querySelector("html")?.getAttribute("lang") ?? "en")
      .split(/[-_]/)[0]
      .toLowerCase();
    const { settings, pictures, notes, query } = await family.probe(
      origin,
      async (url, options) => (await askSite(url, options)).text,
    );
    const name = command.name ?? siteName(home, command.id);
    const document = {
      schemaVersion: 2,
      id: command.id,
      name,
      version: "1.0.0",
      source: origin,
      imageReferer: "origin",
      domains: declareHosts(origin, pictures),
      languages: [language],
      // Adult until a person has looked: the other way round, adult covers could reach anyone.
      contentFlags: { nsfw: true, suggestive: true, violence: true },
      capabilities: ["search", "browseLatest", "browsePopular", "detail", "chapters", "pages"],
      sections: {
        latest: { operation: "browseLatest" },
        popular: { operation: "browsePopular" },
      },
      // A copy: the templates use one object in several places, which a recipe refuses.
      operations: JSON.parse(JSON.stringify(family.operations(origin, settings))),
    };
    document.operations.pages.imageReferer = "origin";
    const valid = validateRecipeDocument(document);
    if (!valid.ok) throw new SiteStop(`The template made a wrong recipe: ${valid.error.message}`);

    const palette = draftPalette(
      home.querySelector('meta[name="theme-color"]')?.getAttribute("content"),
    );
    const recipeFile = path.join(command.out, `${command.id}.recipe.json`);
    await mkdir(command.out, { recursive: true });
    await writeJson(recipeFile, document);
    await writeJson(
      path.join(command.out, `${command.id}.source.json`),
      draftListing({ id: command.id, name, language, palette }),
    );
    print(`Settings: ${JSON.stringify(settings)}`);

    const { send, saved } = keepPictures(
      await createLiveSend(document.domains, transport),
      path.join(command.out, "pictures"),
    );
    const exitCode = await testRecipe(
      [recipeFile, "--parity", ...(query ? ["--query", query] : [])],
      {
        print,
        printError,
        transport: { ...transport, send, gate },
      },
    );
    print(`\nDraft in ${command.out}`);
    for (const note of notes) print(`LOOK: ${note}`);
    print("LOOK: the source is marked as adult. Change contentFlags if it is not.");
    print(`LOOK: open the ${saved.length} files in pictures/. Scrambled pages also download fine.`);
    print("LOOK: rewrite the store text in the .source.json file.");
    return exitCode;
  } catch (error) {
    if (error instanceof Unreachable) {
      printError(error.message);
      return 2;
    }
    if (error instanceof SiteStop) {
      printError(error.message);
      return 1;
    }
    if (!(error instanceof CommandError)) throw error;
    printError(`${error.message}\n\n${USAGE}`);
    return 1;
  }
}

if (
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href
) {
  process.exitCode = await main(process.argv.slice(2));
}
