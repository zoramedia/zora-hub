import { decryptText } from "./crypto.js";

export const HUB_WEBHOOK_TYPES = ["emby", "jellyfin", "plex", "custom"] as const;
export type HubWebhookType = (typeof HUB_WEBHOOK_TYPES)[number];
export const HUB_WEBHOOK_TYPE_LABELS: Record<HubWebhookType, string> = {
  emby: "Emby", jellyfin: "Jellyfin", plex: "Plex", custom: "自定义入库 Webhook",
};

export interface HubWebhookRow { id: number; name: string; type: string; base_url: string; secret_enc: string | null; enabled: boolean; }

const TIMEOUT_MS = 15000;

async function request(url: string, init: RequestInit): Promise<Response> {
  const res = await fetch(url, { ...init, redirect: "error", signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error("HTTP " + res.status + " " + text.slice(0, 180));
  }
  return res;
}

function plexKeys(body: string): string[] {
  try {
    const parsed = JSON.parse(body) as { MediaContainer?: { Directory?: Array<{ key?: string | number }> } };
    const dirs = parsed?.MediaContainer?.Directory;
    if (Array.isArray(dirs)) return [...new Set(dirs.map((d) => String(d?.key ?? "")).filter((k) => /^[A-Za-z0-9_-]+$/.test(k)))];
  } catch { /* XML fallback */ }
  const out: string[] = [];
  const re = /<Directory\b[^>]*?\bkey="([A-Za-z0-9_-]+)"/g;
  for (let m = re.exec(body); m; m = re.exec(body)) out.push(m[1]!);
  return [...new Set(out)];
}

async function refreshPlex(base: string, token: string): Promise<void> {
  const headers = { "X-Plex-Token": token.trim(), Accept: "application/json" };
  const list = await request(base + "/library/sections", { method: "GET", headers });
  const keys = plexKeys(await list.text());
  if (keys.length === 0) throw new Error("Plex 未返回任何媒体库");
  for (const key of keys) await request(base + "/library/sections/" + encodeURIComponent(key) + "/refresh", { method: "GET", headers });
}

export async function dispatchHubWebhookBus(targets: HubWebhookRow[], payload: Record<string, unknown>): Promise<Array<{ id: number; name: string; type: string; ok: boolean; error?: string }>> {
  const results = await Promise.all(targets.map(async (target) => {
    try {
      const base = target.base_url.replace(/\/+$/, "");
      const secret = decryptText(target.secret_enc);
      if (target.type === "emby" || target.type === "jellyfin") {
        const res = await fetch(base + "/Library/Refresh", { method: "POST", headers: { "X-Emby-Token": secret || "" }, redirect: "error", signal: AbortSignal.timeout(TIMEOUT_MS) });
        if (!res.ok) throw new Error("HTTP " + res.status);
      } else if (target.type === "plex") {
        await refreshPlex(base, secret || "");
      } else if (target.type === "custom") {
        await request(base, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
      } else {
        throw new Error("unknown webhook type");
      }
      return { id: target.id, name: target.name, type: HUB_WEBHOOK_TYPE_LABELS[target.type as HubWebhookType] ?? target.type, ok: true };
    } catch (error) {
      return { id: target.id, name: target.name, type: HUB_WEBHOOK_TYPE_LABELS[target.type as HubWebhookType] ?? target.type, ok: false, error: error instanceof Error ? error.message.slice(0, 200) : String(error).slice(0, 200) };
    }
  }));
  return results;
}
