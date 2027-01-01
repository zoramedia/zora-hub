import Fastify from "fastify";
import formbody from "@fastify/formbody";
import { Readable } from "node:stream";
import { PORT, PUBLIC_BASE_URL, ZORA_CONSOLE_SSO } from "./config.js";
import { decryptJson, decryptText, encryptJson, encryptText, stableKadoIdentity, verifyPassword, randomToken, safeEqual } from "./crypto.js";
import { cleanupOldLogsIfDue, consumeLoginTicket, createLoginTicket, getAccessKey, getLogRetentionConfig, getSetting, initDb, one, query, rotateAccessKey, setSetting, writeLog } from "./db.js";
import { chatWithGroup } from "./gateway.js";
import { aggregateSearch, aggregateSubtitleFetch, aggregateSubtitleSearch, aggregatedManifest, CHANNELS, probeSource, storedCaps, tgChannelNames, type Channel, type MediaRequest, type SourceRow } from "./sources.js";
import { normalizeTmdbSourceBase, probeTmdbSource, proxyTmdbRequest, proxyTmdbImageRequest, type TmdbSourceRow } from "./tmdb-proxy.js";
import { getHubPreset, HUB_LLM_PRESETS } from "./llm-presets.js";
import { HUB_WEBHOOK_TYPES, HUB_WEBHOOK_TYPE_LABELS, dispatchHubWebhookBus, type HubWebhookRow } from "./webhook-bus.js";
import * as view from "./templates.js";

declare module "fastify" {
  interface FastifyRequest {
    hubAdmin?: { id: number; username: string };
    hubSid?: string;
  }
}

const fastify = Fastify({ logger: { level: "info" }, bodyLimit: 16 * 1024 * 1024 });
await fastify.register(formbody);

function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (header || "").split(";")) {
    const index = part.indexOf("=");
    if (index < 0) continue;
    out[part.slice(0, index).trim()] = decodeURIComponent(part.slice(index + 1).trim());
  }
  return out;
}

async function currentSession(request: import("fastify").FastifyRequest): Promise<{ sid: string; admin: { id: number; username: string } } | null> {
  const sid = parseCookies(request.headers.cookie)["hub_session"];
  if (!sid) return null;
  const row = await one<{ id: number; username: string }>(
    "SELECT a.id, a.username FROM hub_sessions s JOIN hub_admins a ON a.id = s.admin_id WHERE s.id = $1 AND s.expires_at > now()",
    [sid],
  );
  return row ? { sid, admin: row } : null;
}

function setSessionCookie(reply: import("fastify").FastifyReply, sid: string): void {
  reply.header("set-cookie", `hub_session=${sid}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${7 * 24 * 3600}`);
}

/** Create a normal admin session (shared by password login and the Zora ticket flow). */
async function issueAdminSession(reply: import("fastify").FastifyReply, adminId: number): Promise<void> {
  const sid = randomToken(32);
  await query("INSERT INTO hub_sessions (id, admin_id, expires_at) VALUES ($1, $2, strftime('%Y-%m-%dT%H:%M:%fZ','now','+7 days'))", [sid, adminId]);
  setSessionCookie(reply, sid);
}

function clearSessionCookie(reply: import("fastify").FastifyReply): void {
  reply.header("set-cookie", "hub_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0");
}

function flashFromQuery(request: import("fastify").FastifyRequest): { flash?: string; flashError?: string } {
  const q = request.query as Record<string, string | undefined>;
  return { ...(q.msg ? { flash: q.msg } : {}), ...(q.err ? { flashError: q.err } : {}) };
}

function redirect(reply: import("fastify").FastifyReply, url: string, flash?: { msg?: string; err?: string }): import("fastify").FastifyReply {
  const params: string[] = [];
  if (flash?.msg) params.push("msg=" + encodeURIComponent(flash.msg));
  if (flash?.err) params.push("err=" + encodeURIComponent(flash.err));
  return reply.redirect(url + (params.length ? (url.includes("?") ? "&" : "?") + params.join("&") : ""));
}

function publicBase(request: import("fastify").FastifyRequest): string {
  return PUBLIC_BASE_URL || `${request.protocol}://${request.headers.host || "localhost"}`;
}

function field(body: Record<string, unknown>, name: string): string {
  const value = body[name];
  if (Array.isArray(value)) return String(value[0] ?? "").trim();
  return typeof value === "string" ? value.trim() : value === undefined || value === null ? "" : String(value).trim();
}

function boolField(body: Record<string, unknown>, name: string): boolean {
  const value = body[name];
  return value === "on" || value === "true" || value === "1" || value === true || (Array.isArray(value) && value.some((v) => v === "on" || v === "true" || v === "1"));
}

async function hasValidCsrf(request: import("fastify").FastifyRequest): Promise<boolean> {
  const body = (request.body || {}) as Record<string, unknown>;
  return Boolean(request.hubSid) && safeEqual(String(body._csrf || ""), request.hubSid || "");
}

// Admin routes require a session, except login.
fastify.addHook("preHandler", async (request, reply) => {
  const path = request.url.split("?")[0] || "/";
  if (path.startsWith("/admin")) {
    const session = await currentSession(request);
    if (!session) return reply.redirect("/login");
    request.hubAdmin = session.admin;
    request.hubSid = session.sid;
    if (request.method !== "GET" && request.method !== "HEAD" && !(await hasValidCsrf(request))) {
      return reply.code(403).type("text/plain").send("CSRF validation failed");
    }
  }
});

function issueAccessKey(): string {
  return "zh_" + randomToken(30);
}

// Public API auth — one unified key for all model endpoints and the source connector.
// TMDB-compatible clients can use the same key in any of these forms:
//   v4 Read Access Token style → Authorization: Bearer <key>
//   v3 API Key style            → ?api_key=<key> or api-key header
async function apiAuthorized(request: import("fastify").FastifyRequest, reply: import("fastify").FastifyReply): Promise<boolean> {
  const header = String(request.headers.authorization || "");
  const bearer = header.toLowerCase().startsWith("bearer ") ? header.slice(7).trim() : "";
  const apiKeyHeader = String(request.headers["api-key"] || "").trim();
  const rawQueryKey = (request.query as Record<string, unknown> | undefined)?.api_key;
  const queryApiKey = (Array.isArray(rawQueryKey) ? String(rawQueryKey[0] ?? "") : String(rawQueryKey ?? "")).trim();
  const candidates = [bearer, apiKeyHeader, queryApiKey].filter(Boolean);
  const expected = await getAccessKey();
  if (!expected || candidates.length === 0 || !candidates.some((value) => safeEqual(value, expected))) {
    reply.code(401).send({ error: { message: "invalid access key", type: "hub_auth_error" } });
    return false;
  }
  return true;
}

fastify.get("/health", async () => ({ status: "ok", service: "zora-hub" }));

// Authenticated, read-only capability counts used by Zora to choose local-vs-Hub
// fallbacks without sending a user-visible request just to discover an empty section.
fastify.get("/hub-info.json", async (request, reply) => {
  if (!(await apiAuthorized(request, reply))) return;
  const groups = await query<{ slug: string; name: string; enabled: boolean; model_count: number | string }>(
    `SELECT g.slug, g.name, g.enabled, count(m.id) FILTER (WHERE gm.enabled = 1 AND m.enabled = 1) AS model_count
       FROM hub_groups g
       LEFT JOIN hub_group_models gm ON gm.group_id = g.id
       LEFT JOIN hub_models m ON m.id = gm.model_id
      GROUP BY g.id ORDER BY g.id`,
  );
  const models = await one<{ total: number; enabled: number }>("SELECT count(*) AS total, count(*) FILTER (WHERE enabled) AS enabled FROM hub_models");
  const tmdb = await one<{ total: number; enabled: number }>("SELECT count(*) AS total, count(*) FILTER (WHERE enabled) AS enabled FROM hub_tmdb_sources");
  const sources = await one<{ total: number; enabled: number }>("SELECT count(*) AS total, count(*) FILTER (WHERE enabled) AS enabled FROM hub_sources");
  return reply.send({
    protocol: "zora-hub-info", protocolVersion: 1, generatedAt: new Date().toISOString(),
    groups: groups.map((group) => ({ slug: group.slug, name: group.name, enabled: Boolean(group.enabled), modelCount: Number(group.model_count) || 0 })),
    models: Number(models?.total) || 0, enabledModels: Number(models?.enabled) || 0,
    tmdb: { enabled: Number(tmdb?.enabled) || 0, total: Number(tmdb?.total) || 0 },
    sources: { enabled: Number(sources?.enabled) || 0, total: Number(sources?.total) || 0 },
  });
});

fastify.get("/", async (_request, reply) => reply.redirect("/admin"));

fastify.get("/login", async (request, reply) => {
  if (await currentSession(request)) return reply.redirect("/admin");
  return reply.type("text/html; charset=utf-8").send(view.loginPage());
});

fastify.post("/login", async (request, reply) => {
  const body = (request.body || {}) as Record<string, unknown>;
  const username = field(body, "username");
  const password = String(body.password || "");
  const admin = await one<{ id: number; username: string; password_hash: string }>("SELECT * FROM hub_admins WHERE username = $1", [username]);
  if (!admin || !verifyPassword(password, admin.password_hash)) {
    return reply.code(401).type("text/html; charset=utf-8").send(view.loginPage("用户名或密码不正确"));
  }
  await issueAdminSession(reply, admin.id);
  return reply.redirect("/admin");
});

// ---------- Zora console auto-login (one-time ticket) ----------
// Zora asks for a ticket with its unified access key (server-to-server); the
// browser then redeems it here and receives a regular hub_session cookie.
// This path never touches hub_admins.password_hash, so changing the admin
// password does not break it.
function zoraConsoleSsoDisabled(reply: import("fastify").FastifyReply) {
  return reply.code(404).send({ error: { message: "not found" } });
}

async function ticketAuthorized(request: import("fastify").FastifyRequest, reply: import("fastify").FastifyReply): Promise<boolean> {
  // Header only: never accept the access key from a URL query string here.
  const header = String(request.headers.authorization || "");
  const presented = header.toLowerCase().startsWith("bearer ") ? header.slice(7).trim() : "";
  const expected = await getAccessKey();
  if (!presented || !expected || !safeEqual(presented, expected)) {
    reply.code(401).send({ error: { message: "invalid access key", type: "hub_auth_error" } });
    return false;
  }
  return true;
}

fastify.post("/auth/zora/ticket", async (request, reply) => {
  if (!ZORA_CONSOLE_SSO) return zoraConsoleSsoDisabled(reply);
  if (!(await ticketAuthorized(request, reply))) return;
  const issued = await createLoginTicket();
  if (!issued) return reply.code(409).send({ error: { message: "hub admin is not initialized", type: "hub_sso_error" } });
  await writeLog("auth", "zora.ticket", "ok", 0, { expiresAt: issued.expiresAt });
  return reply.header("cache-control", "no-store").send(issued);
});

fastify.get("/auth/zora", async (request, reply) => {
  if (!ZORA_CONSOLE_SSO) return reply.code(404).type("text/plain; charset=utf-8").send("not found");
  const rawTicket = (request.query as Record<string, unknown> | undefined)?.ticket;
  const ticket = (Array.isArray(rawTicket) ? String(rawTicket[0] ?? "") : String(rawTicket ?? "")).trim();
  const adminId = ticket ? await consumeLoginTicket(ticket) : null;
  reply.header("cache-control", "no-store").header("referrer-policy", "no-referrer");
  if (adminId === null) {
    await writeLog("auth", "zora.login", "failed", 0, { reason: "invalid_or_expired_ticket" });
    return reply.code(401).type("text/html; charset=utf-8").send(view.consoleLoginFailedPage());
  }
  await issueAdminSession(reply, adminId);
  await writeLog("auth", "zora.login", "ok", 0, { adminId });
  return reply.redirect("/admin");
});

fastify.post("/logout", async (request, reply) => {
  const sid = parseCookies(request.headers.cookie)["hub_session"];
  if (sid) await query("DELETE FROM hub_sessions WHERE id = $1", [sid]);
  clearSessionCookie(reply);
  return reply.redirect("/login");
});

fastify.get("/admin", async (request, reply) => {
  const groups = await query<{ slug: string; name: string; enabled: boolean; model_count: string }>(
    `SELECT g.slug, g.name, g.enabled, count(gm.model_id) FILTER (WHERE gm.enabled) AS model_count
       FROM hub_groups g LEFT JOIN hub_group_models gm ON gm.group_id = g.id GROUP BY g.id ORDER BY g.id`,
  );
  const models = await one<{ count: number }>("SELECT count(*) AS count FROM hub_models");
  const sources = await one<{ total: number; enabled: number }>("SELECT count(*) AS total, count(*) FILTER (WHERE enabled) AS enabled FROM hub_sources");
  const logs = await query<{ kind: string; ref: string; status: string; latency_ms: number; created_at: string }>("SELECT kind, ref, status, latency_ms, created_at FROM hub_logs ORDER BY id DESC LIMIT 12");
  return reply.type("text/html; charset=utf-8").send(view.layout("概览", "dashboard", view.dashboardPage({
    groups: groups.map((g) => ({ ...g, model_count: Number(g.model_count) })),
    models: Number(models?.count || 0),
    sources: Number(sources?.total || 0),
    enabledSources: Number(sources?.enabled || 0),
    logs,
    publicBase: publicBase(request),
    accessKey: await getAccessKey(),
  }), { admin: request.hubAdmin?.username, ...flashFromQuery(request) }));
});

// ---------- Models ----------
fastify.get("/admin/models", async (request, reply) => {
  const models = await query<{ id: number; name: string; base_url: string; model_id: string; enabled: boolean; last_status: string | null; last_error: string | null; last_latency_ms: number | null; cooldown_until: string | null; kind: string }>(
    "SELECT id, name, base_url, model_id, enabled, last_status, last_error, last_latency_ms, cooldown_until, kind FROM hub_models ORDER BY id",
  );
  return reply.type("text/html; charset=utf-8").send(view.layout("模型池", "models", view.modelsPage(models, request.hubSid || ""), { admin: request.hubAdmin?.username, ...flashFromQuery(request) }));
});

fastify.get("/admin/models/new", async (request, reply) => {
  return reply.type("text/html; charset=utf-8").send(view.layout("添加模型", "models", view.modelFormPage(null, request.hubSid || ""), { admin: request.hubAdmin?.username }));
});

fastify.get("/admin/models/:id", async (request, reply) => {
  const id = Number((request.params as { id: string }).id);
  const model = await one<{ id: number; name: string; base_url: string; model_id: string; extra_headers: string | null; enabled: boolean; timeout_ms: number; api_key_enc: string | null; kind: string | null; kado_identity: string | null; kado_web_search: boolean | null; protocol: string | null }>("SELECT * FROM hub_models WHERE id = $1", [id]);
  if (!model) return reply.code(404).type("text/plain").send("模型不存在");
  return reply.type("text/html; charset=utf-8").send(view.layout("编辑模型", "models", view.modelFormPage({ ...model, api_key_set: Boolean(model.api_key_enc) }, request.hubSid || ""), { admin: request.hubAdmin?.username }));
});

function modelInput(body: Record<string, unknown>) {
  const name = field(body, "name");
  const baseUrl = field(body, "base_url");
  const modelId = field(body, "model_id");
  const apiKey = String(body.api_key || "").trim();
  const extraHeaders = field(body, "extra_headers") || null;
  const timeoutMs = Math.max(3000, Math.min(600000, Number(field(body, "timeout_ms") || 30000) || 30000));
  const enabled = boolField(body, "enabled");
  const requestedKind = field(body, "kind");
  const preset = getHubPreset(requestedKind);
  const kind = preset ? preset.id : "custom";
  const requestedProtocol = field(body, "protocol");
  const protocol = kind === "kado"
    ? "openai"
    : requestedProtocol === "anthropic" || requestedProtocol === "openai"
      ? requestedProtocol
      : preset?.protocol || "openai";
  const kadoIdentityRaw = field(body, "kado_identity").slice(0, 128);
  const kadoWebSearch = boolField(body, "kado_web_search");
  return { name, baseUrl, modelId, apiKey, extraHeaders, timeoutMs, enabled, kind, protocol, kadoIdentityRaw, kadoWebSearch };
}

fastify.post("/admin/models", async (request, reply) => {
  const body = (request.body || {}) as Record<string, unknown>;
  const input = modelInput(body);
  if (!input.name || !input.baseUrl || !input.modelId) return redirect(reply, "/admin/models/new", { err: "名称、Base URL、模型 ID 不能为空" });
  try {
    const url = new URL(input.baseUrl);
    if (!["http:", "https:"].includes(url.protocol)) throw new Error("bad protocol");
  } catch { return redirect(reply, "/admin/models/new", { err: "Base URL 必须是有效的 http(s) 地址" }); }
  if (input.extraHeaders) {
    try { JSON.parse(input.extraHeaders); } catch { return redirect(reply, "/admin/models/new", { err: "额外请求头必须是合法 JSON" }); }
  }
  const kadoIdentity = input.kind === "kado"
    ? (input.kadoIdentityRaw || stableKadoIdentity(input.baseUrl, input.apiKey || "keyless"))
    : null;
  await query(
    "INSERT INTO hub_models (name, base_url, api_key_enc, model_id, extra_headers, enabled, timeout_ms, kind, kado_identity, kado_web_search, protocol) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)",
    [input.name, input.baseUrl, input.apiKey ? encryptText(input.apiKey) : null, input.modelId, input.extraHeaders, input.enabled, input.timeoutMs, input.kind, kadoIdentity, input.kadoWebSearch, input.protocol],
  );
  return redirect(reply, "/admin/models", { msg: "模型已添加" });
});

fastify.post("/admin/models/:id", async (request, reply) => {
  const id = Number((request.params as { id: string }).id);
  const body = (request.body || {}) as Record<string, unknown>;
  const input = modelInput(body);
  if (!input.name || !input.baseUrl || !input.modelId) return redirect(reply, `/admin/models/${id}`, { err: "名称、Base URL、模型 ID 不能为空" });
  if (input.extraHeaders) {
    try { JSON.parse(input.extraHeaders); } catch { return redirect(reply, `/admin/models/${id}`, { err: "额外请求头必须是合法 JSON" }); }
  }
  const existing = await one<{ kado_identity: string | null }>("SELECT kado_identity FROM hub_models WHERE id = $1", [id]);
  const kadoIdentity = input.kind === "kado"
    ? (input.kadoIdentityRaw || existing?.kado_identity || stableKadoIdentity(input.baseUrl, input.apiKey || "model-" + id))
    : null;
  if (input.apiKey) {
    await query(
      "UPDATE hub_models SET name=$2, base_url=$3, model_id=$4, extra_headers=$5, enabled=$6, timeout_ms=$7, api_key_enc=$8, kind=$9, kado_identity=$10, kado_web_search=$11, protocol=$12, updated_at=now() WHERE id=$1",
      [id, input.name, input.baseUrl, input.modelId, input.extraHeaders, input.enabled, input.timeoutMs, encryptText(input.apiKey), input.kind, kadoIdentity, input.kadoWebSearch, input.protocol],
    );
  } else {
    await query(
      "UPDATE hub_models SET name=$2, base_url=$3, model_id=$4, extra_headers=$5, enabled=$6, timeout_ms=$7, kind=$8, kado_identity=$9, kado_web_search=$10, protocol=$11, updated_at=now() WHERE id=$1",
      [id, input.name, input.baseUrl, input.modelId, input.extraHeaders, input.enabled, input.timeoutMs, input.kind, kadoIdentity, input.kadoWebSearch, input.protocol],
    );
  }
  return redirect(reply, "/admin/models", { msg: "模型已保存" });
});

fastify.post("/admin/models/:id/delete", async (request, reply) => {
  const id = Number((request.params as { id: string }).id);
  await query("DELETE FROM hub_models WHERE id = $1", [id]);
  return redirect(reply, "/admin/models", { msg: "模型已删除" });
});

// ---------- Groups ----------
fastify.get("/admin/groups", async (request, reply) => {
  const groups = await query<{ id: number; slug: string; name: string; description: string; enabled: boolean; model_count: string }>(
    `SELECT g.*, count(gm.model_id) FILTER (WHERE gm.enabled) AS model_count
       FROM hub_groups g LEFT JOIN hub_group_models gm ON gm.group_id = g.id GROUP BY g.id ORDER BY g.id`,
  );
  return reply.type("text/html; charset=utf-8").send(view.layout("路由组", "groups", view.groupsPage(groups.map((g) => ({ ...g, model_count: Number(g.model_count) })), request.hubSid || "", publicBase(request)), { admin: request.hubAdmin?.username, ...flashFromQuery(request) }));
});

fastify.post("/admin/groups", async (request, reply) => {
  const body = (request.body || {}) as Record<string, unknown>;
  const name = field(body, "name");
  if (!name) return redirect(reply, "/admin/groups", { err: "组名不能为空" });
  const existing = await query<{ slug: string }>("SELECT slug FROM hub_groups");
  let next = 1;
  while (existing.some((g) => g.slug === `v${next}`)) next += 1;
  const slug = `v${next}`;
  await query("INSERT INTO hub_groups (slug, name, description) VALUES ($1,$2,$3)", [slug, name, "故障转移模型组"]);
  return redirect(reply, `/admin/groups/${slug}`, { msg: `已创建路由组 /v${next}` });
});

fastify.get("/admin/groups/:slug", async (request, reply) => {
  const slug = (request.params as { slug: string }).slug;
  const group = await one<{ id: number; slug: string; name: string; description: string; enabled: boolean }>("SELECT * FROM hub_groups WHERE slug = $1", [slug]);
  if (!group) return reply.code(404).type("text/plain").send("路由组不存在");
  const chain = await query<{ model_id: number; name: string; model_id_upstream: string; base_url: string; enabled: boolean; sort_order: number; last_status: string | null }>(
    `SELECT m.id AS model_id, m.name, m.model_id AS model_id_upstream, m.base_url, gm.enabled, gm.sort_order, m.last_status
       FROM hub_group_models gm JOIN hub_models m ON m.id = gm.model_id WHERE gm.group_id = $1 ORDER BY gm.sort_order ASC, gm.model_id ASC`,
    [group.id],
  );
  const allModels = await query<{ id: number; name: string; model_id: string; enabled: boolean }>("SELECT id, name, model_id, enabled FROM hub_models ORDER BY id");
  return reply.type("text/html; charset=utf-8").send(view.layout("路由组管理", "groups", view.groupDetailPage(group, chain, allModels, request.hubSid || "", publicBase(request)), { admin: request.hubAdmin?.username, ...flashFromQuery(request) }));
});

fastify.post("/admin/groups/:id", async (request, reply) => {
  const id = Number((request.params as { id: string }).id);
  const body = (request.body || {}) as Record<string, unknown>;
  const name = field(body, "name");
  if (!name) return redirect(reply, "/admin/groups", { err: "组名不能为空" });
  await query("UPDATE hub_groups SET name=$2, description=$3, enabled=$4, updated_at=now() WHERE id=$1", [id, name, field(body, "description"), boolField(body, "enabled")]);
  const group = await one<{ slug: string }>("SELECT slug FROM hub_groups WHERE id = $1", [id]);
  return redirect(reply, `/admin/groups/${group?.slug || ""}`, { msg: "组设置已保存" });
});

fastify.post("/admin/groups/:id/delete", async (request, reply) => {
  await query("DELETE FROM hub_groups WHERE id = $1", [Number((request.params as { id: string }).id)]);
  return redirect(reply, "/admin/groups", { msg: "路由组已删除" });
});

fastify.post("/admin/groups/:id/models", async (request, reply) => {
  const id = Number((request.params as { id: string }).id);
  const body = (request.body || {}) as Record<string, unknown>;
  const modelId = Number(field(body, "model_id"));
  const group = await one<{ slug: string }>("SELECT slug FROM hub_groups WHERE id = $1", [id]);
  if (!group || !modelId) return redirect(reply, "/admin/groups", { err: "请选择模型" });
  const max = await one<{ max: number }>("SELECT COALESCE(max(sort_order), -1) AS max FROM hub_group_models WHERE group_id = $1", [id]);
  await query(
    "INSERT INTO hub_group_models (group_id, model_id, sort_order, enabled) VALUES ($1,$2,$3,true) ON CONFLICT (group_id, model_id) DO UPDATE SET enabled = true",
    [id, modelId, Number(max?.max || -1) + 1],
  );
  return redirect(reply, `/admin/groups/${group.slug}`, { msg: "模型已加入故障转移链" });
});

fastify.post("/admin/groups/:id/models/:modelId/delete", async (request, reply) => {
  const params = request.params as { id: string; modelId: string };
  await query("DELETE FROM hub_group_models WHERE group_id = $1 AND model_id = $2", [Number(params.id), Number(params.modelId)]);
  const group = await one<{ slug: string }>("SELECT slug FROM hub_groups WHERE id = $1", [Number(params.id)]);
  return redirect(reply, `/admin/groups/${group?.slug || ""}`, { msg: "模型已移出组" });
});

fastify.post("/admin/groups/:id/order", async (request, reply) => {
  const id = Number((request.params as { id: string }).id);
  const body = (request.body || {}) as Record<string, unknown>;
  const raw = body.order;
  const ids = (Array.isArray(raw) ? raw : raw === undefined ? [] : [raw]).map((v) => Number(v)).filter((v) => Number.isFinite(v));
  for (const [index, modelId] of ids.entries()) {
    await query("UPDATE hub_group_models SET sort_order = $3 WHERE group_id = $1 AND model_id = $2", [id, modelId, index]);
  }
  const group = await one<{ slug: string }>("SELECT slug FROM hub_groups WHERE id = $1", [id]);
  return redirect(reply, `/admin/groups/${group?.slug || ""}`, { msg: "故障转移顺序已保存" });
});

// ---------- Sources ----------
interface SourceProxy { name: string; url: string; }
const SOURCE_PROXIES_SETTING_KEY = "source.proxies";

function normalizeSourceProxyUrl(raw: string): string | null {
  const value = raw.trim();
  if (!value) return null;
  try {
    const url = new URL(value.includes("://") ? value : "http://" + value);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    if (!url.hostname) return null;
    return url.toString();
  } catch { return null; }
}

function parseSourceProxyText(raw: string): { proxies: SourceProxy[]; error?: string } {
  const proxies: SourceProxy[] = [];
  const lines = raw.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const bar = line.indexOf("|");
    const name = bar >= 0 ? line.slice(0, bar).trim() : "";
    const rawUrl = bar >= 0 ? line.slice(bar + 1).trim() : line;
    const url = normalizeSourceProxyUrl(rawUrl);
    if (!url) return { proxies: [], error: "第 " + (i + 1) + " 行代理地址无效，格式应为 名称|http://IP:端口" };
    proxies.push({ name: name || "代理" + (proxies.length + 1), url });
  }
  return { proxies };
}

async function readSourceProxies(): Promise<SourceProxy[]> {
  const raw = await getSetting(SOURCE_PROXIES_SETTING_KEY);
  if (!raw) return [];
  try {
    const arr: unknown = JSON.parse(raw);
    if (!Array.isArray(arr)) return [];
    const out: SourceProxy[] = [];
    for (const item of arr) {
      if (!item || typeof item !== "object") continue;
      const rec = item as Record<string, unknown>;
      const url = typeof rec.url === "string" ? normalizeSourceProxyUrl(rec.url) : null;
      if (!url) continue;
      const name = typeof rec.name === "string" && rec.name.trim() ? rec.name.trim() : "代理";
      out.push({ name, url });
    }
    return out;
  } catch { return []; }
}

const HUB_SOURCE_TYPES = ["pansou", "prowlarr", "kiteyuan", "apibay", "haisou", "tg", "gy", "mukaku", "re0", "dian", "framehdr", "seedog"] as const;
type HubSourceType = (typeof HUB_SOURCE_TYPES)[number];
const HUB_SOURCE_LABELS: Record<HubSourceType, string> = { pansou: "PanSou", prowlarr: "Prowlarr", kiteyuan: "纸鸢磁力", apibay: "TPB (Apibay)", haisou: "海搜", tg: "TG 频道", gy: "观影", mukaku: "不太灵", re0: "RE0", dian: "癫影", framehdr: "帧影", seedog: "SeedHub" };

function isHubSourceType(value: string): value is HubSourceType {
  return (HUB_SOURCE_TYPES as readonly string[]).includes(value);
}

function sourceFormView(source: SourceRow) {
  const creds = decryptJson<Record<string, unknown>>(source.credentials_enc, {});
  const mode = typeof creds.mode === "string" ? creds.mode : creds.bearerToken ? "token" : creds.username ? "account" : "none";
  return {
    id: source.id, name: source.name, type: source.type, base_url: source.base_url, enabled: source.enabled,
    pansou_mode: mode,
    has_pansou_account: Boolean(creds.username && creds.password),
    has_pansou_token: Boolean(creds.bearerToken),
    has_api_key: Boolean(creds.apiKey),
    max_engines: typeof creds.maxEngines === "number" ? creds.maxEngines : 4,
    tg_channels: typeof creds.channels === "string" ? creds.channels : "",
    tg_proxy: typeof creds.proxy === "string" ? creds.proxy : "",
    proxy: typeof creds.proxy === "string" ? creds.proxy : "",
    gy_username: typeof creds.username === "string" ? creds.username : "",
    has_gy_password: typeof creds.password === "string" && creds.password !== "",
    has_gy_cookie: typeof creds.gyCookie === "string" && creds.gyCookie !== "",
    has_mukaku_token: typeof creds.mukakuToken === "string" && creds.mukakuToken !== "",
    re0_client_id: typeof creds.re0ClientId === "string" ? creds.re0ClientId : "",
    has_re0_secret: typeof creds.re0ClientSecret === "string" && creds.re0ClientSecret !== "",
    has_re0_access: typeof creds.re0AccessToken === "string" && creds.re0AccessToken !== "",
    has_re0_refresh: typeof creds.re0RefreshToken === "string" && creds.re0RefreshToken !== "",
    auto_unlock: creds.autoUnlock === true,
    framehdr_username: typeof creds.username === "string" ? creds.username : "",
    has_framehdr_password: typeof creds.password === "string" && creds.password !== "",
    dian_email: typeof creds.dianEmail === "string" ? creds.dianEmail : "",
    has_dian_password: typeof creds.dianPassword === "string" && creds.dianPassword !== "",
    has_dian_cookie: typeof creds.dianCookie === "string" && creds.dianCookie !== "",
  };
}

fastify.get("/admin/sources", async (request, reply) => {
  const sources = await query<SourceRow>("SELECT * FROM hub_sources ORDER BY sort_order ASC, id ASC");
  return reply.type("text/html; charset=utf-8").send(view.layout("片源", "sources", view.sourcesPage(sources, request.hubSid || "", publicBase(request)), { admin: request.hubAdmin?.username, ...flashFromQuery(request) }));
});

fastify.get("/admin/sources/guide", async (request, reply) => {
  const { sourceDevGuideHtml } = await import("./source-dev-guide.js");
  return reply.type("text/html; charset=utf-8").send(view.layout("片源开发规范", "sources", sourceDevGuideHtml, { admin: request.hubAdmin?.username }));
});

fastify.get("/admin/sources/new", async (request, reply) => {
  const proxies = await readSourceProxies();
  return reply.type("text/html; charset=utf-8").send(view.layout("添加片源", "sources", view.sourceFormPage(null, request.hubSid || "", proxies), { admin: request.hubAdmin?.username }));
});

fastify.get("/admin/sources/:id", async (request, reply) => {
  const source = await one<SourceRow>("SELECT * FROM hub_sources WHERE id = $1", [Number((request.params as { id: string }).id)]);
  if (!source) return reply.code(404).type("text/plain").send("片源不存在");
  const proxies = await readSourceProxies();
  return reply.type("text/html; charset=utf-8").send(view.layout("编辑片源", "sources", view.sourceFormPage(sourceFormView(source), request.hubSid || "", proxies), { admin: request.hubAdmin?.username }));
});

function sourceBaseInput(body: Record<string, unknown>, type: HubSourceType): string {
  if (type === "pansou") return field(body, "pansou_url");
  if (type === "prowlarr") return field(body, "prowlarr_url");
  if (type === "haisou") return "https://apiok.us/api/b9d1/search";
  if (type === "tg") return "https://t.me";
  if (type === "gy") return field(body, "gy_url");
  if (type === "mukaku") return field(body, "mukaku_url");
  if (type === "re0") return field(body, "re0_url");
  if (type === "dian") return field(body, "dian_url");
  if (type === "framehdr") return field(body, "framehdr_url") || "https://framehdr.com/index.php";
  if (type === "seedog") return field(body, "seedog_url") || "https://seedog.cc";
  if (type === "apibay") return field(body, "apibay_url");
  return field(body, "kiteyuan_url");
}

function normalizeSourceBase(raw: string, type: HubSourceType): string | null {
  let value = raw.trim();
  if (!value) return null;
  if (["pansou", "gy", "mukaku", "re0", "dian", "apibay", "framehdr", "seedog"].includes(type) && !value.includes("://")) value = "https://" + value;
  try {
    const url = new URL(value);
    if (!["http:", "https:"].includes(url.protocol)) return null;
    return value.replace(/\/+$/, "");
  } catch {
    return null;
  }
}

interface SourceCredentialsBuild {
  error?: string;
  creds?: Record<string, unknown>;
  enabled?: boolean;
}

function buildSourceCredentials(type: HubSourceType, body: Record<string, unknown>, existing: Record<string, unknown>): SourceCredentialsBuild {
  if (type === "pansou") {
    const rawMode = field(body, "pansou_mode");
    const existingMode = typeof existing.mode === "string" ? existing.mode : existing.bearerToken ? "token" : existing.username ? "account" : "none";
    const mode = rawMode === "account" || rawMode === "token" || rawMode === "none" ? rawMode : existingMode;
    if (mode === "none") return { creds: { mode: "none" } };
    if (mode === "token") {
      const token = String(body.bearer_token || "").trim() || (existingMode === "token" ? String(existing.bearerToken || "") : "");
      if (!token) return { error: "请填写 PanSou 访问密钥" };
      return { creds: { mode: "token", bearerToken: token } };
    }
    let username = String(body.username || "").trim();
    let password = String(body.password || "");
    if (!username && !password && existingMode === "account" && existing.username && existing.password) {
      username = String(existing.username);
      password = String(existing.password);
    }
    if (!username || !password) return { error: "请填写完整的 PanSou 账号和密码" };
    return { creds: { mode: "account", username, password } };
  }
  if (type === "prowlarr") {
    const apiKey = String(body.api_key || "").trim() || String(existing.apiKey || "");
    if (!apiKey) return { error: "请填写 Prowlarr API Key" };
    return { creds: { apiKey } };
  }
  if (type === "haisou") {
    const apiKey = String(body.api_key || "").trim() || String(existing.apiKey || "");
    if (!apiKey) return { error: "请填写海搜 API Key" };
    return { creds: { apiKey } };
  }
  if (type === "tg") {
    const rawChannels = typeof body.tg_channels === "string" ? body.tg_channels : String(existing.channels || "");
    const channels = tgChannelNames(rawChannels);
    if (!channels.length) return { error: "请至少填写一个 TG 频道" };
    const rawProxy = typeof body.tg_proxy === "string" ? body.tg_proxy.trim() : String(existing.proxy || "");
    const proxy = rawProxy ? normalizeSourceProxyUrl(rawProxy) : "";
    if (rawProxy && !proxy) return { error: "TG 代理地址无效" };
    return { creds: { channels: channels.join("\n"), ...(proxy ? { proxy } : {}) } };
  }
  if (type === "gy") {
    const cIn = String(body.gy_cookie || "").trim() || (typeof existing.gyCookie === "string" ? existing.gyCookie : "");
    if (!cIn) return { error: "请填写观影 Cookie（必填）" };
    return { creds: { gyCookie: cIn } };
  }
  if (type === "framehdr") {
    const username = field(body, "framehdr_username") || (typeof existing.username === "string" ? existing.username : "");
    const password = String(body.framehdr_password || "") || (typeof existing.password === "string" ? existing.password : "");
    if (!username) return { error: "请填写帧影账号" };
    if (!password) return { error: "请填写帧影密码" };
    return { creds: { username, password } };
  }
  if (type === "seedog") return { creds: {} };
  if (type === "mukaku") {
    const token = String(body.mukaku_token || "").trim() || (typeof existing.mukakuToken === "string" ? existing.mukakuToken : "");
    if (!token) return { error: "请填写不太灵 access_token" };
    const proxy = normalizeSourceProxyUrl(String(body.mukaku_proxy || "")) || "";
    if (String(body.mukaku_proxy || "").trim() && !proxy) return { error: "不太灵代理地址无效" };
    return { creds: { mukakuToken: token, ...(proxy ? { proxy } : {}) } };
  }
  if (type === "re0") {
    const clientId = field(body, "re0_client_id") || (typeof existing.re0ClientId === "string" ? existing.re0ClientId : "");
    const clientSecret = String(body.re0_client_secret || "") || (typeof existing.re0ClientSecret === "string" ? existing.re0ClientSecret : "");
    const accessToken = String(body.re0_access_token || "").trim() || (typeof existing.re0AccessToken === "string" ? existing.re0AccessToken : "");
    const refreshToken = String(body.re0_refresh_token || "").trim() || (typeof existing.re0RefreshToken === "string" ? existing.re0RefreshToken : "");
    if (!clientId) return { error: "请填写 RE0 client_id" };
    if (!clientSecret) return { error: "请填写 RE0 应用 Secret" };
    if (!accessToken) return { error: "请填写 RE0 access_token" };
    const proxy = normalizeSourceProxyUrl(String(body.re0_proxy || "")) || "";
    if (String(body.re0_proxy || "").trim() && !proxy) return { error: "RE0 代理地址无效" };
    return { creds: { re0ClientId: clientId, re0ClientSecret: clientSecret, re0AccessToken: accessToken, re0RefreshToken: refreshToken, re0TokenExp: typeof existing.re0TokenExp === "number" ? existing.re0TokenExp : 0, autoUnlock: boolField(body, "auto_unlock"), ...(proxy ? { proxy } : {}) } };
  }
  if (type === "dian") {
    const email = field(body, "dian_email") || (typeof existing.dianEmail === "string" ? existing.dianEmail : "");
    const password = String(body.dian_password || "") || (typeof existing.dianPassword === "string" ? existing.dianPassword : "");
    if (!email) return { error: "请填写癫影邮箱" };
    if (!password) return { error: "请填写癫影密码" };
    const proxy = normalizeSourceProxyUrl(String(body.dian_proxy || "")) || "";
    if (String(body.dian_proxy || "").trim() && !proxy) return { error: "癫影代理地址无效" };
    const dianCookie = String(body.dian_cookie || "").trim() || (typeof existing.dianCookie === "string" ? existing.dianCookie : "");
    return { creds: { dianEmail: email, dianPassword: password, ...(dianCookie ? { dianCookie } : {}), autoUnlock: boolField(body, "auto_unlock"), ...(proxy ? { proxy } : {}) } };
  }
  if (type === "apibay") return { creds: {} };
  const parsed = Number(field(body, "max_engines") || existing.maxEngines || 4);
  const maxEngines = Number.isFinite(parsed) ? Math.max(1, Math.min(6, Math.round(parsed))) : 4;
  return { creds: { maxEngines }, enabled: boolField(body, "enabled") };
}

function makeSourceSlug(type: HubSourceType): string {
  return type + "_" + Date.now().toString(36) + Math.floor(Math.random() * 1679616).toString(36);
}

fastify.post("/admin/sources", async (request, reply) => {
  const body = (request.body || {}) as Record<string, unknown>;
  const type = field(body, "type");
  if (!isHubSourceType(type)) return redirect(reply, "/admin/sources/new", { err: "请选择支持的片源类型" });
  let baseRaw = sourceBaseInput(body, type);
  if (type === "kiteyuan" && !baseRaw) baseRaw = "https://magnet.kiteyuan.info/api/v1";
  if (type === "apibay" && !baseRaw) baseRaw = "https://apibay.org";
  const baseUrl = normalizeSourceBase(baseRaw, type);
  if (!baseUrl) return redirect(reply, "/admin/sources/new", { err: "请填写有效的服务地址" });
  const built = buildSourceCredentials(type, body, {});
  if (built.error || !built.creds) return redirect(reply, "/admin/sources/new", { err: built.error || "凭据填写不完整" });
  const host = new URL(baseUrl).hostname;
  const name = HUB_SOURCE_LABELS[type] + " · " + host;
  let slug = makeSourceSlug(type);
  while (await one("SELECT 1 FROM hub_sources WHERE slug = $1", [slug])) slug = makeSourceSlug(type);
  const sourceTimeoutMs = type === "gy" || type === "mukaku" || type === "re0" || type === "dian" || type === "framehdr" || type === "seedog" ? 30000 : 20000;
  await query(
    "INSERT INTO hub_sources (slug, name, type, base_url, credentials_enc, enabled, timeout_ms, max_results, sort_order) VALUES ($1,$2,$3,$4,$5,$6,$7,100,(SELECT COALESCE(max(sort_order), -1) + 1 FROM hub_sources))",
    [slug, name, type, baseUrl, encryptJson(built.creds), boolField(body, "enabled"), sourceTimeoutMs],
  );
  return redirect(reply, "/admin/sources", { msg: "片源已添加" });
});

fastify.post("/admin/sources/:id", async (request, reply) => {
  const id = Number((request.params as { id: string }).id);
  const existing = await one<SourceRow>("SELECT * FROM hub_sources WHERE id = $1", [id]);
  if (!existing) return redirect(reply, "/admin/sources", { err: "片源不存在" });
  const body = (request.body || {}) as Record<string, unknown>;
  const type = field(body, "type");
  if (!isHubSourceType(type)) return redirect(reply, `/admin/sources/${id}`, { err: "请选择支持的片源类型" });
  let baseRaw = sourceBaseInput(body, type);
  if (type === "kiteyuan" && !baseRaw) baseRaw = "https://magnet.kiteyuan.info/api/v1";
  if (type === "apibay" && !baseRaw) baseRaw = "https://apibay.org";
  const baseUrl = normalizeSourceBase(baseRaw, type);
  if (!baseUrl) return redirect(reply, `/admin/sources/${id}`, { err: "请填写有效的服务地址" });
  const existingCreds = type === existing.type ? decryptJson<Record<string, unknown>>(existing.credentials_enc, {}) : {};
  const built = buildSourceCredentials(type, body, existingCreds);
  if (built.error || !built.creds) return redirect(reply, `/admin/sources/${id}`, { err: built.error || "凭据填写不完整" });
  const enabled = boolField(body, "enabled");
  await query(
    "UPDATE hub_sources SET type=$2, base_url=$3, credentials_enc=$4, enabled=$5, capabilities=NULL, updated_at=now() WHERE id=$1",
    [id, type, baseUrl, encryptJson(built.creds), enabled],
  );
  return redirect(reply, "/admin/sources", { msg: "片源已保存" });
});

fastify.post("/admin/sources/:id/delete", async (request, reply) => {
  await query("DELETE FROM hub_sources WHERE id = $1", [Number((request.params as { id: string }).id)]);
  return redirect(reply, "/admin/sources", { msg: "片源已删除" });
});

fastify.post("/admin/sources/:id/test", async (request, reply) => {
  const source = await one<SourceRow>("SELECT * FROM hub_sources WHERE id = $1", [Number((request.params as { id: string }).id)]);
  if (!source) return redirect(reply, "/admin/sources", { err: "片源不存在" });
  const result = await probeSource(source);
  return redirect(reply, "/admin/sources", result.ok
    ? { msg: `${source.name} 检测通过（${result.latencyMs} ms）` }
    : { err: `${source.name} 检测失败：${result.message}` });
});

fastify.post("/admin/sources/order", async (request, reply) => {
  const body = (request.body || {}) as Record<string, unknown>;
  const raw = body.order;
  const ids = (Array.isArray(raw) ? raw : raw === undefined ? [] : [raw]).map((v) => Number(v)).filter((v) => Number.isFinite(v));
  for (const [index, id] of ids.entries()) await query("UPDATE hub_sources SET sort_order = $2, updated_at = now() WHERE id = $1", [id, index]);
  return redirect(reply, "/admin/sources", { msg: "片源顺序已保存" });
});

// ---------- TMDB sources ----------
fastify.get("/admin/tmdb", async (request, reply) => {
  const rows = await query<TmdbSourceRow>("SELECT * FROM hub_tmdb_sources ORDER BY sort_order ASC, id ASC");
  const sources = rows.map((s) => ({
    id: s.id, name: s.name, base_url: s.base_url, image_base_url: s.image_base_url, credential_type: s.credential_type, enabled: s.enabled,
    timeout_ms: s.timeout_ms, last_status: s.last_status, last_error: s.last_error, last_latency_ms: s.last_latency_ms,
    last_checked_at: s.last_checked_at, has_secret: Boolean(s.secret_enc),
  }));
  return reply.type("text/html; charset=utf-8").send(view.layout("TMDB 源", "tmdb", view.tmdbSourcesPage(sources, request.hubSid || "", publicBase(request)), { admin: request.hubAdmin?.username, ...flashFromQuery(request) }));
});

fastify.get("/admin/tmdb/new", async (request, reply) => {
  return reply.type("text/html; charset=utf-8").send(view.layout("添加 TMDB 源", "tmdb", view.tmdbSourceFormPage(null, request.hubSid || ""), { admin: request.hubAdmin?.username }));
});

fastify.get("/admin/tmdb/:id", async (request, reply) => {
  const source = await one<TmdbSourceRow>("SELECT * FROM hub_tmdb_sources WHERE id = $1", [Number((request.params as { id: string }).id)]);
  if (!source) return reply.code(404).type("text/plain").send("TMDB 源不存在");
  return reply.type("text/html; charset=utf-8").send(view.layout("编辑 TMDB 源", "tmdb", view.tmdbSourceFormPage({ ...source, has_secret: Boolean(source.secret_enc) }, request.hubSid || ""), { admin: request.hubAdmin?.username }));
});

function normalizeTmdbImageSourceBase(raw: string): string | null {
  const value = raw.trim();
  if (!value) return null;
  try {
    const url = new URL(value);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) return null;
    const path = url.pathname.replace(/\/+$/, "") || "/t/p";
    return url.origin + path;
  } catch {
    return null;
  }
}

function tmdbInput(body: Record<string, unknown>) {
  const credentialTypeRaw = field(body, "credential_type");
  const credentialType = credentialTypeRaw === "api_key" || credentialTypeRaw === "bearer" ? credentialTypeRaw : "none";
  return {
    name: field(body, "name"),
    baseUrlRaw: field(body, "base_url"),
    imageBaseUrlRaw: field(body, "image_base_url"),
    credentialType,
    secret: String(body.secret || "").trim(),
    timeoutMs: Math.max(1500, Math.min(60000, Number(field(body, "timeout_ms") || 5000) || 5000)),
    enabled: boolField(body, "enabled"),
  };
}

fastify.post("/admin/tmdb", async (request, reply) => {
  const body = (request.body || {}) as Record<string, unknown>;
  const input = tmdbInput(body);
  const baseUrl = normalizeTmdbSourceBase(input.baseUrlRaw);
  if (!input.name || !baseUrl) return redirect(reply, "/admin/tmdb/new", { err: "请填写名称和有效的 http(s) Base URL" });
  if (input.imageBaseUrlRaw && !normalizeTmdbImageSourceBase(input.imageBaseUrlRaw)) return redirect(reply, "/admin/tmdb/new", { err: "图片 Base URL 必须是有效的 http(s) 地址" });
  const imageBaseUrl = input.imageBaseUrlRaw ? normalizeTmdbImageSourceBase(input.imageBaseUrlRaw) : null;
  if (input.credentialType !== "none" && !input.secret) return redirect(reply, "/admin/tmdb/new", { err: "请选择认证方式并填写对应密钥" });
  await query(
    "INSERT INTO hub_tmdb_sources (name, base_url, image_base_url, credential_type, secret_enc, enabled, timeout_ms, sort_order) VALUES ($1,$2,$3,$4,$5,$6,$7,(SELECT COALESCE(max(sort_order), -1) + 1 FROM hub_tmdb_sources))",
    [input.name, baseUrl, imageBaseUrl, input.credentialType, input.credentialType === "none" ? null : encryptText(input.secret), input.enabled, input.timeoutMs],
  );
  return redirect(reply, "/admin/tmdb", { msg: "TMDB 源已添加" });
});

fastify.post("/admin/tmdb/:id", async (request, reply) => {
  const id = Number((request.params as { id: string }).id);
  const existing = await one<TmdbSourceRow>("SELECT * FROM hub_tmdb_sources WHERE id = $1", [id]);
  if (!existing) return redirect(reply, "/admin/tmdb", { err: "TMDB 源不存在" });
  const body = (request.body || {}) as Record<string, unknown>;
  const input = tmdbInput(body);
  const baseUrl = input.baseUrlRaw ? normalizeTmdbSourceBase(input.baseUrlRaw) : existing.base_url;
  if (!input.name || !baseUrl) return redirect(reply, `/admin/tmdb/${id}`, { err: "请填写名称和有效的 http(s) Base URL" });
  if (input.imageBaseUrlRaw && !normalizeTmdbImageSourceBase(input.imageBaseUrlRaw)) return redirect(reply, `/admin/tmdb/${id}`, { err: "图片 Base URL 必须是有效的 http(s) 地址" });
  const imageBaseUrl = input.imageBaseUrlRaw ? normalizeTmdbImageSourceBase(input.imageBaseUrlRaw) : null;
  const changedCredential = input.credentialType !== existing.credential_type;
  if (input.credentialType !== "none" && !input.secret && (changedCredential || !existing.secret_enc)) {
    return redirect(reply, `/admin/tmdb/${id}`, { err: "更换认证方式时需要填写新的密钥" });
  }
  const secretEnc = input.credentialType === "none" ? null : (input.secret ? encryptText(input.secret) : existing.secret_enc);
  await query(
    "UPDATE hub_tmdb_sources SET name=$2, base_url=$3, image_base_url=$4, credential_type=$5, secret_enc=$6, enabled=$7, timeout_ms=$8, updated_at=now() WHERE id=$1",
    [id, input.name, baseUrl, imageBaseUrl, input.credentialType, secretEnc, input.enabled, input.timeoutMs],
  );
  return redirect(reply, "/admin/tmdb", { msg: "TMDB 源已保存" });
});

fastify.post("/admin/tmdb/:id/delete", async (request, reply) => {
  await query("DELETE FROM hub_tmdb_sources WHERE id = $1", [Number((request.params as { id: string }).id)]);
  return redirect(reply, "/admin/tmdb", { msg: "TMDB 源已删除" });
});

fastify.post("/admin/tmdb/:id/test", async (request, reply) => {
  const source = await one<TmdbSourceRow>("SELECT * FROM hub_tmdb_sources WHERE id = $1", [Number((request.params as { id: string }).id)]);
  if (!source) return redirect(reply, "/admin/tmdb", { err: "TMDB 源不存在" });
  const result = await probeTmdbSource(source);
  return redirect(reply, "/admin/tmdb", result.ok
    ? { msg: `${source.name} 检测通过（${result.latencyMs} ms）` }
    : { err: `${source.name} 检测失败：${result.message}` });
});

fastify.post("/admin/tmdb/order", async (request, reply) => {
  const body = (request.body || {}) as Record<string, unknown>;
  const raw = body.order;
  const ids = (Array.isArray(raw) ? raw : raw === undefined ? [] : [raw]).map((v) => Number(v)).filter((v) => Number.isFinite(v));
  for (const [index, id] of ids.entries()) await query("UPDATE hub_tmdb_sources SET sort_order = $2, updated_at = now() WHERE id = $1", [id, index]);
  return redirect(reply, "/admin/tmdb", { msg: "TMDB 源顺序已保存" });
});

// ---------- Settings / Logs ----------
fastify.get("/admin/settings", async (request, reply) => {
  const proxies = await readSourceProxies();
  const proxyText = proxies.map((p) => p.name + "|" + p.url).join("\n");
  return reply.type("text/html; charset=utf-8").send(view.layout("设置", "settings", view.settingsPage(await getAccessKey(), publicBase(request), request.hubSid || "", proxyText), { admin: request.hubAdmin?.username, ...flashFromQuery(request) }));
});

fastify.post("/admin/settings/rotate", async (request, reply) => {
  await rotateAccessKey();
  return redirect(reply, "/admin/settings", { msg: "访问 Key 已重新生成，请同步更新 Zora" });
});

fastify.post("/admin/settings/proxies", async (request, reply) => {
  const body = (request.body || {}) as Record<string, unknown>;
  const raw = typeof body.proxies === "string" ? body.proxies : "";
  const parsed = parseSourceProxyText(raw);
  if (parsed.error) return redirect(reply, "/admin/settings", { err: parsed.error });
  await setSetting(SOURCE_PROXIES_SETTING_KEY, JSON.stringify(parsed.proxies));
  return redirect(reply, "/admin/settings", { msg: "已保存 " + parsed.proxies.length + " 个片源代理" });
});

fastify.get("/admin/logs", async (request, reply) => {
  const [logs, retention] = await Promise.all([
    query<{ id: number; kind: string; ref: string; status: string; latency_ms: number; detail: string; created_at: string }>("SELECT * FROM hub_logs ORDER BY id DESC LIMIT 150"),
    getLogRetentionConfig(),
  ]);
  return reply.type("text/html; charset=utf-8").send(view.layout("调用日志", "logs", view.logsPage(logs, request.hubSid || "", retention), { admin: request.hubAdmin?.username, ...flashFromQuery(request) }));
});

function validLogDate(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value + "T00:00:00.000Z")) && new Date(value + "T00:00:00.000Z").toISOString().slice(0,10) === value;
}

fastify.post("/admin/logs/delete", async (request, reply) => {
  const body = (request.body || {}) as Record<string, unknown>;
  const from = field(body, "from");
  const to = field(body, "to");
  if (!validLogDate(from) || !validLogDate(to)) return redirect(reply, "/admin/logs", { err: "请选择有效的开始和结束日期" });
  if (from > to) return redirect(reply, "/admin/logs", { err: "开始日期不能晚于结束日期" });
  const fromIso = from + "T00:00:00.000Z";
  const toIso = new Date(Date.parse(to + "T00:00:00.000Z") + 24 * 60 * 60 * 1000).toISOString();
  const removed = await query<{ id: number }>("DELETE FROM hub_logs WHERE created_at >= $1 AND created_at < $2 RETURNING id", [fromIso, toIso]);
  return redirect(reply, "/admin/logs", { msg: "已删除 " + removed.length + " 条日志" });
});

fastify.post("/admin/logs/retention", async (request, reply) => {
  const body = (request.body || {}) as Record<string, unknown>;
  const rawDays = Number(field(body, "days") || "7");
  const days = Number.isFinite(rawDays) ? Math.max(1, Math.min(365, Math.round(rawDays))) : 7;
  await setSetting("logs.auto_cleanup_enabled", boolField(body, "enabled") ? "1" : "0");
  await setSetting("logs.auto_cleanup_days", String(days));
  const removed = boolField(body, "enabled") ? await cleanupOldLogsIfDue() : 0;
  return redirect(reply, "/admin/logs", { msg: "自动清理配置已保存" + (removed ? "，已清理 " + removed + " 条旧日志" : "") });
});

// ---------- OpenAI-compatible gateway ----------
function versionOf(params: unknown): string {
  const version = (params as { version?: string }).version || "";
  if (!/^v\d+$/.test(version)) return "";
  return version;
}

fastify.get("/:version/models", async (request, reply) => {
  const version = versionOf(request.params);
  if (!version) return reply.code(404).send({ error: { message: "not found" } });
  if (!(await apiAuthorized(request, reply))) return;
  const group = await one<{ id: number; name: string; enabled: boolean }>("SELECT id, name, enabled FROM hub_groups WHERE slug = $1", [version]);
  if (!group || !group.enabled) return reply.code(404).send({ error: { message: "group not found or disabled" } });
  return reply.send({ object: "list", data: [{ id: "auto", object: "model", created: Math.floor(Date.now() / 1000), owned_by: "zora-hub", name: group.name }] });
});

fastify.post("/:version/chat/completions", async (request, reply) => {
  const version = versionOf(request.params);
  if (!version) return reply.code(404).send({ error: { message: "not found" } });
  if (!(await apiAuthorized(request, reply))) return;
  const result = await chatWithGroup(version, request.body);
  if (!result.ok || !result.response) {
    return reply.code(result.status).send({
      error: { message: result.error || "all upstream models failed", type: "hub_gateway_error", attempts: result.attempts },
    });
  }
  const response = result.response;
  response.headers.forEach((value, name) => {
    if (name !== "content-length" && name !== "transfer-encoding" && name !== "connection" && name !== "set-cookie") reply.header(name, value);
  });
  const isStream = (response.headers.get("content-type") || "").includes("text/event-stream") && response.body;
  reply.code(response.status);
  if (isStream && response.body) {
    return reply.send(Readable.fromWeb(response.body as import("node:stream/web").ReadableStream));
  }
  const text = await response.text();
  return reply.send(text);
});

// ---------- Zora connector protocol v1 ----------
fastify.get("/connector/manifest.json", async (request, reply) => {
  if (!(await apiAuthorized(request, reply))) return;
  return reply.send(await aggregatedManifest());
});

fastify.post("/connector/search", async (request, reply) => {
  if (!(await apiAuthorized(request, reply))) return;
  const body = (request.body || {}) as Record<string, unknown>;
  const keyword = typeof body.keyword === "string" ? body.keyword.trim() : "";
  if (!keyword) return reply.code(400).send({ status: "fault", results: [], reason: "protocol" });
  const channels = Array.isArray(body.channels)
    ? body.channels.filter((c): c is Channel => typeof c === "string" && (CHANNELS as readonly string[]).includes(c))
    : undefined;
  const req: MediaRequest = {
    keyword,
    ...(body.mediaContext && typeof body.mediaContext === "object" ? { mediaContext: body.mediaContext as Record<string, unknown> } : {}),
    ...(channels && channels.length ? { channels } : {}),
    ...(typeof body.episode === "number" && Number.isInteger(body.episode) && body.episode > 0 ? { episode: body.episode } : {}),
  };
  const started = Date.now();
  const result = await aggregateSearch(req);
  await writeLog("source.search", keyword, result.status, Date.now() - started, { results: result.results.length, ...(result.reason ? { reason: result.reason } : {}) });
  return reply.send(result);
});

fastify.post("/connector/subtitles/search", async (request, reply) => {
  if (!(await apiAuthorized(request, reply))) return;
  const body = (request.body || {}) as Record<string, unknown>;
  const keyword = typeof body.keyword === "string" ? body.keyword.trim() : "";
  if (!keyword) return reply.code(400).send({ status: "fault", results: [], reason: "protocol" });
  const started = Date.now();
  const result = await aggregateSubtitleSearch({
    keyword,
    ...(body.mediaContext && typeof body.mediaContext === "object" ? { mediaContext: body.mediaContext as Record<string, unknown> } : {}),
    ...(typeof body.episode === "number" && Number.isInteger(body.episode) && body.episode > 0 ? { episode: body.episode } : {}),
  });
  await writeLog("source.subtitles", keyword, result.status, Date.now() - started, { results: result.results.length, ...(result.reason ? { reason: result.reason } : {}) });
  return reply.send(result);
});

fastify.post("/connector/subtitles/fetch", async (request, reply) => {
  if (!(await apiAuthorized(request, reply))) return;
  const body = (request.body || {}) as Record<string, unknown>;
  const ref = typeof body.ref === "string" ? body.ref : "";
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(ref)) return reply.code(400).send({ error: "invalid ref" });
  const result = await aggregateSubtitleFetch(ref);
  if (!result.ok) return reply.code(result.status).send({ error: result.error || "fetch failed" });
  return reply.send(result.body);
});

fastify.get("/img/*", async (request, reply) => {
  // Same shape as a direct TMDB image base (…/img/t/p/<size>/<file>), anonymous — no API key/path token.
  let tail = String((request.params as { "*"?: string })["*"] || "").replace(/^\/+/, "");
  const imagePath = tail.replace(/^t\/p\//, "");
  const parts = imagePath.split("/");
  if (parts.length !== 2) return reply.code(404).send({ error: { message: "invalid TMDB image path" } });
  const [size, fileName] = parts;
  if (!/^(?:w\d+|h\d+|original)$/.test(size || "") || !/^[A-Za-z0-9_-]{1,120}\.(?:jpg|jpeg|png|webp)$/i.test(fileName || "")) {
    return reply.code(404).send({ error: { message: "invalid TMDB image path" } });
  }
  const result = await proxyTmdbImageRequest(size!, fileName!);
  if (!result.ok || !result.data) return reply.code(result.status).header("content-type", "application/json; charset=utf-8").send(JSON.stringify({ error: { message: result.error || "all TMDB image sources failed" } }));
  return reply.code(200).header("content-type", result.contentType || "application/octet-stream").header("cache-control", "public, max-age=86400").send(result.data);
});

fastify.get("/3/*", async (request, reply) => {
  if (!(await apiAuthorized(request, reply))) return;
  const tail = String((request.params as { "*"?: string })["*"] || "").replace(/^\/+/, "");
  if (!tail || tail.split("/").some((segment) => segment === ".." || segment === ".")) {
    return reply.code(404).send({ error: { message: "invalid TMDB path" } });
  }
  const rawUrl = request.raw.url || "";
  const queryString = rawUrl.includes("?") ? rawUrl.slice(rawUrl.indexOf("?") + 1) : "";
  const result = await proxyTmdbRequest(tail, new URLSearchParams(queryString));
  return reply.code(result.status).header("content-type", "application/json; charset=utf-8").send(result.text);
});

// ---------- Webhook bus ----------
type HubWebhookInput = { name: string; type: string; baseUrl: string; secret: string; enabled: boolean };
function webhookInput(body: Record<string, unknown>): HubWebhookInput {
  return { name: field(body, "name").slice(0, 120), type: field(body, "type"), baseUrl: field(body, "base_url").slice(0, 500), secret: String(body.secret || "").trim().slice(0, 2000), enabled: boolField(body, "enabled") };
}
function validWebhookInput(input: HubWebhookInput): string | null {
  if (!input.name || !input.baseUrl) return "名称和服务地址不能为空";
  if (!(HUB_WEBHOOK_TYPES as readonly string[]).includes(input.type)) return "未知的 Webhook 类型";
  try { const u = new URL(input.baseUrl); if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error(); if (input.type !== "custom" && (u.search || u.hash)) return "Emby/Jellyfin/Plex 地址只需填到端口或反代路径，不要带查询参数"; } catch { return "服务地址必须是 http(s) URL"; }
  if (input.type !== "custom" && !input.secret) return "Emby/Jellyfin/Plex 需要填写对应的 API 密钥或 Token";
  if (input.type === "plex" && /\/library\/sections/i.test(input.baseUrl)) return "Plex 地址填到服务器根地址即可（不要带 /library/sections）";
  if ((input.type === "emby" || input.type === "jellyfin") && /\/library\/refresh/i.test(input.baseUrl)) return "Emby/Jellyfin 地址填到服务器根地址即可（不要带 /Library/Refresh）";
  return null;
}

fastify.get("/admin/webhooks", async (request, reply) => {
  const targets = await query<HubWebhookRow & { has_secret: boolean }>(
    "SELECT id, name, type, base_url, secret_enc, enabled, (secret_enc IS NOT NULL AND secret_enc <> '') AS has_secret FROM hub_webhook_targets ORDER BY id",
  );
  return reply.type("text/html; charset=utf-8").send(view.layout("外部库webhooks", "webhooks", view.webhookBusPage(targets.map((t) => ({ id: Number(t.id), name: t.name, type: t.type, base_url: t.base_url, enabled: t.enabled, has_secret: Boolean(t.has_secret) })), request.hubSid || "", publicBase(request)), { admin: request.hubAdmin?.username, ...flashFromQuery(request) }));
});

fastify.post("/admin/webhooks", async (request, reply) => {
  const input = webhookInput((request.body || {}) as Record<string, unknown>);
  const error = validWebhookInput(input);
  if (error) return redirect(reply, "/admin/webhooks", { err: error });
  await query("INSERT INTO hub_webhook_targets (name, type, base_url, secret_enc, enabled) VALUES ($1,$2,$3,$4,$5)", [input.name, input.type, input.baseUrl, input.secret ? encryptText(input.secret) : null, input.enabled]);
  return redirect(reply, "/admin/webhooks", { msg: "Webhook 目标已添加" });
});

fastify.post("/admin/webhooks/:id", async (request, reply) => {
  const id = Number((request.params as { id: string }).id);
  const existing = await one<{ secret_enc: string | null }>("SELECT secret_enc FROM hub_webhook_targets WHERE id = $1", [id]);
  if (!existing) return reply.code(404).type("text/plain").send("Webhook 目标不存在");
  const input = webhookInput((request.body || {}) as Record<string, unknown>);
  const error = validWebhookInput({ ...input, secret: input.secret || existing.secret_enc ? (input.secret || "present") : "" });
  if (error) return redirect(reply, "/admin/webhooks", { err: error });
  const secretEnc = input.secret ? encryptText(input.secret) : existing.secret_enc;
  await query("UPDATE hub_webhook_targets SET name=$2, type=$3, base_url=$4, secret_enc=$5, enabled=$6, updated_at=now() WHERE id=$1", [id, input.name, input.type, input.baseUrl, secretEnc, input.enabled]);
  return redirect(reply, "/admin/webhooks", { msg: "Webhook 目标已保存" });
});

fastify.post("/admin/webhooks/:id/delete", async (request, reply) => {
  const id = Number((request.params as { id: string }).id);
  await query("DELETE FROM hub_webhook_targets WHERE id = $1", [id]);
  return redirect(reply, "/admin/webhooks", { msg: "Webhook 目标已删除" });
});

fastify.post("/webhook/library-landed", async (request, reply) => {
  if (!(await apiAuthorized(request, reply))) return;
  const body = (request.body && typeof request.body === "object" && !Array.isArray(request.body)) ? request.body as Record<string, unknown> : {};
  const targets = await query<HubWebhookRow>("SELECT id, name, type, base_url, secret_enc, enabled FROM hub_webhook_targets WHERE enabled = true ORDER BY id");
  const started = Date.now();
  if (targets.length === 0) {
    await writeLog("webhook", "library.landed", "ok", Date.now() - started, { delivered: 0 });
    return reply.send({ ok: true, delivered: 0, results: [] });
  }
  const results = await dispatchHubWebhookBus(targets, body);
  const delivered = results.filter((r) => r.ok).length;
  await writeLog("webhook", "library.landed", delivered > 0 ? "ok" : "failed", Date.now() - started, { delivered, total: targets.length, results });
  if (delivered === 0) return reply.code(502).send({ ok: false, delivered, results });
  return reply.send({ ok: true, delivered, results });
});

fastify.setErrorHandler((error, request, reply) => {
  fastify.log.error(error);
  if (request.url.startsWith("/admin")) return reply.code(500).type("text/plain").send("服务器错误：" + (error instanceof Error ? error.message : String(error)));
  return reply.code(500).send({ error: { message: "internal error", type: "hub_error" } });
});

try {
  await initDb();
  await fastify.listen({ port: PORT, host: "0.0.0.0" });
  console.log("[hub] listening on", PORT);
  void cleanupOldLogsIfDue().catch(() => {});
  const cleanupTimer = setInterval(() => { void cleanupOldLogsIfDue().catch(() => {}); }, 60 * 60 * 1000);
  cleanupTimer.unref?.();
} catch (error) {
  console.error(error);
  process.exit(1);
}
