import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";
import { ADMIN_PASSWORD, ADMIN_USERNAME, DB_PATH, INITIAL_ACCESS_KEY } from "./config.js";
import { decryptText, encryptJson, encryptText, hashPassword, randomToken } from "./crypto.js";

// SQLite is built into Node (node:sqlite) — no native package, no extra service.
// All timestamps are stored as ISO-8601 UTC strings so they sort correctly as TEXT
// and parse with Date.parse() in gateway.ts.
const NOW_SQL = "strftime('%Y-%m-%dT%H:%M:%fZ','now')";
const NOW_DEFAULT = "(" + NOW_SQL + ")";

fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
export const sqlite = new DatabaseSync(DB_PATH);
sqlite.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");

type SqlParam = string | number | bigint | null | Uint8Array;

function normalizeParam(value: unknown): SqlParam {
  if (value === null || value === undefined) return null;
  if (typeof value === "boolean") return value ? 1 : 0;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "string" || typeof value === "number" || typeof value === "bigint" || value instanceof Uint8Array) return value;
  throw new TypeError("Unsupported SQLite parameter type: " + Object.prototype.toString.call(value));
}

// node:sqlite returns 0/1 for booleans. Keep the public row shape compatible with
// the old pg types so templates and gateway code can keep treating them as booleans.
const BOOLEAN_COLUMNS = new Set(["enabled", "kado_web_search", "has_secret"]);
function normalizeRow(row: Record<string, unknown>): Record<string, unknown> {
  for (const key of BOOLEAN_COLUMNS) {
    if ((row[key] === 0 || row[key] === 1) && key in row) row[key] = row[key] === 1;
  }
  return row;
}

// The source keeps PostgreSQL-style $1 placeholders and now() calls for readability.
// Translate them at the single boundary here: $N -> ? (in occurrence order) and now()
// -> an ISO-8601 UTC SQLite expression.
function prepareStatement(text: string, params: unknown[]): { sql: string; args: SqlParam[] } {
  const args: SqlParam[] = [];
  const sql = text
    .replace(/\bnow\(\)/g, NOW_SQL)
    .replace(/\$(\d+)/g, (_match, raw: string) => {
      const index = Number(raw) - 1;
      if (!Number.isInteger(index) || index < 0 || index >= params.length) throw new Error("Missing SQL parameter $" + raw);
      args.push(normalizeParam(params[index]));
      return "?";
    });
  return { sql, args };
}

export async function query<T = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<T[]> {
  const { sql, args } = prepareStatement(text, params);
  const statement = sqlite.prepare(sql);
  const rows = statement.all(...args);
  return rows.map((row) => normalizeRow(row as Record<string, unknown>)) as unknown as T[];
}

export async function one<T = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<T | undefined> {
  const rows = await query<T>(text, params);
  return rows[0];
}

export async function initDb(): Promise<void> {
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS hub_admins (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT ${NOW_DEFAULT}
    );
    CREATE TABLE IF NOT EXISTS hub_sessions (
      id TEXT PRIMARY KEY,
      admin_id INTEGER NOT NULL REFERENCES hub_admins(id) ON DELETE CASCADE,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT ${NOW_DEFAULT}
    );
    CREATE TABLE IF NOT EXISTS hub_login_tickets (
      ticket_hash TEXT PRIMARY KEY,
      admin_id INTEGER NOT NULL REFERENCES hub_admins(id) ON DELETE CASCADE,
      expires_at TEXT NOT NULL,
      consumed_at TEXT,
      created_at TEXT NOT NULL DEFAULT ${NOW_DEFAULT}
    );
    CREATE INDEX IF NOT EXISTS hub_login_tickets_expires_idx ON hub_login_tickets(expires_at);
    CREATE TABLE IF NOT EXISTS hub_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT ${NOW_DEFAULT}
    );
    CREATE TABLE IF NOT EXISTS hub_groups (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      slug TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      enabled INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT ${NOW_DEFAULT},
      updated_at TEXT NOT NULL DEFAULT ${NOW_DEFAULT}
    );
    CREATE TABLE IF NOT EXISTS hub_models (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      base_url TEXT NOT NULL,
      api_key_enc TEXT,
      model_id TEXT NOT NULL,
      extra_headers TEXT,
      enabled INTEGER NOT NULL DEFAULT 1,
      timeout_ms INTEGER NOT NULL DEFAULT 30000,
      last_status TEXT,
      last_error TEXT,
      last_latency_ms INTEGER,
      failure_count INTEGER NOT NULL DEFAULT 0,
      cooldown_until TEXT,
      kind TEXT NOT NULL DEFAULT 'openai',
      kado_identity TEXT,
      kado_web_search INTEGER NOT NULL DEFAULT 0,
      protocol TEXT NOT NULL DEFAULT 'openai',
      created_at TEXT NOT NULL DEFAULT ${NOW_DEFAULT},
      updated_at TEXT NOT NULL DEFAULT ${NOW_DEFAULT}
    );
    CREATE TABLE IF NOT EXISTS hub_group_models (
      group_id INTEGER NOT NULL REFERENCES hub_groups(id) ON DELETE CASCADE,
      model_id INTEGER NOT NULL REFERENCES hub_models(id) ON DELETE CASCADE,
      sort_order INTEGER NOT NULL DEFAULT 0,
      enabled INTEGER NOT NULL DEFAULT 1,
      PRIMARY KEY (group_id, model_id)
    );
    CREATE TABLE IF NOT EXISTS hub_sources (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      slug TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      type TEXT NOT NULL,
      base_url TEXT NOT NULL,
      credentials_enc TEXT,
      enabled INTEGER NOT NULL DEFAULT 1,
      timeout_ms INTEGER NOT NULL DEFAULT 20000,
      max_results INTEGER NOT NULL DEFAULT 100,
      sort_order INTEGER NOT NULL DEFAULT 0,
      capabilities TEXT,
      last_status TEXT,
      last_error TEXT,
      last_latency_ms INTEGER,
      last_checked_at TEXT,
      created_at TEXT NOT NULL DEFAULT ${NOW_DEFAULT},
      updated_at TEXT NOT NULL DEFAULT ${NOW_DEFAULT}
    );
    CREATE TABLE IF NOT EXISTS hub_subtitle_refs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      source_id INTEGER NOT NULL REFERENCES hub_sources(id) ON DELETE CASCADE,
      ref TEXT UNIQUE NOT NULL,
      upstream_ref TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT ${NOW_DEFAULT}
    );
    CREATE TABLE IF NOT EXISTS hub_tmdb_sources (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      base_url TEXT NOT NULL,
      image_base_url TEXT,
      credential_type TEXT NOT NULL DEFAULT 'none',
      secret_enc TEXT,
      enabled INTEGER NOT NULL DEFAULT 1,
      timeout_ms INTEGER NOT NULL DEFAULT 5000,
      sort_order INTEGER NOT NULL DEFAULT 0,
      last_status TEXT,
      last_error TEXT,
      last_latency_ms INTEGER,
      last_checked_at TEXT,
      created_at TEXT NOT NULL DEFAULT ${NOW_DEFAULT},
      updated_at TEXT NOT NULL DEFAULT ${NOW_DEFAULT}
    );
    CREATE TABLE IF NOT EXISTS hub_webhook_targets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      type TEXT NOT NULL,
      base_url TEXT NOT NULL,
      secret_enc TEXT,
      enabled INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT ${NOW_DEFAULT},
      updated_at TEXT NOT NULL DEFAULT ${NOW_DEFAULT}
    );
    CREATE TABLE IF NOT EXISTS hub_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      kind TEXT NOT NULL,
      ref TEXT,
      status TEXT,
      latency_ms INTEGER,
      detail TEXT,
      created_at TEXT NOT NULL DEFAULT ${NOW_DEFAULT}
    );
    CREATE INDEX IF NOT EXISTS hub_logs_created_idx ON hub_logs(created_at DESC);
  `);

  // Small forward-compatible migration for SQLite databases created by earlier builds.
  const modelColumns = new Set((sqlite.prepare("PRAGMA table_info(hub_models)").all() as { name: string }[]).map((c) => c.name));
  if (!modelColumns.has("kind")) sqlite.exec("ALTER TABLE hub_models ADD COLUMN kind TEXT NOT NULL DEFAULT 'openai'");
  if (!modelColumns.has("kado_identity")) sqlite.exec("ALTER TABLE hub_models ADD COLUMN kado_identity TEXT");
  if (!modelColumns.has("kado_web_search")) sqlite.exec("ALTER TABLE hub_models ADD COLUMN kado_web_search INTEGER NOT NULL DEFAULT 0");
  if (!modelColumns.has("protocol")) sqlite.exec("ALTER TABLE hub_models ADD COLUMN protocol TEXT NOT NULL DEFAULT 'openai'");
  const tmdbColumns = new Set((sqlite.prepare("PRAGMA table_info(hub_tmdb_sources)").all() as { name: string }[]).map((c) => c.name));
  if (!tmdbColumns.has("image_base_url")) sqlite.exec("ALTER TABLE hub_tmdb_sources ADD COLUMN image_base_url TEXT");

  const admins = await query<{ count: number }>("SELECT count(*) AS count FROM hub_admins");
  if (Number(admins[0]?.count ?? 0) === 0) {
    if (!ADMIN_PASSWORD) throw new Error("HUB_ADMIN_PASSWORD is required for first start");
    await query("INSERT INTO hub_admins (username, password_hash) VALUES ($1, $2)", [ADMIN_USERNAME, hashPassword(ADMIN_PASSWORD)]);
    console.log("[hub] seeded admin user:", ADMIN_USERNAME);
  }
  const keyRow = await one<{ value: string }>("SELECT value FROM hub_settings WHERE key = 'access.key'");
  if (!keyRow) {
    const generated = "zh_" + randomToken(30);
    await setSetting("access.key", encryptText(INITIAL_ACCESS_KEY || generated));
    if (!INITIAL_ACCESS_KEY) console.log("[hub] generated access key (view in admin → 设置)");
  }
  const providerPresetMigration = await query<{ value: string }>("SELECT value FROM hub_settings WHERE key = 'migration.llm_provider_presets_v1'");
  if (providerPresetMigration.length === 0) {
    // Before provider presets existed, hub_models.kind='openai' meant a generic OpenAI-compatible upstream.
    await query("UPDATE hub_models SET kind = 'custom' WHERE kind = 'openai'");
    await setSetting("migration.llm_provider_presets_v1", "1");
  }
  const groups = await query<{ count: number }>("SELECT count(*) AS count FROM hub_groups");
  if (Number(groups[0]?.count ?? 0) === 0) {
    await query("INSERT INTO hub_groups (slug, name, description) VALUES ('v1', '默认组', 'Zora 主模型组，组内按顺序故障切换'), ('v2', '备用组', '第二模型组')");
  }
  // First-run default magnet sources: TPB (Apibay) and 纸鸢磁力 are keyless and usable
  // without any account setup. Remember that this seed already ran so a later manual
  // delete or disable is never undone on restart.
  if ((await getSetting("migration.default_magnet_sources_v1")) === null) {
    const existingTypes = new Set((await query<{ type: string }>("SELECT DISTINCT type FROM hub_sources")).map((row) => row.type));
    const orderRow = await one<{ next: number }>("SELECT COALESCE(MAX(sort_order), -1) + 1 AS next FROM hub_sources");
    let sortOrder = Number(orderRow?.next ?? 0);
    const defaults = [
      { slug: "apibay", name: "示例(测试用) · TPB (Apibay)", type: "apibay", baseUrl: "https://apibay.org", creds: {}, timeoutMs: 20000 },
      { slug: "kiteyuan", name: "示例(测试用) · 纸鸢磁力", type: "kiteyuan", baseUrl: "https://magnet.kiteyuan.info/api/v1", creds: { maxEngines: 4 }, timeoutMs: 20000 },
      { slug: "seedhub", name: "示例(测试用) · SeedHub", type: "seedog", baseUrl: "https://seedog.cc", creds: {}, timeoutMs: 20000 },
    ];
    for (const source of defaults) {
      if (existingTypes.has(source.type)) continue;
      if (await one("SELECT 1 FROM hub_sources WHERE slug = $1", [source.slug])) continue;
      await query(
        "INSERT INTO hub_sources (slug, name, type, base_url, credentials_enc, enabled, timeout_ms, max_results, sort_order) VALUES ($1,$2,$3,$4,$5,1,$6,100,$7)",
        [source.slug, source.name, source.type, source.baseUrl, encryptJson(source.creds), source.timeoutMs, sortOrder],
      );
      existingTypes.add(source.type);
      sortOrder += 1;
    }
    await setSetting("migration.default_magnet_sources_v1", "1");
  }

  if ((await getSetting("migration.default_seedhub_source_v1")) === null) {
    const hasSeedhub = await one("SELECT 1 FROM hub_sources WHERE type = 'seedog'");
    if (!hasSeedhub) {
      const orderRow = await one<{ next: number }>("SELECT COALESCE(MAX(sort_order), -1) + 1 AS next FROM hub_sources");
      await query(
        "INSERT INTO hub_sources (slug, name, type, base_url, credentials_enc, enabled, timeout_ms, max_results, sort_order) VALUES ('seedhub',$1,'seedog','https://seedog.cc',$2,1,20000,100,$3)",
        ["示例(测试用) · SeedHub", encryptJson({}), Number(orderRow?.next ?? 0)],
      );
    }
    await setSetting("migration.default_seedhub_source_v1", "1");
  }
  await query("UPDATE hub_sources SET name = '示例(测试用) · TPB (Apibay)' WHERE slug = 'apibay' AND name = 'TPB (Apibay) · apibay.org'");
  await query("UPDATE hub_sources SET name = '示例(测试用) · 纸鸢磁力' WHERE slug = 'kiteyuan' AND name = '纸鸢磁力 · magnet.kiteyuan.info'");
  // Mark rows that still carry the old seeded example names as test-only.
  if ((await getSetting("migration.default_source_example_test_label_v1")) === null) {
    await query("UPDATE hub_sources SET name = '示例(测试用) · TPB (Apibay)' WHERE slug = 'apibay' AND name = '示例 · TPB (Apibay)'");
    await query("UPDATE hub_sources SET name = '示例(测试用) · 纸鸢磁力' WHERE slug = 'kiteyuan' AND name = '示例 · 纸鸢磁力'");
    await query("UPDATE hub_sources SET name = '示例(测试用) · SeedHub' WHERE slug = 'seedhub' AND name = '示例 · SeedHub'");
    await setSetting("migration.default_source_example_test_label_v1", "1");
  }
  if ((await getSetting("migration.remove_default_tmdb_source_v1")) === null) {
    await query("DELETE FROM hub_tmdb_sources WHERE credential_type = 'none' AND base_url IN ('https://www.zoramedia.top/3', 'https://zoramedia.top/3')");
    await setSetting("migration.remove_default_tmdb_source_v1", "1");
  }

  // 2026-12-31: Sukebei and U3C3 are no longer built in. Remove rows seeded by
  // earlier builds so upgraded databases match fresh ones (which never get them).
  // The one-shot marker keeps this cleanup from re-running on every start.
  if ((await getSetting("migration.remove_sukebei_u3c3_v1")) === null) {
    await query("DELETE FROM hub_sources WHERE type IN ('sukebei', 'u3c3')");
    await setSetting("migration.remove_sukebei_u3c3_v1", "1");
  }


}

export async function getSetting(key: string): Promise<string | null> {
  const row = await one<{ value: string }>("SELECT value FROM hub_settings WHERE key = $1", [key]);
  return row?.value ?? null;
}

export async function setSetting(key: string, value: string): Promise<void> {
  await query("INSERT INTO hub_settings (key, value, updated_at) VALUES ($1, $2, now()) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()", [key, value]);
}

export async function getAccessKey(): Promise<string> {
  const raw = await getSetting("access.key");
  const plain = decryptText(raw);
  return plain ?? "";
}

export async function rotateAccessKey(): Promise<string> {
  const next = "zh_" + randomToken(30);
  await setSetting("access.key", encryptText(next));
  // Any ticket issued under the previous key must stop working immediately.
  await query("DELETE FROM hub_login_tickets");
  return next;
}

const LOGIN_TICKET_TTL_MS = 60_000;

function loginTicketHash(ticket: string): string {
  return createHash("sha256").update(ticket).digest("hex");
}

/** Issue a short-lived, single-use console login ticket. Only its SHA-256 is stored. */
export async function createLoginTicket(): Promise<{ ticket: string; expiresAt: string } | null> {
  const admin = await one<{ id: number }>("SELECT id FROM hub_admins ORDER BY id LIMIT 1");
  if (!admin) return null;
  await query("DELETE FROM hub_login_tickets WHERE expires_at <= now() OR consumed_at IS NOT NULL");
  const ticket = randomToken(32);
  const expiresAt = new Date(Date.now() + LOGIN_TICKET_TTL_MS).toISOString();
  await query(
    "INSERT INTO hub_login_tickets (ticket_hash, admin_id, expires_at) VALUES ($1, $2, $3)",
    [loginTicketHash(ticket), admin.id, expiresAt],
  );
  return { ticket, expiresAt };
}

/** Atomically consume a ticket. Returns the bound admin id, or null if missing/expired/used. */
export async function consumeLoginTicket(ticket: string): Promise<number | null> {
  if (!ticket || ticket.length > 200) return null;
  const rows = await query<{ admin_id: number }>(
    "UPDATE hub_login_tickets SET consumed_at = now() WHERE ticket_hash = $1 AND consumed_at IS NULL AND expires_at > now() RETURNING admin_id",
    [loginTicketHash(ticket)],
  );
  return rows[0] ? Number(rows[0].admin_id) : null;
}

export async function writeLog(kind: string, ref: string, status: string, latencyMs: number, detail: unknown): Promise<void> {
  try {
    await query("INSERT INTO hub_logs (kind, ref, status, latency_ms, detail) VALUES ($1, $2, $3, $4, $5)", [
      kind, ref, status, Math.round(latencyMs), typeof detail === "string" ? detail : JSON.stringify(detail),
    ]);
  } catch (error) {
    console.error("[hub] log write failed", error);
  }
}


export const LOG_AUTO_CLEANUP_ENABLED_KEY = "logs.auto_cleanup_enabled";
export const LOG_AUTO_CLEANUP_DAYS_KEY = "logs.auto_cleanup_days";
export const LOG_AUTO_CLEANUP_LAST_KEY = "logs.auto_cleanup_last";

/** Default: enabled, delete logs older than 7 days. */
export async function getLogRetentionConfig(): Promise<{ enabled: boolean; days: number }> {
  const [enabled, days] = await Promise.all([getSetting(LOG_AUTO_CLEANUP_ENABLED_KEY), getSetting(LOG_AUTO_CLEANUP_DAYS_KEY)]);
  const parsed = Number(days);
  return { enabled: enabled !== "0", days: Number.isFinite(parsed) ? Math.max(1, Math.min(365, Math.round(parsed))) : 7 };
}

export async function cleanupOldLogs(nowMs = Date.now()): Promise<number> {
  const config = await getLogRetentionConfig();
  if (!config.enabled) return 0;
  const cutoff = new Date(nowMs - config.days * 24 * 60 * 60 * 1000).toISOString();
  const removed = await query<{ id: number }>("DELETE FROM hub_logs WHERE created_at < $1 RETURNING id", [cutoff]);
  return removed.length;
}

export async function cleanupOldLogsIfDue(nowMs = Date.now()): Promise<number> {
  const day = new Date(nowMs).toISOString().slice(0, 10);
  if ((await getSetting(LOG_AUTO_CLEANUP_LAST_KEY)) === day) return 0;
  const removed = await cleanupOldLogs(nowMs);
  await setSetting(LOG_AUTO_CLEANUP_LAST_KEY, day);
  return removed;
}
