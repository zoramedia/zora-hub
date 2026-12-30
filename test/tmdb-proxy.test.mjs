import assert from "node:assert/strict";
import { after, test } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dataDir = mkdtempSync(join(tmpdir(), "zora-hub-tmdb-test-"));
process.env.HUB_DATA_DIR = dataDir;

const {
  buildUpstreamRequestHeaders,
  buildUpstreamUrl,
  normalizeTmdbSourceBase,
  tmdbImageBaseCandidates,
} = await import("../dist/tmdb-proxy.js");
const { encryptText } = await import("../dist/crypto.js");
const { sqlite } = await import("../dist/db.js");

after(() => {
  sqlite.close();
  rmSync(dataDir, { recursive: true, force: true });
});

function source(overrides = {}) {
  return {
    id: 1,
    name: "test",
    base_url: "https://www.zoramedia.top/3",
    image_base_url: null,
    credential_type: "none",
    secret_enc: null,
    enabled: true,
    timeout_ms: 5000,
    sort_order: 0,
    last_status: null,
    last_error: null,
    last_latency_ms: null,
    last_checked_at: null,
    ...overrides,
  };
}

test("normalizes bare origins and custom ports like 19998 without dropping the port", () => {
  assert.equal(normalizeTmdbSourceBase("https://www.zoramedia.top"), "https://www.zoramedia.top/3");
  assert.equal(normalizeTmdbSourceBase("http://192.168.3.88:19998"), "http://192.168.3.88:19998/3");
  assert.equal(normalizeTmdbSourceBase("http://192.168.3.88:19998/3/"), "http://192.168.3.88:19998/3");
  assert.equal(normalizeTmdbSourceBase("ftp://example.com"), null);
});

test("keyless source sends the Zora presence gate, never Hub's own api_key", () => {
  const row = source();
  const headers = buildUpstreamRequestHeaders(row);
  const url = buildUpstreamUrl(row, "movie/550", new URLSearchParams("language=zh-CN&api_key=hub-access-key"));

  assert.equal(headers["x-zora-token"], "zora-hub");
  assert.equal(headers.authorization, undefined);
  assert.equal(url, "https://www.zoramedia.top/3/movie/550?language=zh-CN");
});

test("api_key source uses its configured secret and does not send the gate header", () => {
  const row = source({ credential_type: "api_key", secret_enc: encryptText("tmdb-v3-source-key") });
  const headers = buildUpstreamRequestHeaders(row);
  const url = buildUpstreamUrl(row, "configuration", new URLSearchParams());

  assert.equal(headers["x-zora-token"], undefined);
  assert.equal(headers.authorization, undefined);
  assert.match(url ?? "", /[?&]api_key=tmdb-v3-source-key(?:&|$)/);
});

test("bearer source sends Authorization and does not send the gate header", () => {
  const row = source({ credential_type: "bearer", secret_enc: encryptText("tmdb-v4-read-token") });
  const headers = buildUpstreamRequestHeaders(row);

  assert.equal(headers.authorization, "Bearer tmdb-v4-read-token");
  assert.equal(headers["x-zora-token"], undefined);
});

test("image bases cover new proxy, local backup on 19998, official TMDB and explicit override", () => {
  assert.deepEqual(tmdbImageBaseCandidates(source()), [
    "https://www.zoramedia.top/t/p",
    "https://www.zoramedia.top/img/t/p",
  ]);
  assert.deepEqual(tmdbImageBaseCandidates(source({ base_url: "http://192.168.3.88:19998/3" })), [
    "http://192.168.3.88:19998/t/p",
    "http://192.168.3.88:19998/img/t/p",
  ]);
  assert.deepEqual(tmdbImageBaseCandidates(source({ base_url: "https://api.themoviedb.org/3" })), [
    "https://image.tmdb.org/t/p",
  ]);
  assert.deepEqual(
    tmdbImageBaseCandidates(source({ image_base_url: "http://192.168.3.88:19998/t/p/" })),
    ["http://192.168.3.88:19998/t/p"],
  );
});
