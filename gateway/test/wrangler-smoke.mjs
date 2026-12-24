/**
 * End-to-end smoke test against the real Worker in local workerd (`wrangler dev`).
 *
 * The worker from `src/` is served by the same runtime production uses. A local
 * stub stands in for Supabase (JWKS + the `sync.accounts` marker), so no account
 * or Cloudflare project is needed. Cases that must not touch the network are
 * asserted on their status; the allowlisted 200 case uses a real public host and
 * is skipped when this machine has no internet.
 *
 *   pnpm --dir gateway test:smoke
 *   (or: node gateway/test/wrangler-smoke.mjs)
 */
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createKeys, KID, mintToken, USER_ID } from "./harness.mjs";

const gatewayDir = new URL("..", import.meta.url).pathname;
const port = 8791;
const origin = `http://127.0.0.1:${port}`;
const WRANGLER = ["--yes", "wrangler@4.172.1"];
const HEALTH_TOKEN = "smoke-health-token";

function listen(server) {
  return new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
}

function waitForExit(child) {
  return new Promise((resolve) => child.once("exit", resolve));
}

async function waitForHealth(deadlineMs = 90_000) {
  const started = Date.now();
  while (Date.now() - started < deadlineMs) {
    try {
      const response = await fetch(`${origin}/health`, {
        headers: { "x-health-token": HEALTH_TOKEN },
      });
      if (response.ok) return response;
    } catch {
      // not listening yet
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error("wrangler dev did not answer /health in time");
}

async function fetchThrough(token, target, operation) {
  const fields = new URLSearchParams({ provider: "mangadex", version: "0.1.3", url: target });
  if (operation !== undefined) fields.set("operation", operation);
  return fetch(`${origin}/fetch`, {
    method: "POST",
    headers: token === undefined ? {} : { authorization: `Bearer ${token}` },
    body: fields,
  });
}

async function main() {
  const keys = await createKeys(KID);
  const stub = createServer(async (request, response) => {
    const url = new URL(request.url ?? "/", "http://stub");
    if (url.pathname === "/auth/v1/.well-known/jwks.json") {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ keys: keys.jwks }));
      return;
    }
    if (url.pathname === "/rest/v1/rpc/session_state") {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ status: "active", required: false }));
      return;
    }
    if (url.pathname === "/rest/v1/accounts") {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify([{ user_id: USER_ID }]));
      return;
    }
    response.writeHead(404);
    response.end("not found");
  });
  await listen(stub);
  const stubPort = stub.address().port;

  const persistTo = mkdtempSync(join(tmpdir(), "mangaverse-gateway-smoke-"));
  const child = spawn(
    "npx",
    [
      ...WRANGLER,
      "dev",
      "--ip",
      "127.0.0.1",
      "--port",
      String(port),
      "--persist-to",
      persistTo,
      "--var",
      `SUPABASE_URL:http://127.0.0.1:${stubPort}`,
      "--var",
      "SUPABASE_ANON_KEY:smoke-anon",
      "--var",
      `HEALTH_TOKEN:${HEALTH_TOKEN}`,
      "--var",
      "USER_RPM:1000",
      "--var",
      "HOST_RPM:1000",
      "--var",
      "DAILY_BUDGET:1000",
    ],
    {
      cwd: gatewayDir,
      env: { ...process.env, CI: "1", WRANGLER_SEND_METRICS: "false" },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  let wranglerLog = "";
  child.stdout.on("data", (chunk) => {
    wranglerLog += String(chunk);
  });
  child.stderr.on("data", (chunk) => {
    wranglerLog += String(chunk);
  });

  const failures = [];
  const check = (name, condition, detail = "") => {
    if (condition) {
      console.log(`ok - ${name}`);
    } else {
      failures.push(`${name}${detail.length > 0 ? `: ${detail}` : ""}`);
      console.log(`not ok - ${name}${detail.length > 0 ? `: ${detail}` : ""}`);
    }
  };

  try {
    await waitForHealth();
    const exp = Math.floor(Date.now() / 1000) + 3600;
    const token = await mintToken(keys, {
      sub: USER_ID,
      exp,
      iss: `http://127.0.0.1:${stubPort}/auth/v1`,
    });

    const health = await fetch(`${origin}/health`, {
      headers: { "x-health-token": HEALTH_TOKEN },
    });
    const healthBody = await health.json();
    check("health is 200 with the token", health.status === 200);
    check("health reports auth configured", healthBody.authConfigured === true);
    const unauthHealth = await fetch(`${origin}/health`);
    check("health without the token is 401", unauthHealth.status === 401);

    const noToken = await fetchThrough(undefined, "https://api.mangadex.org/manga?limit=1");
    check("no token is 401", noToken.status === 401);

    const garbage = await fetchThrough("garbage", "https://api.mangadex.org/manga?limit=1");
    check("garbage token is 401", garbage.status === 401);

    const offAllowlist = await fetchThrough(token, "https://evil.example.com/steal");
    check("off-allowlist is 403", offAllowlist.status === 403);
    const offAllowlistBody = await offAllowlist.json();
    check("off-allowlist says plan_denied", offAllowlistBody.error === "plan_denied");

    const privateLiteral = await fetchThrough(token, "https://169.254.169.254/latest/meta-data");
    check("private literal is 403", privateLiteral.status === 403);
    check(
      "private literal says blocked_address",
      (await privateLiteral.json()).error === "blocked_address",
    );

    const plain = await fetchThrough(token, "http://api.mangadex.org/");
    check("http target is 400", plain.status === 400);

    // A real allowlisted request proves streamed bytes leave the Worker. The
    // sandbox used while building this may have no internet; report a skip.
    try {
      const real = await fetchThrough(
        token,
        "https://api.mangadex.org/manga?limit=1&title=smoke-title",
        "search",
      );
      const realDetail = real.status === 200 ? "" : await real.clone().text();
      check(
        "allowlisted host answers through the Worker",
        real.status === 200,
        `${real.status} ${realDetail}`,
      );
      const text = await real.text();
      check("allowlisted body is streamed", text.length > 0);
    } catch (error) {
      console.log(`skip - real upstream unreachable: ${String(error)}`);
    }

    check(
      "the Worker's output has its events but not the search",
      wranglerLog.includes('"event":') && !wranglerLog.includes("smoke-title"),
    );

    // Kill switch through the local KV namespace.
    const kvPut = spawn(
      "npx",
      [
        ...WRANGLER,
        "kv",
        "key",
        "put",
        "disabled-hosts",
        JSON.stringify(["*.mangadex.network"]),
        "--binding",
        "GATEWAY_KV",
        "--local",
        "--persist-to",
        persistTo,
      ],
      { cwd: gatewayDir, env: { ...process.env, CI: "1" }, stdio: ["ignore", "pipe", "pipe"] },
    );
    let kvLog = "";
    kvPut.stdout.on("data", (chunk) => {
      kvLog += String(chunk);
    });
    kvPut.stderr.on("data", (chunk) => {
      kvLog += String(chunk);
    });
    const kvExit = await waitForExit(kvPut);
    check("kill-switch key can be written locally", kvExit === 0, kvLog.trim());
    if (kvExit === 0) {
      // The Worker caches one successful KV snapshot for up to 30 s (free KV
      // read budget); the smoke waits out that documented bound.
      await new Promise((resolve) => setTimeout(resolve, 31_000));
      const killedHost = await fetchThrough(token, "https://cdn.mangadex.network/data/a/1.jpg");
      const killedDetail = killedHost.status === 404 ? "" : await killedHost.clone().text();
      check(
        "disabled wildcard host is 404",
        killedHost.status === 404,
        `${killedHost.status} ${killedDetail}`,
      );
      const stillAllowed = await fetchThrough(token, "https://api.mangadex.org/manga?limit=1");
      check("a non-disabled host is still allowed", stillAllowed.status !== 404);
    }
  } finally {
    child.kill("SIGTERM");
    await Promise.race([waitForExit(child), new Promise((resolve) => setTimeout(resolve, 10_000))]);
    stub.close();
    rmSync(persistTo, { recursive: true, force: true });
  }

  if (failures.length > 0) {
    console.error(`\n${failures.length} smoke check(s) failed:\n${failures.join("\n")}`);
    if (wranglerLog.trim().length > 0) console.error(`\nwrangler log:\n${wranglerLog}`);
    process.exitCode = 1;
  } else {
    console.log("\nall wrangler smoke checks passed");
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
