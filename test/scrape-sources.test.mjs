import assert from "node:assert/strict";
import { after, test } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dataDir = mkdtempSync(join(tmpdir(), "zora-hub-scrape-test-"));
process.env.HUB_DATA_DIR = dataDir;

const {
  parseSukebeiHtml, parseU3c3Html, sourceSearch, u3c3Relevant, u3c3TokenFromHtml,
} = await import("../dist/sources.js");
const { sqlite } = await import("../dist/db.js");

after(() => { sqlite.close(); rmSync(dataDir, { recursive: true, force: true }); });

const HASH_A = "b5bf0ece2d46e92f89774824dcc49d08d1fa0aaf";
const HASH_B = "0123456789abcdef0123456789abcdef01234567";
const HASH_AD = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const HASH_IRRELEVANT = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

function sukebeiSource(overrides = {}) {
  return {
    id: 101, slug: "sukebei", name: "Sukebei", type: "sukebei", base_url: "https://sukebei.nyaa.si",
    credentials_enc: null, enabled: true, timeout_ms: 20000, max_results: 100, sort_order: 0,
    capabilities: null, last_status: null, last_error: null, last_latency_ms: null, last_checked_at: null,
    ...overrides,
  };
}

function u3c3Source(overrides = {}) {
  return {
    id: 401, slug: "u3c3", name: "U3C3", type: "u3c3", base_url: "https://u3c3.com",
    credentials_enc: null, enabled: true, timeout_ms: 20000, max_results: 100, sort_order: 0,
    capabilities: null, last_status: null, last_error: null, last_latency_ms: null, last_checked_at: null,
    ...overrides,
  };
}

async function withFetch(handler, fn) {
  const original = globalThis.fetch;
  globalThis.fetch = handler;
  try { return await fn(); } finally { globalThis.fetch = original; }
}

function sukebeiRow({ title, hash, size, date, seeders = "1", leechers = "1" }) {
  return '<tr class="default">' +
    '<td><a href="/?c=1_5" title="Art">cat</a></td>' +
    '<td colspan="2"><a href="/view/1" title="' + title + '">' + title + '</a></td>' +
    '<td class="text-center"><a href="/download/x.torrent">dl</a>' +
    '<a href="magnet:?xt=urn:btih:' + hash + '&amp;dn=dn&amp;tr=udp%3A%2F%2Ftracker.example%3A80%2Fannounce">m</a></td>' +
    '<td class="text-center">' + size + '</td>' +
    '<td class="text-center" data-timestamp="1787841818">' + date + '</td>' +
    '<td class="text-center">' + seeders + '</td><td class="text-center">' + leechers + '</td><td class="text-center">9</td></tr>';
}

const SUK_HTML = '<html><body><table class="table table-bordered torrent-list">' +
  '<thead><tr><th>Category</th><th>Name</th></tr></thead><tbody>' +
  sukebeiRow({ title: "Alpha test 1080p", hash: HASH_A, size: "88.1 MiB", date: "2026-08-27 14:43" }) +
  sukebeiRow({ title: "Beta &amp; test", hash: HASH_B, size: "209.3 MiB", date: "2026-07-04 10:48", seeders: "9", leechers: "0" }) +
  '<tr><td>no magnet row</td><td>X</td><td>Y</td><td>1 MiB</td></tr>' +
  '</tbody></table></body></html>';

function pad(html) {
  return html.length >= 600 ? html : html + " ".repeat(600 - html.length);
}

function tokenHome(token) {
  return '<html><script>\nfunction search21(){\n\tvar txt = 1;\n\t//var dead = "deadbeef12";\n\tvar nmefafej = "' + token + '";\n\twindow.location.href="/?search2="+nmefafej+"&search="+encodeURIComponent(txt);\n}\n</script></html>';
}

function u3c3Row({ hash, titleAttr, text, size, date }) {
  const attr = titleAttr === undefined ? "" : ' title="' + titleAttr + '"';
  const titleHtml = '<a href="/view?id=' + hash + '"' + attr + '>' + (text ?? titleAttr) + '</a>';
  return '<tr class="default"><td>cat</td><td>' + titleHtml + '</td>' +
    '<td class="text-center"><a href="magnet:?xt=urn:btih:' + hash + '&amp;tr=udp%3A%2F%2Ftracker.example">m</a></td>' +
    '<td class="text-center">' + size + '</td><td class="text-center">' + date + '</td><td></td><td></td></tr>';
}

const U3C3_HTML = pad('<html><body><table>' +
  u3c3Row({ hash: HASH_A, titleAttr: "artex533 test", text: "different inner words", size: "1KB", date: "2026-11-11 11:04:54" }) +
  u3c3Row({ hash: HASH_B, text: "Another test result", size: "2.5GB", date: "2026-11-10 10:00:00" }) +
  u3c3Row({ hash: HASH_AD, titleAttr: "AD test special", size: "999GB", date: "2099-03-01 15:59:41" }) +
  u3c3Row({ hash: HASH_IRRELEVANT, titleAttr: "completely unrelated", size: "1GB", date: "2026-11-09 09:00:00" }) +
  u3c3Row({ hash: HASH_A, titleAttr: "artex533 duplicate", size: "1KB", date: "2026-11-11 11:04:54" }) +
  '</table></body></html>');

test("Sukebei sends the nyaa search params and parses magnet rows", async () => {
  const requests = [];
  const reply = await withFetch(async (url, init) => {
    requests.push({ url: String(url), init });
    return new Response(SUK_HTML, { status: 200, headers: { "content-type": "text/html; charset=utf-8" } });
  }, async () => await sourceSearch(sukebeiSource(), { keyword: "test" }));

  assert.equal(requests.length, 1);
  const url = new URL(requests[0].url);
  assert.equal(url.origin + url.pathname, "https://sukebei.nyaa.si/");
  assert.equal(url.searchParams.get("f"), "0");
  assert.equal(url.searchParams.get("c"), "0_0");
  assert.equal(url.searchParams.get("q"), "test");
  assert.equal(url.searchParams.get("p"), "1");
  assert.equal(url.searchParams.has("page"), false);
  assert.ok(String(requests[0].init.headers["user-agent"]).startsWith("Mozilla/5.0"));

  assert.equal(reply.status, "ok");
  assert.equal(reply.results.length, 2);
  const [first, second] = reply.results;
  assert.equal(first.kind, "magnet");
  assert.equal(first.infoHash, HASH_A);
  assert.equal(first.title, "Alpha test 1080p");
  assert.equal(first.sizeBytes, 92379545);
  assert.equal(first.postedAt, "2026-08-27 14:43");
  assert.equal(first.seeders, 1);
  assert.equal(first.leechers, 1);
  assert.ok(first.url.includes("&tr="));
  assert.equal(first.upstream, "sukebei__default");
  assert.equal(second.title, "Beta & test");
  assert.equal(second.sizeBytes, Math.floor(209.3 * 1024 ** 2));
  assert.equal(second.seeders, 9);
});

test("Sukebei retries once and maps a persistent HTTP failure to a fault", async () => {
  let calls = 0;
  const reply = await withFetch(async () => { calls += 1; return new Response("bad gateway", { status: 502 }); }, async () =>
    await sourceSearch(sukebeiSource({ id: 102 }), { keyword: "test" }));
  assert.equal(calls, 2);
  assert.equal(reply.status, "fault");
  assert.equal(reply.reason, "upstream");
});

test("u3c3TokenFromHtml takes the last token var in the 600-char window and falls back", () => {
  const html = '<script>function search21(){\n var first = "abc123";\n //var banned = "badbad";\n var last = "z9y8x7";\n}</script>';
  assert.equal(u3c3TokenFromHtml(html), "z9y8x7");
  assert.equal(u3c3TokenFromHtml("<html>no script here</html>"), "jqimbiux");
});

test("u3c3Relevant accepts the whole keyword or any token of at least 3 chars", () => {
  assert.equal(u3c3Relevant("Some Great Test Movie", "test"), true);
  assert.equal(u3c3Relevant("Some Great Movie", "great test"), true);
  assert.equal(u3c3Relevant("completely unrelated", "naruto"), false);
});

test("U3C3 reads the live token, parses rows, filters relevance/ads and dedupes", async () => {
  const urls = [];
  const reply = await withFetch(async (url) => {
    const value = String(url);
    urls.push(value);
    if (value === "https://u3c3.com/") return new Response(tokenHome("tok12345"), { status: 200 });
    if (value.startsWith("https://u3c3.com/?")) return new Response(U3C3_HTML, { status: 200 });
    throw new Error("unexpected fetch " + value);
  }, async () => await sourceSearch(u3c3Source(), { keyword: "test" }));

  assert.equal(urls.length, 2);
  assert.equal(urls[0], "https://u3c3.com/");
  assert.equal(urls[1], "https://u3c3.com/?search2=tok12345&search=test");
  assert.equal(reply.status, "ok");
  assert.equal(reply.results.length, 2);
  const [first, second] = reply.results;
  assert.equal(first.kind, "magnet");
  assert.equal(first.infoHash, HASH_A);
  assert.equal(first.title, "artex533 test", "title attribute wins over inner text");
  assert.equal(first.sizeBytes, 1024);
  assert.equal(first.postedAt, "2026-11-11 11:04:54");
  assert.equal(first.seeders, 0);
  assert.equal(first.leechers, 0);
  assert.ok(first.url.includes("&tr="));
  assert.equal(second.infoHash, HASH_B);
  assert.equal(second.title, "Another test result");
  assert.equal(second.sizeBytes, Math.floor(2.5 * 1024 ** 3));
  assert.equal(reply.results.some((hit) => hit.infoHash === HASH_AD || hit.infoHash === HASH_IRRELEVANT), false);
  assert.equal(reply.results.filter((hit) => hit.infoHash === HASH_A).length, 1);
});

test("U3C3 refreshes the token on its second attempt for the same mirror", async () => {
  let homeCalls = 0;
  const searchedTokens = [];
  const reply = await withFetch(async (url) => {
    const value = String(url);
    if (value === "https://u3c3.com/") {
      homeCalls += 1;
      return new Response(tokenHome(homeCalls === 1 ? "firsttoken" : "secondtoken"), { status: 200 });
    }
    if (value.startsWith("https://u3c3.com/?")) {
      const token = new URL(value).searchParams.get("search2");
      searchedTokens.push(token);
      if (token === "firsttoken") return new Response(pad("<html>no rows but long enough</html>"), { status: 200 });
      return new Response(U3C3_HTML, { status: 200 });
    }
    throw new Error("unexpected fetch " + value);
  }, async () => await sourceSearch(u3c3Source({ id: 402 }), { keyword: "test" }));

  assert.equal(homeCalls, 2);
  assert.deepEqual(searchedTokens, ["firsttoken", "secondtoken"]);
  assert.equal(reply.status, "ok");
  assert.equal(reply.results.length, 2);
});

test("U3C3 falls back to the next mirror when the first homepage is unreachable", async () => {
  const hosts = [];
  const reply = await withFetch(async (url) => {
    const value = String(url);
    hosts.push(new URL(value).hostname);
    if (value.startsWith("https://u3c3.com/")) return new Response("bad gateway", { status: 502 });
    if (value === "https://www.u3c3.com/") return new Response(tokenHome("wwwtoken"), { status: 200 });
    if (value.startsWith("https://www.u3c3.com/?")) return new Response(U3C3_HTML, { status: 200 });
    throw new Error("unexpected fetch " + value);
  }, async () => await sourceSearch(u3c3Source({ id: 403 }), { keyword: "test" }));

  assert.equal(reply.status, "ok");
  assert.equal(reply.results.length, 2);
  assert.ok(hosts.includes("www.u3c3.com"));
  assert.equal(hosts.filter((host) => host === "u3c3.com").length, 2, "homepage retry once before rotating");
});
