/**
 * Minimal OpenAI-compatible chat client with streaming tool-call support.
 * No SDK or remote code is loaded; only the configured endpoint is contacted.
 */

import { chatEndpoint } from "./config.js";

export class ApiError extends Error {
  constructor(message, { status = 0, detail = "" } = {}) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.detail = detail;
  }
}

function extractContent(content) {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => (typeof part === "string" ? part : part?.text || ""))
      .join("");
  }
  return "";
}

function errorMessageFromBody(body) {
  if (!body) return "";
  try {
    const parsed = JSON.parse(body);
    return (
      parsed?.error?.message ||
      parsed?.message ||
      parsed?.error?.code ||
      String(parsed?.error || "")
    );
  } catch {
    return body.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 500);
  }
}

function friendlyHttpError(status, body) {
  const detail = errorMessageFromBody(body);

  if (status === 401 || status === 403) {
    return new ApiError(
      "模型服务拒绝了请求：API Key 无效或没有权限。请在设置中检查 Key 和 Base URL。",
      { status, detail }
    );
  }
  if (status === 404) {
    return new ApiError(
      "找不到模型接口（404）。请检查 Base URL 是否正确，以及模型名称是否存在。",
      { status, detail }
    );
  }
  if (status === 402) {
    return new ApiError("模型账户余额不足（402）。请检查账户余额。", {
      status,
      detail
    });
  }
  if (status === 429) {
    return new ApiError("请求过于频繁或额度已用尽（429），请稍后再试。", {
      status,
      detail
    });
  }
  if (status === 400 && /tool|function/i.test(detail)) {
    return new ApiError(
      "当前模型或接口不支持工具调用（function calling）。请换用支持工具调用的模型。",
      { status, detail }
    );
  }
  if (status >= 500) {
    return new ApiError("模型服务暂时不可用，请稍后再试。", { status, detail });
  }

  return new ApiError(
    `模型请求失败（HTTP ${status}）${detail ? `：${detail}` : ""}`,
    { status, detail }
  );
}

function createToolCallBuffer() {
  return {
    id: "",
    type: "function",
    function: { name: "", arguments: "" }
  };
}

function applyToolCallDelta(buffer, delta) {
  if (!delta || typeof delta !== "object") return buffer;

  if (delta.id) buffer.id = delta.id;
  if (delta.type) buffer.type = delta.type;
  if (delta.function?.name) buffer.function.name += delta.function.name;
  if (delta.function?.arguments) {
    buffer.function.arguments += delta.function.arguments;
  }
  return buffer;
}

export async function streamChatCompletion({
  settings,
  messages,
  tools,
  redirect = "follow",
  signal,
  onDelta,
  onReasoning
}) {
  const endpoint = chatEndpoint(settings.baseUrl);
  if (!endpoint) throw new ApiError("请先在设置中填写 API Base URL。");
  if (!settings.model) throw new ApiError("请先在设置中填写模型名称。");

  const headers = {
    "Content-Type": "application/json",
    Accept: "text/event-stream"
  };
  if (settings.apiKey) headers.Authorization = `Bearer ${settings.apiKey}`;

  const body = {
    model: settings.model,
    messages,
    stream: true
  };
  if (tools?.length) {
    body.tools = tools;
    body.tool_choice = "auto";
  }
  if (Number.isFinite(Number(settings.temperature))) {
    body.temperature = Number(settings.temperature);
  }

  let response;
  try {
    response = await fetch(endpoint, {
      method: "POST",
      redirect,
      headers,
      body: JSON.stringify(body),
      signal
    });
  } catch (error) {
    if (error?.name === "AbortError") throw error;
    throw new ApiError(
      "无法连接到模型服务。请检查 Base URL、网络连接，或确认该服务允许浏览器扩展访问。",
      { detail: String(error?.message || error) }
    );
  }

  if (!response.ok) {
    const text = await response.text().catch(() => "");
    throw friendlyHttpError(response.status, text);
  }

  const contentType = response.headers.get("content-type") || "";

  // Some OpenAI-compatible gateways ignore stream=true and return a normal
  // JSON completion. Treat those responses the same way as streamed ones.
  if (!contentType.includes("text/event-stream")) {
    let json;
    try {
      json = await response.json();
    } catch {
      throw new ApiError("模型返回了无法解析的响应。", { status: response.status });
    }
    return parseFullCompletion(json);
  }

  if (!response.body) throw new ApiError("模型响应没有可读取的数据流。");

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let content = "";
  let reasoning = "";
  const toolCalls = [];
  let usage = null;
  let finished = false;

  const handleEvent = (payload) => {
    if (!payload || payload === "[DONE]") {
      finished = true;
      return;
    }

    let json;
    try {
      json = JSON.parse(payload);
    } catch {
      return;
    }

    if (json.error) {
      throw new ApiError(
        errorMessageFromBody(JSON.stringify({ error: json.error })) ||
          "模型在生成过程中返回错误。"
      );
    }

    if (json.usage) usage = json.usage;

    const choice = json.choices?.[0];
    if (!choice) return;

    const delta = choice.delta || {};
    const text = extractContent(delta.content);
    if (text) {
      content += text;
      onDelta?.(content, text);
    }

    const reasoningText = extractContent(
      delta.reasoning_content || delta.reasoning
    );
    if (reasoningText) {
      reasoning += reasoningText;
      onReasoning?.(reasoning, reasoningText);
    }

    if (Array.isArray(delta.tool_calls)) {
      for (const toolDelta of delta.tool_calls) {
        const index = Number.isInteger(toolDelta.index)
          ? toolDelta.index
          : toolCalls.length;
        if (!toolCalls[index]) toolCalls[index] = createToolCallBuffer();
        applyToolCallDelta(toolCalls[index], toolDelta);
      }
    }

    if (choice.finish_reason) finished = true;
  };

  try {
    while (!finished) {
      const { value, done } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() || "";

      for (const rawLine of lines) {
        const line = rawLine.replace(/\r$/, "");
        if (!line.startsWith("data:")) continue;
        handleEvent(line.slice(5).trim());
        if (finished) break;
      }
    }

    if (!finished) {
      buffer += decoder.decode();
      for (const rawLine of buffer.split("\n")) {
        const line = rawLine.replace(/\r$/, "");
        if (!line.startsWith("data:")) continue;
        handleEvent(line.slice(5).trim());
      }
    }
  } finally {
    reader.releaseLock?.();
  }

  return {
    content,
    reasoning,
    toolCalls: normalizeToolCalls(toolCalls),
    usage
  };
}

function normalizeToolCalls(rawToolCalls) {
  return rawToolCalls
    .filter(Boolean)
    .filter((call) => call.function?.name)
    .map((call, index) => ({
      id: call.id || `call_${Date.now()}_${index}`,
      type: "function",
      function: {
        name: call.function.name,
        arguments: call.function.arguments || "{}"
      }
    }));
}

function parseFullCompletion(json) {
  if (json?.error) {
    throw new ApiError(
      errorMessageFromBody(JSON.stringify({ error: json.error })) ||
        "模型返回错误。"
    );
  }

  const message = json?.choices?.[0]?.message || {};
  const toolCalls = Array.isArray(message.tool_calls)
    ? normalizeToolCalls(
        message.tool_calls.map((call) => ({
          id: call.id,
          type: call.type || "function",
          function: {
            name: call.function?.name || "",
            arguments:
              typeof call.function?.arguments === "string"
                ? call.function.arguments
                : JSON.stringify(call.function?.arguments || {})
          }
        }))
      )
    : [];

  return {
    content: extractContent(message.content),
    reasoning: extractContent(message.reasoning_content),
    toolCalls,
    usage: json?.usage || null
  };
}

export async function testConnection(settings, signal) {
  const endpoint = chatEndpoint(settings.baseUrl);
  if (!endpoint) throw new ApiError("请先填写 Base URL。");
  if (!settings.model) throw new ApiError("请先填写模型名称。");

  const headers = { "Content-Type": "application/json" };
  if (settings.apiKey) headers.Authorization = `Bearer ${settings.apiKey}`;

  let response;
  try {
    response = await fetch(endpoint, {
      method: "POST",
      headers,
      signal,
      body: JSON.stringify({
        model: settings.model,
        messages: [
          {
            role: "user",
            content: "这是一次连接测试。请只回复：OK"
          }
        ],
        stream: false,
        max_tokens: 20
      })
    });
  } catch (error) {
    if (error?.name === "AbortError") throw error;
    throw new ApiError(
      "无法连接到模型服务。请检查 Base URL 和网络连接。",
      { detail: String(error?.message || error) }
    );
  }

  if (!response.ok) {
    const text = await response.text().catch(() => "");
    throw friendlyHttpError(response.status, text);
  }

  const json = await response.json().catch(() => null);
  const reply = extractContent(json?.choices?.[0]?.message?.content);
  return reply || "连接成功";
}
