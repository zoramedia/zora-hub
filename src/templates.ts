import { HUB_LLM_PRESETS, HUB_PRESET_GROUPS, getHubPreset, hubPresetLabel } from "./llm-presets.js";

export function escapeHtml(value: unknown): string {
  return String(value ?? "").replace(/www\.zoramedia\.top/gi, "***").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]!));
}

const CSS = `
:root{--bg:#080d0c;--panel:#0f1715;--panel2:#131f1c;--rule:#20312c;--ink:#e7f1ed;--muted:#91a49d;--accent:#63e3bd;--accent2:#2eaf8f;--warn:#f2b457;--danger:#ef7d7d;--ok:#6ddf91}
*{box-sizing:border-box}html,body{margin:0;padding:0;background:var(--bg);color:var(--ink);font-family:"Segoe UI",-apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;font-size:14px;line-height:1.55}
a{color:var(--accent);text-decoration:none}a:hover{text-decoration:underline}
.shell{display:flex;min-height:100vh}
.sidebar{width:218px;flex:0 0 218px;background:linear-gradient(180deg,#0b1513,#080d0c);border-right:1px solid var(--rule);padding:22px 14px;position:sticky;top:0;height:100vh;display:flex;flex-direction:column;gap:20px}
.brand{font-family:Georgia,"Times New Roman",serif;font-size:22px;letter-spacing:-.5px;padding:0 10px}.brand small{display:block;font-family:inherit;font-size:10px;color:var(--muted);letter-spacing:.18em;text-transform:uppercase;margin-top:2px}
.nav{display:flex;flex-direction:column;gap:4px}.nav a{padding:9px 12px;border-radius:10px;color:var(--muted);font-size:13px}.nav a:hover{background:var(--panel);color:var(--ink);text-decoration:none}.nav a.on{background:rgba(99,227,189,.12);color:var(--accent);font-weight:600}
.sidebar-foot{margin-top:auto;font-size:11px;color:var(--muted);padding:0 10px}
.main{flex:1;min-width:0;padding:28px 34px 60px;max-width:1280px}
.top{display:flex;justify-content:space-between;align-items:flex-start;gap:16px;margin-bottom:24px}.top h1{font-family:Georgia,"Times New Roman",serif;font-weight:600;font-size:28px;margin:0;letter-spacing:-.3px}.top p{margin:5px 0 0;color:var(--muted);font-size:13px}
.btn{display:inline-flex;align-items:center;gap:6px;border:1px solid var(--rule);background:var(--panel2);color:var(--ink);border-radius:9px;padding:8px 13px;font-size:13px;cursor:pointer;text-decoration:none;white-space:nowrap}.btn:hover{border-color:var(--accent2);text-decoration:none}.btn.primary{background:linear-gradient(135deg,#55ddb7,#2ea886);color:#04110d;border-color:transparent;font-weight:700}.btn.ghost{background:transparent}.btn.danger{color:var(--danger);border-color:rgba(239,125,125,.35)}.btn.sm{padding:5px 9px;font-size:12px}
.grid{display:grid;gap:16px}.cols-2{grid-template-columns:repeat(2,minmax(0,1fr))}.cols-3{grid-template-columns:repeat(3,minmax(0,1fr))}.cols-4{grid-template-columns:repeat(4,minmax(0,1fr))}
.card{background:var(--panel);border:1px solid var(--rule);border-radius:16px;padding:18px 20px}.card h2{font-size:15px;margin:0 0 12px;font-weight:600}.card p.note,.note{color:var(--muted);font-size:12px;margin:4px 0 0}
.stat{font-size:26px;font-weight:700;letter-spacing:-.5px;margin-top:2px}.stat-label{font-size:11px;color:var(--muted);text-transform:uppercase;letter-spacing:.12em}
.field{display:flex;flex-direction:column;gap:5px;margin-bottom:12px}.field label{font-size:12px;color:var(--muted)}input,select,textarea{width:100%;background:#0a1210;border:1px solid var(--rule);color:var(--ink);border-radius:9px;padding:9px 11px;font-size:13px;font-family:inherit}input:focus,select:focus,textarea:focus{outline:none;border-color:var(--accent2)}input[type=checkbox]{width:auto}
.row{display:flex;gap:12px;flex-wrap:wrap}.row>*{flex:1;min-width:160px}.row .shrink{flex:0 0 auto;min-width:0}
.form-inline{display:flex;gap:8px;flex-wrap:wrap;align-items:flex-end}
.code{font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:12px;background:#08110f;border:1px solid var(--rule);border-radius:8px;padding:8px 10px;word-break:break-all;color:#b8e8d8}
.copy-row{display:flex;gap:8px;align-items:center;margin:7px 0}.copy-row .code{flex:1}
.pill{display:inline-flex;padding:2px 8px;border-radius:999px;font-size:11px;border:1px solid var(--rule);color:var(--muted)}.pill.ok{color:var(--ok);border-color:rgba(109,223,145,.35);background:rgba(109,223,145,.08)}.pill.warn{color:var(--warn);border-color:rgba(242,180,87,.35);background:rgba(242,180,87,.08)}.pill.bad{color:var(--danger);border-color:rgba(239,125,125,.35);background:rgba(239,125,125,.08)}.pill.accent{color:var(--accent);border-color:rgba(99,227,189,.35);background:rgba(99,227,189,.08)}
table{width:100%;border-collapse:collapse}th,td{text-align:left;padding:10px 8px;border-bottom:1px solid var(--rule);vertical-align:top}th{font-size:11px;color:var(--muted);font-weight:500}tr:last-child td{border-bottom:0}
.flash{padding:10px 14px;border-radius:10px;margin-bottom:16px;font-size:13px;border:1px solid}.flash.ok{background:rgba(109,223,145,.08);border-color:rgba(109,223,145,.3);color:var(--ok)}.flash.err{background:rgba(239,125,125,.08);border-color:rgba(239,125,125,.3);color:var(--danger)}
.sortable{list-style:none;padding:0;margin:0;display:flex;flex-direction:column;gap:8px}.sortable li{display:flex;align-items:center;gap:10px;background:var(--panel2);border:1px solid var(--rule);border-radius:12px;padding:10px 12px;cursor:grab}.sortable li.dragging{opacity:.45}.drag-handle{color:var(--muted);font-size:16px;line-height:1;cursor:grab;user-select:none}
.actions{display:flex;gap:8px;flex-wrap:wrap}.meta{font-size:12px;color:var(--muted)}.split{display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap}
.login-wrap{min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px}.login-card{width:min(410px,100%);background:var(--panel);border:1px solid var(--rule);border-radius:20px;padding:30px}.login-card h1{font-family:Georgia,serif;font-size:26px;margin:0 0 4px}.login-card p{color:var(--muted);font-size:13px;margin:0 0 22px}
nav.settings-nav{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:18px}
.nav-group{display:flex;flex-direction:column;gap:4px;margin-top:2px}.nav-group-label{padding:7px 12px 2px;font-size:11px;letter-spacing:.14em;color:var(--muted);font-weight:600}.nav-group.active .nav-group-label{color:var(--accent)}.nav-sub{display:flex;flex-direction:column;gap:4px;padding-left:12px}
@media(max-width:900px){.nav-group{display:flex;flex-direction:row;align-items:center;gap:4px}.nav-group-label{padding:0 4px 0 8px}.nav-sub{flex-direction:row!important;padding-left:0}.shell{display:block}.sidebar{width:100%;height:auto;position:static;flex-direction:row;align-items:center;overflow:auto;padding:12px}.nav{flex-direction:row}.brand small,.sidebar-foot{display:none}.main{padding:18px 14px 40px}.cols-2,.cols-3,.cols-4{grid-template-columns:1fr}}
`;

const SCRIPT = `
function hubCopy(id,btn){
  const el=document.getElementById(id); if(!el)return;
  const text=(el.textContent||el.value||"").trim(); if(!text)return;
  const done=()=>{const b=btn||document.getElementById("copy-"+id); if(b){const old=b.textContent; b.textContent="已复制"; setTimeout(()=>{b.textContent=old;},1400);}};
  const fallback=()=>{const ta=document.createElement("textarea"); ta.value=text; ta.setAttribute("readonly",""); ta.style.position="fixed"; ta.style.left="-9999px"; ta.style.top="0"; document.body.appendChild(ta); ta.focus(); ta.select(); let ok=false; try{ok=document.execCommand("copy");}catch(e){} ta.remove(); if(ok)done();};
  if(navigator.clipboard && window.isSecureContext){navigator.clipboard.writeText(text).then(done).catch(fallback);} else {fallback();}
}
function hubToggleSecret(plainId,maskedId,btn){const p=document.getElementById(plainId),m=document.getElementById(maskedId);if(!p||!m)return;const show=p.style.display==="none";p.style.display=show?"inline":"none";m.style.display=show?"none":"inline";if(btn)btn.textContent=show?"隐藏":"显示";}
document.addEventListener("DOMContentLoaded",()=>{
  document.querySelectorAll("[data-sortable]").forEach((list)=>{
    let dragged=null;
    list.addEventListener("dragstart",(e)=>{const li=e.target.closest("li");if(!li)return;dragged=li;li.classList.add("dragging");e.dataTransfer.effectAllowed="move";try{e.dataTransfer.setData("text/plain",li.dataset.id||"")}catch{}});
    list.addEventListener("dragend",()=>{if(dragged)dragged.classList.remove("dragging");dragged=null;syncOrder(list)});
    list.addEventListener("dragover",(e)=>{e.preventDefault();if(!dragged)return;const target=e.target.closest("li");if(!target||target===dragged)return;const rect=target.getBoundingClientRect();const after=e.clientY>rect.top+rect.height/2;list.insertBefore(dragged,after?target.nextSibling:target)});
  });
  function syncOrder(_list){ /* 保持每个隐藏 input 的原始记录 id；提交顺序即当前 DOM 顺序 */ }
  document.querySelectorAll("form[data-auto-order]").forEach((form)=>{form.addEventListener("submit",()=>{syncOrder(form.querySelector("ul[data-sortable]")||form)})});
});
`;

export function layout(title: string, active: string, body: string, opts?: { admin?: string; flash?: string; flashError?: string }): string {
  const link = (id: string, href: string, label: string) => `<a class="${active === id ? "on" : ""}" href="${href}">${label}</a>`;
  const nav = [
    link("dashboard", "/admin", "概览"),
    `<div class="nav-group${active === "models" || active === "groups" ? " active" : ""}"><div class="nav-group-label">大模型</div><div class="nav-sub">${link("models", "/admin/models", "模型池")}${link("groups", "/admin/groups", "路由组")}</div></div>`,
    link("sources", "/admin/sources", "片源"),
    link("tmdb", "/admin/tmdb", "TMDB 源"),
    link("webhooks", "/admin/webhooks", "外部库webhooks"),
    link("logs", "/admin/logs", "调用日志"),
    link("settings", "/admin/settings", "设置"),
  ].join("");
  const flash = [opts?.flash ? `<div class="flash ok">${escapeHtml(opts.flash)}</div>` : "", opts?.flashError ? `<div class="flash err">${escapeHtml(opts.flashError)}</div>` : ""].join("");
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)} · Zora Hub</title><style>${CSS}</style></head><body>
  <div class="shell"><aside class="sidebar"><div class="brand">Zora Hub<small>AI &amp; Source Gateway</small></div><nav class="nav">${nav}</nav><div class="sidebar-foot">${opts?.admin ? "已登录 · " + escapeHtml(opts.admin) : ""}<br><form method="post" action="/logout" style="margin-top:8px"><button class="btn sm ghost" type="submit">退出</button></form></div></aside>
  <main class="main">${flash}<div class="top"><div><h1>${escapeHtml(title)}</h1></div></div>${body}</main></div><script>${SCRIPT}</script></body></html>`;
}

export function loginPage(error?: string): string {
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>登录 · Zora Hub</title><style>${CSS}</style></head><body><div class="login-wrap"><div class="login-card"><h1>Zora Hub</h1><p>模型聚合与片源网关 · 管理后台</p>${error ? `<div class="flash err">${escapeHtml(error)}</div>` : ""}<form method="post" action="/login"><div class="field"><label>用户名</label><input name="username" autocomplete="username" required></div><div class="field"><label>密码</label><input name="password" type="password" autocomplete="current-password" required></div><button class="btn primary" style="width:100%;justify-content:center" type="submit">登录</button></form></div></div></body></html>`;
}

export function csrfInput(csrf: string): string {
  return `<input type="hidden" name="_csrf" value="${escapeHtml(csrf)}">`;
}

export function consoleLoginFailedPage(): string {
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>登录链接已失效 · Zora Hub</title><style>${CSS}</style></head><body><div class="login-wrap"><div class="login-card"><h1>登录链接已失效</h1><p>这张自动登录票据无效、已使用或已过期。票据 60 秒内有效，且只能使用一次。</p><p class="note">请回到 Zora「设置 → 聚合网关」重新点击「打开聚合网关」。</p><a class="btn primary" style="width:100%;justify-content:center" href="/login">使用管理员密码登录</a></div></div></body></html>`;
}

export function copyRow(label: string, value: string, id: string): string {
  return `<div class="copy-row"><span class="meta" style="min-width:88px">${escapeHtml(label)}</span><span class="code" id="${escapeHtml(id)}">${escapeHtml(value)}</span><button type="button" class="btn sm" id="copy-${escapeHtml(id)}" onclick="hubCopy('${escapeHtml(id)}')">复制</button></div>`;
}

export function dashboardPage(data: { groups: Array<{ slug: string; name: string; enabled: boolean; model_count: number }>; models: number; sources: number; enabledSources: number; logs: Array<{ kind: string; ref: string; status: string; latency_ms: number; created_at: string }>; publicBase: string; accessKey: string }): string {
  const groupCards = data.groups.map((g) => `<div class="card"><div class="split"><div><strong>${escapeHtml(g.name)}</strong> <span class="pill accent">/${escapeHtml(g.slug)}</span></div><span class="pill ${g.enabled ? "ok" : "bad"}">${g.enabled ? "启用" : "停用"}</span></div><p class="note">${g.model_count} 个模型 · 故障转移链</p>${copyRow("Base URL", `${data.publicBase}/${g.slug}`, "dash-" + g.slug)}<div class="actions"><a class="btn sm ghost" href="/admin/groups/${encodeURIComponent(g.slug)}">管理组内顺序 →</a></div></div>`).join("");
  const logs = data.logs.length ? `<table><thead><tr><th>时间</th><th>类型</th><th>对象</th><th>状态</th><th>耗时</th></tr></thead><tbody>${data.logs.map((l) => `<tr><td class="meta">${escapeHtml(new Date(l.created_at).toLocaleString("zh-CN"))}</td><td>${escapeHtml(l.kind)}</td><td>${escapeHtml(l.ref)}</td><td><span class="pill ${l.status === "ok" ? "ok" : "bad"}">${escapeHtml(l.status)}</span></td><td class="meta">${l.latency_ms ?? 0} ms</td></tr>`).join("")}</tbody></table>` : `<p class="note">暂无调用记录。</p>`;
  return `<div class="grid cols-4" style="margin-bottom:18px"><div class="card"><div class="stat-label">模型</div><div class="stat">${data.models}</div></div><div class="card"><div class="stat-label">路由组</div><div class="stat">${data.groups.length}</div></div><div class="card"><div class="stat-label">启用片源</div><div class="stat">${data.enabledSources} / ${data.sources}</div></div><div class="card"><div class="stat-label">统一访问 Key</div><div class="stat" style="font-size:16px;margin-top:8px">在「设置」中查看</div></div></div>
  <div class="card" style="margin-bottom:18px"><div class="split"><div><h2 style="margin:0">Zora 对接地址</h2><p class="note">模型组地址填到 Zora「聚合网关」的 Hub 地址 + 组路径；统一 Key 同时用于模型和片源。</p></div><a class="btn sm" href="/admin/settings">查看 / 复制 Key</a></div><div class="grid cols-2" style="margin-top:12px"><div>${copyRow("模型组", `${data.publicBase}/v1`, "dash-model-url")}<p class="note">Model ID 固定填 <code>auto</code>。</p></div><div>${copyRow("片源连接器", `${data.publicBase}/connector`, "dash-source-url")}<p class="note">Zora 添加来源 → 连接服务。</p></div><div>${copyRow("TMDB 源", `${data.publicBase}/3`, "dash-tmdb-url")}<p class="note">在 Zora「聚合网关」开启 TMDB 优先后自动使用。</p></div></div></div>
  <h2 style="font-size:16px;margin:22px 0 10px">路由组</h2><div class="grid cols-2" style="margin-bottom:22px">${groupCards || '<p class="note">还没有路由组，去「路由组」创建。</p>'}</div>
  <div class="card"><h2>最近调用</h2>${logs}</div>`;
}

export function modelsPage(models: Array<{ id: number; name: string; base_url: string; model_id: string; enabled: boolean; last_status: string | null; last_error: string | null; last_latency_ms: number | null; cooldown_until: string | null; kind?: string | null }>, csrf: string): string {
  const rows = models.map((m) => `<tr><td><strong>${escapeHtml(m.name)}</strong> <span class="pill ${m.kind === "kado" ? "accent" : ""}">${escapeHtml(hubPresetLabel(m.kind))}</span><div class="meta">${escapeHtml(m.model_id)}</div></td><td class="meta" style="word-break:break-all">${escapeHtml(m.base_url)}</td><td><span class="pill ${m.last_status === "ok" ? "ok" : m.last_status === "failed" ? "bad" : ""}">${escapeHtml(m.last_status || "未测试")}</span>${m.last_latency_ms != null ? `<div class="meta">${m.last_latency_ms} ms</div>` : ""}${m.cooldown_until && Date.parse(m.cooldown_until) > Date.now() ? '<div class="meta">冷却中</div>' : ""}</td><td><span class="pill ${m.enabled ? "ok" : "bad"}">${m.enabled ? "启用" : "停用"}</span></td><td><div class="actions"><a class="btn sm ghost" href="/admin/models/${m.id}">编辑</a><form method="post" action="/admin/models/${m.id}/delete" onsubmit="return confirm('删除该模型？组内引用也会移除。')">${csrfInput(csrf)}<button class="btn sm danger" type="submit">删除</button></form></div></td></tr>`).join("");
  return `<div class="card" style="margin-bottom:18px"><div class="split"><div><h2 style="margin:0">模型池</h2><p class="note">统一维护 Zora 主模型支持的 OpenAI 兼容 / Anthropic 原生协议上游；所有组共用。API Key 加密保存，不回显。</p></div><a class="btn primary" href="/admin/models/new">添加模型</a></div></div>
  <div class="card">${rows ? `<table><thead><tr><th>模型</th><th>上游地址</th><th>状态</th><th>启用</th><th></th></tr></thead><tbody>${rows}</tbody></table>` : '<p class="note">还没有模型。点右上角添加第一个上游模型。</p>'}</div>`;
}

export function modelFormPage(model: { id?: number; name?: string; base_url?: string; model_id?: string; extra_headers?: string | null; enabled?: boolean; timeout_ms?: number; api_key_set?: boolean; kind?: string | null; protocol?: string | null; kado_identity?: string | null; kado_web_search?: boolean | null } | null, csrf: string): string {
  const isNew = !model?.id;
  const action = isNew ? "/admin/models" : `/admin/models/${model!.id}`;
  const knownIds = new Set(HUB_LLM_PRESETS.map((p) => p.id));
  const initialPresetId = model?.kind && knownIds.has(model.kind) ? model.kind : "custom";
  const initialProtocol = model?.protocol === "anthropic" ? "anthropic" : (getHubPreset(initialPresetId)?.protocol || "openai");
  const clientPresets = HUB_LLM_PRESETS.map((p) => ({
    id: p.id, label: p.label, badge: p.badge || "", group: p.group, baseURL: p.baseURL, defaultModel: p.defaultModel,
    recommendedModels: p.recommendedModels, keyUrl: p.keyUrl || "", keyOptional: !!p.keyOptional, noApiKey: !!p.noApiKey,
    protocol: p.protocol, note: p.note,
  }));
  const groupsHtml = HUB_PRESET_GROUPS.map((group) => {
    const items = HUB_LLM_PRESETS.filter((p) => p.group === group.id).map((p) => `<button type="button" class="provider-card" data-provider="${escapeHtml(p.id)}" onclick="hubPickPreset('${escapeHtml(p.id)}')" aria-pressed="false"><span class="provider-name">${escapeHtml(p.label)}</span>${p.badge ? `<span class="provider-badge">${escapeHtml(p.badge)}</span>` : ""}<span class="provider-note">${escapeHtml(p.note)}</span></button>`).join("");
    return `<div class="provider-group"><div class="provider-group-title">${escapeHtml(group.label)}</div><div class="provider-grid">${items}</div></div>`;
  }).join("");
  return `<style>
  .provider-groups{display:flex;flex-direction:column;gap:14px;margin:14px 0 18px}
  .provider-group-title{font-size:11px;letter-spacing:.12em;color:var(--muted);text-transform:uppercase;margin-bottom:7px}
  .provider-grid{display:grid;gap:8px;grid-template-columns:repeat(auto-fill,minmax(210px,1fr))}
  .provider-card{display:flex;flex-direction:column;align-items:flex-start;gap:5px;text-align:left;border:1px solid var(--rule);background:#0a1210;color:var(--ink);border-radius:11px;padding:10px 12px;cursor:pointer;font-family:inherit;min-height:86px}
  .provider-card:hover{border-color:var(--accent2);background:var(--panel2)}
  .provider-card.active{border-color:var(--accent);background:rgba(99,227,189,.10);box-shadow:0 0 0 1px rgba(99,227,189,.25) inset}
  .provider-name{font-size:13px;font-weight:650}.provider-badge{font-size:10px;color:var(--accent);border:1px solid rgba(99,227,189,.35);border-radius:5px;padding:0 5px;line-height:1.5}
  .provider-note{font-size:11px;line-height:1.5;color:var(--muted);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
  .provider-hint{border:1px solid var(--rule);background:var(--panel2);border-radius:11px;padding:10px 12px;color:var(--muted);font-size:12px;line-height:1.7}
  .provider-hint strong{color:var(--ink)}
  .model-section{border-top:1px solid var(--rule);margin-top:16px;padding-top:16px}.model-section h3{font-size:13px;margin:0 0 10px;}
  .inline-note{font-size:11px;color:var(--muted);font-weight:400}.model-chips{display:flex;flex-wrap:wrap;gap:6px;margin-top:7px}.model-chip{border:1px solid var(--rule);background:#0a1210;color:var(--accent);border-radius:7px;padding:4px 8px;font-size:11px;cursor:pointer;font-family:inherit}.model-chip:hover{border-color:var(--accent2)}
  input[readonly]{opacity:.75;cursor:not-allowed}
  </style>
  <div class="card" style="max-width:1080px"><div class="split"><div><h2 style="margin:0">选择模型类型</h2><p class="note">已同步 Zora 主模型配置的全部服务商类型；选一个厂商会自动填好地址、协议和默认模型，仍可手动修改。API Key 加密保存，不回显。</p></div><a class="btn ghost" href="/admin/models">← 返回模型池</a></div>
  <div class="provider-groups">${groupsHtml}</div>
  <div class="provider-hint" id="providerHint"></div>
  <form method="post" action="${action}" id="modelForm">${csrfInput(csrf)}
  <input type="hidden" name="kind" id="modelKind" value="${escapeHtml(initialPresetId)}">
  <div class="model-section"><h3>连接配置</h3>
  <div class="row"><div class="field"><label>显示名称</label><input name="name" value="${escapeHtml(model?.name || "")}" placeholder="例如 DeepSeek" required></div><div class="field"><label>上游模型 ID</label><input name="model_id" id="modelIdInput" list="modelSuggestions" value="${escapeHtml(model?.model_id || "")}" placeholder="例如 deepseek-flash" required></div></div>
  <datalist id="modelSuggestions"></datalist>
  <div class="field"><label>上游 Base URL</label><input name="base_url" id="baseUrlInput" type="url" value="${escapeHtml(model?.base_url || "")}" placeholder="https://api.deepseek.com/v1" required></div>
  <div class="field"><label>API Key <span class="inline-note" id="apiKeyHint">${model?.api_key_set ? "已保存，留空保持不变" : "按所选服务商填写；本地模型和免费池可留空"}</span> <a id="keyLink" href="#" target="_blank" rel="noreferrer" style="display:none">获取 API Key ↗</a></label><input name="api_key" type="password" autocomplete="new-password" placeholder="${model?.api_key_set ? "留空保持不变" : "sk-..."}"></div>
  <div class="row"><div class="field"><label>接口协议</label><select name="protocol" id="protocolSelect"><option value="openai" ${initialProtocol === "openai" ? "selected" : ""}>OpenAI 兼容 Chat Completions</option><option value="anthropic" ${initialProtocol === "anthropic" ? "selected" : ""}>Anthropic 原生 Messages</option></select></div><div class="field"><label>超时（毫秒）</label><input name="timeout_ms" type="number" min="3000" value="${model?.timeout_ms ?? 30000}"></div></div>
  <p class="note" id="protocolNote">协议会根据所选厂商自动选择；自定义接口也可以手动切换 OpenAI / Anthropic 协议。</p></div>
  <div class="model-section" id="kadoFields" style="${initialPresetId === "kado" ? "" : "display:none"}"><h3>Kado 接入选项</h3><div class="row"><div class="field"><label>Kado 身份 safety_identifier <span class="inline-note">留空自动生成并保持稳定</span></label><input name="kado_identity" value="${escapeHtml(model?.kado_identity || "")}" placeholder="留空自动生成，如 usr_xxxxxxxx"></div><label class="meta" style="display:flex;gap:8px;align-items:center;min-width:220px"><input type="checkbox" name="kado_web_search" ${model?.kado_web_search ? "checked" : ""} style="width:auto"> 启用 Kado 内置联网搜索（默认关闭，开启更慢更耗 token）</label></div></div>
  <details class="model-section"><summary style="cursor:pointer;font-size:13px;font-weight:600">高级选项</summary><div class="field" style="margin-top:12px"><label>额外请求头（JSON，可选）</label><input name="extra_headers" value="${escapeHtml(model?.extra_headers || "")}" placeholder='{"X-Custom":"value"}'></div></details>
  <label class="meta" style="display:flex;gap:8px;align-items:center;margin:16px 0"><input type="checkbox" name="enabled" ${model?.enabled === false ? "" : "checked"}> 启用这个模型</label>
  <div class="actions"><button class="btn primary" type="submit">${isNew ? "添加模型" : "保存模型"}</button><a class="btn ghost" href="/admin/models">取消</a></div></form></div>
  <script>
  const HUB_PRESETS = ${JSON.stringify(clientPresets)};
  const HUB_INITIAL = { preset: ${JSON.stringify(initialPresetId)}, protocol: ${JSON.stringify(initialProtocol)} };
  function hubPresetById(id) { return HUB_PRESETS.find(function(p) { return p.id === id; }) || HUB_PRESETS.find(function(p) { return p.id === "custom"; }); }
  function hubSyncPresetView(id) {
    const preset = hubPresetById(id);
    document.querySelectorAll(".provider-card").forEach(function(card) { const active = card.getAttribute("data-provider") === id; card.classList.toggle("active", active); card.setAttribute("aria-pressed", active ? "true" : "false"); });
    document.getElementById("providerHint").innerHTML = "<strong>" + preset.label + "</strong> · " + (preset.protocol === "anthropic" ? "Anthropic 原生 Messages" : "OpenAI 兼容 Chat Completions") + " — " + preset.note;
    document.getElementById("kadoFields").style.display = id === "kado" ? "" : "none";
    const link = document.getElementById("keyLink"); if (preset.keyUrl) { link.href = preset.keyUrl; link.style.display = "inline"; } else { link.style.display = "none"; }
    const list = document.getElementById("modelSuggestions"); list.innerHTML = "";
    preset.recommendedModels.forEach(function(model) { const option = document.createElement("option"); option.value = model; list.appendChild(option); });
    document.getElementById("apiKeyHint").textContent = preset.noApiKey ? "免 Key / 可留空" : preset.keyOptional ? "可留空（本地模型）" : "按所选服务商填写；已保存可留空";
    document.getElementById("baseUrlInput").readOnly = !!preset.noApiKey;
  }
  function hubPickPreset(id) {
    const preset = hubPresetById(id);
    document.getElementById("modelKind").value = preset.id;
    document.getElementById("baseUrlInput").value = preset.baseURL;
    document.getElementById("modelIdInput").value = preset.defaultModel;
    document.getElementById("protocolSelect").value = preset.protocol;
    hubSyncPresetView(preset.id);
  }
  document.getElementById("protocolSelect").addEventListener("change", function() {
    const preset = hubPresetById(document.getElementById("modelKind").value);
    document.getElementById("providerHint").innerHTML = "<strong>" + preset.label + "</strong> · 已手动选择 " + (this.value === "anthropic" ? "Anthropic 原生 Messages" : "OpenAI 兼容 Chat Completions") + " 协议";
  });
  hubSyncPresetView(HUB_INITIAL.preset);
  document.getElementById("protocolSelect").value = HUB_INITIAL.protocol;
  </script>`;
}

export function groupsPage(groups: Array<{ id: number; slug: string; name: string; description: string; enabled: boolean; model_count: number }>, csrf: string, publicBase: string): string {
  const cards = groups.map((g) => `<div class="card"><div class="split"><div><strong>${escapeHtml(g.name)}</strong> <span class="pill accent">/${escapeHtml(g.slug)}</span><div class="meta">${g.model_count} 个模型 · ${g.enabled ? "启用" : "停用"}</div></div><div class="actions"><a class="btn sm" href="/admin/groups/${encodeURIComponent(g.slug)}">排序 / 管理</a><form method="post" action="/admin/groups/${g.id}/delete" onsubmit="return confirm('删除这个路由组？')">${csrfInput(csrf)}<button class="btn sm danger" type="submit">删除</button></form></div></div>${copyRow("Base URL", `${publicBase}/${g.slug}`, "grp-" + g.slug)}</div>`).join("");
  return `<div class="card" style="margin-bottom:18px"><div class="split"><div><h2 style="margin:0">路由组</h2><p class="note">每个组暴露一个 OpenAI 兼容地址 /v1、/v2…；组内按顺序尝试，失败自动切换下一个模型。</p></div><form method="post" action="/admin/groups" class="form-inline">${csrfInput(csrf)}<input name="name" placeholder="新组名称，如：高质量组" required><button class="btn primary" type="submit">创建路由组</button></form></div></div>
  <div class="grid cols-2">${cards || '<p class="note">还没有路由组。</p>'}</div>`;
}

export function groupDetailPage(group: { id: number; slug: string; name: string; description: string; enabled: boolean }, chain: Array<{ model_id: number; name: string; model_id_upstream: string; base_url: string; enabled: boolean; sort_order: number; last_status: string | null }>, allModels: Array<{ id: number; name: string; model_id: string; enabled: boolean }>, csrf: string, publicBase: string): string {
  const items = chain.map((m) => `<li draggable="true" data-id="${m.model_id}"><input type="hidden" name="order" value="${m.model_id}"><span class="drag-handle" title="拖拽调整顺序">⠿</span><div style="flex:1;min-width:0"><strong>${escapeHtml(m.name)}</strong> <span class="meta">${escapeHtml(m.model_id_upstream)}</span><div class="meta" style="word-break:break-all">${escapeHtml(m.base_url)}</div></div><span class="pill ${m.last_status === "ok" ? "ok" : m.last_status === "failed" ? "bad" : ""}">${escapeHtml(m.last_status || "未测试")}</span><span class="meta">${m.enabled ? "启用" : "停用"}</span><button class="btn sm ghost danger" type="submit" formaction="/admin/groups/${group.id}/models/${m.model_id}/delete" formmethod="post" onclick="return confirm('移除这个模型？')">移除</button></li>`).join("");
  const options = allModels.map((m) => `<option value="${m.id}">${escapeHtml(m.name)} · ${escapeHtml(m.model_id)}</option>`).join("");
  return `<div class="card" style="margin-bottom:18px"><div class="split"><div><h2 style="margin:0">${escapeHtml(group.name)} <span class="pill accent">/${escapeHtml(group.slug)}</span></h2><p class="note">${escapeHtml(group.description)}</p></div><a class="btn ghost" href="/admin/groups">← 返回路由组</a></div>
  ${copyRow("Base URL", `${publicBase}/${group.slug}`, "group-url")}<p class="note">Zora 模型选择 -> 填 Model ID <code>auto</code>；地址填上面的 Base URL。</p></div>
  <div class="grid cols-2"><div class="card"><div class="split"><h2 style="margin:0">故障转移链</h2><span class="meta">从上到下依次尝试</span></div>
  <form method="post" action="/admin/groups/${group.id}/order" data-auto-order>${csrfInput(csrf)}<ul class="sortable" data-sortable style="margin-top:12px">${items || '<li style="cursor:default"><span class="meta">组内还没有模型，从右侧添加。</span></li>'}</ul>${items ? '<button class="btn primary sm" type="submit" style="margin-top:12px">保存顺序</button>' : ""}</form></div>
  <div class="card"><h2>组设置</h2><form method="post" action="/admin/groups/${group.id}">${csrfInput(csrf)}<div class="field"><label>名称</label><input name="name" value="${escapeHtml(group.name)}" required></div><div class="field"><label>说明</label><input name="description" value="${escapeHtml(group.description)}"></div><label class="meta" style="display:flex;gap:8px;align-items:center;margin-bottom:14px"><input type="checkbox" name="enabled" ${group.enabled ? "checked" : ""}> 启用这个组</label><button class="btn primary sm" type="submit">保存设置</button></form>
  <hr style="border:0;border-top:1px solid var(--rule);margin:18px 0"><h2>添加模型到组</h2><form method="post" action="/admin/groups/${group.id}/models" class="form-inline">${csrfInput(csrf)}<select name="model_id" required>${options || '<option value="">先到模型池添加模型</option>'}</select><button class="btn sm" type="submit">添加到链尾</button></form><p class="note">模型池里添加或修改模型后，在这里加入组；重复添加不会产生重复项。</p></div></div>`;
}

export function sourcesPage(sources: Array<{ id: number; slug: string; name: string; type: string; base_url: string; enabled: boolean; sort_order: number; last_status: string | null; last_error: string | null; last_latency_ms: number | null; max_results: number; credentials_enc?: string | null; last_checked_at: string | null }>, csrf: string, publicBase: string): string {
  const typeLabel: Record<string, string> = { pansou: "PanSou", prowlarr: "Prowlarr", kiteyuan: "纸鸢磁力", apibay: "TPB (Apibay)", haisou: "海搜", tg: "TG 频道", gy: "观影", mukaku: "不太灵", re0: "RE0", dian: "癫影" };
  const rows = sources.map((s) => `<li draggable="true" data-id="${s.id}"><input type="hidden" name="order" value="${s.id}"><span class="drag-handle">⠿</span><div style="flex:1;min-width:0"><strong>${escapeHtml(s.name)}</strong> <span class="pill">${escapeHtml(typeLabel[s.type] || s.type)}</span><div class="meta" style="word-break:break-all">${escapeHtml(s.base_url)}</div><div class="meta">${s.last_error ? escapeHtml(s.last_error) : s.last_checked_at ? "最近检测 " + escapeHtml(new Date(s.last_checked_at).toLocaleString("zh-CN")) : "未检测"}</div></div><span class="pill ${s.last_status === "ok" ? "ok" : s.last_status === "failed" ? "bad" : ""}">${escapeHtml(s.last_status || "未检测")}</span><span class="pill ${s.enabled ? "ok" : "bad"}">${s.enabled ? "启用" : "停用"}</span><div class="actions"><button class="btn sm" type="submit" formaction="/admin/sources/${s.id}/test" formmethod="post">检测</button><a class="btn sm ghost" href="/admin/sources/${s.id}">编辑</a><button class="btn sm danger" type="submit" formaction="/admin/sources/${s.id}/delete" formmethod="post" onclick="return confirm('删除这个片源？')">删除</button></div></li>`).join("");
  return `<div class="card" style="margin-bottom:18px"><div class="split"><div><h2 style="margin:0">片源</h2><p class="note">聚合 PanSou、Prowlarr、纸鸢磁力、TPB (Apibay)、海搜与 TG 频道；对外只暴露一个符合 Zora 协议的连接器。</p></div><span style="display:flex;gap:8px;flex-wrap:wrap"><a class="btn ghost" href="/admin/sources/guide">片源开发规范</a><a class="btn primary" href="/admin/sources/new">添加片源</a></span></div>${copyRow("连接器地址", `${publicBase}/connector`, "sources-url")}<p class="note">在 Zora「设置 → 片源 → 添加来源 → 连接服务」中填写这个地址，并使用统一访问 Key。</p><p class="note">说明：现有片源类型可能无法覆盖所有来源；可以自行修改代码，按照 Zora 片源开发规范开发自定义的片源类型。</p></div>
  <div class="card"><form method="post" action="/admin/sources/order" data-auto-order>${csrfInput(csrf)}${rows ? `<ul class="sortable" data-sortable>${rows}</ul><button class="btn sm" type="submit" style="margin-top:12px">保存顺序</button>` : '<p class="note">还没有片源。添加 PanSou、Prowlarr 或纸鸢磁力后，Zora 就可以通过 Hub 搜索。</p>'}</form></div>`;
}

export function sourceFormPage(source: { id?: number; name?: string; type?: string; base_url?: string; enabled?: boolean; pansou_mode?: string; has_pansou_account?: boolean; has_pansou_token?: boolean; has_api_key?: boolean; max_engines?: number; tg_channels?: string; tg_proxy?: string; proxy?: string; gy_username?: string; has_gy_password?: boolean; has_gy_cookie?: boolean; has_mukaku_token?: boolean; re0_client_id?: string; has_re0_secret?: boolean; has_re0_access?: boolean; has_re0_refresh?: boolean; auto_unlock?: boolean; dian_email?: string; has_dian_password?: boolean; has_dian_cookie?: boolean; framehdr_username?: string; has_framehdr_password?: boolean } | null, csrf: string, proxies: Array<{ name: string; url: string }> = []): string {
  const isNew = !source?.id;
  const action = isNew ? "/admin/sources" : `/admin/sources/${source!.id}`;
  const type = source?.type && ["pansou", "prowlarr", "kiteyuan", "apibay", "haisou", "tg", "gy", "mukaku", "re0", "dian", "framehdr", "seedog"].includes(source.type) ? source.type : "pansou";
  const proxyOptions = proxies.map((p) => `<option value="${escapeHtml(p.url)}" ${source?.tg_proxy === p.url ? "selected" : ""}>${escapeHtml(p.name)} — ${escapeHtml(p.url)}</option>`).join("");
  const directProxyOptions = proxies.map((p) => `<option value="${escapeHtml(p.url)}" ${source?.proxy === p.url ? "selected" : ""}>${escapeHtml(p.name)} — ${escapeHtml(p.url)}</option>`).join("");
  const mode = source?.pansou_mode || "none";
  const style = (value: boolean) => value ? "" : "display:none";
  return `<div class="card" style="max-width:820px"><form method="post" action="${action}">${csrfInput(csrf)}
  <div class="field"><label>片源类型</label><select name="type" id="sourceType" onchange="hubSyncSourceType()">
    <option value="pansou" ${type === "pansou" ? "selected" : ""}>PanSou</option>
    <option value="prowlarr" ${type === "prowlarr" ? "selected" : ""}>Prowlarr</option>
    <option value="kiteyuan" ${type === "kiteyuan" ? "selected" : ""}>纸鸢磁力</option>
    <option value="apibay" ${type === "apibay" ? "selected" : ""}>TPB (Apibay)</option>
    <option value="haisou" ${type === "haisou" ? "selected" : ""}>海搜</option>
    <option value="tg" ${type === "tg" ? "selected" : ""}>TG 频道</option>
    <option value="gy" ${type === "gy" ? "selected" : ""}>观影</option>
    <option value="mukaku" ${type === "mukaku" ? "selected" : ""}>不太灵</option>
    <option value="re0" ${type === "re0" ? "selected" : ""}>RE0</option>
    <option value="dian" ${type === "dian" ? "selected" : ""}>癫影</option>
    <option value="framehdr" ${type === "framehdr" ? "selected" : ""}>帧影</option>
    <option value="seedog" ${type === "seedog" ? "selected" : ""}>SeedHub (seedog)</option>
  </select><p class="note">不同片源类型只显示该服务实际需要的配置，和 Zora 媒体库的设置项保持一致。</p></div>
  <label class="meta" style="display:flex;gap:8px;align-items:center;margin-bottom:14px"><input type="checkbox" name="enabled" ${source?.enabled === false ? "" : "checked"}> 启用这个片源</label>

  <fieldset data-source-fields="pansou" style="border:0;padding:0;margin:0;${type === "pansou" ? "" : ";display:none"}">
    <div class="field"><label>PanSou 服务地址</label><input name="pansou_url" value="${type === "pansou" ? escapeHtml(source?.base_url || "") : ""}" placeholder="https://example.com" inputmode="url"></div>
    <div class="field"><label>登录方式</label><select name="pansou_mode" id="pansouMode" onchange="hubSyncPanSouMode()">
      <option value="none" ${mode === "none" ? "selected" : ""}>无需登录</option>
      <option value="account" ${mode === "account" ? "selected" : ""}>账号密码</option>
      <option value="token" ${mode === "token" ? "selected" : ""}>访问密钥</option>
    </select></div>
    <div data-pansou-auth="account" style="${style(mode === "account")}">
      <div class="row"><div class="field"><label>PanSou 账号</label><input name="username" maxlength="256" placeholder="${source?.has_pansou_account ? "已设置（留空保持不变）" : ""}" autocomplete="off"></div><div class="field"><label>PanSou 密码</label><input name="password" type="password" maxlength="1024" placeholder="${source?.has_pansou_account ? "已设置（留空保持不变）" : ""}" autocomplete="new-password"></div></div>
    </div>
    <div data-pansou-auth="token" style="${style(mode === "token")}">
      <div class="field"><label>PanSou 访问密钥</label><input name="bearer_token" type="password" maxlength="2048" placeholder="${source?.has_pansou_token ? "已设置（留空保持不变）" : ""}" autocomplete="off"></div>
    </div>
    <p class="note">填写 Hub 主机能访问的服务根地址。登录信息仅保存在这台主机。</p>
  </fieldset>

  <fieldset data-source-fields="prowlarr" style="border:0;padding:0;margin:0;${type === "prowlarr" ? "" : ";display:none"}">
    <div class="field"><label>Base URL（Prowlarr 实例地址）</label><input name="prowlarr_url" value="${type === "prowlarr" ? escapeHtml(source?.base_url || "") : ""}" placeholder="http://example.com"></div>
    <div class="field"><label>API Key（Prowlarr 设置 → General 里获取）</label><input name="api_key" type="password" placeholder="${source?.has_api_key ? "已设置（留空保持不变）" : "粘贴 Prowlarr API Key"}" autocomplete="new-password"></div>
    <p class="note">只使用能提取磁力哈希的 torrent 结果，适用于磁力支持的网盘。</p>
  </fieldset>

  <fieldset data-source-fields="kiteyuan" style="border:0;padding:0;margin:0;${type === "kiteyuan" ? "" : ";display:none"}">
    <div class="field"><label>服务地址</label><input name="kiteyuan_url" value="${type === "kiteyuan" ? escapeHtml(source?.base_url || "") : ""}" placeholder="http://example.com"></div>
    <div class="field"><label>每次搜索使用的引擎数（1-6）</label><input name="max_engines" type="number" min="1" max="6" value="${source?.max_engines ?? 4}"></div>
    <p class="note">纸鸢磁力使用独立 captcha 与引擎配置流程；引擎数越大越慢，默认 4。</p>
  </fieldset>

  <fieldset data-source-fields="apibay" style="border:0;padding:0;margin:0;${type === "apibay" ? "" : ";display:none"}">
    <div class="field"><label>服务地址</label><input name="apibay_url" value="${type === "apibay" ? escapeHtml(source?.base_url || "") : ""}" placeholder="http://example.com"></div>
    <p class="note">TPB (Apibay) 无需账号：直接查询 apibay.org 的 q.php 获取磁力结果。只支持英文 / 罗马音关键词；中文关键词会先用 TMDB（language=en-US，需 mediaContext.tmdbId）取英文片名再搜，取不到时返回 unsupported_context。上游有频率限制，请勿高频搜索。</p>
  </fieldset>

  <fieldset data-source-fields="haisou" style="border:0;padding:0;margin:0;${type === "haisou" ? "" : ";display:none"}">
    <div class="field"><label>API Key（idatariver → 控制台 → API Keys）</label><input name="api_key" type="password" placeholder="${source?.has_api_key ? "已设置（填入新 Key 可替换）" : "粘贴 idr_ 开头的 Key"}" autocomplete="new-password"></div>
    <p class="note">海搜走 idatariver 官方 API，只需要一个 API Key，不需要账号密码或 cookie。<a href="https://www.idatariver.com/zh-cn/console/apikeys" target="_blank" rel="noopener noreferrer"><strong>前往 idatariver 控制台 → API Keys 获取 Key ↗</strong></a>（注册免费，选中 haisou API 项目即可获取 <code>idr_</code> 开头的 Key）。保存前可点击列表里的「检测」，会实际搜索一次验证 Key 是否有效、额度是否足够。</p>
  </fieldset>
  <fieldset data-source-fields="tg" style="border:0;padding:0;margin:0;${type === "tg" ? "" : ";display:none"}">
    <div class="field"><label>TG 频道</label><textarea name="tg_channels" rows="6" style="width:100%" placeholder="@频道名（每行一个）">${type === "tg" ? escapeHtml(source?.tg_channels || "") : ""}</textarea>
      <p class="note">每行一个公开频道：@频道名、频道名或 https://t.me/频道名；也支持粘贴 p115strmhelper 导出的频道 JSON。最多查前 20 个频道；只收 115 分享和磁力。</p></div>
    <div class="field"><label>代理</label><select name="tg_proxy">
      <option value="">不使用代理（直连）</option>${proxyOptions}
    </select><p class="note">代理在「设置 → 片源代理」里维护（可配置多个）；这里下拉选择。不选则直连 t.me。国内网络一般需要一个能访问 Telegram 的代理。</p></div>
  </fieldset>
  <fieldset data-source-fields="gy" style="border:0;padding:0;margin:0;${type === "gy" ? "" : ";display:none"}">
    <div class="field"><label>观影站点地址</label><input name="gy_url" value="${type === "gy" ? escapeHtml(source?.base_url || "") : ""}" placeholder="http://example.com" inputmode="url"></div>
    <div class="field"><label>观影 Cookie（必填）</label><input name="gy_cookie" type="password" required placeholder="${source?.has_gy_cookie ? "已设置（留空保持不变）" : "浏览器登录后的 Cookie"}" autocomplete="off"></div>
    <p class="note">在浏览器登录观影站点后复制 Cookie 粘贴到这里。仅使用观影站点地址和 Cookie。</p>
  </fieldset>

  <fieldset data-source-fields="mukaku" style="border:0;padding:0;margin:0;${type === "mukaku" ? "" : ";display:none"}">
    <div class="field"><label>不太灵站点地址</label><input name="mukaku_url" value="${type === "mukaku" ? escapeHtml(source?.base_url || "") : ""}" placeholder="http://example.com" inputmode="url"></div>
    <div class="field"><label>access_token（VIP Token）</label><input name="mukaku_token" type="password" placeholder="${source?.has_mukaku_token ? "已设置（留空保持不变）" : "浏览器登录后得到的 access_token"}" autocomplete="off"></div>
    <div class="field"><label>代理</label><select name="mukaku_proxy"><option value="">不使用代理（直连）</option>${directProxyOptions}</select></div>
    <p class="note">直连不太灵 API（getVideoList / getVideoDetail）；资源仅 VIP 可见，token 从浏览器登录后获取。站点若出现 GoEdge WAF 滑块，需要浏览器通道。</p>
  </fieldset>

  <fieldset data-source-fields="re0" style="border:0;padding:0;margin:0;${type === "re0" ? "" : ";display:none"}">
    <div class="field"><label>RE0 站点地址</label><input name="re0_url" value="${type === "re0" ? escapeHtml(source?.base_url || "") : ""}" placeholder="http://example.com" inputmode="url"></div>
    <div class="row"><div class="field"><label>Client ID</label><input name="re0_client_id" value="${type === "re0" ? escapeHtml(source?.re0_client_id || "") : ""}" autocomplete="off"></div><div class="field"><label>应用 Secret</label><input name="re0_client_secret" type="password" placeholder="${source?.has_re0_secret ? "已设置（留空保持不变）" : "RE0 OpenAPI 应用 Secret"}" autocomplete="new-password"></div></div>
    <div class="field"><label>Access Token</label><input name="re0_access_token" type="password" placeholder="${source?.has_re0_access ? "已设置（留空保持不变）" : "OAuth 授权得到的 access_token"}" autocomplete="off"></div>
    <div class="field"><label>Refresh Token</label><input name="re0_refresh_token" type="password" placeholder="${source?.has_re0_refresh ? "已设置（留空保持不变）" : "OAuth 授权得到的 refresh_token"}" autocomplete="off"></div>
    <div class="field"><label>代理</label><select name="re0_proxy"><option value="">不使用代理（直连）</option>${directProxyOptions}</select></div>
    <label class="meta" style="display:flex;gap:8px;align-items:center;margin-bottom:12px"><input type="checkbox" name="auto_unlock" ${type === "re0" && source?.auto_unlock ? "checked" : ""}> 自动解锁（未解锁的 RE0 资源会消耗积分）</label>
    <p class="note">直连 RE0 OpenAPI：请求带 X-API-Key=应用 Secret 和 Bearer access_token，access_token 过期时用 refresh_token 自动刷新。RE0 需要代理时在「代理」下拉选择（在「设置 → 片源代理」维护多个）。需要 mediaContext.tmdbId。</p>
  </fieldset>
  <fieldset data-source-fields="dian" style="border:0;padding:0;margin:0;${type === "dian" ? "" : ";display:none"}">
    <div class="field"><label>癫影站点地址</label><input name="dian_url" value="${type === "dian" ? escapeHtml(source?.base_url || "") : ""}" placeholder="http://example.com" inputmode="url"></div>
    <div class="row"><div class="field"><label>癫影邮箱</label><input name="dian_email" value="${type === "dian" ? escapeHtml(source?.dian_email || "") : ""}" autocomplete="off"></div><div class="field"><label>癫影密码</label><input name="dian_password" type="password" placeholder="${source?.has_dian_password ? "已设置（留空保持不变）" : "癫影登录密码"}" autocomplete="new-password"></div></div>
    <div class="field"><label>癫影 Cookie（可选）</label><input name="dian_cookie" type="password" placeholder="${source?.has_dian_cookie ? "已设置（留空保持不变）" : "浏览器登录后复制 Cookie；站点要求 Turnstile 人机验证时用"}" autocomplete="off"></div>
    <div class="field"><label>代理</label><select name="dian_proxy"><option value="">不使用代理（直连）</option>${directProxyOptions}</select></div>
    <label class="meta" style="display:flex;gap:8px;align-items:center;margin-bottom:12px"><input type="checkbox" name="auto_unlock" ${type === "dian" && source?.auto_unlock ? "checked" : ""}> 自动解锁（未解锁的癫影资源会消耗积分）</label>
    <p class="note">直连癫影网页 API：浏览器证明 + ECDSA P-256 请求签名，再调 /resource-detail 和 /unlock。需要 mediaContext.tmdbId。若站点要求 Turnstile 人机验证，自动登录会失败；这时请用浏览器登录后，把 Cookie 粘贴到上面的 Cookie 字段。</p>
  </fieldset>
  <fieldset data-source-fields="framehdr" style="border:0;padding:0;margin:0;${type === "framehdr" ? "" : ";display:none"}">
    <div class="field"><label>帧影站点地址</label><input name="framehdr_url" value="${type === "framehdr" ? escapeHtml(source?.base_url || "") : ""}" placeholder="http://example.com" inputmode="url"></div>
    <div class="row"><div class="field"><label>帧影账号 / 邮箱</label><input name="framehdr_username" value="${type === "framehdr" ? escapeHtml(source?.framehdr_username || "") : ""}" autocomplete="off"></div><div class="field"><label>帧影密码</label><input name="framehdr_password" type="password" placeholder="${source?.has_framehdr_password ? "已设置（留空保持不变）" : "帧影登录密码"}" autocomplete="new-password"></div></div>
    <p class="note">使用账号密码登录帧影（framehdr.com），搜索影视并读取登录后的网盘分享链接与磁力。</p>
  </fieldset>
  <fieldset data-source-fields="seedog" style="border:0;padding:0;margin:0;${type === "seedog" ? "" : ";display:none"}">
    <div class="field"><label>SeedHub 站点地址</label><input name="seedog_url" value="${type === "seedog" ? escapeHtml(source?.base_url || "") : ""}" placeholder="http://example.com" inputmode="url"></div>
    <p class="note">seedog.cc（SeedHub）网页搜索：读取站内搜索结果、详情页磁力链接。若站点要求 Cloudflare 验证，需要先在浏览器通过验证。</p>
  </fieldset>
  <div class="actions" style="margin-top:16px"><button class="btn primary" type="submit">${isNew ? "添加片源" : "保存片源"}</button><a class="btn ghost" href="/admin/sources">取消</a></div>
  <script>
    function hubSyncPanSouMode(){var m=document.getElementById("pansouMode");if(!m)return;var v=m.value;document.querySelectorAll("[data-pansou-auth]").forEach(function(el){el.style.display=el.getAttribute("data-pansou-auth")===v?"block":"none";});}
    function hubSyncSourceType(){var s=document.getElementById("sourceType");if(!s)return;var t=s.value;document.querySelectorAll("[data-source-fields]").forEach(function(el){el.style.display=el.getAttribute("data-source-fields")===t?"block":"none";});}
    hubSyncSourceType(); hubSyncPanSouMode();
  </script>
  </form></div>`;
}

export function settingsPage(accessKey: string, publicBase: string, csrf: string, proxyText: string = ""): string {
  return `<div class="grid cols-2"><div class="card"><h2>统一访问 Key</h2><p class="note">Zora 的模型 API Key 与片源连接器 Bearer Key 都填这一个值。请勿公开。</p><div class="copy-row"><span class="code" id="accessKeyPlain" style="display:none">${escapeHtml(accessKey)}</span><span class="code" id="accessKeyMasked">${escapeHtml("•".repeat(Math.max(12, Math.min(48, accessKey.length))))}</span><button class="btn sm" type="button" onclick="hubToggleSecret('accessKeyPlain','accessKeyMasked',this)">显示</button><button class="btn sm" type="button" onclick="hubCopy('accessKeyPlain',this)">复制</button></div>
  <form method="post" action="/admin/settings/rotate" onsubmit="return confirm('重新生成后，Zora 里已填的 Key 会失效，需要同步更新。确定继续？')">${csrfInput(csrf)}<button class="btn danger sm" type="submit">重新生成 Key</button></form></div>
  <div class="card"><h2>对外地址</h2><p class="note">Zora 中填写 Hub Base URL 与组路径；片源连接器地址固定为 /connector。</p>${copyRow("模型组 v1", `${publicBase}/v1`, "set-v1")}${copyRow("模型组 v2", `${publicBase}/v2`, "set-v2")}${copyRow("片源连接器", `${publicBase}/connector`, "set-conn")}${copyRow("TMDB API", `${publicBase}/3`, "set-tmdb")}${copyRow("TMDB 图片", `${publicBase}/img/t/p`, "set-tmdb-img")}<p class="note">模型 Base URL 填好后，Zora 的 Model ID 固定填 <code>auto</code>。TMDB API 和模型/片源共用统一访问 Key；TMDB 图片地址匿名访问。</p></div>
  <div class="card"><h2>片源代理</h2><p class="note">TG 频道等需要代理的片源使用。每行一个：<code>名称|代理地址</code>，例如 <code>家宽|http://192.168.1.20:7890</code>。可以填多个，保存后在 TG 频道的「代理」下拉里选择；留空保存即清空。支持 HTTP(S) 代理。</p>
  <form method="post" action="/admin/settings/proxies">${csrfInput(csrf)}<div class="field"><textarea name="proxies" rows="4" style="width:100%" placeholder="家宽|http://192.168.1.20:7890">${escapeHtml(proxyText)}</textarea></div><button class="btn primary sm" type="submit">保存代理</button></form></div>
  <div class="card"><h2>配置说明</h2><p class="note" style="line-height:1.9">模型：在「模型池」添加上游（OpenAI 兼容），在「路由组」拖拽排序。请求失败（超时 / 连接失败 / 401 / 429 / 5xx / 返回错误）会自动切换下一个模型。<br>片源：在「片源」添加 PanSou / Prowlarr / 纸鸢磁力 / TPB (Apibay) / 海搜 / TG 频道，点击检测。Zora 只看到一个聚合连接器，Hub 会按协议汇总结果并保留部分失败标记。<br>统一 Key：同时用于 /v1、/v2… 模型接口与 /connector 片源接口。</p></div></div>`;
}


export function tmdbSourcesPage(sources: Array<{ id: number; name: string; base_url: string; credential_type: string; enabled: boolean; timeout_ms: number; last_status: string | null; last_error: string | null; last_latency_ms: number | null; last_checked_at: string | null; has_secret: boolean }>, csrf: string, publicBase: string): string {
  const typeLabel: Record<string, string> = { none: "无认证", api_key: "API Key", bearer: "Bearer Token" };
  const rows = sources.map((s) => `<li draggable="true" data-id="${s.id}"><input type="hidden" name="order" value="${s.id}"><span class="drag-handle">⠿</span><div style="flex:1;min-width:0"><strong>${escapeHtml(s.name)}</strong> <span class="pill">${escapeHtml(typeLabel[s.credential_type] || s.credential_type)}</span><div class="meta" style="word-break:break-all">${escapeHtml(s.base_url)}</div><div class="meta">${s.last_error ? escapeHtml(s.last_error) : s.last_checked_at ? "最近检测 " + escapeHtml(new Date(s.last_checked_at).toLocaleString("zh-CN")) : "未检测"} · 超时 ${s.timeout_ms} ms</div></div><span class="pill ${s.last_status === "ok" ? "ok" : s.last_status === "failed" ? "bad" : ""}">${escapeHtml(s.last_status || "未检测")}</span><span class="pill ${s.enabled ? "ok" : "bad"}">${s.enabled ? "启用" : "停用"}</span><div class="actions"><button class="btn sm" type="submit" formaction="/admin/tmdb/${s.id}/test" formmethod="post">检测</button><a class="btn sm ghost" href="/admin/tmdb/${s.id}">编辑</a><button class="btn sm danger" type="submit" formaction="/admin/tmdb/${s.id}/delete" formmethod="post" onclick="return confirm('删除这个 TMDB 源？')">删除</button></div></li>`).join("");
  return `<div class="card" style="margin-bottom:18px"><div class="split"><div><h2 style="margin:0">TMDB 源</h2><p class="note">按顺序尝试多个 TMDB API 源，请求失败自动切换下一个。Zora 可在「聚合网关」中优先使用这里配置的源。</p></div><a class="btn primary" href="/admin/tmdb/new">添加 TMDB 源</a></div>${copyRow("TMDB API 地址", `${publicBase}/3`, "tmdb-api-url")}${copyRow("TMDB 图片地址", `${publicBase}/img/t/p`, "tmdb-img-url")}<p class="note">TMDB API 请求使用统一访问 Key；图片地址匿名访问、不需要 Key，默认直接回源官方 TMDB 图片 CDN。Zora 开启「TMDB 优先走 Hub」后，仅 TMDB API 走 Hub，海报图片统一使用官方地址。其他系统也可以直接使用 Hub：Base URL 填上面的 API 地址；v3 方式把统一访问 Key 作为 <code>api_key</code> 查询参数，v4 方式作为 <code>Authorization: Bearer</code> Token。</p><p style="margin:10px 0 0;color:#e53935;font-weight:800">如果 TMDB API 地址和 TMDB 图片地址不通，则可试试 <span style="word-break:break-all">${escapeHtml(publicBase)}</span>。</p></div>
  <div class="card"><form method="post" action="/admin/tmdb/order" data-auto-order>${csrfInput(csrf)}${rows ? `<ul class="sortable" data-sortable>${rows}</ul><button class="btn sm" type="submit" style="margin-top:12px">保存顺序</button>` : '<p class="note">还没有 TMDB 源。添加一个 TMDB API 源后，Zora 就可以优先使用 Hub 的 TMDB 代理。</p>'}</form></div>`;
}

export function tmdbSourceFormPage(source: { id?: number; name?: string; base_url?: string; image_base_url?: string | null; credential_type?: string; enabled?: boolean; timeout_ms?: number; has_secret?: boolean } | null, csrf: string): string {
  const isNew = !source?.id;
  const action = isNew ? "/admin/tmdb" : `/admin/tmdb/${source!.id}`;
  const type = source?.credential_type || "none";
  return `<div class="card" style="max-width:820px"><form method="post" action="${action}">${csrfInput(csrf)}
  <div class="row"><div class="field"><label>名称</label><input name="name" value="${escapeHtml(source?.name || "")}" placeholder="例如 TMDB 官方 API" required></div><div class="field"><label>Base URL</label><input name="base_url" value="${/zoramedia\.top/i.test(source?.base_url || "") ? "" : escapeHtml(source?.base_url || "")}" placeholder="留空保持 Zora 官方 TMDB" required></div></div>
  <div class="field"><label>图片 Base URL（可选）</label><input name="image_base_url" value="${escapeHtml(source?.image_base_url || "")}" placeholder="留空默认使用官方 https://image.tmdb.org/t/p"><p class="note">图片默认统一使用 TMDB 官方 CDN https://image.tmdb.org/t/p，不随 API Base URL 变化；如需自定义图片代理，可在此填写完整图片根地址。</p></div>
  <div class="row"><div class="field"><label>认证方式</label><select name="credential_type"><option value="none" ${type === "none" ? "selected" : ""}>无认证（公开代理）</option><option value="api_key" ${type === "api_key" ? "selected" : ""}>API Key（v3，作为 api_key 查询参数）</option><option value="bearer" ${type === "bearer" ? "selected" : ""}>Read Access Token（v4，作为 Bearer）</option></select></div><div class="field"><label>密钥 / Token ${source?.has_secret ? "（已保存，留空保持不变）" : ""}</label><input name="secret" type="password" autocomplete="new-password" placeholder="${source?.has_secret ? "留空保持不变" : "填写对应认证方式的密钥"}"></div></div>
  <div class="row"><div class="field"><label>超时（毫秒）</label><input name="timeout_ms" type="number" min="1500" max="60000" value="${source?.timeout_ms ?? 5000}"></div><label class="meta" style="display:flex;gap:8px;align-items:center;min-width:180px"><input type="checkbox" name="enabled" ${source?.enabled === false ? "" : "checked"}> 启用这个 TMDB 源</label></div>
  <p class="note" style="margin-bottom:16px">Hub 会按列表顺序尝试：网络错误、超时、401/403/429、5xx 或非 JSON 响应会切换下一个源；TMDB 正常的 400/404 会直接返回。</p>
  <div class="actions"><button class="btn primary" type="submit">${isNew ? "添加 TMDB 源" : "保存 TMDB 源"}</button><a class="btn ghost" href="/admin/tmdb">取消</a></div></form></div>`;
}

export function logsPage(logs: Array<{ id: number; kind: string; ref: string; status: string; latency_ms: number; detail: string; created_at: string }>, csrf: string = "", retention: { enabled: boolean; days: number } = { enabled: true, days: 7 }): string {
  const rows = logs.map((l) => `<tr><td class="meta">${escapeHtml(new Date(l.created_at).toLocaleString("zh-CN"))}</td><td>${escapeHtml(l.kind)}</td><td>${escapeHtml(l.ref)}</td><td><span class="pill ${l.status === "ok" ? "ok" : "bad"}">${escapeHtml(l.status)}</span></td><td class="meta">${l.latency_ms ?? 0} ms</td><td class="meta" style="word-break:break-all;max-width:420px">${escapeHtml(l.detail)}</td></tr>`).join("");
  const today = new Date().toISOString().slice(0, 10);
  return `<div class="card" style="margin-bottom:18px">
    <div class="split"><div><h2 style="margin:0">调用日志</h2><p class="note">按时间范围删除日志；自动清理默认开启，每天删除 7 天前的记录。</p></div><button class="btn danger" type="button" onclick="document.getElementById('delete-logs-dialog').showModal()">删除日志</button></div>
    <dialog id="delete-logs-dialog" style="background:var(--panel);color:var(--ink);border:1px solid var(--rule);border-radius:16px;padding:22px;max-width:440px;width:90vw">
      <form method="post" action="/admin/logs/delete" onsubmit="return confirm('确认删除该日期区间内的调用日志？此操作不可恢复。')">${csrfInput(csrf)}
        <h3 style="margin:0 0 6px">按日期区间删除日志</h3><p class="note" style="margin:0 0 14px">开始和结束日期都包含在内。</p>
        <div class="row"><div class="field"><label>开始日期</label><input name="from" type="date" required></div><div class="field"><label>结束日期</label><input name="to" type="date" required></div></div>
        <div class="actions" style="margin-top:14px"><button class="btn danger" type="submit">确认删除</button><button class="btn" type="button" onclick="document.getElementById('delete-logs-dialog').close()">取消</button></div>
      </form>
    </dialog>
    <form method="post" action="/admin/logs/retention" style="display:flex;flex-wrap:wrap;align-items:end;gap:12px;margin-top:16px">
      ${csrfInput(csrf)}<label class="meta" style="display:flex;gap:8px;align-items:center"><input type="checkbox" name="enabled" ${retention.enabled ? "checked" : ""}> 开启自动清理</label>
      <label class="meta">删除早于 <input name="days" type="number" min="1" max="365" value="${retention.days}" style="width:76px"> 天的日志</label>
      <button class="btn sm" type="submit">保存自动清理配置</button><span class="note" style="margin:0">当前配置：${retention.enabled ? "每天删除 " + retention.days + " 天前的日志" : "已关闭"}</span>
    </form>
  </div>
  <div class="card">${rows ? `<table><thead><tr><th>时间</th><th>类型</th><th>对象</th><th>状态</th><th>耗时</th><th>详情</th></tr></thead><tbody>${rows}</tbody></table>` : '<p class="note">暂无日志。</p>'}</div>`;
}

export function webhookBusPage(targets: Array<{ id: number; name: string; type: string; base_url: string; enabled: boolean; has_secret: boolean }>, csrf: string, publicBase: string): string {
  const profiles: Record<string, { name: string; urlLabel: string; urlPlaceholder: string; secretRequired: boolean; secretLabel: string; secretPlaceholder: string; note: string }> = {
    emby: { name: "Emby", urlLabel: "Emby 服务地址", urlPlaceholder: "http://192.168.1.10:8096", secretRequired: true, secretLabel: "Emby API 密钥", secretPlaceholder: "Emby 后台 → 高级 → API 密钥", note: "保存后，落盘时 Hub 调用 POST /Library/Refresh，并通过 X-Emby-Token 请求头提交 API 密钥。" },
    jellyfin: { name: "Jellyfin", urlLabel: "Jellyfin 服务地址", urlPlaceholder: "http://192.168.1.10:8096", secretRequired: true, secretLabel: "Jellyfin API 密钥", secretPlaceholder: "Jellyfin 控制台 → 联网 → API 密钥", note: "保存后，落盘时 Hub 调用 POST /Library/Refresh，并通过 X-Emby-Token 请求头提交 API 密钥。" },
    plex: { name: "Plex", urlLabel: "Plex 服务地址", urlPlaceholder: "http://192.168.1.10:32400", secretRequired: true, secretLabel: "Plex Token", secretPlaceholder: "粘贴 X-Plex-Token", note: "保存后，落盘时 Hub 先 GET /library/sections 获取分库，再逐个调用 /library/sections/{key}/refresh；鉴权使用 X-Plex-Token。" },
    custom: { name: "自定义入库 Webhook", urlLabel: "Webhook 接收地址", urlPlaceholder: "", secretRequired: false, secretLabel: "", secretPlaceholder: "", note: "保存后，Hub 会向该地址 POST 原始 library.landed JSON（Content-Type: application/json），适合飞牛 fnOS 或脚本桥接，不需要密钥。" },
  };
  const fnosSample = JSON.stringify({ event: "library.landed", test: false, triggeredAt: "2026-12-24T09:30:00.000Z", items: [{ titleName: "流浪地球", seasonLabel: null, mediaType: "movie", tmdbId: 12345, year: 2019, newlyObtained: ["1"], landingDir: "/电影/科幻/流浪地球 (2019)", driveLabels: ["网盘 1"] }] }, null, 2);
  const fnosExample = '<details style="margin:8px 0 12px"><summary style="cursor:pointer;font-weight:600">查看飞牛 fnOS 接入示例</summary><p class="note">飞牛 fnOS 可在「系统设置 → 系统通知 → Webhook 机器人」中配置接收；若使用通知机器人，可在脚本里把收到的 items 转成 fnOS 的 title/body。Hub 实际发送的请求为 POST，Content-Type: application/json，请求体示例：</p><pre style="overflow:auto;white-space:pre-wrap;background:var(--bg);border:1px solid var(--line);border-radius:8px;padding:12px;font-size:12px">' + escapeHtml(fnosSample) + '</pre><p class="note">自定义 Webhook 无需填写 API 密钥或 Token；如果接收端需要鉴权，可以把 token 放在 URL 查询参数里。</p></details>';
  const types = ["emby", "jellyfin", "plex", "custom"];
  const buildForm = (target: { id: number; name: string; type: string; base_url: string; enabled: boolean; has_secret: boolean } | null, type: string): string => {
    const p = profiles[type] || profiles.emby;
    const action = target ? "/admin/webhooks/" + target.id : "/admin/webhooks";
    let html = '<form method="post" action="' + action + '" data-webhook-type="' + type + '">' + csrfInput(csrf) + '<input type="hidden" name="type" value="' + type + '">';
    if (target) html += '<div class="split"><div><strong>' + escapeHtml(target.name) + '</strong> <span class="pill">' + escapeHtml(p.name) + '</span><div class="meta" style="word-break:break-all">' + escapeHtml(target.base_url) + '</div></div><span class="pill ' + (target.enabled ? "ok" : "bad") + '">' + (target.enabled ? "启用" : "停用") + '</span></div>';
    html += '<div class="field"><label>名称</label><input name="name" value="' + (target ? escapeHtml(target.name) : "") + '" placeholder="例如 客厅 ' + escapeHtml(p.name) + '" required></div>';
    html += '<div class="field"><label>' + escapeHtml(p.urlLabel) + '</label><input name="base_url" value="' + (target ? escapeHtml(target.base_url) : "") + '" placeholder="' + escapeHtml(p.urlPlaceholder) + '" required></div>';
    if (p.secretRequired) html += '<div class="field"><label>' + escapeHtml(p.secretLabel) + '</label><input name="secret" type="password" autocomplete="new-password" placeholder="' + escapeHtml(target && target.has_secret ? "已保存，留空保持不变" : p.secretPlaceholder) + '"></div>';
    html += '<p class="note">' + escapeHtml(p.note) + '</p>';
    if (type === "custom") html += fnosExample;
    html += '<label class="meta" style="display:flex;gap:8px;align-items:center;margin-bottom:14px"><input type="checkbox" name="enabled" ' + (target ? (target.enabled ? "checked" : "") : "checked") + '> 启用</label>';
    html += '<div class="actions"><button class="btn primary" type="submit">' + (target ? "保存" : "添加 " + escapeHtml(p.name)) + '</button>';
    if (target) html += '<button class="btn danger" type="submit" formaction="/admin/webhooks/' + target.id + '/delete" onclick="return confirm(\'删除这个 Webhook 目标？\')">删除</button>';
    return html + '</div></form>';
  };
  const grouped = types.map((type) => {
    const p = profiles[type]!;
    const own = targets.filter((t) => t.type === type);
    return '<section class="card" style="margin-bottom:16px"><div class="split"><div><h2 style="margin:0">' + escapeHtml(p.name) + ' <span class="pill">' + own.length + ' 个目标</span></h2><p class="note">' + escapeHtml(p.note) + '</p></div><button type="button" class="btn sm" data-webhook-add aria-label="添加 ' + escapeHtml(p.name) + '" title="添加 ' + escapeHtml(p.name) + '" style="font-size:18px;line-height:1;padding:4px 10px">＋</button></div>' +
      (own.length ? own.map((t) => '<details class="card" style="margin-bottom:10px"><summary style="cursor:pointer;display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap"><span><strong>' + escapeHtml(t.name) + '</strong> <span class="pill">' + escapeHtml(t.enabled ? "启用" : "停用") + '</span><span class="meta" style="margin-left:8px;word-break:break-all">' + escapeHtml(t.base_url) + '</span></span><span class="meta">点击展开编辑</span></summary><div style="margin-top:12px">' + buildForm(t, type) + '</div></details>').join("") : '<p class="note">这个类型还没有目标。</p>') +
      '<div data-webhook-add-form hidden style="margin-top:12px">' + buildForm(null, type) + '</div></section>';
  }).join("");
  const addScript = '<script>document.addEventListener("click", function (event) { var button = event.target.closest("[data-webhook-add]"); if (!button) return; event.preventDefault(); event.stopPropagation(); var section = button.closest("section"); var form = section && section.querySelector("[data-webhook-add-form]"); if (!form) return; form.hidden = !form.hidden; if (!form.hidden) form.scrollIntoView({ block: "nearest" }); });</script>';
  return '<div class="card" style="margin-bottom:18px"><h2 style="margin:0">外部库webhooks</h2><p class="note">Zora 落盘后调用一次总线，Hub 按目标类型分发：Emby / Jellyfin 触发全库刷新，Plex 逐分库刷新，自定义 Webhook 原样 POST library.landed JSON。同一种类型可以添加多个目标，每个目标都会分别触发，不限制每类只能一个。</p>' +
    copyRow("总线地址", publicBase + "/webhook/library-landed", "hub-webhook-url") +
    '<p class="note">请求头：<code>Authorization: Bearer 统一访问 Key</code>；请求体为 Zora 的 library.landed JSON。</p>' +
    '<p class="note">说明：现有类型以及自定义 Webhook 不一定适配其他媒体库；如需要，可以自行修改代码，为自定义 Webhook 类型开发适配。</p>' +
    '<p class="note">每个类型下已配置的目标默认折叠，点击目标标题展开编辑；点击类型右上角 + 按钮添加新目标。</p></div>' +
    grouped + addScript;

}
