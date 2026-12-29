import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import {
  INSTALL_FILES,
  collectDefects,
  loadExpectedHeaders,
  outputDefects,
  pipelineDefects,
  vercelConfigDefects,
} from "./check-vercel-config.mjs";

const text = readFileSync(new URL("../vercel.json", import.meta.url), "utf8");
const nightlyWorkflow = readFileSync(
  new URL("../.github/workflows/nightly.yml", import.meta.url),
  "utf8",
);
const webReleaseWorkflow = readFileSync(
  new URL("../.github/workflows/web-release.yml", import.meta.url),
  "utf8",
);
const probeScript = readFileSync(new URL("./probe-vercel-web.sh", import.meta.url), "utf8");
const expectedHeaders = await loadExpectedHeaders();
const clone = () => JSON.parse(text);
const defects = (config, raw = JSON.stringify(config)) =>
  vercelConfigDefects(config, raw, expectedHeaders);

test("the repository config passes", async () => {
  assert.deepEqual(await collectDefects(), []);
});

test("a header that drifts from security-headers.ts is reported", () => {
  const config = clone();
  const csp = config.headers[0].headers.find((h) => h.key === "Content-Security-Policy");
  csp.value = csp.value.replace("script-src 'self'", "script-src 'self' https://cdn.example");
  assert.match(defects(config).join("\n"), /Content-Security-Policy differs/);
  const missing = clone();
  missing.headers[0].headers.pop();
  assert.match(defects(missing).join("\n"), /differs/);
});

test("the web app manifest keeps its content type and revalidates", () => {
  const config = clone();
  config.headers = config.headers.filter((entry) => entry.source !== "/manifest.webmanifest");
  const found = defects(config).join("\n");
  assert.match(found, /must be served as application\/manifest\+json/);
  assert.match(found, /\/manifest\.webmanifest must revalidate/);
});

test("secrets, analytics, env and external origins are refused", () => {
  const config = clone();
  config.env = { SUPABASE_SERVICE_ROLE_KEY: "x" };
  const found = defects(config).join("\n");
  assert.match(found, /env belongs/);
  assert.match(found, /SERVICE_ROLE/);
  assert.match(
    defects(clone(), text.replace("cle1", "https://cdn.example")).join("\n"),
    /external origin/,
  );
  assert.match(defects(clone(), text + "RESEND_API_KEY").join("\n"), /RESEND/);
});

test("main auto-deploys are disabled without turning off branch and PR previews", () => {
  const missing = clone();
  delete missing.git;
  assert.match(defects(missing).join("\n"), /git\.deploymentEnabled/);
  const booleanOff = clone();
  booleanOff.git.deploymentEnabled = false;
  assert.match(defects(booleanOff).join("\n"), /an object with main: false/);
  const mainOn = clone();
  mainOn.git.deploymentEnabled.main = true;
  assert.match(defects(mainOn).join("\n"), /main must be false/);
  const branchOff = clone();
  branchOff.git.deploymentEnabled["feature/x"] = false;
  assert.match(defects(branchOff).join("\n"), /previews still deploy/);
});

test("the SPA rewrite may not swallow the API, assets or server functions", () => {
  const config = clone();
  config.rewrites[1].source = "/:path(.*)";
  const found = defects(config).join("\n");
  for (const path of ["api/auth/verify", "assets/missing.js", "_serverFn/x"]) {
    assert.match(found, new RegExp(`must not match /${path}`));
  }
  const reordered = clone();
  reordered.rewrites.reverse();
  assert.match(defects(reordered).join("\n"), /before the SPA rewrite/);
});

const good = {
  rootScripts: {
    "build:vercel":
      "pnpm exec turbo run build --filter='@app/web^...' && pnpm --filter @app/web run build:vercel-static",
  },
  nodeEngine: "24.x",
  packageType: "module",
  viteConfig:
    "staticShell ? { preset: 'node-server', output: {} } : {}; ...(desktopShell ? [] : [entryBudget()])",
  webScripts: {
    "build:vercel-static":
      "check --profile web-served && vite build && node build-vercel-output.mjs",
  },
  stagingWorkflow:
    "run: pnpm exec turbo run build --filter='@app/web^...'\nrun: pnpm --filter @app/web run build:web-static\n" +
    'env:\n  VERCEL: "1"\nrun: pnpm run build:vercel\nrun: node scripts/check-vercel-config.mjs --output apps/web/dist/vercel\n',
  nightlyWorkflow,
  webReleaseWorkflow,
  probeScript,
  vercelIgnore: ".vercel\n",
};

test("the build must compile workspace dependencies before the shell, with no Cloudflare files", () => {
  assert.deepEqual(pipelineDefects(good), []);
  const swapped = {
    ...good,
    rootScripts: {
      "build:vercel":
        "pnpm --filter @app/web run build:vercel-static && pnpm exec turbo run build --filter='@app/web^...'",
    },
  };
  assert.match(pipelineDefects(swapped).join("\n"), /dependencies, then the shell/);
  const cloudflare = {
    ...good,
    webScripts: { "build:vercel-static": "node server/build-pages.mjs" },
  };
  assert.match(pipelineDefects(cloudflare).join("\n"), /must not produce Cloudflare files/);
  const late = {
    ...good,
    stagingWorkflow:
      "run: pnpm --filter @app/web run build:web-static\nrun: pnpm exec turbo run build --filter='@app/web^...'\n",
  };
  assert.match(pipelineDefects(late).join("\n"), /before the static build/);
  assert.match(
    pipelineDefects({ ...good, stagingWorkflow: "" }).join("\n"),
    /must build the workspace/,
  );
  assert.match(pipelineDefects({ ...good, nodeEngine: ">=24 <26" }).join("\n"), /exactly 24\.x/);
  assert.match(pipelineDefects({ ...good, packageType: "commonjs" }).join("\n"), /type.*module/);
  assert.match(
    pipelineDefects({ ...good, viteConfig: "nitro({ output: {} })" }).join("\n"),
    /pin the Nitro preset/,
  );
  assert.match(
    pipelineDefects({
      ...good,
      viteConfig:
        "staticShell ? { preset: 'node-server' } : {}; ...(staticShell ? [staticShellBuildExit()] : [entryBudget()])",
    }).join("\n"),
    /entryBudget on the static-shell web build/,
  );
  assert.match(
    pipelineDefects({
      ...good,
      stagingWorkflow: "run: pnpm exec turbo run build --filter='@app/web^...'\n",
    }).join("\n"),
    /VERCEL=1/,
  );
  assert.match(
    pipelineDefects({
      ...good,
      stagingWorkflow: good.stagingWorkflow.replace('VERCEL: "1"', 'VERCEL: ""'),
    }).join("\n"),
    /VERCEL=1/,
  );
});

test("each web channel builds with its own channel, and nightly with its own version", () => {
  const leaked = pipelineDefects({
    ...good,
    webReleaseWorkflow: good.webReleaseWorkflow.replace(
      "MANGAVERSE_CHANNEL: stable",
      "MANGAVERSE_CHANNEL: nightly",
    ),
  });
  assert.match(leaked.join("\n"), /web-release\.yml deploy must build with .*: stable/);

  const unset = pipelineDefects({
    ...good,
    nightlyWorkflow: good.nightlyWorkflow.replace("MANGAVERSE_CHANNEL: nightly", "OTHER: nightly"),
  });
  assert.match(unset.join("\n"), /web-nightly must build with .*: nightly/);

  const elsewhere = pipelineDefects({
    ...good,
    webReleaseWorkflow: good.webReleaseWorkflow
      .replace(/ +env:\n +MANGAVERSE_CHANNEL: stable\n/, "")
      .replace(
        "      - name: Check the Vercel output",
        "      - name: Check the Vercel output\n        env:\n          MANGAVERSE_CHANNEL: stable",
      ),
  });
  assert.match(elsewhere.join("\n"), /web-release\.yml deploy must build with .*: stable/);

  const overridden = pipelineDefects({
    ...good,
    webReleaseWorkflow: good.webReleaseWorkflow.replace(
      "run: npx --yes vercel@63.1.2 build",
      "run: MANGAVERSE_CHANNEL=nightly npx --yes vercel@63.1.2 build",
    ),
  });
  assert.match(overridden.join("\n"), /web-release\.yml deploy must build with .*: stable/);

  const unassigned = pipelineDefects({
    ...good,
    nightlyWorkflow: good.nightlyWorkflow.replaceAll(
      "j.version=process.env.NIGHTLY_VERSION",
      "j.other=process.env.NIGHTLY_VERSION",
    ),
  });
  assert.match(unassigned.join("\n"), /set the nightly version before the build/);

  const webJob = good.nightlyWorkflow.indexOf("  web-nightly:");
  const unversioned = pipelineDefects({
    ...good,
    nightlyWorkflow:
      good.nightlyWorkflow.slice(0, webJob) +
      good.nightlyWorkflow.slice(webJob).replace("NIGHTLY_VERSION: $", "OTHER_VERSION: $"),
  });
  assert.match(unversioned.join("\n"), /set the nightly version before the build/);

  const prodUnresolved = pipelineDefects({
    ...good,
    webReleaseWorkflow: good.webReleaseWorkflow.replace(
      "scripts/web-release-version.mjs",
      "scripts/other.mjs",
    ),
  });
  assert.match(prodUnresolved.join("\n"), /verify must resolve and expose the web release version/);

  const prodMissingOutput = pipelineDefects({
    ...good,
    webReleaseWorkflow: good.webReleaseWorkflow.replace(
      "version: ${{ steps.verify.outputs.version }}",
      "other: ${{ steps.verify.outputs.version }}",
    ),
  });
  assert.match(
    prodMissingOutput.join("\n"),
    /verify must resolve and expose the web release version/,
  );

  const prodUnassigned = pipelineDefects({
    ...good,
    webReleaseWorkflow: good.webReleaseWorkflow.replace(
      "j.version=process.env.WEB_RELEASE_VERSION",
      "j.other=process.env.WEB_RELEASE_VERSION",
    ),
  });
  assert.match(prodUnassigned.join("\n"), /deploy must set WEB_RELEASE_VERSION before the build/);

  const prodLateStamp = pipelineDefects({
    ...good,
    webReleaseWorkflow: good.webReleaseWorkflow.replace(
      /      - name: Set web release version[\s\S]*?(?=      - name: Build the prebuilt Vercel output)/,
      "",
    ),
  });
  assert.match(prodLateStamp.join("\n"), /deploy must set WEB_RELEASE_VERSION before the build/);
});

test("nightly web and production web deploy through the pinned prebuilt Vercel flow", () => {
  const missingJob = pipelineDefects({
    ...good,
    nightlyWorkflow: good.nightlyWorkflow.replace("  web-nightly:", "  web-other:"),
  });
  assert.match(missingJob.join("\n"), /must define the web-nightly job/);

  const wrongPin = pipelineDefects({
    ...good,
    nightlyWorkflow: good.nightlyWorkflow.replaceAll("vercel@63.1.2", "vercel@latest"),
  });
  assert.match(wrongPin.join("\n"), /must include vercel@63\.1\.2 pull/);

  const unpinnedDeploy = pipelineDefects({
    ...good,
    nightlyWorkflow: good.nightlyWorkflow.replace("deploy --prebuilt --prod", "deploy --prod"),
  });
  assert.match(unpinnedDeploy.join("\n"), /must include vercel@63\.1\.2 deploy --prebuilt --prod/);

  const wrongProject = pipelineDefects({
    ...good,
    nightlyWorkflow: good.nightlyWorkflow.replaceAll(
      "VERCEL_PROJECT_ID_WEB_NIGHTLY",
      "VERCEL_PROJECT_ID_WEB",
    ),
  });
  assert.match(wrongProject.join("\n"), /VERCEL_PROJECT_ID_WEB_NIGHTLY/);

  const writeAccess = pipelineDefects({
    ...good,
    nightlyWorkflow: good.nightlyWorkflow.replace(
      "      contents: read\n      actions: read",
      "      contents: write\n      actions: read",
    ),
  });
  assert.match(writeAccess.join("\n"), /must not hold write permissions/);

  const untested = pipelineDefects({
    ...good,
    nightlyWorkflow: good.nightlyWorkflow.replace(
      "actions/workflows/ci.yml/runs",
      "actions/workflows/other.yml/runs",
    ),
  });
  assert.match(untested.join("\n"), /must require a green CI push run on main/);

  const reordered = pipelineDefects({
    ...good,
    nightlyWorkflow: good.nightlyWorkflow
      .replace('npx --yes vercel@63.1.2 build --prod --token="$VERCEL_TOKEN"', "echo skip-build")
      .replace(
        "node scripts/check-vercel-config.mjs --output apps/web/dist/vercel",
        'node scripts/check-vercel-config.mjs --output apps/web/dist/vercel && npx --yes vercel@63.1.2 build --prod --token="$VERCEL_TOKEN"',
      ),
  });
  assert.match(reordered.join("\n"), /after the previous deploy step/);

  const missingProbe = pipelineDefects({
    ...good,
    probeScript: good.probeScript.replaceAll("/api/auth/refresh", "/api/auth/none"),
  });
  assert.match(missingProbe.join("\n"), /must cover \/api\/auth\/refresh/);

  const missingTag = pipelineDefects({
    ...good,
    webReleaseWorkflow: good.webReleaseWorkflow.replace('"!v*-nightly.*"', '"!v*-other.*"'),
  });
  assert.match(missingTag.join("\n"), /release tags \+ manual promotion/);

  const untestedProd = pipelineDefects({
    ...good,
    webReleaseWorkflow: good.webReleaseWorkflow.replace(
      "actions/workflows/ci.yml/runs",
      "actions/workflows/other.yml/runs",
    ),
  });
  assert.match(untestedProd.join("\n"), /verify must require a green CI push run on main/);

  const prodWrongProject = pipelineDefects({
    ...good,
    webReleaseWorkflow: good.webReleaseWorkflow.replaceAll(
      "VERCEL_PROJECT_ID_WEB",
      "VERCEL_PROJECT_ID",
    ),
  });
  assert.match(prodWrongProject.join("\n"), /VERCEL_PROJECT_ID_WEB/);

  const prodWrite = pipelineDefects({
    ...good,
    webReleaseWorkflow: good.webReleaseWorkflow.replace(
      "    timeout-minutes: 25\n    permissions:\n      contents: read",
      "    timeout-minutes: 25\n    permissions:\n      contents: write",
    ),
  });
  assert.match(prodWrite.join("\n"), /must not hold write permissions/);

  const prodUnverified = pipelineDefects({
    ...good,
    webReleaseWorkflow: good.webReleaseWorkflow.replace("    needs: verify", "    needs: []"),
  });
  assert.match(prodUnverified.join("\n"), /deploy must need verify/);
});

test("a Vercel output with Cloudflare files or external assets is reported", () => {
  const root = mkdtempSync(join(tmpdir(), "vercel-check-"));
  try {
    writeFileSync(join(root, "index.html"), '<script src="https://cdn.example/x.js"></script>');
    writeFileSync(join(root, "theme-boot.js"), "");
    writeFileSync(join(root, "_worker.js"), "");
    mkdirSync(join(root, "assets"));
    writeFileSync(join(root, "assets/a.css"), "@import url(https://fonts.example/x.css);");
    const found = outputDefects(root).join("\n");
    assert.match(found, /_worker\.js must not ship/);
    assert.match(found, /external asset reference/);
    assert.match(found, /external stylesheet or font/);
    assert.match(found, /manifest\.webmanifest is missing/);
    for (const name of INSTALL_FILES) writeFileSync(join(root, name), "");
    rmSync(join(root, "_worker.js"));
    writeFileSync(join(root, "index.html"), '<script src="/theme-boot.js"></script>');
    writeFileSync(join(root, "assets/a.css"), "body{}");
    assert.deepEqual(outputDefects(root), []);

    writeFileSync(join(root, "sw.js"), "/* unstamped */\n");
    assert.match(outputDefects(root).join("\n"), /sw\.js: missing build version stamp/);
    writeFileSync(join(root, "sw.js"), "/* mangaverse-build: 0.2.3-web.20261229.18 */\n");
    assert.deepEqual(outputDefects(root), []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
