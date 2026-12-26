import { decryptText, stableKadoIdentity } from "./crypto.js";
import { query, writeLog } from "./db.js";
import { anthropicSseToOpenAI, anthropicToOpenAI, buildMessagesUrl, toAnthropicRequest } from "./anthropic-compat.js";

export interface GatewayAttempt {
  modelId: number;
  name: string;
  model: string;
  status: "ok" | "failed";
  latencyMs: number;
  error?: string;
}

export interface GroupModelRow {
  id: number;
  name: string;
  base_url: string;
  api_key_enc: string | null;
  model_id: string;
  extra_headers: string | null;
  kind: string;
  protocol: string;
  kado_identity: string | null;
  kado_web_search: boolean;
  enabled: boolean;
  timeout_ms: number;
  failure_count: number;
  cooldown_until: string | null;
}

export interface ChatResult {
  ok: boolean;
  status: number;
  attempts: GatewayAttempt[];
  response?: Response;
  error?: string;
}

export function buildChatUrl(baseUrl: string): string {
  const base = baseUrl.trim().replace(/\/+$/, "");
  return /\/chat\/completions$/i.test(base) ? base : base + "/chat/completions";
}

function isKadoModel(row: GroupModelRow): boolean {
  if (row.kind === "kado") return true;
  try {
    return /(^|\.)kado\.so$/i.test(new URL(row.base_url).hostname);
  } catch {
    return false;
  }
}

function extraHeaders(row: GroupModelRow): Record<string, string> {
  const headers: Record<string, string> = {};
  if (row.extra_headers) {
    try {
      const extra = JSON.parse(row.extra_headers) as Record<string, unknown>;
      for (const [k, v] of Object.entries(extra)) if (typeof v === "string") headers[k] = v;
    } catch { /* ignore malformed extra headers */ }
  }
  return headers;
}

function anthropicHeaders(row: GroupModelRow, stream: boolean): Record<string, string> {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    accept: stream ? "text/event-stream" : "application/json",
    "anthropic-version": "2023-06-01",
  };
  const key = decryptText(row.api_key_enc);
  if (key) headers["x-api-key"] = key;
  return { ...headers, ...extraHeaders(row) };
}

function upstreamHeaders(row: GroupModelRow, body: Record<string, unknown>): Record<string, string> {
  const headers: Record<string, string> = { "content-type": "application/json", accept: body.stream ? "text/event-stream" : "application/json" };
  const key = decryptText(row.api_key_enc);
  if (key) headers.authorization = "Bearer " + key;
  // Kado 内置 web_search 默认开启且非常耗时耗 token；Zora 的找片搜索由自己的片源完成，默认关闭。
  if (isKadoModel(row) && !row.kado_web_search) headers["x-kado-web-search"] = "off";
  return { ...headers, ...extraHeaders(row) };
}

async function readWithTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new Error("upstream timeout")), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function markModelOk(row: GroupModelRow, latencyMs: number): Promise<void> {
  try {
    await query("UPDATE hub_models SET last_status = 'ok', last_error = NULL, last_latency_ms = $2, failure_count = 0, cooldown_until = NULL, updated_at = now() WHERE id = $1", [row.id, Math.round(latencyMs)]);
  } catch { /* health update must never break a request */ }
}

async function markModelFailed(row: GroupModelRow, latencyMs: number, error: string): Promise<void> {
  try {
    await query(
      "UPDATE hub_models SET last_status = 'failed', last_error = $2, last_latency_ms = $3, failure_count = failure_count + 1, cooldown_until = strftime('%Y-%m-%dT%H:%M:%fZ','now', printf('+%d seconds', MIN(120, 15 * (failure_count + 1)))), updated_at = now() WHERE id = $1",
      [row.id, error.slice(0, 500), Math.round(latencyMs)],
    );
  } catch { /* ignore */ }
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

async function loadChain(groupSlug: string): Promise<{ group?: { id: number; slug: string; name: string; enabled: boolean }; chain: GroupModelRow[] }> {
  const group = (await query<{ id: number; slug: string; name: string; enabled: boolean }>(
    "SELECT id, slug, name, enabled FROM hub_groups WHERE slug = $1", [groupSlug],
  ))[0];
  if (!group) return { chain: [] };
  const chain = await query<GroupModelRow>(
    `SELECT m.id, m.name, m.base_url, m.api_key_enc, m.model_id, m.extra_headers, m.kind, m.protocol, m.kado_identity, m.kado_web_search, gm.enabled, m.timeout_ms,
            m.failure_count, m.cooldown_until
       FROM hub_group_models gm JOIN hub_models m ON m.id = gm.model_id
      WHERE gm.group_id = $1 AND gm.enabled = true AND m.enabled = true
      ORDER BY gm.sort_order ASC, gm.model_id ASC`,
    [group.id],
  );
  return { group, chain };
}

function selectChain(chain: GroupModelRow[]): GroupModelRow[] {
  const now = Date.now();
  const ready = chain.filter((m) => !m.cooldown_until || Date.parse(m.cooldown_until) <= now);
  return ready.length > 0 ? ready : chain;
}

export async function chatWithGroup(groupSlug: string, rawBody: unknown): Promise<ChatResult> {
  const started = Date.now();
  const body = (rawBody && typeof rawBody === "object" && !Array.isArray(rawBody)) ? { ...(rawBody as Record<string, unknown>) } : null;
  if (!body) return { ok: false, status: 400, attempts: [], error: "invalid JSON body" };
  const { group, chain } = await loadChain(groupSlug);
  if (!group) return { ok: false, status: 404, attempts: [], error: "group not found" };
  if (!group.enabled) return { ok: false, status: 403, attempts: [], error: "group disabled" };
  if (chain.length === 0) return { ok: false, status: 503, attempts: [], error: "no enabled models in group" };

  const attempts: GatewayAttempt[] = [];
  const wantStream = body.stream === true;
  for (const row of selectChain(chain)) {
    const attemptStarted = Date.now();
    const timeoutMs = Math.max(3000, row.timeout_ms || 30000);
    const attemptBody: Record<string, unknown> = { ...body, model: row.model_id };
    if (isKadoModel(row)) {
      // Kado Managed Key 强制要求稳定、非 PII 的 safety_identifier；覆盖客户端传入值，避免消耗新的每日用户名额。
      delete attemptBody.user;
      const fallbackIdentity = stableKadoIdentity(row.base_url, decryptText(row.api_key_enc) || "keyless");
      attemptBody.safety_identifier = (row.kado_identity || fallbackIdentity).slice(0, 128);
    }
    let controller: AbortController | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      controller = new AbortController();
      timer = setTimeout(() => controller?.abort(), timeoutMs);
      const anthropic = row.protocol === "anthropic";
      const sendBody = anthropic ? toAnthropicRequest(attemptBody) : attemptBody;
      const upstream = await fetch(anthropic ? buildMessagesUrl(row.base_url) : buildChatUrl(row.base_url), {
        method: "POST",
        headers: anthropic ? anthropicHeaders(row, wantStream) : upstreamHeaders(row, attemptBody),
        body: JSON.stringify(sendBody),
        signal: controller.signal,
        redirect: "error",
      });
      if (!upstream.ok) {
        const text = await upstream.text().catch(() => "");
        throw new Error("HTTP " + upstream.status + " " + text.slice(0, 300));
      }
      const contentType = anthropic ? "text/event-stream; charset=utf-8" : upstream.headers.get("content-type") || "";
      let normalizedJsonText: string | null = null;
      if (anthropic && !wantStream) {
        const raw = await upstream.text();
        let parsedRaw: unknown;
        try { parsedRaw = JSON.parse(raw); } catch { throw new Error("upstream returned invalid JSON"); }
        normalizedJsonText = JSON.stringify(anthropicToOpenAI(parsedRaw, row.model_id));
      }
      if (!wantStream) {
        const text = normalizedJsonText ?? await upstream.text();
        let parsed: unknown;
        try { parsed = JSON.parse(text); } catch { throw new Error("upstream returned invalid JSON"); }
        const record = parsed as Record<string, unknown>;
        if (record && typeof record === "object" && "error" in record && !Array.isArray(record.choices)) {
          throw new Error("upstream error envelope: " + JSON.stringify(record.error).slice(0, 300));
        }
        if (!record || !Array.isArray(record.choices)) throw new Error("upstream response missing choices");
        clearTimeout(timer);
        const latency = Date.now() - attemptStarted;
        attempts.push({ modelId: row.id, name: row.name, model: row.model_id, status: "ok", latencyMs: latency });
        await markModelOk(row, latency);
        await writeLog("chat", groupSlug, "ok", Date.now() - started, { attempts });
        return {
          ok: true, status: 200, attempts,
          response: new Response(text, { status: 200, headers: { "content-type": "application/json; charset=utf-8", "x-zora-hub-group": group.slug, "x-zora-hub-model": row.name } }),
        };
      }
      if (!/text\/event-stream/i.test(contentType) || !upstream.body) {
        throw new Error("upstream did not return an event stream");
      }
      const streamBody = anthropic ? anthropicSseToOpenAI(upstream.body, row.model_id) : upstream.body;
      const reader = streamBody.getReader();
      const decoder = new TextDecoder();
      let firstText = "";
      let firstValue: Uint8Array | undefined;
      const firstDeadline = Date.now() + timeoutMs;
      while (true) {
        const remaining = firstDeadline - Date.now();
        if (remaining <= 0) throw new Error("upstream first event timeout");
        const read = await readWithTimeout(reader.read(), remaining);
        if (read.done) break;
        firstValue = read.value;
        firstText += decoder.decode(read.value, { stream: true });
        const trimmed = firstText.trim();
        if (trimmed.startsWith("{")) {
          try {
            const record = JSON.parse(trimmed) as Record<string, unknown>;
            if ("error" in record && !Array.isArray(record.choices)) throw new Error("upstream stream error envelope");
          } catch (error) {
            if (error instanceof Error && error.message.includes("stream error envelope")) throw error;
          }
        }
        if (/data:\s*\S/.test(firstText) || firstText.includes("event:")) break;
      }
      if (!firstValue) throw new Error("upstream stream ended before first event");
      clearTimeout(timer);
      const latency = Date.now() - attemptStarted;
      const firstChunk = firstValue;
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(firstChunk);
        },
        async pull(controller) {
          try {
            const next = await reader.read();
            if (next.done) controller.close();
            else if (next.value) controller.enqueue(next.value);
          } catch (error) {
            controller.error(error);
          }
        },
        cancel(reason) {
          return reader.cancel(reason);
        },
      });
      attempts.push({ modelId: row.id, name: row.name, model: row.model_id, status: "ok", latencyMs: latency });
      await markModelOk(row, latency);
      await writeLog("chat", groupSlug, "ok", Date.now() - started, { stream: true, attempts });
      return {
        ok: true, status: 200, attempts,
        response: new Response(stream, { status: 200, headers: { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-cache", "x-zora-hub-group": group.slug, "x-zora-hub-model": row.name } }),
      };
    } catch (error) {
      if (timer) clearTimeout(timer);
      const latency = Date.now() - attemptStarted;
      const message = controller?.signal.aborted ? "timeout" : errorMessage(error);
      attempts.push({ modelId: row.id, name: row.name, model: row.model_id, status: "failed", latencyMs: latency, error: message.slice(0, 300) });
      await markModelFailed(row, latency, message);
    }
  }
  await writeLog("chat", groupSlug, "failed", Date.now() - started, { stream: wantStream, attempts });
  return { ok: false, status: 502, attempts, error: "all upstream models failed" };
}
