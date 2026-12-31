import assert from "node:assert/strict";
import { after, test } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dataDir = mkdtempSync(join(tmpdir(), "zora-hub-tg-test-"));
process.env.HUB_DATA_DIR = dataDir;

const { sourceSearch, tgChannelNames } = await import("../dist/sources.js");
const { encryptJson } = await import("../dist/crypto.js");
const { sqlite } = await import("../dist/db.js");

after(() => { sqlite.close(); rmSync(dataDir, { recursive: true, force: true }); });

test("tgChannelNames accepts @name, links, bare names and p115strmhelper JSON", () => {
  assert.deepEqual(tgChannelNames("@A\nhttps://t.me/B\nC\n@A"), ["A", "B", "C"]);
  assert.deepEqual(tgChannelNames("[{\"name\":\"x\",\"id\":\"chan1\"}]"), ["chan1"]);
  assert.deepEqual(tgChannelNames("https://t.me/s/chan2?x=1"), ["chan2"]);
});

test("tg source parses a t.me preview message into share and magnet hits", async () => {
  const html = [
    "<div class=\"tgme_widget_message_wrap\"><div class=\"tgme_widget_message\" data-post=\"demo_channel/7\">",
    "<div class=\"tgme_widget_message_text js-message_text\">名称：测试影片<br/><a href=\"https://115.com/s/abc123?password=z1a4#\">115</a><br/>访问码：z1a4<br/>magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567</div>",
    "<div class=\"footer\"><time datetime=\"2025-01-02T03:04:05+00:00\">03:04</time></div></div></div>",
  ].join("");
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(html, { status: 200, headers: { "content-type": "text/html" } });
  try {
    const row = { id: 1, slug: "tg_src", name: "TG 频道", type: "tg", base_url: "https://t.me", credentials_enc: encryptJson({ channels: "@demo_channel", proxy: "" }), enabled: true, timeout_ms: 20000, max_results: 100, sort_order: 0, capabilities: null, last_status: null, last_error: null, last_latency_ms: null, last_checked_at: null };
    const reply = await sourceSearch(row, { keyword: "测试影片" });
    assert.equal(reply.status, "ok");
    assert.equal(reply.results.length, 2);
    const share = reply.results.find((r) => r.kind === "share");
    assert.equal(share?.brand, "115");
    assert.equal(share?.password, "z1a4");
    assert.equal(share?.url, "https://115.com/s/abc123?password=z1a4#");
    const magnet = reply.results.find((r) => r.kind === "magnet");
    assert.equal(magnet?.infoHash, "0123456789abcdef0123456789abcdef01234567");
    assert.match(magnet?.upstream ?? "", /tg\.demo_channel/);
    const onlyMagnet = await sourceSearch(row, { keyword: "测试影片", channels: ["magnet"] });
    assert.equal(onlyMagnet.results.length, 1);
    assert.equal(onlyMagnet.results[0]?.kind, "magnet");
  } finally {
    globalThis.fetch = originalFetch;
  }
});
