import Fastify from "fastify";
import { seedogSearchChromium } from "./extra-sources.js";
import type { MediaReply, SourceRow } from "./sources.js";

const port = Number(process.env.ZORA_SEEDHUB_BROWSER_PORT || 3100);
const app = Fastify({ logger: false, bodyLimit: 128 * 1024 });

app.get("/health", async () => ({ ok: true, service: "zora-seedhub-browser" }));

app.post("/seedhub/search", async (request, reply) => {
  const body = (request.body || {}) as { keyword?: unknown; baseUrl?: unknown; timeoutMs?: unknown };
  const keyword = typeof body.keyword === "string" ? body.keyword.trim() : "";
  if (!keyword) return reply.code(400).send({ status: "fault", results: [], reason: "protocol" });
  const baseUrl = typeof body.baseUrl === "string" && /^https?:\/\//.test(body.baseUrl) ? body.baseUrl : "https://seedog.cc";
  const requestedTimeout = typeof body.timeoutMs === "number" && Number.isFinite(body.timeoutMs) ? Math.floor(body.timeoutMs) : 30000;
  const timeout = Math.max(10000, Math.min(120000, requestedTimeout));
  const row: SourceRow = {
    id: 0, slug: "seedhub-browser", name: "SeedHub (browser)", type: "seedog", base_url: baseUrl,
    credentials_enc: null, enabled: true, timeout_ms: timeout, max_results: 50, sort_order: 0, capabilities: null,
    last_status: null, last_error: null, last_latency_ms: null, last_checked_at: null,
  };
  try {
    return await seedogSearchChromium(row, keyword, timeout);
  } catch (error) {
    console.error("[seedhub-browser]", error);
    reply.code(502);
    const result: MediaReply = { status: "fault", results: [], reason: "upstream" };
    return { ...result, error: error instanceof Error ? error.message : String(error) };
  }
});

try {
  await app.listen({ port, host: "0.0.0.0" });
  console.log("[seedhub-browser] listening on", port);
} catch (error) {
  console.error(error);
  process.exit(1);
}
