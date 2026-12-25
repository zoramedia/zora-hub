import { createHash } from "node:crypto";
import { decryptJson } from "./crypto.js";
import { query, one } from "./db.js";

export const CHANNELS = ["115", "quark", "uc", "guangya", "123", "tianyi", "magnet"] as const;
export type Channel = (typeof CHANNELS)[number];
export type SourceType = "zora_connector" | "pansou" | "prowlarr" | "kiteyuan" | "haisou";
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

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal, redirect: "error" });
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

export async function sourceSearch(row: SourceRow, req: MediaRequest): Promise<MediaReply> {
  const creds = credentialsOf(row);
  try {
    let reply: MediaReply;
    if (row.type === "zora_connector") reply = await zoraConnectorSearch(row, creds, req);
    else if (row.type === "pansou") reply = await panSouSearch(row, creds, req);
    else if (row.type === "prowlarr") reply = await prowlarrSearch(row, creds, req);
    else if (row.type === "kiteyuan") reply = await kiteyuanSearch(row, creds, req);
    else if (row.type === "haisou") reply = await haisouSearch(row, creds, req);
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
