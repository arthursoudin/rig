import type { RigSettings } from '../types.js';
import type { RigToolDefinition } from './tools.js';

export type ByoaProviderId = 'anthropic' | 'gemini' | 'openai' | 'ollama';

export interface ByoaToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
}

export interface ByoaMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  toolCalls?: ByoaToolCall[];
  toolCallId?: string;
  toolName?: string;
}

export interface ByoaResponse {
  content: string;
  toolCalls: ByoaToolCall[];
  provider: ByoaProviderId;
  model: string;
}

export interface ByoaRequestOptions {
  provider: ByoaProviderId;
  model: string;
  apiKey?: string;
  baseUrl?: string;
  messages: ByoaMessage[];
  tools?: ReadonlyArray<RigToolDefinition>;
  signal?: AbortSignal;
}

export interface ResolvedModelSelection {
  provider: ByoaProviderId;
  model: string;
  apiKey: string;
  baseUrl?: string;
  configured: boolean;
}

const DEFAULT_BASE_URLS = {
  openai: 'https://api.openai.com/v1',
  anthropic: 'https://api.anthropic.com',
  gemini: 'https://generativelanguage.googleapis.com',
  ollama: 'http://localhost:11434',
} as const;

function isProviderId(val: string): val is ByoaProviderId {
  return val === 'anthropic' || val === 'gemini' || val === 'openai' || val === 'ollama';
}

function isProviderUsable(provider: ByoaProviderId, settings: RigSettings): boolean {
  const cfg = settings.byoa_providers[provider];
  if (!cfg || !cfg.enabled) return false;
  if (provider === 'ollama') {
    return Boolean(cfg.baseUrl?.trim());
  }
  return Boolean(cfg.apiKey?.trim());
}

export function parseModelSelection(
  modelSpec: string | undefined,
  settings: RigSettings
): ResolvedModelSelection {
  const rawSpec = (modelSpec || settings.default_model || '').trim();
  let requestedProvider: ByoaProviderId | null = null;
  let requestedModel = '';

  const colonIdx = rawSpec.indexOf(':');
  if (colonIdx > 0) {
    const prefix = rawSpec.slice(0, colonIdx).toLowerCase();
    if (isProviderId(prefix)) {
      requestedProvider = prefix;
      requestedModel = rawSpec.slice(colonIdx + 1).trim();
    }
  }

  if (requestedProvider && isProviderUsable(requestedProvider, settings)) {
    const cfg = settings.byoa_providers[requestedProvider];
    return {
      provider: requestedProvider,
      model: requestedModel || cfg.model,
      apiKey: cfg.apiKey,
      baseUrl: cfg.baseUrl,
      configured: true,
    };
  }

  // Fallback to any enabled and configured provider
  const order: ByoaProviderId[] = ['anthropic', 'gemini', 'openai', 'ollama'];
  for (const id of order) {
    if (isProviderUsable(id, settings)) {
      const cfg = settings.byoa_providers[id];
      return {
        provider: id,
        model: cfg.model,
        apiKey: cfg.apiKey,
        baseUrl: cfg.baseUrl,
        configured: true,
      };
    }
  }

  const fallbackProvider: ByoaProviderId = requestedProvider ?? 'anthropic';
  const cfg = settings.byoa_providers[fallbackProvider];
  return {
    provider: fallbackProvider,
    model: requestedModel || cfg.model,
    apiKey: cfg.apiKey,
    baseUrl: cfg.baseUrl,
    configured: false,
  };
}

function safeParseArgs(raw: unknown): Record<string, unknown> {
  if (!raw) return {};
  if (typeof raw === 'object' && !Array.isArray(raw)) {
    return raw as Record<string, unknown>;
  }
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      return {};
    }
  }
  return {};
}

async function callOpenAi(options: ByoaRequestOptions): Promise<ByoaResponse> {
  const baseUrl = (options.baseUrl || DEFAULT_BASE_URLS.openai).replace(/\/+$/, '');
  const apiMessages = options.messages.map((msg) => {
    if (msg.role === 'tool') {
      return {
        role: 'tool',
        tool_call_id: msg.toolCallId || 'call_0',
        content: msg.content,
      };
    }
    if (msg.role === 'assistant' && msg.toolCalls && msg.toolCalls.length > 0) {
      return {
        role: 'assistant',
        content: msg.content || null,
        tool_calls: msg.toolCalls.map((tc) => ({
          id: tc.id,
          type: 'function',
          function: {
            name: tc.name,
            arguments: JSON.stringify(tc.arguments),
          },
        })),
      };
    }
    return { role: msg.role, content: msg.content };
  });

  const body: Record<string, unknown> = {
    model: options.model,
    messages: apiMessages,
  };

  if (options.tools && options.tools.length > 0) {
    body.tools = options.tools.map((tool) => ({
      type: 'function',
      function: {
        name: tool.name,
        description: tool.description,
        parameters: tool.parameters,
      },
    }));
  }

  const res = await fetch(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${options.apiKey || ''}`,
    },
    body: JSON.stringify(body),
    signal: options.signal,
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`OpenAI HTTP ${res.status}: ${errText.slice(0, 260)}`);
  }

  const data = (await res.json()) as {
    choices?: Array<{
      message?: {
        content?: string | null;
        tool_calls?: Array<{
          id?: string;
          function?: { name?: string; arguments?: string };
        }>;
      };
    }>;
  };

  const msg = data.choices?.[0]?.message;
  const toolCalls: ByoaToolCall[] = (msg?.tool_calls ?? [])
    .filter((tc) => Boolean(tc.function?.name))
    .map((tc, idx) => ({
      id: tc.id || `openai_call_${idx}`,
      name: tc.function!.name!,
      arguments: safeParseArgs(tc.function?.arguments),
    }));

  return {
    content: msg?.content ?? '',
    toolCalls,
    provider: 'openai',
    model: options.model,
  };
}

async function callAnthropic(options: ByoaRequestOptions): Promise<ByoaResponse> {
  const baseUrl = (options.baseUrl || DEFAULT_BASE_URLS.anthropic).replace(/\/+$/, '');
  const systemParts: string[] = [];
  const apiMessages: Array<{ role: 'user' | 'assistant'; content: unknown }> = [];

  for (const msg of options.messages) {
    if (msg.role === 'system') {
      systemParts.push(msg.content);
      continue;
    }
    if (msg.role === 'tool') {
      const toolResultBlock = {
        type: 'tool_result',
        tool_use_id: msg.toolCallId || 'tool_0',
        content: msg.content,
      };
      const prev = apiMessages[apiMessages.length - 1];
      if (prev && prev.role === 'user' && Array.isArray(prev.content)) {
        prev.content.push(toolResultBlock);
      } else {
        apiMessages.push({ role: 'user', content: [toolResultBlock] });
      }
      continue;
    }
    if (msg.role === 'assistant' && msg.toolCalls && msg.toolCalls.length > 0) {
      const blocks: unknown[] = [];
      if (msg.content) {
        blocks.push({ type: 'text', text: msg.content });
      }
      for (const tc of msg.toolCalls) {
        blocks.push({
          type: 'tool_use',
          id: tc.id,
          name: tc.name,
          input: tc.arguments,
        });
      }
      apiMessages.push({ role: 'assistant', content: blocks });
      continue;
    }
    apiMessages.push({
      role: msg.role === 'assistant' ? 'assistant' : 'user',
      content: msg.content,
    });
  }

  const body: Record<string, unknown> = {
    model: options.model,
    max_tokens: 2048,
    messages: apiMessages,
  };
  if (systemParts.length > 0) {
    body.system = systemParts.join('\n\n');
  }
  if (options.tools && options.tools.length > 0) {
    body.tools = options.tools.map((tool) => ({
      name: tool.name,
      description: tool.description,
      input_schema: tool.parameters,
    }));
  }

  const res = await fetch(`${baseUrl}/v1/messages`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': options.apiKey || '',
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify(body),
    signal: options.signal,
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Anthropic HTTP ${res.status}: ${errText.slice(0, 260)}`);
  }

  const data = (await res.json()) as {
    content?: Array<{
      type: string;
      text?: string;
      id?: string;
      name?: string;
      input?: Record<string, unknown>;
    }>;
  };

  const textParts: string[] = [];
  const toolCalls: ByoaToolCall[] = [];
  for (const block of data.content ?? []) {
    if (block.type === 'text' && block.text) {
      textParts.push(block.text);
    } else if (block.type === 'tool_use' && block.name) {
      toolCalls.push({
        id: block.id || `ant_call_${toolCalls.length}`,
        name: block.name,
        arguments: safeParseArgs(block.input),
      });
    }
  }

  return {
    content: textParts.join('\n'),
    toolCalls,
    provider: 'anthropic',
    model: options.model,
  };
}

async function callGemini(options: ByoaRequestOptions): Promise<ByoaResponse> {
  const baseUrl = (options.baseUrl || DEFAULT_BASE_URLS.gemini).replace(/\/+$/, '');
  const systemParts: string[] = [];
  const contents: Array<{ role: 'user' | 'model'; parts: unknown[] }> = [];

  for (const msg of options.messages) {
    if (msg.role === 'system') {
      systemParts.push(msg.content);
      continue;
    }
    if (msg.role === 'tool') {
      const part = {
        functionResponse: {
          name: msg.toolName || 'tool',
          response: { result: safeParseArgs(msg.content) },
        },
      };
      const prev = contents[contents.length - 1];
      if (prev && prev.role === 'user') {
        prev.parts.push(part);
      } else {
        contents.push({ role: 'user', parts: [part] });
      }
      continue;
    }
    if (msg.role === 'assistant' && msg.toolCalls && msg.toolCalls.length > 0) {
      const parts: unknown[] = [];
      if (msg.content) parts.push({ text: msg.content });
      for (const tc of msg.toolCalls) {
        parts.push({
          functionCall: {
            name: tc.name,
            args: tc.arguments,
          },
        });
      }
      contents.push({ role: 'model', parts });
      continue;
    }
    contents.push({
      role: msg.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: msg.content }],
    });
  }

  const body: Record<string, unknown> = { contents };
  if (systemParts.length > 0) {
    body.systemInstruction = { parts: [{ text: systemParts.join('\n\n') }] };
  }
  if (options.tools && options.tools.length > 0) {
    body.tools = [
      {
        functionDeclarations: options.tools.map((tool) => ({
          name: tool.name,
          description: tool.description,
          parameters: {
            type: 'OBJECT',
            properties: Object.fromEntries(
              Object.entries(tool.parameters.properties).map(([k, v]) => [
                k,
                { type: v.type.toUpperCase(), description: v.description },
              ])
            ),
            required: tool.parameters.required,
          },
        })),
      },
    ];
  }

  const url = `${baseUrl}/v1beta/models/${encodeURIComponent(options.model)}:generateContent?key=${encodeURIComponent(options.apiKey || '')}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: options.signal,
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Gemini HTTP ${res.status}: ${errText.slice(0, 260)}`);
  }

  const data = (await res.json()) as {
    candidates?: Array<{
      content?: {
        parts?: Array<{
          text?: string;
          functionCall?: { name?: string; args?: Record<string, unknown> };
        }>;
      };
    }>;
  };

  const parts = data.candidates?.[0]?.content?.parts ?? [];
  const textParts: string[] = [];
  const toolCalls: ByoaToolCall[] = [];
  for (const part of parts) {
    if (part.text) textParts.push(part.text);
    if (part.functionCall?.name) {
      toolCalls.push({
        id: `gem_call_${toolCalls.length}`,
        name: part.functionCall.name,
        arguments: safeParseArgs(part.functionCall.args),
      });
    }
  }

  return {
    content: textParts.join('\n'),
    toolCalls,
    provider: 'gemini',
    model: options.model,
  };
}

async function callOllama(options: ByoaRequestOptions): Promise<ByoaResponse> {
  const baseUrl = (options.baseUrl || DEFAULT_BASE_URLS.ollama).replace(/\/+$/, '');
  const apiMessages = options.messages.map((msg) => {
    if (msg.role === 'tool') {
      return {
        role: 'tool',
        content: msg.content,
      };
    }
    if (msg.role === 'assistant' && msg.toolCalls && msg.toolCalls.length > 0) {
      return {
        role: 'assistant',
        content: msg.content || '',
        tool_calls: msg.toolCalls.map((tc) => ({
          id: tc.id,
          function: {
            name: tc.name,
            arguments: tc.arguments,
          },
        })),
      };
    }
    return { role: msg.role, content: msg.content };
  });

  const buildBody = (includeTools: boolean) => {
    const body: Record<string, unknown> = {
      model: options.model,
      messages: apiMessages,
      stream: false,
    };
    if (includeTools && options.tools && options.tools.length > 0) {
      body.tools = options.tools.map((tool) => ({
        type: 'function',
        function: {
          name: tool.name,
          description: tool.description,
          parameters: tool.parameters,
        },
      }));
    }
    return body;
  };

  let res = await fetch(`${baseUrl}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(buildBody(true)),
    signal: options.signal,
  });

  // Some local Ollama models reject tools with HTTP 400; retry without tools
  if (res.status === 400 && options.tools && options.tools.length > 0) {
    const errText = await res.text().catch(() => '');
    if (/does not support tools|tool/i.test(errText)) {
      res = await fetch(`${baseUrl}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(buildBody(false)),
        signal: options.signal,
      });
    } else {
      throw new Error(`Ollama HTTP 400: ${errText.slice(0, 260)}`);
    }
  }

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Ollama HTTP ${res.status}: ${errText.slice(0, 260)}`);
  }

  const data = (await res.json()) as {
    message?: {
      content?: string;
      tool_calls?: Array<{
        id?: string;
        function?: { name?: string; arguments?: unknown };
      }>;
    };
  };

  const toolCalls: ByoaToolCall[] = (data.message?.tool_calls ?? [])
    .filter((tc) => Boolean(tc.function?.name))
    .map((tc, idx) => ({
      id: tc.id || `ollama_call_${idx}`,
      name: tc.function!.name!,
      arguments: safeParseArgs(tc.function?.arguments),
    }));

  return {
    content: data.message?.content ?? '',
    toolCalls,
    provider: 'ollama',
    model: options.model,
  };
}

export async function sendByoaChat(options: ByoaRequestOptions): Promise<ByoaResponse> {
  switch (options.provider) {
    case 'openai':
      return callOpenAi(options);
    case 'anthropic':
      return callAnthropic(options);
    case 'gemini':
      return callGemini(options);
    case 'ollama':
      return callOllama(options);
  }
}

export async function testByoaProvider(options: {
  provider: ByoaProviderId;
  apiKey?: string;
  baseUrl?: string;
  model?: string;
}): Promise<{
  ok: boolean;
  status: number;
  latencyMs: number;
  message: string;
  models?: string[];
}> {
  const started = Date.now();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  timeout.unref?.();

  try {
    let url = '';
    const headers: Record<string, string> = {};

    if (options.provider === 'ollama') {
      const base = (options.baseUrl || DEFAULT_BASE_URLS.ollama).replace(/\/+$/, '');
      url = `${base}/api/tags`;
    } else if (options.provider === 'openai') {
      if (!options.apiKey?.trim()) {
        return {
          ok: false,
          status: 400,
          latencyMs: 0,
          message: 'Informe uma chave de API OpenAI.',
        };
      }
      url = `${DEFAULT_BASE_URLS.openai}/models`;
      headers.Authorization = `Bearer ${options.apiKey.trim()}`;
    } else if (options.provider === 'anthropic') {
      if (!options.apiKey?.trim()) {
        return {
          ok: false,
          status: 400,
          latencyMs: 0,
          message: 'Informe uma chave de API Anthropic.',
        };
      }
      url = `${DEFAULT_BASE_URLS.anthropic}/v1/models`;
      headers['x-api-key'] = options.apiKey.trim();
      headers['anthropic-version'] = '2023-06-01';
    } else {
      if (!options.apiKey?.trim()) {
        return {
          ok: false,
          status: 400,
          latencyMs: 0,
          message: 'Informe uma chave de API Gemini.',
        };
      }
      url = `${DEFAULT_BASE_URLS.gemini}/v1beta/models?key=${encodeURIComponent(options.apiKey.trim())}`;
    }

    const res = await fetch(url, { headers, signal: controller.signal });
    const latencyMs = Date.now() - started;

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      return {
        ok: false,
        status: res.status,
        latencyMs,
        message: `HTTP ${res.status}: ${errText.slice(0, 140) || res.statusText}`,
      };
    }

    const json = (await res.json().catch(() => ({}))) as {
      data?: Array<{ id?: string }>;
      models?: Array<{ name?: string; id?: string }>;
    };

    const models =
      options.provider === 'ollama' || options.provider === 'gemini'
        ? (json.models ?? []).map((m) => m.name || m.id || '').filter(Boolean)
        : (json.data ?? []).map((m) => m.id || '').filter(Boolean);

    return {
      ok: true,
      status: res.status,
      latencyMs,
      message: `Conectado (${latencyMs}ms)${models.length > 0 ? ` • ${models.length} modelo(s)` : ''}.`,
      models: models.slice(0, 20),
    };
  } catch (err) {
    const latencyMs = Date.now() - started;
    const message =
      (err as Error)?.name === 'AbortError'
        ? 'Tempo limite excedido (8s).'
        : err instanceof Error
          ? err.message
          : 'Falha ao conectar ao provedor.';
    return {
      ok: false,
      status: 0,
      latencyMs,
      message,
    };
  } finally {
    clearTimeout(timeout);
  }
}
