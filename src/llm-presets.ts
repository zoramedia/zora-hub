export type HubModelProtocol = "openai" | "anthropic";
export type HubPresetGroup = "domestic" | "global" | "local" | "special";

export interface HubLlmPreset {
  id: string;
  label: string;
  badge?: string;
  group: HubPresetGroup;
  baseURL: string;
  defaultModel: string;
  recommendedModels: string[];
  keyUrl?: string;
  keyOptional?: boolean;
  noApiKey?: boolean;
  protocol: HubModelProtocol;
  note: string;
}

/** Mirrors Zora's main-model provider presets, plus Hub's special Kado integration. */
export const HUB_LLM_PRESETS: HubLlmPreset[] = [
  {
    "id": "deepseek",
    "label": "DeepSeek",
    "badge": "推荐",
    "group": "domestic",
    "baseURL": "https://api.deepseek.com/v1",
    "defaultModel": "deepseek-flash",
    "recommendedModels": [
      "deepseek-flash",
      "deepseek-v4-pro"
    ],
    "keyUrl": "https://platform.deepseek.com/api_keys",
    "protocol": "openai",
    "note": "国内直连、极高性价比；推荐 deepseek-flash（1M 上下文 + 强工具调用 + 低延迟）。"
  },
  {
    "id": "volcengine",
    "label": "火山引擎方舟",
    "group": "domestic",
    "baseURL": "https://ark.cn-beijing.volces.com/api/v3",
    "defaultModel": "doubao-seed-2-1-lite-260915",
    "recommendedModels": [
      "doubao-seed-2-1-lite-260915",
      "doubao-seed-2-1-pro-260915",
      "deepseek-v4-1-flash-261017",
      "kimi-k3-1-pro-261024"
    ],
    "keyUrl": "https://console.volcengine.com/ark/region:ark+cn-beijing/apiKey",
    "protocol": "openai",
    "note": "字节火山引擎方舟国内直连，支持豆包 Seed 2.1 与托管 DeepSeek / Kimi（也可填自定义接入点 ep-…）。"
  },
  {
    "id": "qwen",
    "label": "通义千问",
    "group": "domestic",
    "baseURL": "https://dashscope.aliyuncs.com/compatible-mode/v1",
    "defaultModel": "qwen3.8-flash",
    "recommendedModels": [
      "qwen3.8-flash",
      "qwen4-max",
      "qwen3.8-omni-flash"
    ],
    "keyUrl": "https://bailian.console.aliyun.com/",
    "protocol": "openai",
    "note": "阿里云百炼 OpenAI 兼容模式，国内直连低延迟，推荐 Qwen3.8 Flash 或 Qwen4 Max。"
  },
  {
    "id": "moonshot",
    "label": "Kimi",
    "group": "domestic",
    "baseURL": "https://api.moonshot.cn/v1",
    "defaultModel": "kimi-k3.1-pro",
    "recommendedModels": [
      "kimi-k3.1-pro",
      "kimi-k3"
    ],
    "keyUrl": "https://platform.moonshot.cn/console/api-keys",
    "protocol": "openai",
    "note": "月之暗面国内直连，中文影视语义与多轮工具调用表现稳定。"
  },
  {
    "id": "zhipuai",
    "label": "智谱 GLM",
    "group": "domestic",
    "baseURL": "https://open.bigmodel.cn/api/paas/v4",
    "defaultModel": "glm-5.3-flash",
    "recommendedModels": [
      "glm-5.3-flash",
      "glm-5.3"
    ],
    "keyUrl": "https://open.bigmodel.cn/usercenter/apikeys",
    "protocol": "openai",
    "note": "智谱开放平台国内直连，推荐 GLM-5.3 系列（1M 上下文 + 强工具调用）。"
  },
  {
    "id": "xiaomi",
    "label": "小米 MiMo",
    "group": "domestic",
    "baseURL": "https://api.xiaomimimo.com/v1",
    "defaultModel": "mimo-v2.6-pro",
    "recommendedModels": [
      "mimo-v2.6-pro",
      "mimo-v2.6-flash"
    ],
    "keyUrl": "https://platform.xiaomimimo.com/",
    "protocol": "openai",
    "note": "小米 MiMo 官方接口，自动兼容 Authorization 与 api-key 双认证头。"
  },
  {
    "id": "siliconflow",
    "label": "硅基流动",
    "group": "domestic",
    "baseURL": "https://api.siliconflow.cn/v1",
    "defaultModel": "deepseek-ai/DeepSeek-V4.1-Flash",
    "recommendedModels": [
      "deepseek-ai/DeepSeek-V4.1-Flash",
      "zai-org/GLM-5.3-Flash",
      "Qwen/Qwen3.8-27B"
    ],
    "keyUrl": "https://cloud.siliconflow.cn/account/ak",
    "protocol": "openai",
    "note": "国内托管新一代开源旗舰模型聚合接口，支持一键拉取实时模型列表。"
  },
  {
    "id": "minimax",
    "label": "MiniMax",
    "group": "domestic",
    "baseURL": "https://api.minimax.cn/anthropic/v1",
    "defaultModel": "MiniMax-M3.1-Flash",
    "recommendedModels": [
      "MiniMax-M3.1-Flash",
      "MiniMax-M3"
    ],
    "keyUrl": "https://platform.minimaxi.com/user-center/basic-information/interface-key",
    "protocol": "anthropic",
    "note": "MiniMax 国内直连，自动走原生 Anthropic 协议栈，工具调用稳定快速。"
  },
  {
    "id": "openrouter",
    "label": "OpenRouter",
    "group": "global",
    "baseURL": "https://openrouter.ai/api/v1",
    "defaultModel": "anthropic/claude-sonnet-5-5",
    "recommendedModels": [
      "anthropic/claude-sonnet-5-5",
      "openai/gpt-6.2-sol",
      "google/gemini-4-neon",
      "deepseek/deepseek-flash"
    ],
    "keyUrl": "https://openrouter.ai/keys",
    "protocol": "openai",
    "note": "一个 Key 自由切换 Claude 5.5 / GPT-6.2 / Gemini 4 / DeepSeek 等全球旗舰模型。"
  },
  {
    "id": "openai",
    "label": "OpenAI",
    "group": "global",
    "baseURL": "https://api.openai.com/v1",
    "defaultModel": "gpt-6.2-sol",
    "recommendedModels": [
      "gpt-6.2-sol",
      "gpt-6.1-terra",
      "gpt-5.6"
    ],
    "keyUrl": "https://platform.openai.com/api-keys",
    "protocol": "openai",
    "note": "OpenAI 官方接口，适合已有海外代理或直连环境的用户。"
  },
  {
    "id": "anthropic",
    "label": "Anthropic Claude",
    "group": "global",
    "baseURL": "https://api.anthropic.com/v1",
    "defaultModel": "claude-sonnet-5-5",
    "recommendedModels": [
      "claude-sonnet-5-5",
      "claude-haiku-5-5",
      "claude-opus-5-5"
    ],
    "keyUrl": "https://console.anthropic.com/settings/keys",
    "protocol": "anthropic",
    "note": "Anthropic 官方原生 Messages 协议直连，零兼容层限制，完整支持 Claude 5.5 全系。"
  },
  {
    "id": "gemini",
    "label": "Google Gemini",
    "group": "global",
    "baseURL": "https://generativelanguage.googleapis.com/v1beta/openai",
    "defaultModel": "gemini-3.8-flash",
    "recommendedModels": [
      "gemini-3.8-flash",
      "gemini-4-neon",
      "gemini-4-hydrogen"
    ],
    "keyUrl": "https://aistudio.google.com/apikey",
    "protocol": "openai",
    "note": "Google AI Studio OpenAI 兼容接口，1M 长上下文与多模态影视理解出色。"
  },
  {
    "id": "ollama",
    "label": "本地 Ollama",
    "group": "local",
    "baseURL": "http://127.0.0.1:11434/v1",
    "defaultModel": "qwen3.8:27b",
    "recommendedModels": [
      "qwen3.8:27b",
      "deepseek-v4:32b"
    ],
    "keyOptional": true,
    "protocol": "openai",
    "note": "本机或局域网自托管模型，API Key 可留空；点「拉取服务商模型」即可自动读取本机已下载模型。"
  },
  {
    "id": "kilo-free",
    "label": "Kilo 免费池",
    "badge": "免 Key",
    "group": "local",
    "baseURL": "https://api.kilo.ai/api/gateway",
    "defaultModel": "kilo-auto/free",
    "recommendedModels": [
      "kilo-auto/free",
      "nvidia/nemotron-3-ultra-550b-a55b:free",
      "nvidia/nemotron-3.5-lightning:free"
    ],
    "keyOptional": true,
    "noApiKey": true,
    "protocol": "openai",
    "note": "内置 Kilo 公共免费模型池，免注册免填 API Key（共享限流约 200 次/小时，默认 kilo-auto/free 自动调度可用免费模型）。"
  },
  {
    "id": "custom",
    "label": "自定义",
    "group": "special",
    "baseURL": "",
    "defaultModel": "",
    "recommendedModels": [],
    "protocol": "openai",
    "note": "任意 OpenAI / Anthropic 兼容接口，支持填写自定义地址、拉取模型列表与实测工具能力。"
  },
  {
    "id": "kado",
    "label": "Kado",
    "badge": "特殊",
    "group": "special",
    "baseURL": "https://api.kado.so/v1",
    "defaultModel": "kado",
    "recommendedModels": [
      "kado",
      "kado-overflow"
    ],
    "protocol": "openai",
    "note": "Kado 特殊接入：自动注入稳定 safety_identifier，默认关闭内置 web_search；模型可用 kado / kado-overflow。"
  }
];

export const HUB_PRESET_GROUPS: Array<{ id: HubPresetGroup; label: string }> = [
  { id: "domestic", label: "国内主流" },
  { id: "global", label: "国际与聚合" },
  { id: "local", label: "本地 / 免费" },
  { id: "special", label: "特殊与自定义" },
];

export function getHubPreset(id: string | null | undefined): HubLlmPreset | undefined {
  return HUB_LLM_PRESETS.find((preset) => preset.id === id);
}

export function hubPresetLabel(id: string | null | undefined): string {
  if (id === "openai") return "OpenAI";
  return getHubPreset(id)?.label ?? (id || "OpenAI 兼容");
}
