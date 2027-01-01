import assert from "node:assert/strict";
import { test } from "node:test";

const { seedogSearch } = await import("../dist/extra-sources.js");

const row = { id: 1, slug: "seedhub", name: "示例(测试用) · SeedHub", type: "seedog", base_url: "https://seedog.cc", credentials_enc: null, enabled: true, timeout_ms: 30000, max_results: 100, sort_order: 0, capabilities: null, last_status: null, last_error: null, last_latency_ms: null, last_checked_at: null };
const magnetA = "magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567&dn=Dune%20Prophecy";
const magnetB = "magnet:?xt=urn:btih:89abcdef0123456789abcdef0123456789abcdef&dn=Dune%20Season";
const b64 = (value) => Buffer.from(value, "utf8").toString("base64");

test("SeedHub follows seed_id link pages and decodes their base64 magnet", async () => {
  const detailHtml = [
    '<h1><a href="#cover">#</a> 沙丘：预言 Dune: Prophecy</h1>',
    '<a title="seed one" href="/link_start/?seed_id=101&amp;movie_title=Dune">one</a>',
    '<a title="seed two" href="/link_start/?seed_id=102&amp;movie_title=Dune">two</a>',
  ].join("");
  const requests = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input) => {
    const url = String(input);
    requests.push(url);
    if (url.includes("/s/")) return new Response('<a href="/movies/108895"><img class="image"></a>', { status: 200 });
    if (url.includes("/movies/108895")) return new Response(detailHtml, { status: 200 });
    if (url.includes("seed_id=101")) return new Response('<script>const data = "' + b64(magnetA) + '";</script>', { status: 200 });
    if (url.includes("seed_id=102")) return new Response('<script>const data = "' + b64(magnetB) + '";</script>', { status: 200 });
    return new Response("not found", { status: 404 });
  };
  try {
    const reply = await seedogSearch(row, { keyword: "沙丘" });
    assert.equal(reply.status, "ok");
    assert.equal(reply.results.length, 2);
    const a = reply.results.find((hit) => hit.kind === "magnet" && hit.infoHash === "0123456789abcdef0123456789abcdef01234567");
    const b = reply.results.find((hit) => hit.kind === "magnet" && hit.infoHash === "89abcdef0123456789abcdef0123456789abcdef");
    assert.ok(a);
    assert.ok(b);
    assert.equal(a.title, "沙丘：预言 Dune: Prophecy");
    assert.equal(a.upstream, "seedog");
    assert.equal(requests.filter((url) => url.includes("seed_id=")).length, 2);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("SeedHub still reports a Cloudflare challenge instead of treating it as zero results", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response("challenge", { status: 403 });
  try {
    await assert.rejects(() => seedogSearch(row, { keyword: "沙丘" }), /Cloudflare/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
