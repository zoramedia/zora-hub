import { createHash, randomBytes, webcrypto } from "node:crypto";
import { ProxyAgent } from "undici";
import { decryptJson, encryptJson } from "./crypto.js";
import { query, one } from "./db.js";
import { proxyTmdbRequest } from "./tmdb-proxy.js";

export const CHANNELS = ["115", "quark", "uc", "guangya", "123", "tianyi", "magnet"] as const;
export type Channel = (typeof CHANNELS)[number];
export type SourceType = "zora_connector" | "pansou" | "prowlarr" | "kiteyuan" | "apibay" | "sukebei" | "u3c3" | "haisou" | "tg" | "gy" | "mukaku" | "re0" | "dian";
export type FaultReason = "upstream" | "timeout" | "rate_limited" | "auth" | "protocol" | "unsupported_context" | "no_source" | "truncated";

export interface SourceRow {
  id: number;
  slug: string;
  name: string;
  type: SourceType;
  base_url: string;
  credentials_enc: string | null;
  enabled: boolean;
  timeout_ms: number;
  max_results: number;
  sort_order: number;
  capabilities: string | null;
  last_status: string | null;
  last_error: string | null;
  last_latency_ms: number | null;
  last_checked_at: string | null;
}

export interface MediaRequest {
  keyword: string;
  mediaContext?: Record<string, unknown>;
  channels?: Channel[];
  episode?: number;
}

export interface MediaHit {
  kind: "share" | "magnet";
  title: string;
  upstream?: string;
  postedAt?: string;
  [key: string]: unknown;
}

export interface MediaReply {
  status: "ok" | "degraded" | "fault";
  results: MediaHit[];
  reason?: FaultReason;
}

interface Credentials {
  mode?: string;
  bearerToken?: string;
  username?: string;
  password?: string;
  apiKey?: string;
  maxEngines?: number;
  channels?: string;
  proxy?: string;
  gyCookie?: string;
  mukakuToken?: string;
  re0ClientId?: string;
  re0ClientSecret?: string;
  re0AccessToken?: string;
  re0RefreshToken?: string;
  re0TokenExp?: number;
  dianEmail?: string;
  dianPassword?: string;
  dianCookie?: string;
  autoUnlock?: boolean;
}

const PANSOU_HOST_BRANDS: Array<[RegExp, Exclude<Channel, "magnet">]> = [
  [/pan\.quark\.cn|quark\.cn/i, "quark"],
  [/115\.com|115cdn\.com|anxia\.com/i, "115"],
  [/drive\.uc\.cn|fast\.uc\.cn/i, "uc"],
  [/123pan\.com|123pan\.cn|123684\.com|123865\.com|123912\.com/i, "123"],
  [/cloud\.189\.cn/i, "tianyi"],
  [/guangyapan\.com|guangya\.com/i, "guangya"],
];

function brandOfUrl(url: string): Channel | null {
  if (/^magnet:/i.test(url)) return "magnet";
  for (const [pattern, brand] of PANSOU_HOST_BRANDS) if (pattern.test(url)) return brand;
  return null;
}

function infoHashOf(url: string): string {
  return /urn:btih:([0-9a-z]+)/i.exec(url)?.[1] ?? "";
}

function parseSize(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return Math.max(0, Math.round(value));
  if (typeof value !== "string") return undefined;
  const match = /^\s*(\d+(?:\.\d+)?)\s*(B|KB|MB|GB|TB|K|M|G|T)?\s*$/i.exec(value);
  if (!match) return undefined;
  const unit = (match[2] || "B").toUpperCase();
  const factor: Record<string, number> = { B: 1, K: 1024, KB: 1024, M: 1024 ** 2, MB: 1024 ** 2, G: 1024 ** 3, GB: 1024 ** 3, T: 1024 ** 4, TB: 1024 ** 4 };
  return Math.round(Number(match[1]) * (factor[unit] ?? 1));
}

function stripTags(value: string): string {
  return value.replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim();
}

function str(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function credentialsOf(row: SourceRow): Credentials {
  return decryptJson<Credentials>(row.credentials_enc, {});
}

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number, proxyUrl?: string): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const extra = proxyUrl ? { dispatcher: new ProxyAgent(proxyUrl) } : {};
    return await fetch(url, { ...init, ...extra, signal: controller.signal, redirect: "error" } as RequestInit);
  } finally {
    clearTimeout(timer);
  }
}

function errorReason(error: unknown): FaultReason {
  if (error instanceof Error) {
    if (error.name === "AbortError" || /timeout/i.test(error.message)) return "timeout";
    const status = /HTTP (\d{3})/.exec(error.message)?.[1];
    if (status) {
      const code = Number(status);
      if (code === 401 || code === 403) return "auth";
      if (code === 429) return "rate_limited";
    }
  }
  return "upstream";
}

function normalizeBase(url: string): string {
  return url.trim().replace(/\/+$/, "");
}

function replyFault(reason: FaultReason): MediaReply {
  return { status: "fault", results: [], reason };
}

function applyUpstream(sourceSlug: string, hits: MediaHit[], max: number): { results: MediaHit[]; truncated: boolean } {
  const out: MediaHit[] = [];
  for (const hit of hits) {
    const upstream = (sourceSlug + "__" + (hit.upstream || "default")).slice(0, 64);
    out.push({ ...hit, upstream });
    if (out.length >= max) break;
  }
  return { results: out, truncated: hits.length > max };
}

function validHit(hit: MediaHit, channels?: Channel[]): boolean {
  const channel = hit.kind === "magnet" ? "magnet" : hit.brand;
  return !channels || channels.includes(channel as Channel);
}

async function zoraConnectorSearch(row: SourceRow, creds: Credentials, req: MediaRequest): Promise<MediaReply> {
  const base = normalizeBase(row.base_url);
  const body = {
    keyword: req.keyword,
    ...(req.mediaContext ? { mediaContext: req.mediaContext } : {}),
    ...(req.channels ? { channels: req.channels } : {}),
    ...(req.episode !== undefined ? { episode: req.episode } : {}),
  };
  const response = await fetchWithTimeout(base + "/search", {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json", ...(creds.bearerToken ? { authorization: "Bearer " + creds.bearerToken } : {}) },
    body: JSON.stringify(body),
  }, row.timeout_ms);
  if (!response.ok) throw new Error("HTTP " + response.status + " " + (await response.text()).slice(0, 200));
  const json = record(await response.json());
  if (!json || !["ok", "degraded", "fault"].includes(String(json.status))) throw new Error("invalid connector response");
  const raw = Array.isArray(json.results) ? json.results : [];
  const hits = raw.map((item) => record(item)).filter((item): item is Record<string, unknown> => Boolean(item)).map((item) => ({ ...item } as MediaHit));
  const reply: MediaReply = json.status === "ok"
    ? { status: "ok", results: hits }
    : json.status === "fault"
      ? { status: "fault", results: [], reason: (json.reason as FaultReason) || "upstream" }
      : { status: "degraded", results: hits, reason: (json.reason as FaultReason) || "upstream" };
  return reply;
}

async function panSouToken(row: SourceRow, creds: Credentials): Promise<string | undefined> {
  if (creds.mode === "none") return undefined;
  if (creds.bearerToken && (creds.mode === "token" || !creds.mode)) return creds.bearerToken;
  if (!creds.username || !creds.password || (creds.mode && creds.mode !== "account")) return undefined;
  const base = normalizeBase(row.base_url);
  const response = await fetchWithTimeout(base + "/api/auth/login", {
    method: "POST", headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({ username: creds.username, password: creds.password }),
  }, row.timeout_ms);
  if (!response.ok) throw new Error("HTTP " + response.status);
  const json = record(await response.json());
  const token = str(json?.token);
  if (!token) throw new Error("PanSou login returned no token");
  return token;
}

async function panSouSearch(row: SourceRow, creds: Credentials, req: MediaRequest): Promise<MediaReply> {
  const base = normalizeBase(row.base_url);
  const token = await panSouToken(row, creds);
  const channels = req.channels?.length ? req.channels : [...CHANNELS];
  const response = await fetchWithTimeout(base + "/api/search", {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json", ...(token ? { authorization: "Bearer " + token } : {}) },
    body: JSON.stringify({ kw: req.keyword, res: "merge", cloud_types: channels }),
  }, row.timeout_ms);
  if (!response.ok) throw new Error("HTTP " + response.status + " " + (await response.text()).slice(0, 200));
  const json = record(await response.json());
  if (!json) throw new Error("PanSou returned invalid JSON");
  const allowed = new Set<Channel>(channels);
  const hits: MediaHit[] = [];
  const push = (item: unknown, group?: Record<string, unknown> | null, bucket?: string) => {
    const rowItem = record(item);
    if (!rowItem) return;
    const url = str(rowItem.url) || str(rowItem.link);
    if (!url) return;
    const channel = brandOfUrl(url);
    if (!channel || !allowed.has(channel)) return;
    const title = str(rowItem.title) || str(rowItem.work_title) || str(rowItem.note) || str(group?.title) || "PanSou 资源";
    const postedAt = str(rowItem.datetime) || str(rowItem.date) || str(rowItem.time) || str(group?.datetime) || undefined;
    const password = str(rowItem.password) || str(rowItem.pwd) || str(rowItem.code) || undefined;
    const sizeBytes = parseSize(rowItem.size);
    const common = { title, ...(postedAt ? { postedAt } : {}), ...(sizeBytes !== undefined ? { sizeBytes } : {}) };
    if (channel === "magnet") {
      const infoHash = infoHashOf(url);
      if (!infoHash) return;
      const seedersRaw = rowItem.seeders;
      const seeders = typeof seedersRaw === "number" ? seedersRaw : typeof seedersRaw === "string" && /^\d+$/.test(seedersRaw) ? Number(seedersRaw) : undefined;
      hits.push({ kind: "magnet", infoHash, ...common, ...(seeders !== undefined ? { seeders } : {}) });
    } else {
      hits.push({ kind: "share", brand: channel, url, ...(password ? { password } : {}), ...common });
    }
    if (bucket) { /* channel already derived from URL */ }
  };
  const merged = record(json.merged_by_type);
  if (merged) {
    for (const list of Object.values(merged)) {
      if (!Array.isArray(list)) continue;
      for (const item of list) push(item);
    }
  }
  if (Array.isArray(json.results)) {
    for (const groupRaw of json.results) {
      const group = record(groupRaw);
      if (!group) continue;
      if (Array.isArray(group.links)) {
        for (const item of group.links) push(item, group);
      } else if (group.links === null) {
        // no links
      }
    }
  }
  if (hits.length === 0 && !merged && !Array.isArray(json.results) && json.total !== 0) return replyFault("protocol");
  const capped = hits.slice(0, row.max_results);
  const truncated = hits.length > row.max_results || (typeof json.total === "number" && json.total > hits.length);
  return truncated ? { status: "degraded", results: capped, reason: "truncated" } : { status: "ok", results: capped };
}

async function prowlarrSearch(row: SourceRow, creds: Credentials, req: MediaRequest): Promise<MediaReply> {
  const base = normalizeBase(row.base_url);
  const url = base + "/api/v1/search?" + new URLSearchParams({ query: req.keyword, type: "search", indexerIds: "-2" });
  const response = await fetchWithTimeout(url, {
    headers: { accept: "application/json", "x-api-key": creds.apiKey || "" },
  }, row.timeout_ms);
  if (!response.ok) throw new Error("HTTP " + response.status + " " + (await response.text()).slice(0, 200));
  const json = await response.json();
  if (!Array.isArray(json)) throw new Error("Prowlarr returned malformed response");
  const seen = new Set<string>();
  const hits: MediaHit[] = [];
  for (const itemRaw of json) {
    const item = record(itemRaw);
    if (!item || str(item.protocol) !== "torrent") continue;
    const title = str(item.title).trim();
    const infoHash = infoHashOf(str(item.infoHash)) || str(item.infoHash);
    if (!title || !infoHash) continue;
    const key = infoHash.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const seedersRaw = item.seeders;
    const seeders = typeof seedersRaw === "number" ? seedersRaw : undefined;
    const sizeBytes = parseSize(item.size);
    const postedAt = str(item.publishDate) || undefined;
    hits.push({
      kind: "magnet", infoHash, title, ...(seeders !== undefined ? { seeders } : {}), ...(sizeBytes !== undefined ? { sizeBytes } : {}),
      ...(postedAt ? { postedAt } : {}), ...(str(item.indexer) ? { upstream: str(item.indexer) } : {}),
    });
  }
  const capped = hits.slice(0, row.max_results);
  return hits.length > row.max_results ? { status: "degraded", results: capped, reason: "truncated" } : { status: "ok", results: capped };
}

const HAISOU_PLATFORMS = ["quark", "uc", "115", "tianyi", "123", "guangya"] as const;
type HaisouPlatform = (typeof HAISOU_PLATFORMS)[number];
const haisouExhaustedDay = new Map<number, string>();
function utcDayNow(): string { return new Date().toISOString().slice(0, 10); }

/** 海搜官方 API（idatariver 项目 b9d1）。只需要 API Key，走 apiok.us 官方搜索接口。 */
async function haisouSearch(row: SourceRow, creds: Credentials, req: MediaRequest): Promise<MediaReply> {
  const requested = req.channels?.length
    ? req.channels.filter((c): c is HaisouPlatform => (HAISOU_PLATFORMS as readonly string[]).includes(c))
    : [...HAISOU_PLATFORMS];
  if (req.channels?.length && requested.length === 0) return { status: "ok", results: [] };
  if (!creds.apiKey) return replyFault("auth");
  if (haisouExhaustedDay.get(row.id) === utcDayNow()) return replyFault("rate_limited");
  const endpoint = row.base_url || "https://apiok.us/api/b9d1/search";
  const url = new URL(endpoint);
  url.searchParams.set("apikey", creds.apiKey);
  try {
    const response = await fetchWithTimeout(url.toString(), {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({
        query: req.keyword,
        page: 1,
        pageSize: 100,
        ...(req.channels?.length ? { platforms: requested } : {}),
      }),
    }, row.timeout_ms);
    if (!response.ok) throw new Error("HTTP " + response.status);
    const json = record(await response.json());
    if (!json) throw new Error("invalid Haisou response");
    if (json.code !== 0) {
      if (json.code === 1005) { haisouExhaustedDay.set(row.id, utcDayNow()); return replyFault("rate_limited"); }
      if (json.code === 1001) return replyFault("auth");
      return replyFault("upstream");
    }
    const result = record(json.result);
    const items = Array.isArray(result?.items) ? result.items : [];
    const seen = new Set<string>();
    const hits: MediaHit[] = [];
    for (const itemRaw of items) {
      const item = record(itemRaw);
      if (!item) continue;
      const platform = str(item.platform).toLowerCase();
      if (!(HAISOU_PLATFORMS as readonly string[]).includes(platform)) continue;
      if (!requested.includes(platform as HaisouPlatform)) continue;
      const shareUrl = str(item.shareUrl);
      if (!shareUrl) continue;
      // 以 URL 形状为准，和 Zora 的海搜分类器一致；仿冒域名直接丢弃。
      if (brandOfUrl(shareUrl) !== platform) continue;
      if (seen.has(shareUrl)) continue;
      seen.add(shareUrl);
      const title = stripTags(str(item.title) || str(item.highlightedTitle)) || "海搜资源";
      const password = str(item.sharePwd);
      const rawSize = typeof item.sizeBytes === "number" && Number.isFinite(item.sizeBytes) ? Math.round(item.sizeBytes) : undefined;
      hits.push({
        kind: "share", brand: platform as Exclude<Channel, "magnet">, url: shareUrl, title,
        ...(password ? { password } : {}),
        ...(rawSize !== undefined && rawSize > 0 ? { sizeBytes: rawSize } : {}),
      });
    }
    const capped = hits.slice(0, row.max_results);
    return hits.length > row.max_results ? { status: "degraded", results: capped, reason: "truncated" } : { status: "ok", results: capped };
  } catch (error) {
    return replyFault(errorReason(error));
  }
}

const KITE_ORIGIN = "https://magnet.kiteyuan.info";
const KITE_CLIENT_ID = "DEEPSEARCH100-WEB";
interface KiteState { token?: { value: string; expiresAt: number }; rules?: { items: Record<string, unknown>[]; expiresAt: number } }
const kiteStates = new Map<number, KiteState>();

function kiteHeaders(token?: string): Record<string, string> {
  return {
    "content-type": "application/json", accept: "application/json", origin: KITE_ORIGIN,
    "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/146.0.0.0 Safari/537.36",
    ...(token ? { "x-captcha-token": token } : {}),
  };
}

async function kiteJson(url: string, init: RequestInit, timeoutMs: number): Promise<unknown> {
  const response = await fetchWithTimeout(url, init, timeoutMs);
  if (!response.ok) throw new Error("HTTP " + response.status);
  return response.json();
}

async function kiteToken(row: SourceRow, state: KiteState, timeoutMs: number): Promise<string> {
  const now = Date.now() / 1000;
  if (state.token && state.token.expiresAt - 30 > now) return state.token.value;
  const base = normalizeBase(row.base_url || "https://magnet.kiteyuan.info/api/v1");
  const value = record(await kiteJson(base + "/captcha/init", {
    method: "POST", headers: kiteHeaders(),
    body: JSON.stringify({ action: "init", client_id: KITE_CLIENT_ID, device_id: createHash("sha256").update(String(row.id)).digest("hex").slice(0, 32), meta: { package_name: "magnet.kiteyuan.info", timestamp: String(Date.now()), client_version: "1.0.0" } }),
  }, timeoutMs));
  const token = str(value?.captcha_token).trim();
  if (!token) throw new Error("kiteyuan captcha/init returned no captcha_token");
  const expiresIn = typeof value?.expires_in === "number" ? value.expires_in : 300;
  state.token = { value: token, expiresAt: now + expiresIn };
  return token;
}

async function kiteRules(row: SourceRow, state: KiteState, token: string, timeoutMs: number): Promise<Record<string, unknown>[]> {
  if (state.rules && state.rules.expiresAt > Date.now()) return state.rules.items;
  const base = normalizeBase(row.base_url || "https://magnet.kiteyuan.info/api/v1");
  const value = record(await kiteJson(base + "/rules/cloud", { method: "GET", headers: kiteHeaders(token) }, timeoutMs));
  const regulars = Array.isArray(value?.regulars) ? value.regulars : [];
  const items = regulars.map((entry) => record(entry)).filter((entry): entry is Record<string, unknown> => entry !== null && typeof entry.engineName === "string");
  state.rules = { items, expiresAt: Date.now() + 60 * 60 * 1000 };
  return items;
}

const KITE_PREFERRED = ["BTDigg", "BitSearch", "Nyaa", "TorrentKitty", "1337x", "Knaben", "Mikan", "BTFox", "BTShow", "Tokyotosho", "AnyBT"];

async function kiteyuanSearch(row: SourceRow, creds: Credentials, req: MediaRequest): Promise<MediaReply> {
  if (req.channels?.length && !req.channels.includes("magnet")) return { status: "ok", results: [] };
  const base = normalizeBase(row.base_url || "https://magnet.kiteyuan.info/api/v1");
  const state = kiteStates.get(row.id) ?? {};
  kiteStates.set(row.id, state);
  const token = await kiteToken(row, state, row.timeout_ms);
  const rules = await kiteRules(row, state, token, row.timeout_ms);
  const usable = rules.filter((rule) => rule.engineStatus === "enable" && !(Array.isArray(rule.engineTags) && rule.engineTags.some((tag) => String(tag).toLowerCase() === "porn")) && typeof rule.engineName === "string");
  const preferred = usable.map((rule, index) => ({ rule, index, rank: KITE_PREFERRED.indexOf(String(rule.engineName).trim()) }))
    .filter((entry) => entry.rank >= 0).sort((a, b) => a.rank - b.rank || a.index - b.index).map((entry) => entry.rule);
  const maxEngines = Math.max(1, Math.min(6, typeof creds.maxEngines === "number" && Number.isFinite(creds.maxEngines) ? Math.round(creds.maxEngines) : 4));
  const engines = (preferred.length ? preferred : usable).slice(0, maxEngines);
  if (engines.length === 0) return { status: "degraded", results: [], reason: "no_source" };
  const settled = await Promise.allSettled(engines.map(async (engine) => {
    const value = record(await kiteJson(base + "/magnet/search", {
      method: "POST", headers: kiteHeaders(token),
      body: JSON.stringify({ query: req.keyword, engine_config: engine, page: 1 }),
    }, row.timeout_ms));
    return Array.isArray(value?.results) ? value.results : [];
  }));
  const rows: Record<string, unknown>[] = [];
  let anyFailed = false;
  for (const result of settled) {
    if (result.status === "fulfilled") rows.push(...result.value.map((item) => record(item)).filter((item): item is Record<string, unknown> => Boolean(item)));
    else anyFailed = true;
  }
  const seen = new Set<string>();
  const hits: MediaHit[] = [];
  for (const item of rows) {
    const url = str(item.magnet_url) || str(item.magnetUrl) || str(item.magnet);
    if (!url.startsWith("magnet:")) continue;
    const infoHash = infoHashOf(url);
    if (!infoHash) continue;
    const key = infoHash.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const title = stripTags(str(item.name)) || stripTags(str(item.description)) || "纸鸢磁力资源";
    const sizeBytes = parseSize(item.size);
    const postedAt = str(item.date) || str(item.datetime) || undefined;
    hits.push({ kind: "magnet", infoHash, title, ...(sizeBytes !== undefined ? { sizeBytes } : {}), ...(postedAt ? { postedAt } : {}) });
  }
  const capped = hits.slice(0, row.max_results);
  if (anyFailed) return { status: "degraded", results: capped, reason: "upstream" };
  return hits.length > row.max_results ? { status: "degraded", results: capped, reason: "truncated" } : { status: "ok", results: capped };
}


// ==================== TPB (Apibay) ====================

const APIBAY_DEFAULT_BASE = "https://apibay.org";
const APIBAY_UAS = [
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.1 Safari/605.1.15",
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:132.0) Gecko/20100101 Firefox/132.0",
];
const APIBAY_DEFAULT_TTL_MS = 10 * 60 * 1000;
const apibayDefaultFingerprints = new Map<number, { ids: string; expiresAt: number }>();

function apibayBase(row: SourceRow): string {
  const raw = normalizeBase(row.base_url || APIBAY_DEFAULT_BASE).replace(/\/q\.php(?:[?#].*)?$/i, "");
  return raw || APIBAY_DEFAULT_BASE;
}

function apibayHeaders(): Record<string, string> {
  return { accept: "application/json", "user-agent": randomDesktopUserAgent() };
}

function randomDesktopUserAgent(): string {
  return APIBAY_UAS[Math.floor(Math.random() * APIBAY_UAS.length)] || APIBAY_UAS[0]!;
}

function apibaySearchUrl(base: string, keyword: string): string {
  // Apibay has no page/pageSize parameters; q and cat are the only query parameters.
  return base + "/q.php?" + new URLSearchParams({ q: keyword, cat: "0" }).toString();
}

async function apibayFetchList(row: SourceRow, keyword: string, timeoutMs: number): Promise<unknown[]> {
  const response = await fetchWithTimeout(apibaySearchUrl(apibayBase(row), keyword), { headers: apibayHeaders() }, timeoutMs);
  if (!response.ok) throw new Error("HTTP " + response.status + " " + (await response.text()).slice(0, 200));
  const data = await response.json();
  if (!Array.isArray(data)) throw new Error("Apibay returned malformed response");
  return data;
}

export function apibaySupportsKeyword(keyword: string): boolean {
  // Apibay drops non-ASCII terms: a Chinese-only query becomes an empty query and returns
  // a fixed default popularity list. Only ASCII alphanumeric terms can match anything.
  return /[A-Za-z0-9]/.test(keyword);
}

function apibayFingerprint(items: unknown[]): string {
  return items.map((item) => {
    const row = record(item);
    return row ? String(row.id ?? "") + ":" + str(row.info_hash).toLowerCase() : "";
  }).join("|");
}

async function apibayIsDefaultList(row: SourceRow, keyword: string, items: unknown[], timeoutMs: number): Promise<boolean> {
  // Any query with a non-ASCII term may collapse to Apibay's empty-query default list;
  // a full page can also happen to be exactly that list. Compare it with q=%.
  if (!/[^\x00-\x7F]/.test(keyword) && items.length < 100) return false;
  let cached = apibayDefaultFingerprints.get(row.id);
  if (!cached || cached.expiresAt <= Date.now()) {
    try {
      const baseline = await apibayFetchList(row, "%", timeoutMs);
      if (baseline.length === 0) return false;
      cached = { ids: apibayFingerprint(baseline), expiresAt: Date.now() + APIBAY_DEFAULT_TTL_MS };
      apibayDefaultFingerprints.set(row.id, cached);
    } catch {
      return false;
    }
  }
  return apibayFingerprint(items) === cached.ids;
}

function apibayNonNegativeInt(value: unknown): number {
  const parsed = typeof value === "number" ? value : Number(String(value ?? "").trim());
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : 0;
}

function apibayPostedAt(value: unknown): string | undefined {
  const seconds = apibayNonNegativeInt(value);
  if (!seconds) return undefined;
  const date = new Date(seconds * 1000);
  if (Number.isNaN(date.getTime())) return undefined;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

const APIBAY_ENGLISH_TTL_MS = 24 * 60 * 60 * 1000;
const APIBAY_ENGLISH_NEGATIVE_TTL_MS = 5 * 60 * 1000;
const apibayEnglishTitles = new Map<string, { value: string | null; expiresAt: number }>();
const apibayEnglishInflight = new Map<string, Promise<string | null>>();

function apibayEnglishQuery(mediaContext: Record<string, unknown> | undefined): { path: string; key: string } | null {
  const context = record(mediaContext);
  if (!context) return null;
  const mediaType = str(context.mediaType);
  if (mediaType !== "movie" && mediaType !== "tv" && mediaType !== "anime") return null;
  const rawId = context.tmdbId;
  const tmdbId = typeof rawId === "number" ? rawId : Number(rawId);
  if (!Number.isInteger(tmdbId) || tmdbId <= 0) return null;
  const kind = mediaType === "movie" ? "movie" : "tv";
  return { path: `${kind}/${tmdbId}`, key: `${kind}:${tmdbId}` };
}

/** Resolve the TMDB English display name for Apibay's ASCII-only q.php search. */
async function apibayEnglishTitle(mediaContext: Record<string, unknown> | undefined): Promise<string | null> {
  const query = apibayEnglishQuery(mediaContext);
  if (!query) return null;
  const cached = apibayEnglishTitles.get(query.key);
  if (cached && cached.expiresAt > Date.now()) return cached.value;
  const pending = apibayEnglishInflight.get(query.key);
  if (pending) return pending;
  const lookup = (async () => {
    let value: string | null = null;
    try {
      const result = await proxyTmdbRequest(query.path, new URLSearchParams({ language: "en-US" }));
      if (result.ok && result.status === 200) {
        const data = record(JSON.parse(result.text));
        const candidate = query.path.startsWith("movie/")
          ? str(data?.title).trim() || str(data?.original_title).trim()
          : str(data?.name).trim() || str(data?.original_name).trim();
        const normalized = candidate.replace(/\s+/g, " ").trim();
        if (normalized && /[A-Za-z0-9]/.test(normalized)) value = normalized;
      }
    } catch { value = null; }
    apibayEnglishTitles.set(query.key, { value, expiresAt: Date.now() + (value ? APIBAY_ENGLISH_TTL_MS : APIBAY_ENGLISH_NEGATIVE_TTL_MS) });
    apibayEnglishInflight.delete(query.key);
    return value;
  })();
  apibayEnglishInflight.set(query.key, lookup);
  return lookup;
}

async function apibaySearch(row: SourceRow, _creds: Credentials, req: MediaRequest): Promise<MediaReply> {
  if (req.channels?.length && !req.channels.includes("magnet")) return { status: "ok", results: [] };
  const keyword = req.keyword.trim();
  if (!keyword) return replyFault("protocol");
  // Apibay drops non-ASCII terms. Ask TMDB for the en-US display title (movie/tv)
  // using the tmdbId that Zora already sends in mediaContext, then search that title.
  let queryKeyword = keyword;
  if (/[^\x00-\x7F]/.test(keyword)) {
    const english = await apibayEnglishTitle(req.mediaContext);
    if (english) queryKeyword = english;
  }
  if (!apibaySupportsKeyword(queryKeyword)) return { status: "degraded", results: [], reason: "unsupported_context" };
  const data = await apibayFetchList(row, queryKeyword, row.timeout_ms);
  // No-results is a one-item sentinel array (id 0, name "No results returned"), never an empty array.
  if (data.length === 1) {
    const only = record(data[0]);
    if (only && (String(only.id ?? "") === "0" || str(only.name).trim() === "No results returned")) return { status: "ok", results: [] };
  }
  if (await apibayIsDefaultList(row, queryKeyword, data, row.timeout_ms)) return { status: "ok", results: [] };
  const seen = new Set<string>();
  const hits: MediaHit[] = [];
  for (const raw of data) {
    const item = record(raw);
    if (!item) continue;
    const name = str(item.name).trim();
    const infoHash = str(item.info_hash).trim();
    if (String(item.id ?? "") === "0" || name === "No results returned") continue;
    if (!/^[0-9a-fA-F]{40}$/.test(infoHash) || /^0+$/.test(infoHash)) continue;
    const key = infoHash.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const title = name || "(无标题)";
    const sizeBytes = apibayNonNegativeInt(item.size);
    const seeders = apibayNonNegativeInt(item.seeders);
    const leechers = apibayNonNegativeInt(item.leechers);
    const postedAt = apibayPostedAt(item.added);
    hits.push({
      kind: "magnet", infoHash, title, seeders, leechers,
      ...(sizeBytes > 0 ? { sizeBytes } : {}), ...(postedAt ? { postedAt } : {}),
      url: `magnet:?xt=urn:btih:${infoHash}&dn=${encodeURIComponent(title)}`,
    });
  }
  const capped = hits.slice(0, row.max_results);
  return hits.length > row.max_results ? { status: "degraded", results: capped, reason: "truncated" } : { status: "ok", results: capped };
}


// ==================== HTML helpers for magnet index sites ====================

interface ParsedHtmlAnchor { href: string; title: string; text: string; }

function decodeHtmlText(value: string): string {
  const named: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: " ", hellip: "…", ndash: "–", mdash: "—", lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”" };
  return value.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]+);/gi, (whole, code: string) => {
    if (code[0] === "#") {
      const num = code[1] === "x" || code[1] === "X" ? Number.parseInt(code.slice(2), 16) : Number.parseInt(code.slice(1), 10);
      if (Number.isInteger(num) && num > 0 && num <= 0x10ffff) {
        try { return String.fromCodePoint(num); } catch { return whole; }
      }
      return whole;
    }
    return named[code.toLowerCase()] ?? whole;
  });
}

function htmlAttributes(source: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const re = /([^\s=<>\/]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>]+))/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(source))) {
    const name = match[1]!.toLowerCase();
    attrs[name] = decodeHtmlText(match[2] ?? match[3] ?? match[4] ?? "");
  }
  return attrs;
}

function parseHtmlAnchors(html: string): ParsedHtmlAnchor[] {
  const out: ParsedHtmlAnchor[] = [];
  const re = /<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(html))) {
    const attrs = htmlAttributes(match[1]!);
    const text = decodeHtmlText(stripTags(match[2]!)).replace(/\s+/g, " ").trim();
    out.push({ href: attrs.href ?? "", title: attrs.title ?? "", text });
  }
  return out;
}

function htmlCellText(cellHtml: string): string {
  return decodeHtmlText(stripTags(cellHtml)).replace(/\s+/g, " ").trim();
}

function htmlCellsOf(rowHtml: string): string[] {
  const cells: string[] = [];
  const re = /<td\b[^>]*>([\s\S]*?)<\/td\s*>/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(rowHtml))) cells.push(match[1]!);
  return cells;
}

function htmlRowsIn(html: string): string[] {
  const rows: string[] = [];
  const re = /<tr\b[^>]*>([\s\S]*?)<\/tr\s*>/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(html))) rows.push(match[1]!);
  return rows;
}

function parseTorrentSizeText(text: string): number | undefined {
  // Nyaa writes "88.1 MiB" and U3C3 writes "1.13GB"; both resolve to the same K/M/G/T/P units.
  const match = /^\s*([\d.]+)\s*([KMGTP])?/i.exec(text);
  if (!match) return undefined;
  const value = Number(match[1]);
  if (!Number.isFinite(value)) return undefined;
  const factors: Record<string, number> = { "": 1, K: 1024, M: 1024 ** 2, G: 1024 ** 3, T: 1024 ** 4, P: 1024 ** 5 };
  return Math.floor(value * (factors[(match[2] ?? "").toUpperCase()] ?? 1));
}

function htmlNonNegativeInt(text: string): number {
  const parsed = Number.parseInt(text.replace(/,/g, "").trim(), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

function infoHashFromMagnet(magnet: string): string {
  const match = /btih[:=]([0-9a-fA-F]{40}|[A-Z2-7]{32})/i.exec(magnet);
  return match ? match[1]!.toLowerCase() : "";
}

async function fetchHtmlWithRetry(url: string, timeoutMs: number, retries: number, minLength = 0): Promise<string> {
  let lastError: unknown = new Error("empty HTML response");
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      const response = await fetchWithTimeout(url, { headers: { accept: "text/html,application/xhtml+xml", "user-agent": randomDesktopUserAgent() } }, timeoutMs);
      if (!response.ok) throw new Error("HTTP " + response.status);
      const body = await response.text();
      if (body.length < minLength) throw new Error("short HTML response");
      return body;
    } catch (error) {
      lastError = error;
      if (attempt < retries) await new Promise((resolve) => setTimeout(resolve, 300));
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

// ==================== Sukebei ====================

const SUKEBEI_DEFAULT_BASE = "https://sukebei.nyaa.si";

function sukebeiSearchUrl(base: string, keyword: string): string {
  const params = new URLSearchParams();
  params.set("f", "0");
  params.set("c", "0_0");
  params.set("q", keyword);
  params.set("p", "1");
  return base + "/?" + params.toString();
}

function sukebeiTableBody(html: string): string | null {
  const re = /<table\b([^>]*)>([\s\S]*?)<\/table\s*>/gi;
  let first: string | null = null;
  let match: RegExpExecArray | null;
  while ((match = re.exec(html))) {
    if (first === null) first = match[2]!;
    const classes = (htmlAttributes(match[1]!).class ?? "").split(/\s+/);
    if (classes.includes("table")) return match[2]!;
  }
  return first;
}

export function parseSukebeiHtml(html: string): MediaHit[] {
  const clean = html.replace(/<!--[\s\S]*?-->/g, "");
  const table = sukebeiTableBody(clean);
  if (!table) return [];
  const hits: MediaHit[] = [];
  const seen = new Set<string>();
  for (const row of htmlRowsIn(table)) {
    const cells = htmlCellsOf(row);
    if (cells.length < 4) continue;
    const anchors = parseHtmlAnchors(row);
    let magnet = anchors.find((anchor) => anchor.href.toLowerCase().startsWith("magnet:"))?.href ?? "";
    if (!magnet) {
      const fallback = /magnet:\?[^\s"'<>]+/i.exec(row);
      if (fallback) magnet = decodeHtmlText(fallback[0]);
    }
    if (!magnet) continue;
    const infoHash = infoHashFromMagnet(magnet);
    if (!infoHash || seen.has(infoHash)) continue;
    seen.add(infoHash);
    const titleAnchor = parseHtmlAnchors(cells[1]!) [0];
    let title = (titleAnchor?.text ?? "").trim() || (titleAnchor?.title ?? "").trim() || htmlCellText(cells[1]!).trim();
    if (!title) title = "(无标题)";
    const sizeBytes = parseTorrentSizeText(htmlCellText(cells[3]!));
    const dateText = htmlCellText(cells[4] ?? "");
    const seeders = htmlNonNegativeInt(htmlCellText(cells[5] ?? ""));
    const leechers = htmlNonNegativeInt(htmlCellText(cells[6] ?? ""));
    hits.push({
      kind: "magnet", infoHash, title, seeders, leechers,
      ...(sizeBytes !== undefined ? { sizeBytes } : {}),
      ...(dateText ? { postedAt: dateText } : {}),
      url: magnet,
    });
  }
  return hits;
}

async function sukebeiSearch(row: SourceRow, _creds: Credentials, req: MediaRequest): Promise<MediaReply> {
  if (req.channels?.length && !req.channels.includes("magnet")) return { status: "ok", results: [] };
  const keyword = req.keyword.trim();
  if (!keyword) return replyFault("protocol");
  const base = normalizeBase(row.base_url || SUKEBEI_DEFAULT_BASE);
  const html = await fetchHtmlWithRetry(sukebeiSearchUrl(base, keyword), row.timeout_ms, 1);
  const hits = parseSukebeiHtml(html);
  const capped = hits.slice(0, row.max_results);
  return hits.length > row.max_results ? { status: "degraded", results: capped, reason: "truncated" } : { status: "ok", results: capped };
}

// ==================== U3C3 ====================

const U3C3_DEFAULT_BASE = "https://u3c3.com";
const U3C3_MIRRORS = ["https://u3c3.com", "https://www.u3c3.com", "https://u3c3.com.atlaq.com"];
const U3C3_FALLBACK_TOKEN = "jqimbiux";
const u3c3HealthyMirrors = new Map<number, string>();

export function u3c3TokenFromHtml(html: string): string {
  const index = html.indexOf("function search21()");
  const segment = index >= 0 ? html.slice(index, index + 600) : "";
  const re = /^\s*var\s+\w+\s*=\s*"([a-z0-9]+)"/gmi;
  let last = "";
  let match: RegExpExecArray | null;
  while ((match = re.exec(segment))) last = match[1] ?? "";
  return last || U3C3_FALLBACK_TOKEN;
}

export function u3c3Relevant(title: string, keyword: string): boolean {
  const t = (title || "").toLowerCase();
  const k = keyword.trim().toLowerCase();
  if (k && t.includes(k)) return true;
  let parts = k.split(/[\s_-]+/).filter((part) => part.length >= 3);
  if (parts.length === 0) parts = [k];
  return parts.some((part) => part.length > 0 && t.includes(part));
}

function u3c3MirrorList(row: SourceRow): string[] {
  const primary = normalizeBase(row.base_url || U3C3_DEFAULT_BASE);
  return [...new Set([primary, ...U3C3_MIRRORS])];
}

function u3c3SearchUrl(mirror: string, keyword: string, token: string): string {
  const q = "search2=" + encodeURIComponent(token) + "&search=" + encodeURIComponent(keyword);
  return mirror + "/?" + q;
}

export function parseU3c3Html(html: string, keyword: string): MediaHit[] {
  const clean = html.replace(/<!--[\s\S]*?-->/g, "");
  const hits: MediaHit[] = [];
  const seen = new Set<string>();
  for (const row of htmlRowsIn(clean)) {
    const anchors = parseHtmlAnchors(row);
    const magnetAnchor = anchors.find((anchor) => anchor.href.toLowerCase().startsWith("magnet:"));
    if (!magnetAnchor) continue;
    const infoHash = infoHashFromMagnet(magnetAnchor.href);
    if (!infoHash || seen.has(infoHash)) continue;
    seen.add(infoHash);
    const cells = htmlCellsOf(row);
    const sizeText = cells[3] ? htmlCellText(cells[3]) : "";
    const dateText = cells[4] ? htmlCellText(cells[4]) : "";
    if (dateText.includes("2099") || sizeText.toUpperCase().replace(/\s+/g, "").includes("999GB")) continue;
    const titleAnchor = anchors.find((anchor) => anchor.href.includes("/view?id="));
    let title = (titleAnchor?.title ?? "").trim() || (titleAnchor?.text ?? "").trim();
    if (!title && cells[1]) title = htmlCellText(cells[1]).trim();
    if (!title) title = "(无标题)";
    if (!u3c3Relevant(title, keyword)) continue;
    const sizeBytes = parseTorrentSizeText(sizeText);
    hits.push({
      kind: "magnet", infoHash, title, seeders: 0, leechers: 0,
      ...(sizeBytes !== undefined ? { sizeBytes } : {}),
      ...(dateText ? { postedAt: dateText } : {}),
      url: magnetAnchor.href,
    });
  }
  return hits;
}

async function u3c3Search(row: SourceRow, _creds: Credentials, req: MediaRequest): Promise<MediaReply> {
  if (req.channels?.length && !req.channels.includes("magnet")) return { status: "ok", results: [] };
  const keyword = req.keyword.trim();
  if (!keyword) return replyFault("protocol");
  const mirrors = u3c3MirrorList(row);
  const healthy = u3c3HealthyMirrors.get(row.id);
  if (healthy) {
    const index = mirrors.indexOf(healthy);
    if (index > 0) {
      mirrors.splice(index, 1);
      mirrors.unshift(healthy);
    }
  }
  const homeTimeout = Math.min(row.timeout_ms || 10000, 10000);
  for (const mirror of mirrors) {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      let homeHtml: string;
      try {
        homeHtml = await fetchHtmlWithRetry(mirror + "/", homeTimeout, 1);
      } catch {
        break; // homepage unreachable -> next mirror
      }
      const token = u3c3TokenFromHtml(homeHtml);
      let pageHtml: string;
      try {
        pageHtml = await fetchHtmlWithRetry(u3c3SearchUrl(mirror, keyword, token), row.timeout_ms, 1, 500);
      } catch {
        continue; // invalid HTML -> next attempt with a fresh token
      }
      const hits = parseU3c3Html(pageHtml, keyword);
      if (hits.length === 0) continue;
      u3c3HealthyMirrors.set(row.id, mirror);
      const capped = hits.slice(0, row.max_results);
      return hits.length > row.max_results ? { status: "degraded", results: capped, reason: "truncated" } : { status: "ok", results: capped };
    }
  }
  return { status: "degraded", results: [], reason: "upstream" };
}

// ==================== TG 频道 ====================

const TG_MAX_CHANNELS = 20;
const TG_CONCURRENCY = 3;
const TG_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

interface TgMessageLink { url: string; kind: "115" | "magnet" | "ed2k"; }
interface TgMessage {
  channel: string;
  msgId?: number;
  date: string;
  title: string;
  content: string;
  tags: string[];
  links: TgMessageLink[];
  main?: TgMessageLink;
  pass?: string;
}

const tgNamedEntities: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", hellip: "…" };
function tgDecodeEntities(value: string): string {
  return value.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z][a-zA-Z0-9]+);/g, (m, body: string) => {
    if (body.startsWith("#")) {
      const code = body[1]?.toLowerCase() === "x" ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      try { return Number.isFinite(code) ? String.fromCodePoint(code) : m; } catch { return m; }
    }
    return tgNamedEntities[body.toLowerCase()] ?? m;
  });
}

function tgText(value: string): string {
  return tgDecodeEntities(value.replace(/<[^>]*>/g, " ")).replace(/[ \t]+/g, " ").trim();
}

function tgTrimLinkTail(value: string): string {
  return value.replace(/[.,;。，；）】」"']+#?$/g, "");
}

export function tgChannelNames(raw: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const add = (v: unknown) => {
    if (typeof v !== "string" && typeof v !== "number") return;
    let s = String(v).trim();
    if (!s) return;
    if (s.includes("t.me/")) {
      s = s.slice(s.indexOf("t.me/") + 5).replace(/^s\//, "");
    }
    s = s.replace(/^@/, "");
    const cut = s.search(/[?#/\s]/);
    if (cut >= 0) s = s.slice(0, cut);
    if (!s) return;
    const key = s.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push(s);
  };
  const text = raw.trim();
  if (text.startsWith("[")) {
    try {
      const list: unknown = JSON.parse(text);
      if (Array.isArray(list)) {
        for (const entry of list) if (entry && typeof entry === "object") add((entry as Record<string, unknown>).id);
        return out;
      }
    } catch { /* fall through to plain text */ }
  }
  for (const token of text.split(/[\n\r,，\s]+/)) add(token);
  return out;
}

function tgExtractMessageText(seg: string): string | null {
  const i = seg.indexOf("js-message_text");
  if (i < 0) return null;
  const start = seg.lastIndexOf("<div", i);
  if (start < 0) return null;
  const gt = seg.indexOf(">", start);
  if (gt < 0) return null;
  const innerStart = gt + 1;
  let depth = 1;
  let j = innerStart;
  while (j < seg.length && depth > 0) {
    const openIdx = seg.indexOf("<div", j);
    const closeIdx = seg.indexOf("</div>", j);
    if (closeIdx < 0) return seg.slice(innerStart);
    if (openIdx >= 0 && openIdx < closeIdx) {
      depth++;
      j = openIdx + 4;
    } else {
      depth--;
      if (depth === 0) return seg.slice(innerStart, j + closeIdx);
      j += closeIdx + 6;
    }
  }
  return seg.slice(innerStart);
}

const TG_LINK_PATTERNS: Array<{ kind: "115" | "magnet" | "ed2k"; re: RegExp }> = [
  { kind: "115", re: /https?:\/\/(?:115\.com|115cdn\.com|anxia\.com)\/s\/[A-Za-z0-9_-]+(?:\?[^"'\s<>]*)?(?:#[^"'\s<>]*)?/gi },
  { kind: "magnet", re: /magnet:\?xt=urn:btih:[0-9a-zA-Z]{8,}/gi },
  { kind: "ed2k", re: /ed2k:\/\/\|file\|[^|<>\s]+\|\d+\|[0-9a-fA-F]{32}\|\/?/gi },
];
const TG_PASS_RE = /(?:提取码|访问码|密码|口令)\s*[:：]?\s*([0-9a-zA-Z]{4})/;
const TG_PASS_URL_RE = /[?&](?:password|pwd|code)=([0-9a-zA-Z]+)/;
const TG_HREF_RE = /href="([^"]+)"/g;
const TG_TAG_RE = /#([^#\s<>"']+)/g;
const TG_TITLE_LEAD_RE = /^\s*(?:资源)?(?:名称|片名|标题)\s*[:：]\s*/;

function tgParseMessage(segInput: string, fallbackChannel: string): TgMessage | null {
  const seg = segInput.replace(/<\/?mark\b[^>]*>/g, "");
  const inner = tgExtractMessageText(seg);
  if (inner === null) return null;
  const msg: TgMessage = { channel: fallbackChannel, date: "", title: "", content: "", tags: [], links: [] };
  const post = /data-post="([^"\/]+)\/(\d+)"/.exec(seg);
  if (post) { msg.channel = post[1]!; msg.msgId = Number(post[2]); }
  const time = /<time[^>]*datetime="([^"]+)"/.exec(seg);
  if (time) msg.date = time[1]!;

  const seenLinks = new Set<string>();
  const addLink = (raw: string) => {
    const text = tgDecodeEntities(raw);
    for (const pattern of TG_LINK_PATTERNS) {
      for (const match of text.matchAll(pattern.re)) {
        const url = match[0];
        if (seenLinks.has(url)) continue;
        seenLinks.add(url);
        const item: TgMessageLink = { url, kind: pattern.kind };
        msg.links.push(item);
      }
    }
  };
  for (const m of inner.matchAll(TG_HREF_RE)) addLink(m[1]!);
  addLink(inner);

  for (const m of inner.matchAll(TG_TAG_RE)) { if (msg.tags.length < 6) msg.tags.push(m[1]!); }
  const parts = inner.split(/<br\s*\/?>/i, 2);
  msg.title = tgText(parts[0] ?? "");
  if (parts.length > 1) msg.content = tgText(parts[1]!);
  if (!msg.title) msg.title = tgText(inner);
  if (!msg.title) return null;

  for (const source of [msg.title, msg.content]) {
    const m = TG_PASS_RE.exec(source);
    if (m) { msg.pass = m[1]; break; }
  }
  if (!msg.pass) {
    for (const l of msg.links) {
      if (l.kind !== "115") continue;
      const m = TG_PASS_URL_RE.exec(l.url);
      if (m) { msg.pass = m[1]; break; }
    }
  }
  msg.main = msg.links.find((l) => l.kind === "115") ?? msg.links[0];
  return msg;
}

function tgParseChannel(pageHtml: string, channel: string): TgMessage[] {
  const marker = "tgme_widget_message_wrap";
  const out: TgMessage[] = [];
  let pos = 0;
  while (true) {
    const start = pageHtml.indexOf(marker, pos);
    if (start < 0) break;
    let end = pageHtml.indexOf(marker, start + marker.length);
    if (end < 0) end = pageHtml.length;
    const seg = pageHtml.slice(start, end);
    pos = start + marker.length;
    const msg = tgParseMessage(seg, channel);
    if (msg && msg.links.length) out.push(msg);
  }
  return out;
}

function tgLinkFileName(link: string): string {
  if (link.toLowerCase().startsWith("ed2k://")) {
    const parts = link.split("|");
    if (parts.length >= 4) { try { return decodeURIComponent(parts[2]!); } catch { return parts[2]!; } }
    return "";
  }
  if (link.toLowerCase().startsWith("magnet:")) {
    try { return new URL(link).searchParams.get("dn") ?? ""; } catch { return ""; }
  }
  return "";
}

function tgUpstream(channel: string): string {
  return ("tg." + channel).replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 64);
}

function tgMessageHits(messages: TgMessage[], seen: Set<string>): MediaHit[] {
  const out: MediaHit[] = [];
  for (const msg of messages) {
    let msgTitle = msg.title.replace(TG_TITLE_LEAD_RE, "").trim() || msg.title;
    const sizeMatch = /(\d+(?:\.\d+)?)\s*(T|G|M|K)(?:i?B)?(?![A-Za-z])/i.exec(msg.content);
    const sizeBytes = sizeMatch ? parseSize(sizeMatch[1]! + sizeMatch[2]!) : undefined;
    for (const l of msg.links) {
      const url = tgTrimLinkTail(l.url);
      if (!url || seen.has(url)) continue;
      seen.add(url);
      const fileName = tgLinkFileName(url);
      const title = (fileName && stripTags(fileName)) || msgTitle || "TG 频道资源";
      if (l.kind === "115") {
        out.push({
          kind: "share", brand: "115", title, url,
          ...(msg.pass ? { password: msg.pass } : {}),
          ...(sizeBytes !== undefined ? { sizeBytes } : {}),
          ...(msg.date ? { postedAt: msg.date } : {}),
          upstream: tgUpstream(msg.channel),
        });
      } else if (l.kind === "magnet") {
        const infoHash = infoHashOf(url);
        if (!infoHash) continue;
        out.push({
          kind: "magnet", title, infoHash,
          ...(sizeBytes !== undefined ? { sizeBytes } : {}),
          ...(msg.date ? { postedAt: msg.date } : {}),
          upstream: tgUpstream(msg.channel),
        });
      }
    }
  }
  return out;
}

async function tgSearch(row: SourceRow, creds: Credentials, req: MediaRequest): Promise<MediaReply> {
  const channels = tgChannelNames(creds.channels ?? "").slice(0, TG_MAX_CHANNELS);
  if (!channels.length) return replyFault("no_source");
  if (req.channels?.length && !req.channels.some((c) => c === "115" || c === "magnet")) {
    return { status: "ok", results: [] };
  }
  const base = normalizeBase(row.base_url || "https://t.me");
  const proxy = creds.proxy?.trim() || undefined;
  const pages: Array<string | null> = new Array(channels.length).fill(null);
  const errors: unknown[] = [];
  let next = 0;
  async function worker() {
    while (true) {
      const i = next++;
      if (i >= channels.length) return;
      const url = base + "/s/" + encodeURIComponent(channels[i]!) + "?q=" + encodeURIComponent(req.keyword);
      try {
        const response = await fetchWithTimeout(url, {
          headers: { "user-agent": TG_UA, "accept-language": "zh-CN,zh;q=0.9,en;q=0.8", accept: "text/html,application/xhtml+xml" },
        }, row.timeout_ms, proxy);
        if (!response.ok) throw new Error("HTTP " + response.status);
        pages[i] = await response.text();
      } catch (error) {
        errors.push(error);
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(TG_CONCURRENCY, channels.length) }, () => worker()));

  let failReason: FaultReason | undefined;
  for (const err of errors) failReason = mergeReason(failReason, errorReason(err));
  if (errors.length === channels.length) return replyFault(failReason ?? "upstream");

  const seen = new Set<string>();
  const hits: MediaHit[] = [];
  for (let i = 0; i < channels.length; i++) {
    const html = pages[i];
    if (html === null || html === undefined) continue;
    hits.push(...tgMessageHits(tgParseChannel(html, channels[i]!), seen));
  }
  if (errors.length > 0) return { status: "degraded", reason: failReason ?? "upstream", results: hits };
  return { status: "ok", results: hits };
}



// ==================== 观影（直接对接，参考 115-Station guanying.go） ====================
const GY_DEFAULT_BASE = "https://www.xn--wcv59z.com";
const GY_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";
const gySessions = new Map<number, Record<string, string>>();

function gyCookieHeader(jar: Record<string, string>): string {
  return Object.entries(jar).map(([k, v]) => k + "=" + v).join("; ");
}
function gyAbsorbCookies(jar: Record<string, string>, headers: Headers): void {
  const h = headers as Headers & { getSetCookie?: () => string[] };
  const list = typeof h.getSetCookie === "function" ? h.getSetCookie() : [];
  for (const line of list) {
    const first = line.split(";", 1)[0] ?? "";
    const i = first.indexOf("=");
    if (i > 0) jar[first.slice(0, i).trim()] = first.slice(i + 1).trim();
  }
}
function gyIsPow(body: string): boolean { return body.includes("powSolve") || body.includes("pow.core"); }
function gyIsNoLogin(body: string): boolean {
  return body.includes("nologin-e02c") || body.includes("请登录后继续") || body.includes("未登录，访问受限");
}
function gyCode403(body: string): boolean {
  const s = body.trim();
  if (!s.startsWith("{")) return false;
  try { return (JSON.parse(s) as Record<string, unknown>).code === 403; } catch { return false; }
}

interface GyFetchOpts { method?: string; form?: Record<string, string>; headers?: Record<string, string>; }

async function gyFetchText(row: SourceRow, jar: Record<string, string>, path: string, proxy: string | undefined, opts: GyFetchOpts = {}): Promise<string> {
  let url = normalizeBase(row.base_url || GY_DEFAULT_BASE) + path;
  for (let hop = 0; hop < 6; hop++) {
    const formBody = opts.form ? new URLSearchParams(opts.form).toString() : undefined;
    const response = await fetchWithTimeout(url, {
      method: opts.method ?? "GET",
      headers: {
        "user-agent": GY_UA,
        ...(formBody !== undefined ? { "content-type": "application/x-www-form-urlencoded" } : {}),
        ...(Object.keys(jar).length ? { cookie: gyCookieHeader(jar) } : {}),
        ...(opts.headers ?? {}),
      },
      ...(formBody !== undefined ? { body: formBody } : {}),
    }, row.timeout_ms, proxy);
    gyAbsorbCookies(jar, response.headers);
    const location = response.headers.get("location");
    if ([301, 302, 303, 307, 308].includes(response.status) && location) {
      url = new URL(location, url).toString();
      continue;
    }
    const text = await response.text();
    if (!response.ok && response.status !== 403) throw new Error("观影 HTTP " + response.status);
    return text;
  }
  throw new Error("观影重定向过多");
}

async function gyPow(row: SourceRow, jar: Record<string, string>, proxy: string | undefined): Promise<void> {
  const raw = await gyFetchText(row, jar, "/res/pow", proxy);
  let ch: Record<string, unknown>;
  try { ch = JSON.parse(raw) as Record<string, unknown>; } catch { throw new Error("观影 PoW 挑战解析失败"); }
  if (typeof ch.N !== "string" || typeof ch.x !== "string" || typeof ch.t !== "number" || ch.t <= 0) throw new Error("观影 PoW 挑战解析失败");
  let n: bigint, y: bigint;
  try {
    n = BigInt(ch.N.startsWith("0x") || ch.N.startsWith("0X") ? ch.N : "0x" + ch.N);
    y = BigInt(ch.x.startsWith("0x") || ch.x.startsWith("0X") ? ch.x : "0x" + ch.x);
  } catch { throw new Error("观影 PoW 挑战数值非法"); }
  const powStarted = Date.now();
  for (let i = 0; i < ch.t; i++) y = (y * y) % n;
  const powElapsed = Date.now() - powStarted;
  if (powElapsed < 1000) await new Promise((resolve) => setTimeout(resolve, 1000 - powElapsed + 50));
  const result = await gyFetchText(row, jar, "/res/pow", proxy, { method: "POST", form: { y: y.toString(16), ...(typeof ch.challenge_id === "string" && ch.challenge_id ? { id: ch.challenge_id } : {}) } });
  let vr: Record<string, unknown>;
  try { vr = JSON.parse(result) as Record<string, unknown>; } catch { throw new Error("观影 PoW 验证响应异常"); }
  if (vr.success !== true) throw new Error("观影 PoW 验证被拒");
}

async function gyRequest(row: SourceRow, jar: Record<string, string>, path: string, proxy: string | undefined, opts: GyFetchOpts = {}): Promise<string> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const text = await gyFetchText(row, jar, path, proxy, opts);
    if (gyIsPow(text) && attempt < 2) { await gyPow(row, jar, proxy); continue; }
    return text;
  }
  throw new Error("观影 PoW 验证后请求仍未通过");
}

function gyEnsureJar(row: SourceRow, creds: Credentials): Record<string, string> {
  let jar = gySessions.get(row.id);
  if (jar) return jar;
  jar = {};
  if (creds.gyCookie) {
    for (const piece of creds.gyCookie.split(";")) {
      const i = piece.indexOf("=");
      if (i > 0) jar[piece.slice(0, i).trim()] = piece.slice(i + 1).trim();
    }
  }
  gySessions.set(row.id, jar);
  return jar;
}

async function gyLogin(row: SourceRow, creds: Credentials, jar: Record<string, string>, proxy: string | undefined): Promise<void> {
  if (!creds.username || !creds.password) throw new Error("观影需要登录：未填写账号密码，可填写观影 Cookie 代替");
  const body = await gyRequest(row, jar, "/user/login", proxy, {
    method: "POST",
    form: { code: "", siteid: "1", dosubmit: "1", username: creds.username, password: creds.password, cookietime: "10506240" },
    headers: { "x-requested-with": "XMLHttpRequest" },
  });
  let jr: Record<string, unknown> | null = null;
  try { jr = JSON.parse(body) as Record<string, unknown>; } catch { jr = null; }
  if (!jr) throw new Error("观影登录响应异常");
  const code = Number(jr.code);
  if (code === 200 || code === 0) return;
  const captcha = typeof jr.captcha === "string" ? jr.captcha : jr.captcha ? String(jr.captcha) : "";
  if (captcha && !["0", "false", "null"].includes(captcha.trim())) {
    throw new Error("观影登录要求点选验证码：请先用浏览器登录站点，把 Cookie 复制到「观影 Cookie」字段后重试");
  }
  throw new Error("观影登录失败：" + (typeof jr.msg === "string" && jr.msg ? jr.msg : "code " + String(jr.code)));
}

async function gyGet(row: SourceRow, creds: Credentials, jar: Record<string, string>, path: string, proxy: string | undefined): Promise<string> {
  let body = await gyRequest(row, jar, path, proxy);
  if (gyIsNoLogin(body) || gyCode403(body)) {
    await gyLogin(row, creds, jar, proxy);
    body = await gyRequest(row, jar, path, proxy);
    if (gyIsNoLogin(body) || gyCode403(body)) throw new Error("观影重新登录后仍未通过");
  }
  return body;
}

function gyObjJSON(body: string, key: string): string | null {
  const i = body.indexOf("_obj." + key + "=");
  if (i < 0) return null;
  const start = body.indexOf("{", i);
  if (start < 0) return null;
  let depth = 0, inStr = false, esc = false;
  for (let j = start; j < body.length; j++) {
    const c = body[j]!;
    if (inStr) {
      if (esc) esc = false;
      else if (c === "\\") esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === "{") depth++;
    else if (c === "}") { depth--; if (depth === 0) return body.slice(start, j + 1); }
  }
  return null;
}
function gyStr(v: unknown): string { return typeof v === "string" ? v : typeof v === "number" ? String(v) : ""; }

interface GyTitle { d: string; id: string; title: string; year: string; }
function gyParseTitles(body: string): GyTitle[] {
  const objStr = gyObjJSON(body, "search");
  if (!objStr) return [];
  let l: Record<string, unknown>;
  try { l = ((JSON.parse(objStr) as Record<string, unknown>).l ?? {}) as Record<string, unknown>; } catch { return []; }
  const arr = (k: string): unknown[] => Array.isArray(l[k]) ? l[k] as unknown[] : [];
  const D = arr("d"), I = arr("i"), T = arr("title"), Y = arr("year");
  const out: GyTitle[] = [];
  for (let i = 0; i < I.length; i++) {
    const t: GyTitle = { id: gyStr(I[i]), d: gyStr(D[i]), title: gyStr(T[i]).trim(), year: gyStr(Y[i]) };
    if (t.year === "0") t.year = "";
    if (t.id && t.title && t.d) out.push(t);
  }
  return out;
}

function gyTitleKey(s: string): string {
  let out = "";
  for (const r of s.normalize("NFKC").toLowerCase()) if (/[\p{L}\p{N}]/u.test(r)) out += r;
  return out;
}
function gyLooseMatch(a: string, b: string): boolean {
  let short = a, long = b;
  if ([...short].length > [...long].length) { short = b; long = a; }
  let minLen = 4;
  for (const r of short) if (r.codePointAt(0)! > 127) { minLen = 2; break; }
  return [...short].length >= minLen && long.includes(short);
}
function gyPickTitle(list: GyTitle[], mediaType: string, keyword: string, year: number): GyTitle | null {
  const qk = gyTitleKey(keyword);
  let best: GyTitle | null = null, bestScore = 0;
  for (const t of list) {
    if (mediaType === "movie" && t.d !== "mv") continue;
    if (mediaType === "tv" && t.d !== "tv" && t.d !== "ac") continue;
    let lvl = 0;
    for (const n of [t.title, ...t.title.split(/\s+/)]) {
      const k = gyTitleKey(n);
      if (!k || !qk) continue;
      if (k === qk) { lvl = 2; break; }
      if (lvl < 1 && gyLooseMatch(qk, k)) lvl = 1;
    }
    if (!lvl) continue;
    let score = lvl * 10;
    const ty = Number(t.year) || 0;
    if (year > 0 && ty > 0) {
      const diff = ty - year;
      if (diff === 0) score += 5;
      else if (diff === 1 || diff === -1) score += 2;
      else continue;
    }
    if (score > bestScore) { best = t; bestScore = score; }
  }
  return best;
}

async function gySearch(row: SourceRow, creds: Credentials, req: MediaRequest): Promise<MediaReply> {
  const ctx = req.mediaContext ?? {};
  const tmdbId = typeof ctx.tmdbId === "number" && Number.isSafeInteger(ctx.tmdbId) && ctx.tmdbId > 0 ? ctx.tmdbId : 0;
  if (!tmdbId) return replyFault("unsupported_context");
  const mediaType = ctx.mediaType === "movie" ? "movie" : typeof ctx.mediaType === "string" ? "tv" : "";
  if (!mediaType) return replyFault("unsupported_context");
  if (req.channels?.length && !req.channels.includes("115") && !req.channels.includes("magnet")) return { status: "ok", results: [] };
  const proxy = creds.proxy?.trim() || undefined;
  const jar = gyEnsureJar(row, creds);
  const keyword = req.keyword.trim();
  if (!keyword) return replyFault("protocol");
  const searchBody = await gyGet(row, creds, jar, "/search?q=" + encodeURIComponent(keyword) + "&type=0&mode=2", proxy);
  const titles = gyParseTitles(searchBody);
  const year = typeof ctx.year === "number" ? ctx.year : 0;
  const picked = gyPickTitle(titles, mediaType, keyword, year);
  if (!picked) return { status: "ok", results: [] };
  const detailBody = await gyGet(row, creds, jar, "/res/downurl/" + encodeURIComponent(picked.d) + "/" + encodeURIComponent(picked.id), proxy);
  let d: Record<string, unknown>;
  try { d = JSON.parse(detailBody) as Record<string, unknown>; } catch { throw new Error("观影资源清单不是 JSON"); }
  const dn = (d.downlist ?? {}) as Record<string, unknown>;
  const dl = (dn.list ?? {}) as Record<string, unknown>;
  const pan = (d.panlist ?? {}) as Record<string, unknown>;
  const arr = (o: Record<string, unknown>, k: string): unknown[] => Array.isArray(o[k]) ? o[k] as unknown[] : [];
  const hits: MediaHit[] = [];
  const M = arr(dl, "m"), T = arr(dl, "t"), S = arr(dl, "s"), N = arr(dl, "n");
  for (let i = 0; i < M.length; i++) {
    const hash = gyStr(M[i]).trim();
    if (!/^[0-9a-fA-F]{40}$|^[A-Za-z2-7]{32}$/.test(hash)) continue;
    const title = gyStr(T[i]).trim() || hash;
    const size = parseSize(gyStr(S[i]));
    const t = gyStr(N[i]).trim();
    hits.push({ kind: "magnet", title, infoHash: hash.toLowerCase(), ...(size !== undefined ? { sizeBytes: size } : {}), ...(/^\d{4}-\d{2}-\d{2}/.test(t) ? { postedAt: t } : {}), upstream: "gy.magnet" });
  }
  const PU = arr(pan, "url"), PN = arr(pan, "name"), PP = arr(pan, "p"), PT = arr(pan, "time");
  for (let i = 0; i < PU.length; i++) {
    const url = gyStr(PU[i]).trim();
    if (!url) continue;
    const brand = brandOfUrl(url);
    if (brand !== "115") continue;
    const code = gyStr(PP[i]).trim();
    const title = gyStr(PN[i]).trim() || url;
    const t = gyStr(PT[i]).trim();
    hits.push({ kind: "share", brand, title, url, ...(code ? { password: code } : {}), ...(/^\d{4}-\d{2}-\d{2}/.test(t) ? { postedAt: t } : {}), upstream: "gy.pan" });
  }
  return { status: "ok", results: hits };
}


// ==================== 不太灵 / 木咖（直接对接，参考 115-Station mukaku.go） ====================
const MUKAKU_DEFAULT_BASE = "https://web5.mukaku.com";
const MUKAKU_APP_ID = "83768d9ad4";
const MUKAKU_IDENTITY = "23734adac0301bccdcb107c4aa21f96c";
const MUKAKU_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
interface MukakuVideo { id: number; title: string; otitle: string; years: string; }

function mukakuEnvelope(text: string, status: number): unknown {
  if (status !== 200) throw new Error("不太灵 HTTP " + status);
  let env: Record<string, unknown>;
  try { env = JSON.parse(text) as Record<string, unknown>; } catch { throw new Error("不太灵响应解析失败"); }
  if (Number(env.code) !== 200 || env.success !== true) throw new Error(String(env.message || "不太灵请求失败"));
  return env.data;
}

async function mukakuApi(row: SourceRow, creds: Credentials, method: string, path: string, query: Record<string, string> = {}): Promise<unknown> {
  const base = normalizeBase(row.base_url || MUKAKU_DEFAULT_BASE);
  const params = new URLSearchParams({ ...query, app_id: MUKAKU_APP_ID, identity: MUKAKU_IDENTITY });
  const response = await fetchWithTimeout(base + "/prod/api/v1/" + path + "?" + params.toString(), {
    method,
    headers: {
      "user-agent": MUKAKU_UA,
      "Accept": "application/json;charset=UTF-8",
      ...(creds.mukakuToken ? { authorization: "Bearer " + creds.mukakuToken } : {}),
    },
  }, row.timeout_ms, creds.proxy?.trim() || undefined);
  const text = await response.text();
  if (text.includes("GOEDGE_WAF_CAPTCHA_ID") || text.includes("<title>Verify Yourself</title>")) {
    throw new Error("不太灵触发人机验证（GoEdge WAF 滑块），需要浏览器通道");
  }
  return mukakuEnvelope(text, response.status);
}

function mukakuStr(v: unknown): string { return typeof v === "string" ? v : ""; }

async function mukakuSearchVideos(row: SourceRow, creds: Credentials, keyword: string): Promise<MukakuVideo[]> {
  const data = await mukakuApi(row, creds, "GET", "getVideoList", { sb: keyword, page: "1", limit: "20" });
  const root = record(data);
  const raw = root && Array.isArray(root.data) ? root.data : [];
  const out: MukakuVideo[] = [];
  for (const item of raw) {
    const v = record(item);
    if (!v) continue;
    const id = typeof v.id === "number" ? v.id : Number(v.id);
    if (!Number.isFinite(id) || id <= 0) continue;
    out.push({ id, title: mukakuStr(v.title), otitle: mukakuStr(v.otitle), years: mukakuStr(v.years) });
  }
  return out;
}

function mukakuPickVideo(list: MukakuVideo[], keyword: string, year: number): MukakuVideo | null {
  if (!list.length) return null;
  if (!keyword) return list[0] ?? null;
  const qk = gyTitleKey(keyword);
  let best: MukakuVideo | null = null, bestScore = 0;
  for (const v of list) {
    let lvl = 0;
    for (const n of [v.title, v.otitle]) {
      const k = gyTitleKey(n);
      if (!k || !qk) continue;
      if (k === qk) lvl = 2;
      else if (lvl < 1 && gyLooseMatch(qk, k)) lvl = 1;
    }
    if (!lvl) continue;
    let score = lvl * 10;
    if (year > 0 && v.years.startsWith(String(year))) score += 5;
    if (score > bestScore) { best = v; bestScore = score; }
  }
  return best;
}

function mukakuScanResources(data: unknown): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  const seen = new Set<string>();
  const walk = (node: unknown, depth: number): void => {
    if (depth > 20) return;
    if (Array.isArray(node)) { for (const child of node) walk(child, depth + 1); return; }
    const rec = record(node);
    if (!rec) return;
    const link = typeof rec.link === "string" ? rec.link : "";
    if (link && !seen.has(link)) { seen.add(link); out.push(rec); }
    for (const child of Object.values(rec)) walk(child, depth + 1);
  };
  walk(data, 0);
  return out;
}

async function mukakuSearch(row: SourceRow, creds: Credentials, req: MediaRequest): Promise<MediaReply> {
  if (!creds.mukakuToken) return replyFault("auth");
  if (req.channels?.length && !req.channels.includes("115") && !req.channels.includes("magnet")) return { status: "ok", results: [] };
  const keyword = req.keyword.trim();
  if (!keyword) return replyFault("protocol");
  const videos = await mukakuSearchVideos(row, creds, keyword);
  const ctx = req.mediaContext ?? {};
  const year = typeof ctx.year === "number" ? ctx.year : 0;
  const picked = mukakuPickVideo(videos, keyword, year);
  if (!picked) return { status: "ok", results: [] };
  const detail = await mukakuApi(row, creds, "GET", "getVideoDetail", { id: String(picked.id) });
  const raw = mukakuScanResources(detail);
  const hits: MediaHit[] = [];
  for (const r of raw) {
    const link = mukakuStr(r.link).trim();
    if (!link) continue;
    const name = mukakuStr(r.seed_name).trim() || link;
    let code = mukakuStr(r.code).trim();
    if (code === "null") code = "";
    if (/^magnet:/i.test(link)) {
      const infoHash = infoHashOf(link);
      if (infoHash) hits.push({ kind: "magnet", title: name, infoHash, upstream: "mukaku" });
      continue;
    }
    const brand = brandOfUrl(link);
    if (brand && brand !== "magnet") {
      hits.push({ kind: "share", brand, title: name, url: link, ...(code ? { password: code } : {}), upstream: "mukaku" });
    }
  }
  return { status: "ok", results: hits };
}


// ==================== RE0（直接对接，参考 115-Station re0.go 的 OpenAPI 流程） ====================
const RE0_DEFAULT_BASE = "https://re0.me";

function re0Base(row: SourceRow): string { return normalizeBase(row.base_url || RE0_DEFAULT_BASE); }

async function re0PersistCreds(row: SourceRow, creds: Credentials): Promise<void> {
  await query("UPDATE hub_sources SET credentials_enc = $2, updated_at = now() WHERE id = $1", [row.id, encryptJson(creds)]);
}

async function re0RefreshTokens(row: SourceRow, creds: Credentials): Promise<boolean> {
  if (!creds.re0RefreshToken) return false;
  const response = await fetchWithTimeout(re0Base(row) + "/api/public/openapi/oauth/refresh", {
    method: "POST",
    headers: { "content-type": "application/json", "x-api-key": creds.re0ClientSecret ?? "" },
    body: JSON.stringify({ refresh_token: creds.re0RefreshToken }),
  }, row.timeout_ms, creds.proxy?.trim() || undefined);
  let out: Record<string, unknown>;
  try { out = JSON.parse(await response.text()) as Record<string, unknown>; } catch { return false; }
  const data = record(out.data);
  if (out.success !== true || !data || typeof data.access_token !== "string" || !data.access_token) return false;
  creds.re0AccessToken = data.access_token;
  if (typeof data.refresh_token === "string" && data.refresh_token) creds.re0RefreshToken = data.refresh_token;
  if (typeof data.expires_in === "number") creds.re0TokenExp = Math.floor(Date.now() / 1000) + data.expires_in;
  await re0PersistCreds(row, creds);
  return true;
}

async function re0Call(row: SourceRow, creds: Credentials, method: string, path: string, body?: unknown): Promise<unknown> {
  for (let attempt = 0; attempt < 2; attempt++) {
    if (!creds.re0AccessToken) throw new Error("RE0 尚未授权（缺少 access_token）");
    const response = await fetchWithTimeout(re0Base(row) + path, {
      method,
      headers: {
        accept: "application/json",
        "x-api-key": creds.re0ClientSecret ?? "",
        authorization: "Bearer " + creds.re0AccessToken,
        ...(body !== undefined ? { "content-type": "application/json" } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    }, row.timeout_ms, creds.proxy?.trim() || undefined);
    const text = await response.text();
    let env: Record<string, unknown>;
    try { env = JSON.parse(text) as Record<string, unknown>; } catch { throw new Error("RE0 响应异常（HTTP " + response.status + "）"); }
    if (env.success === true) return env.data;
    const code = typeof env.code === "string" ? env.code : "";
    if (code === "OPENAPI_REFRESH_REQUIRED" && attempt === 0 && creds.re0RefreshToken) {
      if (await re0RefreshTokens(row, creds)) continue;
    }
    if (response.status === 429) throw new Error("RE0 HTTP 429 rate limited");
    const msg = (typeof env.message === "string" && env.message) || (typeof env.description === "string" && env.description) || code || "RE0 请求失败";
    throw new Error("RE0 请求失败：" + msg);
  }
  throw new Error("RE0 请求未通过");
}

function re0Arr(v: unknown): string[] { return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []; }

async function re0Search(row: SourceRow, creds: Credentials, req: MediaRequest): Promise<MediaReply> {
  const ctx = req.mediaContext ?? {};
  const tmdbId = typeof ctx.tmdbId === "number" && Number.isSafeInteger(ctx.tmdbId) && ctx.tmdbId > 0 ? ctx.tmdbId : 0;
  if (!tmdbId) return replyFault("unsupported_context");
  const mediaType = ctx.mediaType === "movie" ? "movie" : typeof ctx.mediaType === "string" ? "tv" : "";
  if (!mediaType) return replyFault("unsupported_context");
  if (req.channels?.length && !req.channels.includes("115") && !req.channels.includes("magnet")) return { status: "ok", results: [] };
  if (!creds.re0AccessToken) return replyFault("auth");

  const listRaw = await re0Call(row, creds, "GET", "/api/open/resources/" + mediaType + "/" + tmdbId);
  const list = Array.isArray(listRaw) ? listRaw : [];
  const hits: MediaHit[] = [];
  let unlockFailed = false;
  for (const entry of list) {
    const r = record(entry);
    if (!r) continue;
    const slug = typeof r.slug === "string" ? r.slug : "";
    if (!slug) continue;
    const parts = [typeof r.title === "string" ? r.title : "", ...re0Arr(r.video_resolution), ...re0Arr(r.source)].filter(Boolean);
    const title = parts.join(" ").trim() || slug;
    const sizeText = typeof r.share_size === "string" ? r.share_size : "";
    const sizeBytes = parseSize(sizeText);
    const points = typeof r.unlock_points === "number" ? r.unlock_points : undefined;
    const owned = r.is_unlocked === true;
    if (!(owned || points === 0 || creds.autoUnlock === true)) continue;
    try {
      const data = record(await re0Call(row, creds, "POST", "/api/open/resources/unlock", { slug }));
      if (!data) { unlockFailed = true; continue; }
      const rawLinks = typeof data.full_url === "string" && data.full_url ? data.full_url : (typeof data.url === "string" ? data.url : "");
      const links = rawLinks.includes("ed2k://") ? [] : rawLinks.split(/\s+/).map((s) => s.trim()).filter(Boolean);
      const code = typeof data.access_code === "string" ? data.access_code.trim() : "";
      if (!links.length) { unlockFailed = true; continue; }
      for (const link of links) {
        if (/^magnet:/i.test(link)) {
          const infoHash = infoHashOf(link);
          if (infoHash) hits.push({ kind: "magnet", title, infoHash, ...(sizeBytes !== undefined ? { sizeBytes } : {}), upstream: "re0" });
        } else {
          const brand = brandOfUrl(link);
          if (brand && brand !== "magnet") hits.push({ kind: "share", brand, title, url: link, ...(code ? { password: code } : {}), ...(sizeBytes !== undefined ? { sizeBytes } : {}), upstream: "re0" });
        }
      }
    } catch { unlockFailed = true; }
  }
  if (unlockFailed) {
    if (hits.length) return { status: "degraded", reason: "upstream", results: hits };
    return replyFault("upstream");
  }
  return { status: "ok", results: hits };
}


// ==================== 癫影（直接对接，参考 115-Station dian.go/dianweb.go） ====================
const DIAN_DEFAULT_BASE = "https://m.dian115.com";
const DIAN_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const dianSessions = new Map<number, {
  key: unknown; proof: string | null; proofExp: number; sessExp: number; skew: number; jar: Record<string, string>;
}>();

class DianApiError extends Error {
  code: string; status: number;
  constructor(status: number, code: string, message: string) { super(message || code || ("HTTP " + status)); this.code = code; this.status = status; }
}

function dianB64u(buf: Uint8Array): string {
  return Buffer.from(buf).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function dianAbsorb(jar: Record<string, string>, headers: Headers): void {
  const h = headers as Headers & { getSetCookie?: () => string[] };
  for (const line of (typeof h.getSetCookie === "function" ? h.getSetCookie() : [])) {
    const first = line.split(";", 1)[0] ?? "";
    const i = first.indexOf("=");
    if (i > 0) jar[first.slice(0, i).trim()] = first.slice(i + 1).trim();
  }
}
function dianCookie(jar: Record<string, string>): string {
  return Object.entries(jar).filter(([, v]) => v !== "").map(([k, v]) => k + "=" + v).join("; ");
}
function dianBase(row: SourceRow): string { return normalizeBase(row.base_url || DIAN_DEFAULT_BASE); }
function dianHeaders(base: string, jar: Record<string, string>): Record<string, string> {
  const origin = new URL(base).origin;
  return {
    "user-agent": DIAN_UA, "accept": "application/json, text/plain, */*",
    "accept-language": "zh-CN,zh;q=0.9,en;q=0.8", "x-requested-with": "XMLHttpRequest",
    "referer": origin + "/", "origin": origin,
    "sec-fetch-site": "same-origin", "sec-fetch-mode": "cors", "sec-fetch-dest": "empty",
    ...(Object.keys(jar).length ? { cookie: dianCookie(jar) } : {}),
  };
}

function dianSeedCookies(s: { jar: Record<string, string> }, raw?: string): void {
  if (!raw || Object.keys(s.jar).length) return;
  for (const piece of raw.split(";")) {
    const i = piece.indexOf("=");
    if (i > 0) s.jar[piece.slice(0, i).trim()] = piece.slice(i + 1).trim();
  }
}

async function dianBootstrap(row: SourceRow, creds: Credentials, s: { key: unknown; proof: string | null; proofExp: number; sessExp: number; skew: number; jar: Record<string, string> }): Promise<void> {
  const base = dianBase(row);
  const proxy = creds.proxy?.trim() || undefined;
  const chRes = await fetchWithTimeout(base + "/api/portal/auth/browser-challenge", { headers: dianHeaders(base, s.jar) }, row.timeout_ms, proxy);
  dianAbsorb(s.jar, chRes.headers);
  if (!chRes.ok) throw new Error("癫影 browser-challenge HTTP " + chRes.status);
  let ch: Record<string, unknown>;
  try { ch = JSON.parse(await chRes.text()) as Record<string, unknown>; } catch { throw new Error("癫影 browser-challenge 响应异常"); }
  if (ch.enabled === false) { s.proof = null; s.proofExp = 0; }
  else {
    if (typeof ch.proof !== "string" || !ch.proof) throw new Error("癫影没有返回 browser proof");
    s.proof = ch.proof;
    const ttl = typeof ch.ttl === "number" ? ch.ttl : 600;
    s.proofExp = Date.now() + Math.max(60, ttl) * 1000;
  }
  const pair = await webcrypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const pub = await webcrypto.subtle.exportKey("jwk", (pair as CryptoKeyPair).publicKey) as Record<string, unknown>;
  const sessionRes = await fetchWithTimeout(base + "/api/portal/auth/browser-session", {
    method: "POST",
    headers: { ...dianHeaders(base, s.jar), "content-type": "application/json", ...(s.proof ? { "x-portal-browser-proof": s.proof } : {}) },
    body: JSON.stringify({ public_jwk: { kty: pub.kty, crv: pub.crv, x: pub.x, y: pub.y } }),
  }, row.timeout_ms, proxy);
  dianAbsorb(s.jar, sessionRes.headers);
  if (!sessionRes.ok) throw new Error("癫影 browser-session HTTP " + sessionRes.status);
  let sj: Record<string, unknown> = {};
  try { sj = JSON.parse(await sessionRes.text()) as Record<string, unknown>; } catch { throw new Error("癫影 browser-session 响应异常"); }
  s.skew = Number(sj.server_time_ms || 0) - Date.now() || 0;
  s.sessExp = Date.now() + Math.max(60, Number(sj.ttl || 1800)) * 1000;
  s.key = (pair as CryptoKeyPair).privateKey;
}

async function dianSignedFetch(row: SourceRow, creds: Credentials, s: { key: unknown; proof: string | null; proofExp: number; sessExp: number; skew: number; jar: Record<string, string> }, method: string, path: string, body?: unknown): Promise<{ status: number; text: string }> {
  const base = dianBase(row);
  const proxy = creds.proxy?.trim() || undefined;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (!s.key || Date.now() >= s.sessExp || (s.proof && Date.now() >= s.proofExp)) await dianBootstrap(row, creds, s);
    const pathname = new URL("/api/portal" + path, "https://x").pathname;
    const ts = String(Math.round(Date.now() + s.skew));
    const nonce = dianB64u(randomBytes(24));
    const msg = "portal-browser-request/v1\n" + method.toUpperCase() + "\n" + pathname + "\n" + ts + "\n" + nonce;
    const sig = await webcrypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, s.key as CryptoKey, new TextEncoder().encode(msg));
    const response = await fetchWithTimeout(base + "/api/portal" + path, {
      method,
      headers: {
        ...dianHeaders(base, s.jar),
        ...(s.proof ? { "x-portal-browser-proof": s.proof } : {}),
        "x-portal-browser-ts": ts, "x-portal-browser-nonce": nonce, "x-portal-browser-sig": dianB64u(new Uint8Array(sig)),
        ...(body !== undefined ? { "content-type": "application/json" } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    }, row.timeout_ms, proxy);
    dianAbsorb(s.jar, response.headers);
    const text = await response.text();
    if (response.status === 403 && /browser_proof|browser request signature|signature invalid/i.test(text)) {
      s.key = null; s.sessExp = 0; s.proof = null; s.proofExp = 0;
      continue;
    }
    return { status: response.status, text };
  }
  throw new Error("癫影 browser proof 验证失败");
}

async function dianApi(row: SourceRow, creds: Credentials, s: { key: unknown; proof: string | null; proofExp: number; sessExp: number; skew: number; jar: Record<string, string> }, method: string, path: string, body?: unknown): Promise<Record<string, unknown>> {
  const { status, text } = await dianSignedFetch(row, creds, s, method, path, body);
  let j: Record<string, unknown>;
  try { j = JSON.parse(text) as Record<string, unknown>; } catch { throw new Error("癫影返回非 JSON（HTTP " + status + "）"); }
  const code = typeof j.code === "string" ? j.code : "";
  if (status < 200 || status >= 300 || (code && code !== "ok")) throw new DianApiError(status, code, typeof j.msg === "string" ? j.msg : String(j.msg ?? code ?? ""));
  return j;
}

function dianSession(row: SourceRow) {
  let s = dianSessions.get(row.id);
  if (!s) { s = { key: null, proof: null, proofExp: 0, sessExp: 0, skew: 0, jar: {} }; dianSessions.set(row.id, s); }
  return s;
}

async function dianEnsureLogin(row: SourceRow, creds: Credentials, s: ReturnType<typeof dianSession>): Promise<void> {
  try { await dianApi(row, creds, s, "GET", "/me"); return; }
  catch (e) {
    if (!(e instanceof DianApiError)) throw e;
    const need = e.status === 401 || ["no_token", "invalid_token", "token_revoked", "unauthorized"].includes(e.code);
    if (!need) throw e;
  }
  if (!creds.dianEmail || !creds.dianPassword) throw new Error("癫影需要登录：请填写癫影邮箱和密码");
  try {
    const policy = await dianApi(row, creds, s, "GET", "/auth/policy");
    if (policy.turnstile_enabled === true) throw new Error("癫影登录现在要求人机验证（Turnstile），无法自动登录");
  } catch (e) {
    if (e instanceof Error && e.message.includes("人机验证")) throw e;
  }
  try { await dianApi(row, creds, s, "POST", "/auth/login", { email: creds.dianEmail, password: creds.dianPassword }); }
  catch (e) { if (e instanceof DianApiError && e.code === "email_not_verified") throw new Error("癫影登录失败：邮箱还没验证"); throw e; }
  await dianApi(row, creds, s, "GET", "/me");
}

function dianResourceKey(mediaType: string, tmdbId: number): string {
  const bytes = Buffer.from("1|tmdb|" + mediaType + "|" + tmdbId + "|0", "utf8");
  const mask = [55, 161, 92, 233];
  for (let i = 0; i < bytes.length; i++) bytes[i]! ^= mask[i % 4]!;
  return dianB64u(bytes);
}

function dianTitle(share: Record<string, unknown>): string {
  for (const k of ["title_override", "offline_title", "file_name", "resource_title"]) {
    if (typeof share[k] === "string" && (share[k] as string).trim()) return (share[k] as string).trim();
  }
  return "癫影资源";
}

function dianLinksFromShare(share: Record<string, unknown>): { links: string[]; code: string } {
  const links: string[] = [];
  const raw = (v: unknown): string => typeof v === "string" ? v.trim() : "";
  const URL115 = raw(share.url_115);
  const shareCode = raw(share.share_code);
  const receive = raw(share.receive_code);
  if (URL115) links.push(URL115);
  else if (shareCode) {
    if (/^https?:\/\//i.test(shareCode)) links.push(shareCode);
    else links.push("https://115cdn.com/s/" + shareCode + (receive ? "?password=" + receive : ""));
  } else {
    const u = raw(share.url);
    if (u) links.push(u);
    if (Array.isArray(share.urls)) for (const x of share.urls) if (typeof x === "string" && x.trim()) links.push(x.trim());
  }
  return { links, code: receive || raw(share.code) };
}

function dianHitsFromLinks(title: string, links: string[], code: string, share: Record<string, unknown>): MediaHit[] {
  const out: MediaHit[] = [];
  const size = typeof share.total_size_bytes === "number" && share.total_size_bytes > 0 ? share.total_size_bytes : undefined;
  for (const link of links) {
    if (/^magnet:/i.test(link)) {
      const infoHash = infoHashOf(link); if (infoHash) out.push({ kind: "magnet", title, infoHash, ...(size !== undefined ? { sizeBytes: size } : {}), upstream: "dian" });
    } else {
      const brand = brandOfUrl(link);
      if (brand === "115") out.push({ kind: "share", brand, title, url: link, ...(code ? { password: code } : {}), ...(size !== undefined ? { sizeBytes: size } : {}), upstream: "dian" });
    }
  }
  return out;
}

async function dianSearch(row: SourceRow, creds: Credentials, req: MediaRequest): Promise<MediaReply> {
  const ctx = req.mediaContext ?? {};
  const tmdbId = typeof ctx.tmdbId === "number" && Number.isSafeInteger(ctx.tmdbId) && ctx.tmdbId > 0 ? ctx.tmdbId : 0;
  if (!tmdbId) return replyFault("unsupported_context");
  const mediaType = ctx.mediaType === "movie" ? "movie" : typeof ctx.mediaType === "string" ? "tv" : "";
  if (!mediaType) return replyFault("unsupported_context");
  if (req.channels?.length && !req.channels.includes("115") && !req.channels.includes("magnet")) return { status: "ok", results: [] };
  if (!creds.dianEmail || !creds.dianPassword) return replyFault("auth");
  const s = dianSession(row);
  dianSeedCookies(s, creds.dianCookie);
  await dianEnsureLogin(row, creds, s);
  const detail = await dianApi(row, creds, s, "GET", "/resource-detail?key=" + encodeURIComponent(dianResourceKey(mediaType, tmdbId)));
  const resource = record(detail.resource) ?? {};
  const shares = Array.isArray(detail.shares) ? detail.shares : [];
  const hits: MediaHit[] = [];
  let unlockFailed = false;
  let autoCount = 0;
  for (const raw of shares) {
    const share = record(raw); if (!share) continue;
    const id = typeof share.id === "number" ? share.id : Number(share.id);
    if (!Number.isFinite(id) || id <= 0) continue;
    if (typeof share.status === "string" && share.status && share.status !== "active") continue;
    if (!share.resource_title && typeof resource.title === "string") share.resource_title = resource.title;
    if (!share.media_type && typeof resource.media_type === "string") share.media_type = resource.media_type;
    const title = dianTitle(share);
    const existing = dianLinksFromShare(share);
    const owned = share.is_unlocked === true || existing.links.length > 0;
    const points = typeof share.unlock_cost === "number" ? share.unlock_cost : undefined;
    if (existing.links.length) { hits.push(...dianHitsFromLinks(title, existing.links, existing.code, share)); continue; }
    if (!(owned || points === 0 || creds.autoUnlock === true)) continue;
    if (creds.autoUnlock === true && !owned) { autoCount++; if (autoCount > 10) continue; }
    try {
      const resourceId = typeof share.resource_id === "number" ? share.resource_id : Number(share.resource_id || 0);
      const res = await dianApi(row, creds, s, "POST", "/unlock", { share_id: id, ...(resourceId > 0 ? { resource_id: resourceId } : {}) });
      const payload = record(res.payload) ?? {};
      const links = dianLinksFromShare(payload);
      if (!links.links.length) { unlockFailed = true; continue; }
      hits.push(...dianHitsFromLinks(title, links.links, links.code, share));
    } catch { unlockFailed = true; }
  }
  if (unlockFailed) {
    if (hits.length) return { status: "degraded", reason: "upstream", results: hits };
    return replyFault("upstream");
  }
  return { status: "ok", results: hits };
}

export async function sourceSearch(row: SourceRow, req: MediaRequest): Promise<MediaReply> {
  const creds = credentialsOf(row);
  try {
    let reply: MediaReply;
    if (row.type === "zora_connector") reply = await zoraConnectorSearch(row, creds, req);
    else if (row.type === "pansou") reply = await panSouSearch(row, creds, req);
    else if (row.type === "prowlarr") reply = await prowlarrSearch(row, creds, req);
    else if (row.type === "kiteyuan") reply = await kiteyuanSearch(row, creds, req);
    else if (row.type === "apibay") reply = await apibaySearch(row, creds, req);
    else if (row.type === "sukebei") reply = await sukebeiSearch(row, creds, req);
    else if (row.type === "u3c3") reply = await u3c3Search(row, creds, req);
    else if (row.type === "haisou") reply = await haisouSearch(row, creds, req);
    else if (row.type === "tg") reply = await tgSearch(row, creds, req);
    else if (row.type === "gy") reply = await gySearch(row, creds, req);
    else if (row.type === "mukaku") reply = await mukakuSearch(row, creds, req);
    else if (row.type === "re0") reply = await re0Search(row, creds, req);
    else if (row.type === "dian") reply = await dianSearch(row, creds, req);
    else reply = replyFault("protocol");
    if (reply.status !== "fault") {
      const filtered = reply.results.filter((hit) => validHit(hit, req.channels));
      const limited = applyUpstream(row.slug, filtered, row.max_results);
      return {
        status: reply.status === "degraded" || limited.truncated ? "degraded" : "ok",
        results: limited.results,
        ...(reply.reason ? { reason: reply.reason } : limited.truncated ? { reason: "truncated" as const } : {}),
      };
    }
    return reply;
  } catch (error) {
    return replyFault(errorReason(error));
  }
}

const TYPE_CAPS: Record<SourceType, { media: Channel[]; subtitles: "none" | "text-v1" }> = {
  zora_connector: { media: [...CHANNELS], subtitles: "none" },
  pansou: { media: [...CHANNELS], subtitles: "none" },
  haisou: { media: ["quark", "uc", "115", "tianyi", "123", "guangya"], subtitles: "none" },
  prowlarr: { media: ["magnet"], subtitles: "none" },
  kiteyuan: { media: ["magnet"], subtitles: "none" },
  apibay: { media: ["magnet"], subtitles: "none" },
  sukebei: { media: ["magnet"], subtitles: "none" },
  u3c3: { media: ["magnet"], subtitles: "none" },
  tg: { media: ["115", "magnet"], subtitles: "none" },
  gy: { media: ["115", "magnet"], subtitles: "none" },
  mukaku: { media: ["115", "magnet"], subtitles: "none" },
  re0: { media: ["115", "magnet"], subtitles: "none" },
  dian: { media: ["115", "magnet"], subtitles: "none" },
};

export interface SourceCaps { media: Channel[]; subtitles: "none" | "text-v1"; episode?: boolean; subtitleEpisode?: boolean }

export function storedCaps(row: SourceRow): SourceCaps {
  const parsed = row.capabilities ? record(JSON.parse(row.capabilities)) : null;
  const fallback = TYPE_CAPS[row.type];
  if (!parsed) return { ...fallback };
  const media = Array.isArray(parsed.media) ? parsed.media.filter((c): c is Channel => typeof c === "string" && (CHANNELS as readonly string[]).includes(c)) : fallback.media;
  return {
    media,
    subtitles: parsed.subtitles === "text-v1" ? "text-v1" : "none",
    episode: Boolean(parsed.episode),
    subtitleEpisode: Boolean(parsed.subtitleEpisode),
  };
}

export async function probeSource(row: SourceRow): Promise<{ ok: boolean; message: string; caps?: SourceCaps; latencyMs: number }> {
  const creds = credentialsOf(row);
  const started = Date.now();
  try {
    if (row.type === "zora_connector") {
      const base = normalizeBase(row.base_url);
      const response = await fetchWithTimeout(base + "/manifest.json", {
        headers: { accept: "application/json", ...(creds.bearerToken ? { authorization: "Bearer " + creds.bearerToken } : {}) },
      }, row.timeout_ms);
      if (!response.ok) throw new Error("HTTP " + response.status);
      const manifest = record(await response.json());
      if (!manifest || manifest.protocol !== "zora-connector" || !record(manifest.capabilities)) throw new Error("上游返回的不是 Zora 连接器协议清单");
      const caps = record(manifest.capabilities)!;
      const media = Array.isArray(caps.media) ? caps.media.filter((c): c is Channel => typeof c === "string" && (CHANNELS as readonly string[]).includes(c)) : [];
      const mq = record(caps.mediaQuery);
      const sq = record(caps.subtitleQuery);
      const stored: SourceCaps = { media, subtitles: caps.subtitles === "text-v1" ? "text-v1" : "none", episode: Boolean(mq?.episode), subtitleEpisode: Boolean(sq?.episode) };
      await query("UPDATE hub_sources SET capabilities = $2, last_status = 'ok', last_error = NULL, last_latency_ms = $3, last_checked_at = now() WHERE id = $1", [row.id, JSON.stringify(stored), Date.now() - started]);
      return { ok: true, message: "连接器协议检测通过", caps: stored, latencyMs: Date.now() - started };
    }
    if (row.type === "pansou") {
      const base = normalizeBase(row.base_url);
      const health = record(await kiteJson(base + "/api/health", { headers: { accept: "application/json" } }, row.timeout_ms).catch(async () => {
        const response = await fetchWithTimeout(base + "/api/health", { headers: { accept: "application/json" } }, row.timeout_ms);
        if (!response.ok) throw new Error("HTTP " + response.status);
        return response.json();
      }));
      if (!health || health.status !== "ok") throw new Error("PanSou 健康检查未通过");
      const token = await panSouToken(row, creds);
      if (creds.username || creds.password || creds.bearerToken) {
        const verify = record(await kiteJson(base + "/api/auth/verify", { method: "POST", headers: { "content-type": "application/json", accept: "application/json", ...(token ? { authorization: "Bearer " + token } : {}) }, body: "{}" }, row.timeout_ms));
        if (verify && verify.valid === false) throw new Error("PanSou 登录验证未通过");
      }
      const caps: SourceCaps = { ...TYPE_CAPS.pansou };
      await query("UPDATE hub_sources SET capabilities = $2, last_status = 'ok', last_error = NULL, last_latency_ms = $3, last_checked_at = now() WHERE id = $1", [row.id, JSON.stringify(caps), Date.now() - started]);
      return { ok: true, message: "PanSou 服务检测通过", caps, latencyMs: Date.now() - started };
    }
    if (row.type === "prowlarr") {
      const reply = await prowlarrSearch(row, creds, { keyword: "test", channels: ["magnet"] });
      if (reply.status === "fault") throw new Error("Prowlarr 检测失败");
      const caps: SourceCaps = { ...TYPE_CAPS.prowlarr };
      await query("UPDATE hub_sources SET capabilities = $2, last_status = 'ok', last_error = NULL, last_latency_ms = $3, last_checked_at = now() WHERE id = $1", [row.id, JSON.stringify(caps), Date.now() - started]);
      return { ok: true, message: "Prowlarr 检测通过", caps, latencyMs: Date.now() - started };
    }
    if (row.type === "haisou") {
      const reply = await haisouSearch(row, creds, { keyword: "沙丘" });
      if (reply.status === "fault") throw new Error("API Key 无效或额度不足（上游返回失败码）");
      const caps: SourceCaps = { ...TYPE_CAPS.haisou };
      await query("UPDATE hub_sources SET capabilities = $2, last_status = 'ok', last_error = NULL, last_latency_ms = $3, last_checked_at = now() WHERE id = $1", [row.id, JSON.stringify(caps), Date.now() - started]);
      return { ok: true, message: "海搜源检测通过", caps, latencyMs: Date.now() - started };
    }
    if (row.type === "tg") {
      const reply = await tgSearch(row, creds, { keyword: "test" });
      if (reply.status === "fault") throw new Error("TG 频道检测失败：连不上 t.me 或代理不可用（" + (reply.reason ?? "upstream") + "）");
      const caps: SourceCaps = { ...TYPE_CAPS.tg };
      await query("UPDATE hub_sources SET capabilities = $2, last_status = 'ok', last_error = NULL, last_latency_ms = $3, last_checked_at = now() WHERE id = $1", [row.id, JSON.stringify(caps), Date.now() - started]);
      return { ok: true, message: "TG 频道检测通过", caps, latencyMs: Date.now() - started };
    }
    if (row.type === "gy") {
      const jar = gyEnsureJar(row, creds);
      await gyGet(row, creds, jar, "/", creds.proxy?.trim() || undefined);
      const caps: SourceCaps = { ...TYPE_CAPS.gy };
      await query("UPDATE hub_sources SET capabilities = $2, last_status = 'ok', last_error = NULL, last_latency_ms = $3, last_checked_at = now() WHERE id = $1", [row.id, JSON.stringify(caps), Date.now() - started]);
      return { ok: true, message: "观影检测通过", caps, latencyMs: Date.now() - started };
    }
    if (row.type === "mukaku") {
      if (!creds.mukakuToken) throw new Error("请填写不太灵 access_token");
      const videos = await mukakuSearchVideos(row, creds, "沙丘");
      if (videos[0]) await mukakuApi(row, creds, "GET", "getVideoDetail", { id: String(videos[0].id) });
      const caps: SourceCaps = { ...TYPE_CAPS.mukaku };
      await query("UPDATE hub_sources SET capabilities = $2, last_status = 'ok', last_error = NULL, last_latency_ms = $3, last_checked_at = now() WHERE id = $1", [row.id, JSON.stringify(caps), Date.now() - started]);
      return { ok: true, message: "不太灵检测通过", caps, latencyMs: Date.now() - started };
    }
    if (row.type === "re0") {
      await re0Call(row, creds, "GET", "/api/open/ping");
      const caps: SourceCaps = { ...TYPE_CAPS.re0 };
      await query("UPDATE hub_sources SET capabilities = $2, last_status = 'ok', last_error = NULL, last_latency_ms = $3, last_checked_at = now() WHERE id = $1", [row.id, JSON.stringify(caps), Date.now() - started]);
      return { ok: true, message: "RE0 检测通过", caps, latencyMs: Date.now() - started };
    }
    if (row.type === "dian") {
      const s = dianSession(row);
      dianSeedCookies(s, creds.dianCookie);
      await dianEnsureLogin(row, creds, s);
      const caps: SourceCaps = { ...TYPE_CAPS.dian };
      await query("UPDATE hub_sources SET capabilities = $2, last_status = 'ok', last_error = NULL, last_latency_ms = $3, last_checked_at = now() WHERE id = $1", [row.id, JSON.stringify(caps), Date.now() - started]);
      return { ok: true, message: "癫影检测通过", caps, latencyMs: Date.now() - started };
    }
    if (row.type === "apibay") {
      // Health check per the Apibay integration doc: q=test&cat=0 with a 5 second cap.
      await apibayFetchList(row, "test", Math.min(row.timeout_ms || 5000, 5000));
      const caps: SourceCaps = { ...TYPE_CAPS.apibay };
      await query("UPDATE hub_sources SET capabilities = $2, last_status = 'ok', last_error = NULL, last_latency_ms = $3, last_checked_at = now() WHERE id = $1", [row.id, JSON.stringify(caps), Date.now() - started]);
      return { ok: true, message: "TPB (Apibay) 检测通过", caps, latencyMs: Date.now() - started };
    }
    if (row.type === "sukebei") {
      try {
        await fetchHtmlWithRetry(normalizeBase(row.base_url || SUKEBEI_DEFAULT_BASE) + "/", Math.min(row.timeout_ms || 5000, 5000), 0, 1);
      } catch {
        throw new Error("Sukebei 首页不可达");
      }
      const caps: SourceCaps = { ...TYPE_CAPS.sukebei };
      await query("UPDATE hub_sources SET capabilities = $2, last_status = 'ok', last_error = NULL, last_latency_ms = $3, last_checked_at = now() WHERE id = $1", [row.id, JSON.stringify(caps), Date.now() - started]);
      return { ok: true, message: "Sukebei 检测通过", caps, latencyMs: Date.now() - started };
    }
    if (row.type === "u3c3") {
      const mirrors = u3c3MirrorList(row);
      const healthy = u3c3HealthyMirrors.get(row.id);
      if (healthy) {
        const index = mirrors.indexOf(healthy);
        if (index > 0) { mirrors.splice(index, 1); mirrors.unshift(healthy); }
      }
      let working: string | null = null;
      for (const mirror of mirrors) {
        try {
          const home = await fetchHtmlWithRetry(mirror + "/", Math.min(row.timeout_ms || 5000, 5000), 0, 1);
          if (u3c3TokenFromHtml(home)) { working = mirror; break; }
        } catch { /* try the next mirror */ }
      }
      if (!working) throw new Error("U3C3 首页不可达");
      u3c3HealthyMirrors.set(row.id, working);
      const caps: SourceCaps = { ...TYPE_CAPS.u3c3 };
      await query("UPDATE hub_sources SET capabilities = $2, last_status = 'ok', last_error = NULL, last_latency_ms = $3, last_checked_at = now() WHERE id = $1", [row.id, JSON.stringify(caps), Date.now() - started]);
      return { ok: true, message: "U3C3 检测通过", caps, latencyMs: Date.now() - started };
    }
    const reply = await kiteyuanSearch(row, creds, { keyword: "test", channels: ["magnet"] });
    if (reply.status === "fault") throw new Error("纸鸢磁力检测失败");
    const caps: SourceCaps = { ...TYPE_CAPS.kiteyuan };
    await query("UPDATE hub_sources SET capabilities = $2, last_status = 'ok', last_error = NULL, last_latency_ms = $3, last_checked_at = now() WHERE id = $1", [row.id, JSON.stringify(caps), Date.now() - started]);
    return { ok: true, message: "纸鸢磁力检测通过", caps, latencyMs: Date.now() - started };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await query("UPDATE hub_sources SET last_status = 'failed', last_error = $2, last_latency_ms = $3, last_checked_at = now() WHERE id = $1", [row.id, message.slice(0, 500), Date.now() - started]);
    return { ok: false, message, latencyMs: Date.now() - started };
  }
}

export async function listEnabledSources(): Promise<SourceRow[]> {
  return await query<SourceRow>("SELECT * FROM hub_sources WHERE enabled = true ORDER BY sort_order ASC, id ASC");
}

export async function aggregatedManifest(): Promise<Record<string, unknown>> {
  const sources = await listEnabledSources();
  const media = new Set<Channel>();
  let subtitles: "none" | "text-v1" = "none";
  let episode = false;
  let subtitleEpisode = false;
  for (const source of sources) {
    const caps = storedCaps(source);
    for (const channel of caps.media) media.add(channel);
    if (caps.subtitles === "text-v1") subtitles = "text-v1";
    if (caps.episode) episode = true;
    if (caps.subtitleEpisode) subtitleEpisode = true;
  }
  const capabilities: Record<string, unknown> = { media: [...media], subtitles };
  if (episode) capabilities.mediaQuery = { episode: true };
  if (subtitleEpisode) capabilities.subtitleQuery = { episode: true };
  return { protocol: "zora-connector", protocolVersion: 1, id: "zora_hub", name: "Zora Hub 聚合片源", version: "1.0.0", capabilities };
}

function mergeReason(current: FaultReason | undefined, next: FaultReason | undefined): FaultReason | undefined {
  const weight: Record<FaultReason, number> = { truncated: 1, unsupported_context: 2, no_source: 2, upstream: 3, timeout: 4, rate_limited: 4, protocol: 5, auth: 6 };
  if (!current) return next;
  if (!next) return current;
  return weight[next] > weight[current] ? next : current;
}

export async function aggregateSearch(req: MediaRequest): Promise<MediaReply> {
  const sources = await listEnabledSources();
  const applicable = sources.filter((source) => {
    const caps = storedCaps(source);
    if (!req.channels || req.channels.length === 0) return caps.media.length > 0;
    return caps.media.some((channel) => req.channels!.includes(channel));
  });
  if (applicable.length === 0) return replyFault("no_source");
  const settled = await Promise.allSettled(applicable.map((source) => sourceSearch(source, req)));
  let reason: FaultReason | undefined;
  let anyOk = false;
  let anyFailure = false;
  const results: MediaHit[] = [];
  for (const [index, result] of settled.entries()) {
    const source = applicable[index]!;
    if (result.status === "rejected") {
      anyFailure = true;
      reason = mergeReason(reason, "upstream");
      continue;
    }
    const reply = result.value;
    if (reply.status === "fault") {
      anyFailure = true;
      reason = mergeReason(reason, reply.reason ?? "upstream");
      continue;
    }
    anyOk = true;
    if (reply.status === "degraded") {
      anyFailure = true;
      reason = mergeReason(reason, reply.reason ?? "upstream");
    }
    for (const hit of reply.results) {
      results.push(hit);
      if (results.length >= 500) break;
    }
    if (results.length >= 500) {
      anyFailure = true;
      reason = mergeReason(reason, "truncated");
      break;
    }
  }
  if (results.length === 0) {
    if (anyFailure || !anyOk) return replyFault(reason ?? "upstream");
    return { status: "ok", results: [] };
  }
  if (anyFailure) return { status: "degraded", results, ...(reason ? { reason } : {}) };
  return { status: "ok", results };
}

interface SubtitleRequest { keyword: string; mediaContext?: Record<string, unknown>; episode?: number }
interface SubtitleHit { ref: string; title: string; lang: string; releaseSite?: string; voteScore?: number }

async function subtitleSearchUpstream(row: SourceRow, req: SubtitleRequest): Promise<{ status: "ok" | "degraded" | "fault"; results: Array<Record<string, unknown>>; reason?: FaultReason }> {
  const creds = credentialsOf(row);
  const base = normalizeBase(row.base_url);
  const response = await fetchWithTimeout(base + "/subtitles/search", {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json", ...(creds.bearerToken ? { authorization: "Bearer " + creds.bearerToken } : {}) },
    body: JSON.stringify({ keyword: req.keyword, ...(req.mediaContext ? { mediaContext: req.mediaContext } : {}), ...(req.episode !== undefined ? { episode: req.episode } : {}) }),
  }, row.timeout_ms);
  if (!response.ok) throw new Error("HTTP " + response.status);
  const json = record(await response.json());
  if (!json || !["ok", "degraded", "fault"].includes(String(json.status))) throw new Error("invalid subtitle response");
  const results = Array.isArray(json.results) ? json.results.map((item) => record(item)).filter((item): item is Record<string, unknown> => Boolean(item)) : [];
  return json.status === "fault"
    ? { status: "fault", results: [], reason: (json.reason as FaultReason) || "upstream" }
    : { status: json.status as "ok" | "degraded", results, ...(json.reason ? { reason: json.reason as FaultReason } : {}) };
}

export async function aggregateSubtitleSearch(req: SubtitleRequest): Promise<{ status: "ok" | "degraded" | "fault"; results: SubtitleHit[]; reason?: FaultReason }> {
  const sources = (await listEnabledSources()).filter((source) => source.type === "zora_connector" && storedCaps(source).subtitles === "text-v1");
  if (sources.length === 0) return { status: "fault", results: [], reason: "no_source" };
  const settled = await Promise.allSettled(sources.map((source) => subtitleSearchUpstream(source, req)));
  const results: SubtitleHit[] = [];
  let reason: FaultReason | undefined;
  let anyFailure = false;
  let anyOk = false;
  for (const [index, item] of settled.entries()) {
    const source = sources[index]!;
    if (item.status === "rejected") { anyFailure = true; reason = mergeReason(reason, "upstream"); continue; }
    const reply = item.value;
    if (reply.status === "fault") { anyFailure = true; reason = mergeReason(reason, reply.reason); continue; }
    anyOk = true;
    if (reply.status === "degraded") { anyFailure = true; reason = mergeReason(reason, reply.reason); }
    for (const hit of reply.results) {
      const upstreamRef = str(hit.ref);
      const title = str(hit.title);
      if (!upstreamRef || !title) continue;
      const ref = source.slug + "__" + createHash("sha1").update(source.id + ":" + upstreamRef).digest("hex").slice(0, 24);
      await query("INSERT INTO hub_subtitle_refs (source_id, ref, upstream_ref) VALUES ($1, $2, $3) ON CONFLICT (ref) DO UPDATE SET upstream_ref = EXCLUDED.upstream_ref", [source.id, ref, upstreamRef]);
      results.push({
        ref, title, lang: str(hit.lang),
        ...(str(hit.releaseSite) ? { releaseSite: str(hit.releaseSite) } : {}),
        ...(typeof hit.voteScore === "number" ? { voteScore: hit.voteScore } : {}),
      });
      if (results.length >= 30) break;
    }
    if (results.length >= 30) { anyFailure = true; reason = mergeReason(reason, "truncated"); break; }
  }
  if (results.length === 0) {
    if (anyFailure || !anyOk) return { status: "fault", results: [], reason: reason ?? "upstream" };
    return { status: "ok", results: [] };
  }
  return anyFailure ? { status: "degraded", results, ...(reason ? { reason } : {}) } : { status: "ok", results };
}

export async function aggregateSubtitleFetch(ref: string): Promise<{ ok: boolean; status: number; body: Record<string, unknown>; error?: string }> {
  const row = await one<{ source_id: string; upstream_ref: string; slug: string; base_url: string; credentials_enc: string | null; timeout_ms: number; enabled: boolean; type: string }>(
    "SELECT r.source_id, r.upstream_ref, s.slug, s.base_url, s.credentials_enc, s.timeout_ms, s.enabled, s.type FROM hub_subtitle_refs r JOIN hub_sources s ON s.id = r.source_id WHERE r.ref = $1",
    [ref],
  );
  if (!row) return { ok: false, status: 404, body: {}, error: "subtitle ref not found" };
  if (!row.enabled || row.type !== "zora_connector") return { ok: false, status: 404, body: {}, error: "source unavailable" };
  const creds = decryptJson<Credentials>(row.credentials_enc, {});
  try {
    const response = await fetchWithTimeout(normalizeBase(row.base_url) + "/subtitles/fetch", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json", ...(creds.bearerToken ? { authorization: "Bearer " + creds.bearerToken } : {}) },
      body: JSON.stringify({ ref: row.upstream_ref }),
    }, row.timeout_ms);
    if (!response.ok) return { ok: false, status: 502, body: {}, error: "HTTP " + response.status };
    const body = record(await response.json());
    if (!body) return { ok: false, status: 502, body: {}, error: "invalid subtitle file" };
    return { ok: true, status: 200, body };
  } catch (error) {
    return { ok: false, status: 504, body: {}, error: error instanceof Error ? error.message : String(error) };
  }
}
