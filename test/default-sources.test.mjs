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

test("fresh database seeds enabled TPB (Apibay) and 纸鸢磁力 defaults", async () => {
  const rows = await sourceRows();
  assert.equal(rows.length, 2);
  const byType = Object.fromEntries(rows.map((row) => [row.type, row]));
  assert.deepEqual(Object.keys(byType).sort(), ["apibay", "kiteyuan"]);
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

test("default seeding is idempotent and a manual delete is not reverted", async () => {
  await initDb();
  assert.equal((await sourceRows()).length, 2);
  await query("DELETE FROM hub_sources WHERE type = 'apibay'");
  await initDb();
  assert.deepEqual((await sourceRows()).map((row) => row.type), ["kiteyuan"]);

  // Simulate the next upgrade: the seed marker is gone, an existing kiteyuan source stays
  // untouched (even if disabled), and only the missing type is added back without duplicates.
  await query("UPDATE hub_sources SET enabled = 0 WHERE type = 'kiteyuan'");
  await query("DELETE FROM hub_settings WHERE key = 'migration.default_magnet_sources_v1'");
  await initDb();
  const afterUpgrade = await sourceRows();
  assert.deepEqual(afterUpgrade.map((row) => row.type).sort(), ["apibay", "kiteyuan"]);
  const kiteyuan = afterUpgrade.find((row) => row.type === "kiteyuan");
  assert.equal(kiteyuan.enabled, false);
  const apibay = afterUpgrade.find((row) => row.type === "apibay");
  assert.equal(apibay.enabled, true);
});
