
export const sourceDevGuideHtml = `
<div class="card" style="margin-bottom:18px">
  <div class="split"><div><h2 style="margin:0">片源开发规范</h2><p class="note">在 Hub 里新增片源类型，或实现 Zora Connector v1 连接器服务之前，请先按这份约定设计接口。</p></div><a class="btn ghost" href="/admin/sources">返回片源列表</a></div>
</div>
<div class="card" style="margin-bottom:18px">
  <h2>1. 设计边界</h2>
  <ul class="note" style="line-height:1.9">
    <li>片源层只负责<strong>搜索候选资源</strong>；转存、下载、校验、入库由 Zora 执行，不要把网盘操作写进片源适配器。</li>
    <li>结果必须是标准化的分享链接或磁力，不要把上游原始 JSON 或密钥带给 Zora。</li>
    <li>固定通道：<code>115 / quark / uc / guangya / 123 / tianyi / magnet</code>。新增其他通道需要同时修改 Hub 与 Zora 两端的协议白名单。</li>
    <li>必须使用当前片源行配置的 <code>timeout_ms</code> 和 <code>max_results</code>；超时要中止，超出上限时要标记 <code>truncated</code>。</li>
    <li>请求上游时不要跟随带凭据的 HTTP 重定向，避免把密钥/Token 转到其他主机。</li>
  </ul>
</div>
<div class="card" style="margin-bottom:18px">
  <h2>2. 方式 A：在 Hub 增加内置片源类型</h2>
  <p class="note">目前 Hub 的片源类型有：PanSou、Prowlarr、纸鸢磁力、TPB (Apibay)、Sukebei、U3C3、海搜、TG 频道、观影、不太灵、RE0、癫影（后四者是 Hub 直接对接的站点适配，不经过 115-Station）。新增一个自定义来源，按下面几个扩展点改代码即可。</p>
  <ol class="note" style="line-height:1.9">
    <li>在 <code>src/sources.ts</code> 的 <code>SourceType</code> 增加类型名，并补上 <code>TYPE_CAPS</code> 的通道能力。若需要新通道，同时更新 Hub 的 <code>CHANNELS</code> 与 Zora 的 <code>CONNECTOR_CHANNELS</code>。</li>
    <li>在 <code>src/server.ts</code> 的 <code>HUB_SOURCE_TYPES / HUB_SOURCE_LABELS</code> 注册类型；在来源新建/编辑处理中收集该类型的地址和密钥，并加密保存到 <code>hub_sources.credentials_enc</code>。</li>
    <li>在 <code>src/templates.ts</code> 的 <code>sourceFormPage</code> 补该类型的专属字段和提示；不同类型只显示自身需要的配置。</li>
    <li>在 <code>sourceSearch(row, req)</code> 中增加该类型分支：从 <code>credentialsOf(row)</code> 取凭据，读 <code>row.max_results</code>，返回标准 <code>MediaReply</code>。</li>
    <li>在 <code>probeSource(row)</code> 中增加检测逻辑，成功时写 <code>capabilities</code>、<code>last_status</code>、<code>last_latency_ms</code>，失败时写 <code>last_error</code>。</li>
    <li>返回前用现有的 <code>validHit</code> / <code>applyUpstream</code> 路径过滤和限流；<code>aggregateSearch</code> 会自动把所有启用的片源并行聚合。</li>
  </ol>
</div>
<div class="card" style="margin-bottom:18px">
  <h2>3. 方式 B：Zora Connector v1 协议服务</h2>
  <p class="note">如果希望服务可被 Zora 或 Hub 的外部连接器直接调用，按下面的 HTTP 协议实现即可。基础地址填到服务根路径，客户端会自行拼接后面的路径。</p>
  <h3>GET /manifest.json</h3>
  <pre style="overflow:auto;background:var(--bg);border:1px solid var(--line);border-radius:8px;padding:12px;font-size:12px">{
  "protocol": "zora-connector",
  "protocolVersion": 1,
  "id": "my_source",
  "name": "我的片源",
  "version": "1.0.0",
  "capabilities": {
    "media": ["quark", "115", "magnet"],
    "subtitles": "none",
    "mediaQuery": { "episode": true }
  }
}</pre>
  <p class="note">name 最长 64；version 必须是 semver；media 只能声明支持的通道；只有确实支持剧集集数参数时才声明 mediaQuery.episode；字幕能力为 none 或 text-v1。</p>
  <h3>POST /search</h3>
  <pre style="overflow:auto;background:var(--bg);border:1px solid var(--line);border-radius:8px;padding:12px;font-size:12px">{
  "keyword": "示例影片",
  "mediaContext": { "tmdbId": 12345, "imdbId": "tt1234567", "mediaType": "movie", "year": 2025, "season": 1 },
  "channels": ["quark", "115", "magnet"],
  "episode": 3
}</pre>
  <p class="note">keyword 必填且去除空白后 1～256 字符；mediaContext 是已验证的影片上下文；channels 可选，只按需要的通道返回；episode 仅对剧集且带 season 时发送。不要依赖未声明的额外字段。</p>
  <p class="note">响应状态可以为 ok、degraded 或 fault。fault 时 results 必须为空数组，并给 reason，例如 timeout、auth、rate_limited、upstream、protocol、unsupported_context、no_source、truncated。合法结果最多 500 条。</p>
  <h3>结果项</h3>
  <pre style="overflow:auto;background:var(--bg);border:1px solid var(--line);border-radius:8px;padding:12px;font-size:12px">{
  "status": "ok",
  "results": [
    { "kind": "share", "brand": "quark", "title": "示例影片 4K", "url": "https://pan.quark.cn/s/...", "password": "abcd", "sizeBytes": 10737418240, "postedAt": "2026-01-01" },
    { "kind": "magnet", "title": "示例剧集 S01E03", "infoHash": "0123456789abcdef0123456789abcdef01234567", "seeders": 42 }
  ]
}</pre>
  <ul class="note" style="line-height:1.9">
    <li><strong>分享</strong>：kind 为 share，brand 只能是 115、quark、uc、guangya、123 或 tianyi；url 必填，password、sizeBytes、postedAt 可选。</li>
    <li><strong>磁力</strong>：kind 为 magnet，infoHash 必填；seeders 可选；不需要传 magnet 链接。</li>
    <li>公共可选字段：title、sizeBytes（非负整数，字节）、postedAt、upstream（仅字母数字开头，可含 . _ -，最长 64 字符）。</li>
  </ul>
  <p class="note">鉴权：Zora 的 Hub-first 连接器请求使用 Hub 统一 Key（Bearer）；如果是独立服务，可按自身约定校验 Authorization 请求头，不要把密钥写入返回结果。</p>
</div>
<div class="card" style="margin-bottom:18px">
  <h2>4. 稳定性与安全要求</h2>
  <ul class="note" style="line-height:1.9">
    <li>单个片源失败时返回 fault 或 degraded，不要抛异常拖垮整次聚合。</li>
    <li>所有超时、限流、凭据错误映射到对应的 reason；不要编造成功空结果。</li>
    <li>不要在日志中输出完整密钥、Cookie 或带 token 的完整 URL；不要在结果里返回凭据。</li>
    <li>按同一链接或 infohash 在适配器内先去重，控制返回量；聚合层会再做标准化、归并来源和去重。</li>
    <li>片源结果不保证可以转存成功；把“搜索命中”和“实际可获取”分开，不夸大能力。</li>
  </ul>
</div>
<div class="card">
  <h2>5. 提交前验收清单</h2>
  <ul class="note" style="line-height:1.9">
    <li>GET /manifest.json 可在鉴权后正常返回，协议版本为 1，capabilities 与实际通道一致。</li>
    <li>关键词、剧集集数、channels 过滤、空结果、超时、401/403、429、上游坏 JSON 都能稳定处理。</li>
    <li>分享与磁力结果字段满足协议；无敏感信息；结果上限和 truncated 正确。</li>
    <li>在 Hub 片源页面点击检测成功，Zora 通过 Hub 搜索能看到结果；停用该片源后结果消失。</li>
    <li>确认没有引入 OCR/反爬绕过、越权访问或把用户网盘密钥暴露给上游的行为。</li>
  </ul>
</div>
`;
