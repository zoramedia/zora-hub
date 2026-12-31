import assert from "node:assert/strict";
import { after, test } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dataDir = mkdtempSync(join(tmpdir(), "zora-hub-apibay-test-"));
process.env.HUB_DATA_DIR = dataDir;

const { apibaySupportsKeyword, sourceSearch } = await import("../dist/sources.js");
const { encryptJson } = await import("../dist/crypto.js");
const { sqlite } = await import("../dist/db.js");

after(() => { sqlite.close(); rmSync(dataDir, { recursive: true, force: true }); });

const HASH_A = "EE34425D5595F37297BC8C94DAB3184C02D43DAF";
const HASH_B = "0123456789abcdef0123456789abcdef01234567";
const SENTINEL = { id: "0", name: "No results returned", info_hash: "0000000000000000000000000000000000000000", leechers: "0", seeders: "0", size: "0", added: "0" };

function source(overrides = {}) {
  return {
    id: 1, slug: "apibay", name: "TPB (Apibay)", type: "apibay", base_url: "https://apibay.org",
    credentials_enc: encryptJson({}), enabled: true, timeout_ms: 20000, max_results: 100, sort_order: 0,
    capabilities: null, last_status: null, last_error: null, last_latency_ms: null, last_checked_at: null,
    ...overrides,
  };
}

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), { status, headers: { "content-type": "application/json" } });
}

async function withFetch(handler, fn) {
  const original = globalThis.fetch;
  globalThis.fetch = handler;
  try { return await fn(); } finally { globalThis.fetch = original; }
}

test("TPB (Apibay) q.php search maps string fields to magnet hits and filters sentinels/duplicates", async () => {
  const calls = [];
  const payload = [
    { id: "53284828", name: "Naruto Shippuden (001-500)", info_hash: HASH_A, leechers: "382", seeders: "198", size: "143102657476", num_files: "513", username: "darkj6", added: "1634750507", status: "vip", category: "208", imdb: "" },
    { id: "1", name: "Naruto duplicate hash", info_hash: HASH_A.toLowerCase(), leechers: "0", seeders: "0", size: "0", added: "0" },
    { id: "2", name: "Second result", info_hash: HASH_B, leechers: "7", seeders: "42", size: "2048", added: "0" },
    SENTINEL,
  ];
  const reply = await withFetch(async (url, init) => { calls.push({ url: String(url), init }); return jsonResponse(payload); }, async () => {
    return await sourceSearch(source(), { keyword: " naruto " });
  });
  assert.equal(calls.length, 1);
  const requestUrl = new URL(calls[0].url);
  assert.equal(requestUrl.origin + requestUrl.pathname, "https://apibay.org/q.php");
  assert.deepEqual([...requestUrl.searchParams.keys()].sort(), ["cat", "q"]);
  assert.equal(requestUrl.searchParams.get("q"), "naruto");
  assert.equal(requestUrl.searchParams.get("cat"), "0");
  assert.ok(String(calls[0].init.headers["user-agent"]).startsWith("Mozilla/5.0"));
  assert.equal(reply.status, "ok");
  assert.equal(reply.results.length, 2);
  const [hit, second] = reply.results;
  assert.equal(hit.kind, "magnet");
  assert.equal(hit.infoHash, HASH_A);
  assert.equal(hit.title, "Naruto Shippuden (001-500)");
  assert.equal(hit.sizeBytes, 143102657476);
  assert.equal(hit.seeders, 198);
  assert.equal(hit.leechers, 382);
  assert.match(hit.postedAt, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
  assert.equal(hit.url, `magnet:?xt=urn:btih:${HASH_A}&dn=${encodeURIComponent(hit.title)}`);
  assert.equal(hit.upstream, "apibay__default");
  assert.equal(second.sizeBytes, 2048);
  assert.equal(second.postedAt, undefined);
});

test("non-ASCII-only keywords never hit Apibay and report unsupported_context", async () => {
  let called = 0;
  const reply = await withFetch(async () => { called += 1; return jsonResponse([]); }, async () => {
    return await sourceSearch(source(), { keyword: "海贼王" });
  });
  assert.equal(called, 0);
  assert.equal(reply.status, "degraded");
  assert.equal(reply.reason, "unsupported_context");
  assert.deepEqual(reply.results, []);
  assert.equal(apibaySupportsKeyword("海贼王"), false);
  assert.equal(apibaySupportsKeyword("海贼王 naruto"), true);
});

test("Apibay no-results sentinel becomes an empty ok reply", async () => {
  const reply = await withFetch(async () => jsonResponse([SENTINEL]), async () => {
    return await sourceSearch(source({ id: 2 }), { keyword: "zzzzqqqq" });
  });
  assert.equal(reply.status, "ok");
  assert.deepEqual(reply.results, []);
});

test("a malformed Apibay payload is a fault, not an empty success", async () => {
  const reply = await withFetch(async () => jsonResponse({ error: "not a list" }), async () => {
    return await sourceSearch(source({ id: 3 }), { keyword: "naruto" });
  });
  assert.equal(reply.status, "fault");
  assert.equal(reply.reason, "upstream");
  assert.deepEqual(reply.results, []);
});

test("mixed Chinese/English queries that collapse to the q=% default list are discarded", async () => {
  const baseline = [
    { id: "85143823", name: "Default one", info_hash: HASH_A, leechers: "1", seeders: "2", size: "10", added: "1700000000" },
    { id: "9", name: "Default two", info_hash: HASH_B, leechers: "3", seeders: "4", size: "20", added: "1700000001" },
  ];
  const calls = [];
  const reply = await withFetch(async (url) => { calls.push(String(url)); return jsonResponse(baseline); }, async () => {
    return await sourceSearch(source({ id: 4 }), { keyword: "海贼王 naruto" });
  });
  assert.equal(reply.status, "ok");
  assert.deepEqual(reply.results, []);
  assert.equal(calls.length, 2);
  assert.equal(new URL(calls[1]).searchParams.get("q"), "%");
});

test("max_results truncation and non-magnet channel filtering work", async () => {
  const payload = [
    { id: "1", name: "First", info_hash: HASH_A, leechers: "1", seeders: "2", size: "10", added: "1700000000" },
    { id: "2", name: "Second", info_hash: HASH_B, leechers: "3", seeders: "4", size: "20", added: "1700000001" },
  ];
  const reply = await withFetch(async () => jsonResponse(payload), async () => {
    return await sourceSearch(source({ id: 5, max_results: 1 }), { keyword: "naruto" });
  });
  assert.equal(reply.status, "degraded");
  assert.equal(reply.reason, "truncated");
  assert.equal(reply.results.length, 1);
  assert.equal(reply.results[0].title, "First");

  let called = 0;
  const skipped = await withFetch(async () => { called += 1; return jsonResponse(payload); }, async () => {
    return await sourceSearch(source({ id: 6 }), { keyword: "naruto", channels: ["115"] });
  });
  assert.equal(called, 0);
  assert.deepEqual(skipped, { status: "ok", results: [] });
});

test("Apibay 429 is mapped to rate_limited", async () => {
  const reply = await withFetch(async () => new Response("slow down", { status: 429 }), async () => {
    return await sourceSearch(source({ id: 7 }), { keyword: "naruto" });
  });
  assert.equal(reply.status, "fault");
  assert.equal(reply.reason, "rate_limited");
});
