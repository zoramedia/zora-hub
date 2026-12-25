import pg from "pg";
import { ADMIN_PASSWORD, ADMIN_USERNAME, DATABASE_URL, INITIAL_ACCESS_KEY } from "./config.js";
import { decryptText, encryptText, hashPassword, randomToken } from "./crypto.js";

export const pool = DATABASE_URL ? new pg.Pool({ connectionString: DATABASE_URL, max: 10 }) : new pg.Pool({ max: 10 });

export async function query<T extends pg.QueryResultRow = pg.QueryResultRow>(text: string, params: unknown[] = []): Promise<T[]> {
  const result = await pool.query<T>(text, params);
  return result.rows;
}

export async function one<T extends pg.QueryResultRow = pg.QueryResultRow>(text: string, params: unknown[] = []): Promise<T | undefined> {
  const rows = await query<T>(text, params);
  return rows[0];
}

export async function initDb(): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS hub_admins (
      id BIGSERIAL PRIMARY KEY, username TEXT UNIQUE NOT NULL, password_hash TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS hub_sessions (
      id TEXT PRIMARY KEY, admin_id BIGINT NOT NULL REFERENCES hub_admins(id) ON DELETE CASCADE, expires_at TIMESTAMPTZ NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS hub_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT now());
    CREATE TABLE IF NOT EXISTS hub_groups (
      id BIGSERIAL PRIMARY KEY, slug TEXT UNIQUE NOT NULL, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', enabled BOOLEAN NOT NULL DEFAULT true,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS hub_models (
      id BIGSERIAL PRIMARY KEY, name TEXT NOT NULL, base_url TEXT NOT NULL, api_key_enc TEXT, model_id TEXT NOT NULL, extra_headers TEXT,
      enabled BOOLEAN NOT NULL DEFAULT true, timeout_ms INT NOT NULL DEFAULT 30000, last_status TEXT, last_error TEXT, last_latency_ms INT,
      failure_count INT NOT NULL DEFAULT 0, cooldown_until TIMESTAMPTZ, created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS hub_group_models (
      group_id BIGINT NOT NULL REFERENCES hub_groups(id) ON DELETE CASCADE, model_id BIGINT NOT NULL REFERENCES hub_models(id) ON DELETE CASCADE,
      sort_order INT NOT NULL DEFAULT 0, enabled BOOLEAN NOT NULL DEFAULT true, PRIMARY KEY (group_id, model_id)
    );
    CREATE TABLE IF NOT EXISTS hub_sources (
      id BIGSERIAL PRIMARY KEY, slug TEXT UNIQUE NOT NULL, name TEXT NOT NULL, type TEXT NOT NULL, base_url TEXT NOT NULL, credentials_enc TEXT,
      enabled BOOLEAN NOT NULL DEFAULT true, timeout_ms INT NOT NULL DEFAULT 20000, max_results INT NOT NULL DEFAULT 100, sort_order INT NOT NULL DEFAULT 0,
      capabilities TEXT, last_status TEXT, last_error TEXT, last_latency_ms INT, last_checked_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS hub_subtitle_refs (
      id BIGSERIAL PRIMARY KEY, source_id BIGINT NOT NULL REFERENCES hub_sources(id) ON DELETE CASCADE, ref TEXT UNIQUE NOT NULL, upstream_ref TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS hub_tmdb_sources (
      id BIGSERIAL PRIMARY KEY, name TEXT NOT NULL, base_url TEXT NOT NULL, credential_type TEXT NOT NULL DEFAULT 'none',
      secret_enc TEXT, enabled BOOLEAN NOT NULL DEFAULT true, timeout_ms INT NOT NULL DEFAULT 5000, sort_order INT NOT NULL DEFAULT 0,
      last_status TEXT, last_error TEXT, last_latency_ms INT, last_checked_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    ALTER TABLE hub_tmdb_sources ADD COLUMN IF NOT EXISTS image_base_url TEXT;
    CREATE TABLE IF NOT EXISTS hub_webhook_targets (
      id BIGSERIAL PRIMARY KEY, name TEXT NOT NULL, type TEXT NOT NULL, base_url TEXT NOT NULL, secret_enc TEXT,
      enabled BOOLEAN NOT NULL DEFAULT true, created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS hub_logs (
      id BIGSERIAL PRIMARY KEY, kind TEXT NOT NULL, ref TEXT, status TEXT, latency_ms INT, detail TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS hub_logs_created_idx ON hub_logs(created_at DESC);
    ALTER TABLE hub_models ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'openai';
    ALTER TABLE hub_models ADD COLUMN IF NOT EXISTS kado_identity TEXT;
    ALTER TABLE hub_models ADD COLUMN IF NOT EXISTS kado_web_search BOOLEAN NOT NULL DEFAULT false;
    ALTER TABLE hub_models ADD COLUMN IF NOT EXISTS protocol TEXT NOT NULL DEFAULT 'openai';
  `);
  const admins = await query<{ count: string }>("SELECT count(*)::text AS count FROM hub_admins");
  if (admins[0]?.count === "0") {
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
  const groups = await query<{ count: string }>("SELECT count(*)::text AS count FROM hub_groups");
  if (groups[0]?.count === "0") {
    await query("INSERT INTO hub_groups (slug, name, description) VALUES ('v1', '默认组', 'Zora 主模型组，组内按顺序故障切换'), ('v2', '备用组', '第二模型组')");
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
  return next;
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
