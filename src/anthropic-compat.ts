import { randomUUID } from "node:crypto";

type Rec = Record<string, any>;

function rec(value: unknown): Rec | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Rec : null;
}

export function buildMessagesUrl(baseUrl: string): string {
  const base = baseUrl.trim().replace(/\/+$/, "");
  return /\/messages$/i.test(base) ? base : base + "/messages";
}

function textFromContent(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return content == null ? "" : JSON.stringify(content);
  return content.map((part: any) => {
    if (typeof part === "string") return part;
    if (part?.type === "text" || part?.type === "input_text" || part?.type === "output_text") return String(part.text ?? "");
    return "";
  }).filter(Boolean).join("\n");
}

function contentBlocks(content: unknown): Rec[] {
  if (typeof content === "string") return content ? [{ type: "text", text: content }] : [];
  if (!Array.isArray(content)) return content == null ? [] : [{ type: "text", text: JSON.stringify(content) }];
  const blocks: Rec[] = [];
  for (const part of content as any[]) {
    if (typeof part === "string" && part) blocks.push({ type: "text", text: part });
    else if (part && (part.type === "text" || part.type === "input_text" || part.type === "output_text") && typeof part.text === "string") {
      if (part.text) blocks.push({ type: "text", text: part.text });
    }
  }
  return blocks;
}

/** Convert an OpenAI Chat Completions request body into an Anthropic Messages request. */
export function toAnthropicRequest(body: Rec): Rec {
  const out: Rec = {
    model: body.model,
    max_tokens: Math.max(1, Number(body.max_tokens ?? body.max_completion_tokens) || 8192),
  };
  if (body.stream === true) out.stream = true;
  if (typeof body.temperature === "number") out.temperature = body.temperature;
  if (typeof body.top_p === "number") out.top_p = body.top_p;
  if (typeof body.top_k === "number") out.top_k = body.top_k;
  if (body.stop !== undefined) out.stop_sequences = Array.isArray(body.stop) ? body.stop : [String(body.stop)];

  const systemParts: string[] = [];
  const messages: Array<{ role: "user" | "assistant"; content: Rec[] }> = [];
  const push = (role: "user" | "assistant", blocks: Rec[]) => {
    if (blocks.length === 0) return;
    const last = messages[messages.length - 1];
    if (last && last.role === role) last.content.push(...blocks);
    else messages.push({ role, content: blocks });
  };

  for (const rawMessage of Array.isArray(body.messages) ? body.messages : []) {
    const message = rec(rawMessage);
    if (!message) continue;
    const role = String(message.role || "user");
    if (role === "system" || role === "developer") {
      const text = textFromContent(message.content);
      if (text) systemParts.push(text);
      continue;
    }
    if (role === "assistant") {
      const blocks: Rec[] = contentBlocks(message.content);
      if (Array.isArray(message.tool_calls)) {
        for (const [index, rawToolCall] of (message.tool_calls as any[]).entries()) {
          const toolCall = rec(rawToolCall);
          const fn = rec(toolCall?.function);
          if (!toolCall || !fn || typeof fn.name !== "string") continue;
          let input: Rec = {};
          try {
            const parsed = JSON.parse(typeof fn.arguments === "string" ? fn.arguments : "{}");
            if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) input = parsed;
          } catch { /* keep empty object for malformed tool args */ }
          blocks.push({ type: "tool_use", id: String(toolCall.id || "call_" + index), name: fn.name, input });
        }
      }
      push("assistant", blocks);
      continue;
    }
    if (role === "tool") {
      const text = textFromContent(message.content);
      push("user", [{ type: "tool_result", tool_use_id: String(message.tool_call_id || ""), content: text }]);
      continue;
    }
    push("user", contentBlocks(message.content));
  }
  if (systemParts.length > 0) out.system = systemParts.join("\n\n");
  out.messages = messages;

  if (Array.isArray(body.tools)) {
    const tools = body.tools.map((rawTool: any) => {
      const tool = rec(rawTool);
      const fn = rec(tool?.function);
      if (!fn || typeof fn.name !== "string") return null;
      return {
        name: fn.name,
        ...(typeof fn.description === "string" ? { description: fn.description } : {}),
        input_schema: rec(fn.parameters) ?? { type: "object", properties: {} },
      };
    }).filter(Boolean);
    if (tools.length > 0) out.tools = tools;
  }
  const choice = body.tool_choice;
  if (typeof choice === "string") {
    if (choice === "auto") out.tool_choice = { type: "auto" };
    else if (choice === "required") out.tool_choice = { type: "any" };
    else if (choice === "none") out.tool_choice = { type: "none" };
  } else {
    const choiceObj = rec(choice);
    const name = rec(choiceObj?.function)?.name;
    if (name) out.tool_choice = { type: "tool", name: String(name) };
  }
  return out;
}

function finishReasonFor(stopReason: unknown): string {
  switch (stopReason) {
    case "max_tokens": return "length";
    case "tool_use": return "tool_calls";
    case "refusal": return "content_filter";
    case "stop_sequence":
    case "end_turn":
    default: return "stop";
  }
}

export function anthropicToOpenAI(raw: unknown, fallbackModel: string): Rec {
  const json = rec(raw);
  if (!json) throw new Error("Anthropic response is not an object");
  if (json.type === "error" || json.error) {
    const err = rec(json.error);
    throw new Error("Anthropic error: " + String(err?.message ?? JSON.stringify(json.error)).slice(0, 300));
  }
  const blocks = Array.isArray(json.content) ? json.content as Rec[] : [];
  const text = blocks.filter((block) => block?.type === "text").map((block) => String(block.text ?? "")).join("");
  const toolUses = blocks.filter((block) => block?.type === "tool_use");
  const message: Rec = { role: "assistant", content: text.length > 0 ? text : (toolUses.length > 0 ? null : "") };
  if (toolUses.length > 0) {
    message.tool_calls = toolUses.map((block) => ({
      id: String(block.id || "call_" + randomUUID().slice(0, 8)),
      type: "function",
      function: { name: String(block.name || ""), arguments: JSON.stringify(block.input ?? {}) },
    }));
  }
  const usage = rec(json.usage) ?? {};
  const promptTokens = Number(usage.input_tokens) || 0;
  const completionTokens = Number(usage.output_tokens) || 0;
  return {
    id: String(json.id || "chatcmpl-" + randomUUID()),
    object: "chat.completion",
    created: Math.floor(Date.now() / 1000),
    model: fallbackModel,
    choices: [{ index: 0, message, finish_reason: finishReasonFor(json.stop_reason) }],
    usage: { prompt_tokens: promptTokens, completion_tokens: completionTokens, total_tokens: promptTokens + completionTokens },
  };
}

/** Convert Anthropic Messages SSE into OpenAI chat.completion.chunk SSE. */
export function anthropicSseToOpenAI(body: ReadableStream<Uint8Array>, fallbackModel: string): ReadableStream<Uint8Array> {
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  const reader = body.getReader();
  let id = "chatcmpl-" + randomUUID();
  let modelName = fallbackModel;
  const created = Math.floor(Date.now() / 1000);
  const blockToTool = new Map<number, number>();
  let nextToolIndex = 0;
  let promptTokens = 0;
  let completionTokens = 0;
  let finishReason = "stop";
  let finalSent = false;
  let started = false;

  const chunk = (delta: Rec, finish: string | null = null, usage?: Rec): Rec => ({
    id, object: "chat.completion.chunk", created, model: modelName,
    choices: [{ index: 0, delta, finish_reason: finish }],
    ...(usage ? { usage } : {}),
  });

  async function* generate(): AsyncGenerator<Uint8Array> {
    let buffer = "";
    try {
      while (true) {
        const next = await reader.read();
        if (next.done) break;
        buffer += decoder.decode(next.value, { stream: true });
        let index: number;
        while ((index = buffer.indexOf("\n\n")) >= 0) {
          const frame = buffer.slice(0, index);
          buffer = buffer.slice(index + 2);
          const data = frame.split(/\r?\n/).filter((line) => line.startsWith("data:")).map((line) => line.slice(5).trim()).join("");
          if (!data) continue;
          let event: Rec;
          try { event = JSON.parse(data); } catch { continue; }
          const type = String(event.type || "");
          if (type === "error") throw new Error("Anthropic stream error: " + String(rec(event.error)?.message ?? data).slice(0, 300));
          if (type === "message_start") {
            const message = rec(event.message) ?? {};
            if (typeof message.id === "string") id = message.id;
            if (typeof message.model === "string") modelName = message.model;
            promptTokens = Number(rec(message.usage)?.input_tokens) || promptTokens;
            started = true;
            yield encoder.encode("data: " + JSON.stringify(chunk({ role: "assistant", content: "" })) + "\n\n");
          } else if (type === "content_block_start") {
            const blockIndex = Number(event.index);
            const block = rec(event.content_block) ?? {};
            if (block.type === "tool_use") {
              const toolIndex = nextToolIndex++;
              blockToTool.set(blockIndex, toolIndex);
              yield encoder.encode("data: " + JSON.stringify(chunk({ tool_calls: [{ index: toolIndex, id: String(block.id || "call_" + randomUUID().slice(0, 8)), type: "function", function: { name: String(block.name || ""), arguments: "" } }] })) + "\n\n");
            } else if (block.type === "text" && typeof block.text === "string" && block.text) {
              yield encoder.encode("data: " + JSON.stringify(chunk({ content: block.text })) + "\n\n");
            }
          } else if (type === "content_block_delta") {
            const delta = rec(event.delta) ?? {};
            if (delta.type === "text_delta" && typeof delta.text === "string") {
              yield encoder.encode("data: " + JSON.stringify(chunk({ content: delta.text })) + "\n\n");
            } else if (delta.type === "input_json_delta") {
              const toolIndex = blockToTool.get(Number(event.index));
              if (toolIndex !== undefined) {
                yield encoder.encode("data: " + JSON.stringify(chunk({ tool_calls: [{ index: toolIndex, function: { arguments: String(delta.partial_json ?? "") } }] })) + "\n\n");
              }
            }
          } else if (type === "message_delta") {
            const stopReason = rec(event.delta)?.stop_reason;
            if (stopReason) finishReason = finishReasonFor(stopReason);
            completionTokens = Number(rec(event.usage)?.output_tokens) || completionTokens;
          } else if (type === "message_stop") {
            if (!finalSent) {
              finalSent = true;
              const usage = { prompt_tokens: promptTokens, completion_tokens: completionTokens, total_tokens: promptTokens + completionTokens };
              yield encoder.encode("data: " + JSON.stringify(chunk({}, finishReason, usage)) + "\n\n");
            }
          }
        }
      }
      if (!finalSent && started) {
        finalSent = true;
        const usage = { prompt_tokens: promptTokens, completion_tokens: completionTokens, total_tokens: promptTokens + completionTokens };
        yield encoder.encode("data: " + JSON.stringify(chunk({}, finishReason, usage)) + "\n\n");
      }
      yield encoder.encode("data: [DONE]\n\n");
    } finally {
      try { await reader.cancel(); } catch { /* ignore */ }
    }
  }

  const iterator = generate();
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const next = await iterator.next();
        if (next.done) controller.close();
        else controller.enqueue(next.value);
      } catch (error) {
        controller.error(error);
      }
    },
    async cancel() {
      try { await iterator.return(undefined); } catch { /* ignore */ }
    },
  });
}
