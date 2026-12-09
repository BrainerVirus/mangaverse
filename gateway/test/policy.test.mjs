import assert from "node:assert/strict";
import test from "node:test";

import { ALLOWED_HOSTS, APPROVED_RECIPES } from "../src/allowlist.ts";
import {
  hostMatches,
  isBlockedIpAddress,
  isBlockedNetworkHost,
  parseTargetUrl,
} from "../src/policy.ts";

test("allowlist mirrors the two approved recipes and is default-deny", () => {
  assert.deepEqual(ALLOWED_HOSTS, [
    "api.mangadex.org",
    "uploads.mangadex.org",
    "*.mangadex.network",
    "api.comick.dev",
    "meo.comick.pictures",
  ]);
  assert.equal(hostMatches(ALLOWED_HOSTS, "evil.example.com"), false);
  assert.equal(hostMatches(ALLOWED_HOSTS, "api.mangadex.org"), true);
  assert.equal(hostMatches(ALLOWED_HOSTS, "API.MANGADEX.ORG"), true);
  assert.equal(hostMatches(ALLOWED_HOSTS, "api.mangadex.org."), true);
  // The wildcard matches subdomains only, never the apex (providerDomainsAllowHost).
  assert.equal(hostMatches(ALLOWED_HOSTS, "cdn.mangadex.network"), true);
  assert.equal(hostMatches(ALLOWED_HOSTS, "mangadex.network"), false);
  assert.equal(hostMatches(ALLOWED_HOSTS, "api.mangadex.org.evil.com"), false);
  assert.equal(APPROVED_RECIPES.length, 2);
});

test("parseTargetUrl accepts only https URLs without credentials", () => {
  assert.equal(parseTargetUrl("https://api.mangadex.org/manga").ok, true);
  assert.equal(parseTargetUrl("http://api.mangadex.org/manga").reason, "protocol");
  assert.equal(parseTargetUrl("file:///etc/passwd").reason, "protocol");
  assert.equal(parseTargetUrl("not a url").reason, "malformed");
  assert.equal(parseTargetUrl("https://user:pass@api.mangadex.org/").reason, "credentials");
  assert.equal(parseTargetUrl("https://api.mangadex.org:8443/x").ok, true);
});

test("parseTargetUrl refuses private, loopback and link-local hosts", () => {
  for (const raw of [
    "https://127.0.0.1/",
    "https://localhost/",
    "https://localhost./",
    "https://foo.localhost/",
    "https://10.0.0.5/",
    "https://192.168.1.1/",
    "https://172.16.0.1/",
    "https://169.254.169.254/latest/meta-data",
    "https://[::1]/",
    "https://[fe80::1]/",
    "https://[fc00::1]/",
    "https://[::ffff:127.0.0.1]/",
    "https://0x7f000001/",
    "https://2130706433/",
    "https://0.0.0.0/",
  ]) {
    assert.equal(parseTargetUrl(raw).reason, "blocked_host", raw);
  }
});

test("isBlockedIpAddress and isBlockedNetworkHost match the platform rules", () => {
  for (const address of [
    "127.0.0.1",
    "10.1.2.3",
    "100.64.0.1",
    "169.254.169.254",
    "172.20.0.1",
    "192.168.0.1",
    "192.0.0.1",
    "198.18.0.1",
    "224.0.0.1",
    "::1",
    "fe80::1",
    "fc00::1",
    "ff00::1",
  ]) {
    assert.equal(isBlockedIpAddress(address), true, address);
  }
  for (const address of ["8.8.8.8", "1.1.1.1", "2606:4700:4700::1111"]) {
    assert.equal(isBlockedIpAddress(address), false, address);
  }
  assert.equal(isBlockedNetworkHost("localhost"), true);
  assert.equal(isBlockedNetworkHost("metadata.google.internal"), true);
  assert.equal(isBlockedNetworkHost("api.mangadex.org"), false);
});
