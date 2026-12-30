import { decryptText } from "./crypto.js";
import { query, writeLog } from "./db.js";

export interface TmdbSourceRow {
  id: number;
  name: string;
  base_url: string;
  image_base_url: string | null;
  credential_type: "none" | "api_key" | "bearer";
  secret_enc: string | null;
  enabled: boolean;
  timeout_ms: number;
  sort_order: number;
  last_status: string | null;
  last_error: string | null;
  last_latency_ms: number | null;
  last_checked_at: string | null;
}

export interface TmdbAttempt {
  sourceId: number;
  name: string;
  status: "ok" | "failed";
  httpStatus?: number;
  latencyMs: number;
  error?: string;
}

export interface TmdbProxyResult {
  ok: boolean;
  status: number;
  text: string;
  attempts: TmdbAttempt[];
}

const ZORA_GATE_HEADER = "x-zora-token";
const ZORA_GATE_VALUE = "zora-hub";

/** Normalize a TMDB API base URL. A bare origin gets the conventional /3 path. */
export function normalizeTmdbSourceBase(raw: string): string | null {
  const value = raw.trim();
  if (!value || value.length > 2048) return null;
  let url: URL;
  try { url = new URL(value); } catch { return null; }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (!url.hostname || url.username || url.password) return null;
  url.search = "";
  url.hash = "";
  let pathname = url.pathname.replace(/\/+$/, "");
  if (!pathname) pathname = "/3";
  return url.origin + pathname;
}

export function buildUpstreamUrl(row: TmdbSourceRow, path: string, params: URLSearchParams): string | null {
  const base = row.base_url.replace(/\/+$/, "");
  const suffix = path.replace(/^\/+/, "");
  if (!suffix || suffix.split("/").some((segment) => segment === ".." || segment === ".")) return null;
  let url: URL;
  try { url = new URL(base + "/" + suffix); } catch { return null; }
  try { if (new URL(base).origin !== url.origin) return null; } catch { return null; }
  const incoming = new URLSearchParams(params);
  // Never forward Zora's own api_key to a Hub-managed upstream; use the source's configured credential.
  incoming.delete("api_key");
  for (const [key, value] of incoming) url.searchParams.append(key, value);
  const secret = decryptText(row.secret_enc) ?? "";
  if (row.credential_type === "api_key" && secret) url.searchParams.set("api_key", secret);
  return url.toString();
}

/** Build outbound auth headers for one configured TMDB source. */
export function buildUpstreamRequestHeaders(row: Pick<TmdbSourceRow, "credential_type" | "secret_enc">): Record<string, string> {
  const headers: Record<string, string> = { accept: "application/json" };
  const secret = decryptText(row.secret_enc) ?? "";
  if (row.credential_type === "bearer" && secret) {
    headers.authorization = "Bearer " + secret;
  } else if (!(row.credential_type === "api_key" && secret)) {
    // The default www.zoramedia.top proxy uses its built-in TMDB credential
    // behind a presence gate when the caller has no key. A source configured
    // as credential_type=none is exactly that keyless caller. A source with
    // its own api_key/bearer secret never sends this gate header.
    headers[ZORA_GATE_HEADER] = ZORA_GATE_VALUE;
  }
  return headers;
}

async function requestOnce(row: TmdbSourceRow, path: string, params: URLSearchParams): Promise<{ ok: boolean; terminal: boolean; status: number; text: string; error?: string; latencyMs: number }> {
  const started = Date.now();
  const url = buildUpstreamUrl(row, path, params);
  if (!url) return { ok: false, terminal: true, status: 400, text: "", error: "invalid TMDB source path", latencyMs: 0 };
  const headers = buildUpstreamRequestHeaders(row);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const controller = new AbortController();
    timer = setTimeout(() => controller.abort(), Math.max(1500, row.timeout_ms || 5000));
    const response = await fetch(url, { method: "GET", headers, signal: controller.signal, redirect: "follow" });
    const text = await response.text();
    if (!response.ok) {
      // 400/404 are valid TMDB answers; other statuses are source failures and can be retried on the next source.
      const terminal = response.status === 400 || response.status === 404;
      return { ok: false, terminal, status: response.status, text, error: "HTTP " + response.status, latencyMs: Date.now() - started };
    }
    try { JSON.parse(text); } catch {
      return { ok: false, terminal: false, status: 502, text: "", error: "upstream returned non-JSON", latencyMs: Date.now() - started };
    }
    return { ok: true, terminal: false, status: response.status, text, latencyMs: Date.now() - started };
  } catch (error) {
    const message = controllerSignalTimedOut(error) ? "timeout" : error instanceof Error ? error.message : String(error);
    return { ok: false, terminal: false, status: 504, text: "", error: message, latencyMs: Date.now() - started };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function controllerSignalTimedOut(error: unknown): boolean {
  return error instanceof Error && (error.name === "AbortError" || error.name === "TimeoutError" || /abort|timeout/i.test(error.message));
}

async function markSource(row: TmdbSourceRow, ok: boolean, latencyMs: number, error?: string): Promise<void> {
  try {
    await query(
      ok
        ? "UPDATE hub_tmdb_sources SET last_status='ok', last_error=NULL, last_latency_ms=$2, last_checked_at=now(), updated_at=now() WHERE id=$1"
        : "UPDATE hub_tmdb_sources SET last_status='failed', last_error=$2, last_latency_ms=$3, last_checked_at=now(), updated_at=now() WHERE id=$1",
      ok ? [row.id, Math.round(latencyMs)] : [row.id, (error ?? "failed").slice(0, 500), Math.round(latencyMs)],
    );
  } catch { /* health update must not break proxy */ }
}

export async function listTmdbSources(onlyEnabled = false): Promise<TmdbSourceRow[]> {
  return await query<TmdbSourceRow>(
    `SELECT * FROM hub_tmdb_sources ${onlyEnabled ? "WHERE enabled = true" : ""} ORDER BY sort_order ASC, id ASC`,
  );
}

/** Try enabled TMDB sources in order; first successful response wins. */
export async function proxyTmdbRequest(path: string, params: URLSearchParams): Promise<TmdbProxyResult> {
  const started = Date.now();
  const sources = await listTmdbSources(true);
  if (sources.length === 0) return { ok: false, status: 503, text: JSON.stringify({ error: { message: "no enabled TMDB sources configured", type: "hub_tmdb_error" } }), attempts: [] };
  const attempts: TmdbAttempt[] = [];
  let lastFailure = "";
  for (const row of sources) {
    const result = await requestOnce(row, path, params);
    attempts.push({ sourceId: row.id, name: row.name, status: result.ok ? "ok" : "failed", ...(result.status ? { httpStatus: result.status } : {}), latencyMs: result.latencyMs, ...(result.error ? { error: result.error.slice(0, 300) } : {}) });
    if (result.ok) {
      await markSource(row, true, result.latencyMs);
      await writeLog("tmdb", path, "ok", Date.now() - started, { attempts });
      return { ok: true, status: result.status, text: result.text, attempts };
    }
    if (result.terminal) {
      await markSource(row, true, result.latencyMs);
      await writeLog("tmdb", path, result.status === 404 ? "not_found" : "client_error", Date.now() - started, { attempts });
      return { ok: true, status: result.status, text: result.text, attempts };
    }
    lastFailure = result.error ?? "failed";
    await markSource(row, false, result.latencyMs, lastFailure);
  }
  await writeLog("tmdb", path, "failed", Date.now() - started, { attempts });
  return {
    ok: false, status: 502,
    text: JSON.stringify({ error: { message: "all TMDB sources failed", type: "hub_tmdb_error", lastError: lastFailure, attempts } }),
    attempts,
  };
}

export async function probeTmdbSource(row: TmdbSourceRow): Promise<{ ok: boolean; message: string; latencyMs: number }> {
  const result = await requestOnce(row, "configuration", new URLSearchParams());
  await markSource(row, result.ok, result.latencyMs, result.error);
  if (result.ok) return { ok: true, message: "TMDB 源检测通过", latencyMs: result.latencyMs };
  return { ok: false, message: result.status === 401 || result.status === 403 ? "认证失败，请检查凭据类型和密钥" : (result.error ?? "TMDB 源检测失败"), latencyMs: result.latencyMs };
}

/** Ordered image bases for one source. An explicit image_base_url is authoritative. */
export function tmdbImageBaseCandidates(row: TmdbSourceRow): string[] {
  const explicit = (row.image_base_url || "").trim().replace(/\/+$/, "");
  if (explicit) return [explicit];
  try {
    const url = new URL(row.base_url);
    if (/(^|\.)themoviedb\.org$/i.test(url.hostname)) return ["https://image.tmdb.org/t/p"];
    // /t/p is the canonical TMDB path shared by the new Zora proxy and the
    // local tmdb_local_backup service (including custom ports such as 19998).
    // Keep /img/t/p as a legacy fallback for older proxy deployments.
    return [url.origin + "/t/p", url.origin + "/img/t/p"];
  } catch {
    return ["https://image.tmdb.org/t/p"];
  }
}

/** Canonical image base for one TMDB source. */
export function tmdbImageBaseFor(row: TmdbSourceRow): string {
  return tmdbImageBaseCandidates(row)[0]!;
}

export interface TmdbImageResult {
  ok: boolean;
  status: number;
  data?: Buffer;
  contentType?: string;
  error?: string;
}

/** Try enabled TMDB sources in order for an image. Each source uses its own image base. */
export async function proxyTmdbImageRequest(size: string, fileName: string): Promise<TmdbImageResult> {
  const sources = await listTmdbSources(true);
  if (sources.length === 0) return { ok: false, status: 503, error: "no enabled TMDB sources configured" };
  let allNotFound = true;
  for (const row of sources) {
    for (const base of tmdbImageBaseCandidates(row)) {
      const url = base + "/" + encodeURIComponent(size) + "/" + encodeURIComponent(fileName);
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const controller = new AbortController();
        timer = setTimeout(() => controller.abort(), Math.max(8000, row.timeout_ms || 5000));
        const response = await fetch(url, { method: "GET", headers: { accept: "image/*" }, signal: controller.signal, redirect: "follow" });
        if (!response.ok) {
          if (response.status !== 404) allNotFound = false;
          continue;
        }
        const contentType = (response.headers.get("content-type") || "").toLowerCase();
        const data = Buffer.from(await response.arrayBuffer());
        if (!contentType.startsWith("image/") || data.length === 0 || data.length > 25 * 1024 * 1024) {
          allNotFound = false;
          continue;
        }
        return { ok: true, status: 200, data, contentType };
      } catch {
        allNotFound = false;
      } finally {
        if (timer) clearTimeout(timer);
      }
    }
  }
  return { ok: false, status: allNotFound ? 404 : 502, error: "all TMDB image sources failed" };
}
