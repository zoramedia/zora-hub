import assert from "node:assert/strict";
import { test } from "node:test";
const { normalizeSourceProxyUrl } = await import("../dist/source-proxy-url.js");

test("source proxy URLs accept HTTP(S) and SOCKS5 like LitePan", () => {
  assert.equal(normalizeSourceProxyUrl("http://127.0.0.1:7890"), "http://127.0.0.1:7890/");
  assert.equal(normalizeSourceProxyUrl("https://proxy.example:8443"), "https://proxy.example:8443/");
  assert.equal(normalizeSourceProxyUrl("socks5://127.0.0.1:1080"), "socks5://127.0.0.1:1080");
  assert.equal(normalizeSourceProxyUrl("socks://127.0.0.1:1080"), "socks://127.0.0.1:1080");
  assert.equal(normalizeSourceProxyUrl("user:pass@127.0.0.1:1080"), "http://user:pass@127.0.0.1:1080/");
  assert.equal(normalizeSourceProxyUrl("socks5h://127.0.0.1:1080"), null);
  assert.equal(normalizeSourceProxyUrl("ftp://127.0.0.1:21"), null);
  assert.equal(normalizeSourceProxyUrl("  "), null);
});
