import type { BrowserContext, Page } from "playwright-core";
import type { MediaHit, MediaReply, MediaRequest, SourceRow } from "./sources.js";

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

function baseOf(row: SourceRow, fallback: string): string {
  return (row.base_url || fallback).trim().replace(/\/+$/, "");
}
function frameBase(row: SourceRow): string {
  return baseOf(row, "https://framehdr.com").replace(/\/index\.php(?:\?.*)?$/i, "");
}
function text(value: string): string {
  return value.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/\s+/g, " ").trim();
}
function decodeUrl(raw: string): string {
  return raw.replace(/\\\//g, "/").replace(/&amp;/g, "&").replace(/&quot;/g, '"');
}
function cookieFrom(response: Response): string {
  const headers = response.headers as Headers & { getSetCookie?: () => string[] };
  return (headers.getSetCookie?.() ?? [response.headers.get("set-cookie") ?? ""])
    .flatMap(line => line.split(/,(?=\s*[^;,]+=)/)).map(line => line.split(";", 1)[0] ?? "").filter(Boolean).join("; ");
}
function mergeCookies(...parts: string[]): string {
  const jar = new Map<string, string>();
  for (const part of parts) for (const piece of part.split(";")) {
    const i = piece.indexOf("="); if (i > 0) jar.set(piece.slice(0, i).trim(), piece.slice(i + 1).trim());
  }
  return [...jar].map(([k, v]) => k + "=" + v).join("; ");
}

const frameSessions = new Map<number, string>();
async function frameLogin(row: SourceRow, username: string, password: string): Promise<string> {
  const base = frameBase(row);
  const init = await fetch(base + "/login.php", { headers: { "user-agent": UA }, signal: AbortSignal.timeout(row.timeout_ms || 30000) });
  let cookie = cookieFrom(init);
  const response = await fetch(base + "/login.php", {
    method: "POST", redirect: "manual",
    headers: { "user-agent": UA, "content-type": "application/x-www-form-urlencoded", cookie, referer: base + "/login.php", origin: base },
    body: new URLSearchParams({ login_mode: "password", username, password, company_e84e2b: "", remember_me: "1" }).toString(),
    signal: AbortSignal.timeout(row.timeout_ms || 30000),
  });
  cookie = mergeCookies(cookie, cookieFrom(response));
  if (!cookie) throw new Error("帧影登录失败：未取得登录 Cookie");
  return cookie;
}
function frameCandidates(html: string, keyword: string): Array<{ id: string; title: string }> {
  const cards = [...html.matchAll(/location\.href='detail\.php\?id=(\d+)'/g)].map((m, i, all) => {
    const from = m.index ?? 0;
    const next = all[i + 1]?.index ?? html.length;
    const chunk = html.slice(from, Math.min(next, from + 5000));
    return { id: m[1]!, title: text(/<h3 class="card-title">([\s\S]*?)<\/h3>/.exec(chunk)?.[1] ?? "") };
  });
  const norm = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
  const k = norm(keyword);
  const matched = cards.filter(c => norm(c.title).includes(k) || k.includes(norm(c.title)));
  const seen = new Set<string>();
  return (matched.length ? matched : cards).filter(c => { if (seen.has(c.id)) return false; seen.add(c.id); return true; }).slice(0, 6);
}
/** framehdr.com: authenticated HTML search, then read download links from the detail page. */
export async function framehdrSearch(row: SourceRow, creds: { username?: string; password?: string }, req: MediaRequest): Promise<MediaReply> {
  const keyword = req.keyword.trim();
  if (!keyword) return { status: "fault", results: [], reason: "protocol" };
  let cookie = frameSessions.get(row.id);
  if (!cookie) {
    if (!creds.username || !creds.password) throw new Error("帧影需要账号和密码");
    cookie = await frameLogin(row, creds.username, creds.password);
    frameSessions.set(row.id, cookie);
  }
  const base = frameBase(row);
  const searchRes = await fetch(base + "/search.php?q=" + encodeURIComponent(keyword), { headers: { "user-agent": UA, cookie }, signal: AbortSignal.timeout(row.timeout_ms || 30000) });
  if (!searchRes.ok) throw new Error("帧影搜索 HTTP " + searchRes.status);
  const candidates = frameCandidates(await searchRes.text(), keyword);
  if (candidates.length === 0) return { status: "ok", results: [] };
  const hits: MediaHit[] = [];
  const seen = new Set<string>();
  for (const picked of candidates) {
  const detail = await fetch(base + "/detail.php?id=" + encodeURIComponent(picked.id), { headers: { "user-agent": UA, cookie }, signal: AbortSignal.timeout(row.timeout_ms || 30000) });
  if (!detail.ok) continue;
  const html = await detail.text();
  const descriptions = [...html.matchAll(/class="link-description">([\s\S]*?)<\/div>/g)].map(m => text(m[1] ?? ""));
  const calls = html.matchAll(/copyToClipboard\(([^)]*)\)/g);
  let index = 0;
  for (const call of calls) {
    const raw = call[1] ?? "";
    const vals = [...raw.matchAll(/&quot;(.*?)&quot;|"([^"]*)"/g)].map(m => decodeUrl(m[1] ?? m[2] ?? ""));
    const url = vals[0]?.trim() ?? "";
    const code = vals[1]?.trim() ?? "";
    index += 1;
    if (!url || seen.has(url)) continue;
    const title = descriptions[index - 1] || picked.title;
    if (url.startsWith("magnet:")) {
      const infoHash = /urn:btih:([0-9a-z]+)/i.exec(url)?.[1]?.toLowerCase();
      if (infoHash) { seen.add(url); hits.push({ kind: "magnet", title, infoHash, upstream: "framehdr" }); }
    } else if (/115cdn\.com|115\.com/i.test(url)) {
      const password = code || /[?&]password=([a-zA-Z0-9]+)/i.exec(url)?.[1] || undefined;
      seen.add(url); hits.push({ kind: "share", brand: "115", title, url, ...(password ? { password } : {}), upstream: "framehdr" });
    } else if (/guangyapan\.com/i.test(url)) {
      const password = code || /[?&]code=([a-zA-Z0-9]+)/i.exec(url)?.[1] || undefined;
      seen.add(url); hits.push({ kind: "share", brand: "guangya", title, url, ...(password ? { password } : {}), upstream: "framehdr" });
    }
  }
  if (hits.length > 0) break;
  }
  return { status: "ok", results: hits };
}

/** SeedHub (seedog.cc): HTML search -> detail page -> seed_id link page -> base64 magnet. */
function seedogMoviePaths(html: string): string[] {
  return [...html.matchAll(/href="(\/movies\/\d+)\/?"/g)].map(m => m[1]!).filter((v, i, all) => all.indexOf(v) === i).slice(0, 3);
}
function seedogDetailTitle(html: string, keyword: string): string {
  return text(/<h1[^>]*>([\s\S]*?)<\/h1>/.exec(html)?.[1] ?? keyword).replace(/^#\s*/, "").slice(0, 200) || keyword;
}
function seedogSeedPaths(html: string, limit: number): string[] {
  return [...html.matchAll(/href="([^"]*[?&](?:amp;)?seed_id=\d+[^"]*)"/g)]
    .map(m => decodeUrl(m[1]!))
    .filter((seedPath, index, all) => all.indexOf(seedPath) === index)
    .slice(0, limit);
}
function seedogPageMagnetUrls(html: string): string[] {
  const urls = [...html.matchAll(/magnet:\?xt=[^\s<"]+/g)].map(match => match[0].replace(/&amp;/g, "&"));
  const data = /\b(?:const|let|var)\s+data\s*=\s*["']([A-Za-z0-9+/_=-]+)["']/.exec(html);
  if (data) {
    try {
      const decoded = Buffer.from(data[1]!.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8").trim();
      if (decoded.startsWith("magnet:")) urls.push(decoded);
    } catch { /* not a base64 magnet page */ }
  }
  return urls;
}
function addSeedogMagnets(hits: MediaHit[], seen: Set<string>, urls: string[], title: string): void {
  for (const url of urls) {
    const infoHash = /urn:btih:([0-9a-z]+)/i.exec(url)?.[1]?.toLowerCase();
    if (!infoHash || seen.has(url)) continue;
    seen.add(url); hits.push({ kind: "magnet", title, infoHash, upstream: "seedog" });
  }
}

let seedogBrowserContext: Promise<BrowserContext> | null = null;
let seedogBrowserQueue: Promise<unknown> = Promise.resolve();

function seedogBrowserTask<T>(task: () => Promise<T>): Promise<T> {
  const run = seedogBrowserQueue.then(task, task);
  seedogBrowserQueue = run.then(() => undefined, () => undefined);
  return run;
}

async function seedogChromiumContext(): Promise<BrowserContext> {
  if (!seedogBrowserContext) {
    seedogBrowserContext = (async () => {
      const { chromium } = await import("playwright-core");
      const browser = await chromium.launch({
        executablePath: process.env.ZORA_HUB_CHROMIUM_PATH || "/usr/bin/chromium",
        headless: false,
        args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-blink-features=AutomationControlled"],
      });
      const context = await browser.newContext({ locale: "zh-CN", timezoneId: "Asia/Shanghai", viewport: { width: 1365, height: 900 } });
      context.on("close", () => { seedogBrowserContext = null; });
      return context;
    })();
    void seedogBrowserContext.catch(() => { seedogBrowserContext = null; });
  }
  return seedogBrowserContext;
}

async function seedogWaitForPage(page: Page, timeout: number): Promise<void> {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const title = await page.title().catch(() => "");
    if (title.includes("SeedHub")) return;
    await page.waitForTimeout(1000);
  }
  throw new Error("SeedHub Cloudflare 验证超时");
}

export async function seedogSearchChromium(row: SourceRow, keyword: string, timeout: number): Promise<MediaReply> {
  const base = baseOf(row, "https://seedog.cc");
  const context = await seedogChromiumContext();
  const page = await context.newPage();
  const navTimeout = Math.max(60000, timeout);
  try {
    await page.goto(base + "/s/" + encodeURIComponent(keyword) + "/", { waitUntil: "domcontentloaded", timeout: navTimeout });
    await seedogWaitForPage(page, navTimeout);
    const html = await page.content();
    const links = seedogMoviePaths(html);
    const details = async (paths: string[]): Promise<string[]> => {
      const out: string[] = [];
      for (let i = 0; i < paths.length; i += 4) {
        const batch = await page.evaluate(async (urls: string[]) => Promise.all(urls.map(async (url) => {
          try { const response = await fetch(url, { headers: { accept: "text/html" } }); return response.ok ? await response.text() : ""; }
          catch { return ""; }
        })), paths.slice(i, i + 4).map(path => new URL(path, base + "/").toString()));
        out.push(...batch);
      }
      return out;
    };
    const detailHtml = await details(links);
    const hits: MediaHit[] = [];
    const seen = new Set<string>();
    let seedBudget = 24;
    const seedFetches: Array<{ url: string; title: string }> = [];
    for (let i = 0; i < links.length; i += 1) {
      const body = detailHtml[i] ?? "";
      if (!body) continue;
      const title = seedogDetailTitle(body, keyword);
      addSeedogMagnets(hits, seen, seedogPageMagnetUrls(body), title);
      const seedPaths = seedogSeedPaths(body, seedBudget);
      seedBudget -= seedPaths.length;
      for (const seedPath of seedPaths) seedFetches.push({ url: new URL(seedPath, base + "/").toString(), title });
    }
    const seedHtml: string[] = [];
    for (let i = 0; i < seedFetches.length; i += 4) {
      const batch = await page.evaluate(async (urls: string[]) => Promise.all(urls.map(async (url) => {
        try { const response = await fetch(url, { headers: { accept: "text/html" } }); return response.ok ? await response.text() : ""; }
        catch { return ""; }
      })), seedFetches.slice(i, i + 4).map(item => item.url));
      seedHtml.push(...batch);
    }
    for (let i = 0; i < seedFetches.length; i += 1) {
      addSeedogMagnets(hits, seen, seedogPageMagnetUrls(seedHtml[i] ?? ""), seedFetches[i]!.title);
    }
    return { status: "ok", results: hits };
  } finally {
    await page.close().catch(() => {});
  }
}

async function seedogSearchRemoteBrowser(row: SourceRow, keyword: string, timeout: number): Promise<MediaReply> {
  const base = (process.env.ZORA_SEEDHUB_BROWSER_URL || "").replace(/\/+$/, "");
  let response: Response;
  try {
    response = await fetch(base + "/seedhub/search", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ keyword, baseUrl: baseOf(row, "https://seedog.cc"), timeoutMs: timeout }),
      signal: AbortSignal.timeout(Math.max(120000, timeout)),
    });
  } catch (error) {
    throw new Error("SeedHub 浏览器助手连接失败：" + (error instanceof Error ? error.message : String(error)));
  }
  if (!response.ok) throw new Error("SeedHub 浏览器助手 HTTP " + response.status);
  const answer = await response.json() as MediaReply;
  if (!answer || answer.status !== "ok" || !Array.isArray(answer.results)) throw new Error("SeedHub 浏览器助手返回格式异常");
  return answer;
}

export async function seedogSearch(row: SourceRow, req: MediaRequest): Promise<MediaReply> {
  const keyword = req.keyword.trim();
  if (!keyword) return { status: "fault", results: [], reason: "protocol" };
  const base = baseOf(row, "https://seedog.cc");
  const timeout = row.timeout_ms || 30000;
  const res = await fetch(base + "/s/" + encodeURIComponent(keyword) + "/", { headers: { "user-agent": UA, accept: "text/html" }, redirect: "follow", signal: AbortSignal.timeout(timeout) });
  if (res.status === 403) {
    if (process.env.ZORA_SEEDHUB_BROWSER_URL) return await seedogSearchRemoteBrowser(row, keyword, timeout);
    if (process.env.ZORA_HUB_CHROMIUM_PATH) return await seedogBrowserTask(() => seedogSearchChromium(row, keyword, timeout));
    throw new Error("SeedHub 被 Cloudflare 验证拦截（HTTP 403）；请先在浏览器通过验证或使用已授权的 SeedHub 镜像");
  }
  if (!res.ok) throw new Error("SeedHub 搜索 HTTP " + res.status);
  const html = await res.text();
  const links = seedogMoviePaths(html);
  const hits: MediaHit[] = [];
  const seen = new Set<string>();
  let seedBudget = 24;
  for (const path of links) {
    const detail = await fetch(base + path, { headers: { "user-agent": UA, accept: "text/html" }, signal: AbortSignal.timeout(timeout) });
    if (!detail.ok) continue;
    const body = await detail.text();
    const title = seedogDetailTitle(body, keyword);
    addSeedogMagnets(hits, seen, seedogPageMagnetUrls(body), title);
    const seedPages = seedogSeedPaths(body, seedBudget);
    seedBudget -= seedPages.length;
    const pages: string[] = [];
    for (let i = 0; i < seedPages.length; i += 4) {
      pages.push(...await Promise.all(seedPages.slice(i, i + 4).map(async (seedPath) => {
        try {
          const seedRes = await fetch(new URL(seedPath, base + "/").toString(), { headers: { "user-agent": UA, accept: "text/html" }, signal: AbortSignal.timeout(timeout) });
          return seedRes.ok ? await seedRes.text() : "";
        } catch { return ""; }
      })));
    }
    for (const page of pages) addSeedogMagnets(hits, seen, seedogPageMagnetUrls(page), title);
  }
  return { status: "ok", results: hits };
}
