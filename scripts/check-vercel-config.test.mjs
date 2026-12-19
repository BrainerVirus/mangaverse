import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import {
  collectDefects,
  loadExpectedHeaders,
  outputDefects,
  pipelineDefects,
  vercelConfigDefects,
} from "./check-vercel-config.mjs";

const text = readFileSync(new URL("../vercel.json", import.meta.url), "utf8");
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

test("the build must compile workspace dependencies before the shell, with no Cloudflare files", () => {
  const good = {
    rootScripts: {
      "build:vercel":
        "pnpm exec turbo run build --filter='@app/web^...' && pnpm --filter @app/web run build:vercel-static",
    },
    nodeEngine: "24.x",
    packageType: "module",
    viteConfig: "staticShell ? { preset: 'node-server', output: {} } : {}",
    webScripts: {
      "build:vercel-static":
        "check --profile web-served && vite build && node build-vercel-output.mjs",
    },
    stagingWorkflow:
      "run: pnpm exec turbo run build --filter='@app/web^...'\nrun: pnpm --filter @app/web run build:web-static\n" +
      'env:\n  VERCEL: "1"\nrun: pnpm run build:vercel\nrun: node scripts/check-vercel-config.mjs --output apps/web/dist/vercel\n',
    vercelIgnore: ".vercel\n",
  };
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
    rmSync(join(root, "_worker.js"));
    writeFileSync(join(root, "index.html"), '<script src="/theme-boot.js"></script>');
    writeFileSync(join(root, "assets/a.css"), "body{}");
    assert.deepEqual(outputDefects(root), []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
