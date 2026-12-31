import assert from "node:assert/strict";
import { after, test } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dataDir = mkdtempSync(join(tmpdir(), "zora-hub-default-sources-test-"));
process.env.HUB_DATA_DIR = dataDir;
process.env.HUB_ADMIN_PASSWORD = "default-sources-test-password";
process.env.CONFIG_ENCRYPTION_KEY = "default-sources-test-encryption-key";

const { initDb, query, sqlite } = await import("../dist/db.js");
const { decryptJson } = await import("../dist/crypto.js");
const { storedCaps } = await import("../dist/sources.js");

await initDb();
after(() => { sqlite.close(); rmSync(dataDir, { recursive: true, force: true }); });

const sourceRows = () => query("SELECT slug, name, type, base_url, credentials_enc, enabled, timeout_ms, max_results, sort_order FROM hub_sources ORDER BY sort_order ASC, id ASC");
const tmdbRows = () => query("SELECT name, base_url, image_base_url, credential_type, enabled, timeout_ms, sort_order FROM hub_tmdb_sources ORDER BY sort_order ASC, id ASC");

test("fresh database seeds two enabled default magnet sources", async () => {
  const rows = await sourceRows();
  assert.equal(rows.length, 2);
  const byType = Object.fromEntries(rows.map((row) => [row.type, row]));
  assert.deepEqual(rows.map((row) => row.type), ["apibay", "kiteyuan"]);
  assert.equal(byType.apibay.slug, "apibay");
  assert.equal(byType.apibay.base_url, "https://apibay.org");
  assert.equal(byType.apibay.enabled, true);
  assert.equal(byType.apibay.timeout_ms, 20000);
  assert.equal(byType.apibay.max_results, 100);
  assert.deepEqual(decryptJson(byType.apibay.credentials_enc, null), {});
  assert.deepEqual(storedCaps(byType.apibay).media, ["magnet"]);
  assert.equal(byType.kiteyuan.slug, "kiteyuan");
  assert.equal(byType.kiteyuan.base_url, "https://magnet.kiteyuan.info/api/v1");
  assert.equal(byType.kiteyuan.enabled, true);
  assert.equal(byType.kiteyuan.timeout_ms, 20000);
  assert.deepEqual(decryptJson(byType.kiteyuan.credentials_enc, null), { maxEngines: 4 });
  assert.deepEqual(storedCaps(byType.kiteyuan).media, ["magnet"]);
  assert.deepEqual(rows.map((row) => row.sort_order), [0, 1]);
});

test("fresh database also seeds the keyless default TMDB source", async () => {
  const rows = await tmdbRows();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].base_url, "https://www.zoramedia.top/3");
  assert.equal(rows[0].credential_type, "none");
  assert.equal(rows[0].enabled, true);
  assert.equal(rows[0].timeout_ms, 8000);
  assert.equal(rows[0].image_base_url, null);
});

test("default seeding is idempotent and a manual delete is not reverted", async () => {
  await initDb();
  assert.equal((await sourceRows()).length, 2);
  await query("DELETE FROM hub_sources WHERE type = 'apibay'");
  await initDb();
  assert.deepEqual((await sourceRows()).map((row) => row.type), ["kiteyuan"]);

  // Re-running the v1 seed only restores its missing type; existing sources (even disabled) stay put.
  await query("UPDATE hub_sources SET enabled = 0 WHERE type = 'kiteyuan'");
  await query("DELETE FROM hub_settings WHERE key = 'migration.default_magnet_sources_v1'");
  await initDb();
  const afterV1 = await sourceRows();
  assert.deepEqual(afterV1.map((row) => row.type).sort(), ["apibay", "kiteyuan"]);
  assert.equal(afterV1.find((row) => row.type === "kiteyuan").enabled, false);
  assert.equal(afterV1.find((row) => row.type === "apibay").enabled, true);

  await initDb();
  assert.equal((await sourceRows()).length, 2, "v1 seeding is one-shot");
});

test("upgrade cleanup removes legacy Sukebei and U3C3 source rows", async () => {
  await query("INSERT INTO hub_sources (slug, name, type, base_url, credentials_enc, enabled, timeout_ms, max_results, sort_order) VALUES ('sukebei', 'Sukebei', 'sukebei', 'https://sukebei.nyaa.si', NULL, 1, 20000, 100, 10), ('u3c3', 'U3C3', 'u3c3', 'https://u3c3.com', NULL, 1, 20000, 100, 11)");
  await query("DELETE FROM hub_settings WHERE key = 'migration.remove_sukebei_u3c3_v1'");
  await initDb();
  assert.deepEqual((await sourceRows()).map((row) => row.type).sort(), ["apibay", "kiteyuan"]);
  await initDb();
  assert.deepEqual((await sourceRows()).map((row) => row.type).sort(), ["apibay", "kiteyuan"]);
});

test("source type dropdown has no legacy Sukebei or U3C3 options", async () => {
  const { sourceFormPage } = await import("../dist/templates.js");
  const html = sourceFormPage(null, "csrf");
  assert.doesNotMatch(html, /sukebei|u3c3/i);
  assert.match(html, /<option value="apibay"/);
});

test("default TMDB source never replaces an administrator-configured source", async () => {
  await query("DELETE FROM hub_tmdb_sources");
  await initDb();
  assert.equal((await tmdbRows()).length, 0, "the TMDB seed marker preserves a manual delete");
  await query("DELETE FROM hub_settings WHERE key = 'migration.default_tmdb_source_v1'");
  await query("INSERT INTO hub_tmdb_sources (name, base_url, credential_type, enabled, timeout_ms, sort_order) VALUES ('custom', 'https://custom.tmdb/3', 'none', 1, 3000, 5)");
  await initDb();
  const rows = await tmdbRows();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].name, "custom");
  assert.equal(rows[0].base_url, "https://custom.tmdb/3");
});
