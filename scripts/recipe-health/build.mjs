#!/usr/bin/env node
/**
 * Writes the daily source check into a recipe repository.
 *
 *   pnpm recipe:health-kit <repository> [<repository> ...]
 *
 * A recipe repository cannot install the app, so it gets `recipe:test` as one file with every
 * dependency inside, stamped with the commit it came from. The same commit always gives the same
 * bytes, for every repository. Run it again to update them.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
// esbuild is already a desktop dependency (scripts/email resolves it the same way).
const esbuild = createRequire(path.join(root, "apps/desktop/package.json"))("esbuild");
const read = (file) => readFileSync(path.join(root, file), "utf8");

function packageFolder(input) {
  const parts = input.split("/");
  const index = parts.lastIndexOf("node_modules");
  if (index === -1) return undefined;
  const depth = parts[index + 1].startsWith("@") ? 3 : 2;
  return parts.slice(0, index + depth).join("/");
}

/** The bundled packages' licences ask for their text to travel with the code. */
function licenses(inputs) {
  const folders = [...new Set(inputs.map(packageFolder).filter(Boolean))];
  const sections = folders.map((folder) => {
    const { name, version, license } = JSON.parse(read(`${folder}/package.json`));
    const file = readdirSync(path.join(root, folder)).find((entry) => /^licen[cs]e/i.test(entry));
    if (file === undefined) throw new Error(`${name} has no license file.`);
    return `${name} ${version} (${license})\n\n${read(`${folder}/${file}`).trim()}\n`;
  });
  return [`MangaVerse\n\n${read("License.md").trim()}\n`, ...sections.sort()].join(
    `\n${"-".repeat(80)}\n\n`,
  );
}

/** Every file of the kit, by its path in the recipe repository. */
export async function buildKit(commit) {
  const { version } = JSON.parse(read("apps/desktop/package.json"));
  const { outputFiles, metafile } = await esbuild.build({
    absWorkingDir: root,
    entryPoints: ["scripts/recipe-test.mjs"],
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node24",
    write: false,
    metafile: true,
    legalComments: "none",
    logLevel: "error",
    define: { BUNDLED_APP_VERSION: JSON.stringify(version) },
  });
  const stamp = `// Generated from MangaVerse ${commit} by scripts/recipe-health/build.mjs. Do not edit.\n`;
  const stamped = (text) => text.replace(/^(#!.*\n)?/, (shebang) => `${shebang}${stamp}`);
  return {
    ".github/workflows/source-health.yml": read("scripts/recipe-health/source-health.yml"),
    "scripts/recipe-test.mjs": stamped(outputFiles[0].text),
    "scripts/recipe-test.LICENSES.txt": licenses(Object.keys(metafile.inputs)),
    "scripts/source-health.mjs": stamped(read("scripts/recipe-health/source-health.mjs")),
  };
}

export async function writeKit(kit, repository) {
  for (const [file, text] of Object.entries(kit)) {
    const target = path.join(repository, file);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, text);
  }
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
  const base = process.env.INIT_CWD ?? process.cwd();
  const repositories = process.argv.slice(2).map((entry) => path.resolve(base, entry));
  const wrong = repositories.find((entry) => !existsSync(path.join(entry, "family.json")));
  if (repositories.length === 0 || wrong !== undefined) {
    console.error(
      wrong === undefined
        ? "Name at least one recipe repository."
        : `${wrong} is not a recipe repository: it has no family.json.`,
    );
    process.exitCode = 1;
  } else if (git("status", "--porcelain") !== "") {
    console.error("Commit your changes first: the files are stamped with the commit.");
    process.exitCode = 1;
  } else {
    const kit = await buildKit(git("rev-parse", "HEAD"));
    for (const repository of repositories) {
      await writeKit(kit, repository);
      console.log(`Wrote ${Object.keys(kit).length} files to ${repository}`);
    }
  }
}
