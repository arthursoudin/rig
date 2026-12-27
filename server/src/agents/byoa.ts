import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import type { ByoaAuthMode, RigSettings } from '../types.js';
import type { RigToolDefinition } from './tools.js';

const execFileAsync = promisify(execFile);

export type ByoaProviderId = 'anthropic' | 'gemini' | 'openai' | 'opencode' | 'ollama';

export interface ByoaToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
}

export interface ByoaMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  images?: Array<{ mimeType: string; base64: string }>;
  videos?: Array<{ mimeType: string; base64: string }>;
  toolCalls?: ByoaToolCall[];
  toolCallId?: string;
  toolName?: string;
}

export interface ByoaUsage {
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  estimated?: boolean;
}

export interface ByoaResponse {
  content: string;
  toolCalls: ByoaToolCall[];
  provider: ByoaProviderId;
  model: string;
  usage?: ByoaUsage;
}

export interface ByoaRequestOptions {
  provider: ByoaProviderId;
  authMode?: ByoaAuthMode;
  model: string;
  apiKey?: string;
  baseUrl?: string;
  cliCommand?: string;
  maxTokens?: number;
  staticSystemPrefix?: string;
  messages: ByoaMessage[];
  tools?: ReadonlyArray<RigToolDefinition>;
  signal?: AbortSignal;
}

export interface ResolvedModelSelection {
  provider: ByoaProviderId;
  authMode: ByoaAuthMode;
  model: string;
  apiKey: string;
  baseUrl?: string;
  cliCommand?: string;
  configured: boolean;
}

const DEFAULT_BASE_URLS = {
  openai: 'https://api.openai.com/v1',
  anthropic: 'https://api.anthropic.com',
  gemini: 'https://generativelanguage.googleapis.com',
  opencode: 'http://127.0.0.1:4096',
  ollama: 'http://localhost:11434',
} as const;

const DEFAULT_CLI_COMMANDS: Record<ByoaProviderId, string> = {
  anthropic: 'claude',
  gemini: 'gemini',
  openai: 'codex',
  opencode: 'opencode',
  ollama: 'ollama',
};

const LOGIN_HINTS: Record<ByoaProviderId, string> = {
  anthropic: 'claude login',
  gemini: 'gemini',
  openai: 'codex login',
  opencode: 'opencode auth login',
  ollama: 'ollama serve',
};

const SAFE_CLI_RE = /^[a-zA-Z0-9._/@:\\-]+$/;

function isProviderId(val: string): val is ByoaProviderId {
  return (
    val === 'anthropic' ||
    val === 'gemini' ||
    val === 'openai' ||
    val === 'opencode' ||
    val === 'ollama'
  );
}

function effectiveAuthMode(provider: ByoaProviderId, mode?: ByoaAuthMode): ByoaAuthMode {
  if (mode) return mode;
  if (provider === 'ollama') return 'server';
  if (provider === 'opencode') return 'cli';
  return 'api_key';
}

function isProviderUsable(provider: ByoaProviderId, settings: RigSettings): boolean {
  const cfg = settings.byoa_providers[provider];
  if (!cfg || !cfg.enabled) return false;
  const mode = effectiveAuthMode(provider, cfg.authMode);
  if (mode === 'account' || mode === 'cli') {
    const cmd = (cfg.cliCommand || DEFAULT_CLI_COMMANDS[provider]).trim();
    return Boolean(cmd && SAFE_CLI_RE.test(cmd));
  }
  if (provider === 'ollama' || mode === 'server') {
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
      authMode: effectiveAuthMode(requestedProvider, cfg.authMode),
      model: requestedModel || cfg.model,
      apiKey: cfg.apiKey,
      baseUrl: cfg.baseUrl,
      cliCommand: cfg.cliCommand || DEFAULT_CLI_COMMANDS[requestedProvider],
      configured: true,
    };
  }

  // Fallback to any enabled and configured provider
  const order: ByoaProviderId[] = ['anthropic', 'gemini', 'openai', 'opencode', 'ollama'];
  for (const id of order) {
    if (isProviderUsable(id, settings)) {
      const cfg = settings.byoa_providers[id];
      return {
        provider: id,
        authMode: effectiveAuthMode(id, cfg.authMode),
        model: cfg.model,
        apiKey: cfg.apiKey,
        baseUrl: cfg.baseUrl,
        cliCommand: cfg.cliCommand || DEFAULT_CLI_COMMANDS[id],
        configured: true,
      };
    }
  }

  const fallbackProvider: ByoaProviderId = requestedProvider ?? 'anthropic';
  const cfg = settings.byoa_providers[fallbackProvider];
  return {
    provider: fallbackProvider,
    authMode: effectiveAuthMode(fallbackProvider, cfg.authMode),
    model: requestedModel || cfg.model,
    apiKey: cfg.apiKey,
    baseUrl: cfg.baseUrl,
    cliCommand: cfg.cliCommand || DEFAULT_CLI_COMMANDS[fallbackProvider],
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

function buildTextPrompt(
  messages: ByoaMessage[],
  tools?: ReadonlyArray<RigToolDefinition>
): string {
  const sections: string[] = [];

  if (tools && tools.length > 0) {
    const toolSummary = tools
      .map(
        (t) =>
          `- ${t.name}(${Object.keys(t.parameters.properties).join(', ')}): ${t.description}`
      )
      .join('\n');
    sections.push(
      [
        'PROTOCOLO DE FERRAMENTAS RIG:',
        'Se precisar executar uma ferramenta do RIG, responda com um ou mais blocos exatamente neste formato:',
        '```rig-tool',
        '{"name":"nome_da_ferramenta","arguments":{...}}',
        '```',
        'Ferramentas disponíveis:',
        toolSummary,
      ].join('\n')
    );
  }

  for (const msg of messages) {
    if (msg.role === 'system') {
      sections.push(`[SISTEMA]\n${msg.content}`);
    } else if (msg.role === 'user') {
      sections.push(`[USUÁRIO]\n${msg.content}`);
    } else if (msg.role === 'assistant') {
      sections.push(`[AGENTE]\n${msg.content}`);
    } else if (msg.role === 'tool') {
      sections.push(`[RESULTADO_FERRAMENTA:${msg.toolName || 'tool'}]\n${msg.content}`);
    }
  }

  return sections.join('\n\n');
}

function extractRigToolFences(text: string): {
  cleanContent: string;
  toolCalls: ByoaToolCall[];
} {
  const toolCalls: ByoaToolCall[] = [];
  const fenceRe = /```rig-tool\s*([\s\S]*?)```/gi;
  const cleanContent = text
    .replace(fenceRe, (_full, inner: string) => {
      try {
        const parsed = JSON.parse(inner.trim()) as {
          name?: string;
          arguments?: Record<string, unknown>;
        };
        if (parsed?.name && typeof parsed.name === 'string') {
          toolCalls.push({
            id: `fence_${toolCalls.length}_${Date.now()}`,
            name: parsed.name,
            arguments: safeParseArgs(parsed.arguments),
          });
          return '';
        }
      } catch {
        // Leave unparseable blocks intact
      }
      return _full;
    })
    .trim();

  return { cleanContent, toolCalls };
}

function runCliProcess(
  command: string,
  args: string[],
  signal?: AbortSignal
): Promise<string> {
  if (!SAFE_CLI_RE.test(command)) {
    return Promise.reject(new Error(`Comando CLI inválido: "${command}".`));
  }

  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, NO_COLOR: '1' },
    });

    let stdout = '';
    let stderr = '';
    let aborted = false;

    const timer = setTimeout(() => {
      aborted = true;
      child.kill('SIGTERM');
      setTimeout(() => {
        if (!child.killed) child.kill('SIGKILL');
      }, 1000).unref();
    }, 120_000);
    timer.unref?.();

    const onAbort = () => {
      aborted = true;
      child.kill('SIGTERM');
      setTimeout(() => {
        if (!child.killed) child.kill('SIGKILL');
      }, 1000).unref();
    };

    if (signal) {
      if (signal.aborted) {
        onAbort();
      } else {
        signal.addEventListener('abort', onAbort, { once: true });
      }
    }

    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf-8');
    });

    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf-8');
      if (stderr.length > 16_000) stderr = stderr.slice(-16_000);
    });

    child.on('error', (err) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      reject(
        new Error(
          `Não foi possível executar "${command}". Verifique se está instalado no PATH (${err.message}).`
        )
      );
    });

    child.on('close', (code) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      if (aborted) {
        const abortErr = new Error('Execução CLI cancelada.');
        abortErr.name = 'AbortError';
        reject(abortErr);
        return;
      }
      if (code !== 0) {
        const detail = (stderr || stdout).trim().slice(-300);
        reject(new Error(`CLI "${command}" saiu com código ${code}: ${detail}`));
        return;
      }
      resolve(stdout.trim());
    });
  });
}

async function callAccountCli(options: ByoaRequestOptions): Promise<ByoaResponse> {
  const cmd = (options.cliCommand || DEFAULT_CLI_COMMANDS[options.provider]).trim();
  const prompt = buildTextPrompt(options.messages, options.tools);
  const model = options.model.trim();
  let args: string[];

  if (options.provider === 'anthropic') {
    args = ['-p', prompt, '--output-format', 'text'];
    if (model && model !== 'default') {
      args.push('--model', model);
    }
  } else if (options.provider === 'gemini') {
    args = ['-p', prompt];
    if (model && model !== 'default') {
      args.push('-m', model);
    }
  } else if (options.provider === 'openai') {
    args = ['exec'];
    if (model && model !== 'default') {
      args.push('-m', model);
    }
    args.push(prompt);
  } else if (options.provider === 'opencode') {
    // IMPORTANT: OpenCode `run` takes the prompt as a positional arg; `-p` means --password.
    args = ['run'];
    if (model && model !== 'default') {
      args.push('-m', model);
    }
    args.push(prompt);
  } else {
    throw new Error(`Modo conta/CLI não suportado para '${options.provider}'.`);
  }

  const output = await runCliProcess(cmd, args, options.signal);
  const { cleanContent, toolCalls } = extractRigToolFences(output);

  return {
    content: cleanContent,
    toolCalls,
    provider: options.provider,
    model: model || cmd,
    usage: {
      inputTokens: Math.max(1, Math.ceil(prompt.length / 4)),
      outputTokens: Math.max(1, Math.ceil(output.length / 4)),
      cachedTokens: 0,
      estimated: true,
    },
  };
}

function parseOpenCodeModelRef(
  raw: string
): { providerID: string; modelID: string } | undefined {
  const slashIdx = raw.indexOf('/');
  if (slashIdx > 0 && slashIdx < raw.length - 1) {
    return {
      providerID: raw.slice(0, slashIdx).trim(),
      modelID: raw.slice(slashIdx + 1).trim(),
    };
  }
  return undefined;
}

async function callOpenCodeServer(options: ByoaRequestOptions): Promise<ByoaResponse> {
  const baseUrl = (options.baseUrl || DEFAULT_BASE_URLS.opencode).replace(/\/+$/, '');
  const prompt = buildTextPrompt(options.messages, options.tools);

  const authHeaders: Record<string, string> = { 'Content-Type': 'application/json' };
  if (options.apiKey?.trim()) {
    authHeaders.Authorization = `Bearer ${options.apiKey.trim()}`;
  }

  const sessionRes = await fetch(`${baseUrl}/session`, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({ title: 'RIG Session' }),
    signal: options.signal,
  });

  if (sessionRes.status === 404) {
    // Graceful fallback if the server exposes an OpenAI-compatible chat endpoint
    return callOpenAi({
      ...options,
      baseUrl: `${baseUrl}/v1`,
      provider: 'opencode',
    });
  }

  if (!sessionRes.ok) {
    const errText = await sessionRes.text().catch(() => '');
    throw new Error(`OpenCode server HTTP ${sessionRes.status}: ${errText.slice(0, 240)}`);
  }

  const sessionData = (await sessionRes.json()) as { id?: string };
  if (!sessionData?.id) {
    throw new Error('OpenCode server não retornou um ID de sessão.');
  }

  const messageBody: Record<string, unknown> = {
    parts: [{ type: 'text', text: prompt }],
  };
  const modelRef = options.model ? parseOpenCodeModelRef(options.model) : undefined;
  if (modelRef) {
    messageBody.model = modelRef;
  }

  const msgRes = await fetch(
    `${baseUrl}/session/${encodeURIComponent(sessionData.id)}/message`,
    {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify(messageBody),
      signal: options.signal,
    }
  );

  if (!msgRes.ok) {
    const errText = await msgRes.text().catch(() => '');
    throw new Error(`OpenCode message HTTP ${msgRes.status}: ${errText.slice(0, 240)}`);
  }

  const msgJson = (await msgRes.json()) as {
    content?: string;
    parts?: Array<{ type?: string; text?: string }>;
    info?: { content?: string };
  };

  const partsText = (msgJson.parts ?? [])
    .filter((p) => p.type === 'text' && typeof p.text === 'string')
    .map((p) => p.text!)
    .join('\n');

  const rawText = (partsText || msgJson.content || msgJson.info?.content || '').trim();
  const { cleanContent, toolCalls } = extractRigToolFences(rawText);

  return {
    content: cleanContent,
    toolCalls,
    provider: 'opencode',
    model: options.model || 'opencode-server',
    usage: {
      inputTokens: Math.max(1, Math.ceil(prompt.length / 4)),
      outputTokens: Math.max(1, Math.ceil(rawText.length / 4)),
      cachedTokens: 0,
      estimated: true,
    },
  };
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
    if (msg.images && msg.images.length > 0 && msg.role === 'user') {
      return {
        role: 'user',
        content: [
          { type: 'text', text: msg.content },
          ...msg.images.map((img) => ({
            type: 'image_url',
            image_url: { url: `data:${img.mimeType};base64,${img.base64}` },
          })),
        ],
      };
    }
    return { role: msg.role, content: msg.content };
  });

  const body: Record<string, unknown> = {
    model: options.model,
    messages: apiMessages,
    max_tokens: options.maxTokens ?? 1400,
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

  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (options.apiKey?.trim()) {
    headers.Authorization = `Bearer ${options.apiKey.trim()}`;
  }

  const res = await fetch(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    signal: options.signal,
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`${options.provider} HTTP ${res.status}: ${errText.slice(0, 260)}`);
  }

  const data = (await res.json()) as {
    usage?: {
      prompt_tokens?: number;
      completion_tokens?: number;
      prompt_tokens_details?: { cached_tokens?: number };
    };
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
    provider: options.provider,
    model: options.model,
    usage: data.usage
      ? {
          inputTokens: Number(data.usage.prompt_tokens ?? 0),
          outputTokens: Number(data.usage.completion_tokens ?? 0),
          cachedTokens: Number(data.usage.prompt_tokens_details?.cached_tokens ?? 0),
        }
      : undefined,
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
    if (msg.images && msg.images.length > 0 && msg.role === 'user') {
      apiMessages.push({
        role: 'user',
        content: [
          ...msg.images.map((img) => ({
            type: 'image',
            source: {
              type: 'base64',
              media_type: img.mimeType,
              data: img.base64,
            },
          })),
          { type: 'text', text: msg.content },
        ],
      });
      continue;
    }
    apiMessages.push({
      role: msg.role === 'assistant' ? 'assistant' : 'user',
      content: msg.content,
    });
  }

  const body: Record<string, unknown> = {
    model: options.model,
    max_tokens: options.maxTokens ?? 1400,
    messages: apiMessages,
  };

  if (options.staticSystemPrefix) {
    const systemBlocks: Array<Record<string, unknown>> = [
      {
        type: 'text',
        text: options.staticSystemPrefix,
        cache_control: { type: 'ephemeral' },
      },
    ];
    const extraSys = systemParts
      .filter((p) => p && p !== options.staticSystemPrefix)
      .join('\n\n')
      .trim();
    if (extraSys) {
      systemBlocks.push({ type: 'text', text: extraSys });
    }
    body.system = systemBlocks;
  } else if (systemParts.length > 1) {
    body.system = [
      {
        type: 'text',
        text: systemParts[0],
        cache_control: { type: 'ephemeral' },
      },
      {
        type: 'text',
        text: systemParts.slice(1).join('\n\n'),
      },
    ];
  } else if (systemParts.length === 1) {
    body.system = systemParts[0];
  }

  if (options.tools && options.tools.length > 0) {
    body.tools = options.tools.map((tool, idx, arr) => ({
      name: tool.name,
      description: tool.description,
      input_schema: tool.parameters,
      ...(idx === arr.length - 1 ? { cache_control: { type: 'ephemeral' } } : {}),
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
    usage?: {
      input_tokens?: number;
      output_tokens?: number;
      cache_read_input_tokens?: number;
    };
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
    usage: data.usage
      ? {
          inputTokens: Number(data.usage.input_tokens ?? 0),
          outputTokens: Number(data.usage.output_tokens ?? 0),
          cachedTokens: Number(data.usage.cache_read_input_tokens ?? 0),
        }
      : undefined,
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
    const parts: unknown[] = [{ text: msg.content }];
    if (msg.images && msg.images.length > 0 && msg.role === 'user') {
      for (const img of msg.images) {
        parts.push({ inlineData: { mimeType: img.mimeType, data: img.base64 } });
      }
    }
    if (msg.videos && msg.videos.length > 0 && msg.role === 'user') {
      for (const vid of msg.videos) {
        parts.push({ inlineData: { mimeType: vid.mimeType, data: vid.base64 } });
      }
    }
    contents.push({
      role: msg.role === 'assistant' ? 'model' : 'user',
      parts,
    });
  }

  const body: Record<string, unknown> = {
    contents,
    generationConfig: {
      maxOutputTokens: options.maxTokens ?? 1400,
    },
  };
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
    usageMetadata?: {
      promptTokenCount?: number;
      candidatesTokenCount?: number;
      cachedContentTokenCount?: number;
    };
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
    usage: data.usageMetadata
      ? {
          inputTokens: Number(data.usageMetadata.promptTokenCount ?? 0),
          outputTokens: Number(data.usageMetadata.candidatesTokenCount ?? 0),
          cachedTokens: Number(data.usageMetadata.cachedContentTokenCount ?? 0),
        }
      : undefined,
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
      options: { num_predict: options.maxTokens ?? 1400 },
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
    prompt_eval_count?: number;
    eval_count?: number;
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
    usage:
      data.prompt_eval_count !== undefined || data.eval_count !== undefined
        ? {
            inputTokens: Number(data.prompt_eval_count ?? 0),
            outputTokens: Number(data.eval_count ?? 0),
            cachedTokens: 0,
          }
        : undefined,
  };
}

export async function sendByoaChat(options: ByoaRequestOptions): Promise<ByoaResponse> {
  const mode = effectiveAuthMode(options.provider, options.authMode);

  if (mode === 'account' || mode === 'cli') {
    return callAccountCli(options);
  }

  if (options.provider === 'opencode') {
    return callOpenCodeServer(options);
  }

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
  authMode?: ByoaAuthMode;
  apiKey?: string;
  baseUrl?: string;
  cliCommand?: string;
  model?: string;
}): Promise<{
  ok: boolean;
  status: number;
  latencyMs: number;
  message: string;
  models?: string[];
}> {
  const started = Date.now();
  const mode = effectiveAuthMode(options.provider, options.authMode);

  // Account / CLI mode verification
  if (mode === 'account' || mode === 'cli') {
    const cmd = (options.cliCommand || DEFAULT_CLI_COMMANDS[options.provider]).trim();
    if (!cmd || !SAFE_CLI_RE.test(cmd)) {
      return {
        ok: false,
        status: 400,
        latencyMs: 0,
        message: `Comando CLI inválido: "${cmd}".`,
      };
    }

    try {
      const { stdout, stderr } = await execFileAsync(cmd, ['--version'], {
        timeout: 5000,
      });
      const version = (stdout || stderr || '').trim().split('\n')[0] || 'instalada';
      return {
        ok: true,
        status: 200,
        latencyMs: Date.now() - started,
        message: `CLI pronta (${version}) — usa sua conta logada localmente (${LOGIN_HINTS[options.provider]}).`,
      };
    } catch {
      return {
        ok: false,
        status: 404,
        latencyMs: Date.now() - started,
        message: `CLI "${cmd}" não encontrada no PATH. Instale e faça login via "${LOGIN_HINTS[options.provider]}".`,
      };
    }
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  timeout.unref?.();

  try {
    if (options.provider === 'opencode') {
      const base = (options.baseUrl || DEFAULT_BASE_URLS.opencode).replace(/\/+$/, '');
      const headers: Record<string, string> = {};
      if (options.apiKey?.trim()) {
        headers.Authorization = `Bearer ${options.apiKey.trim()}`;
      }
      for (const ep of ['/global/health', '/project/current', '/config']) {
        const res = await fetch(`${base}${ep}`, { headers, signal: controller.signal }).catch(
          () => null
        );
        if (res && res.ok) {
          const latencyMs = Date.now() - started;
          return {
            ok: true,
            status: res.status,
            latencyMs,
            message: `Servidor OpenCode conectado (${latencyMs}ms via ${ep}).`,
          };
        }
      }
      return {
        ok: false,
        status: 503,
        latencyMs: Date.now() - started,
        message: `Servidor OpenCode indisponível em ${base}. Rode "opencode serve".`,
      };
    }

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
          message: 'Informe uma chave de API OpenAI ou mude para o modo Conta (CLI).',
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
          message: 'Informe uma chave de API Anthropic ou mude para o modo Conta (CLI).',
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
          message: 'Informe uma chave de API Gemini ou mude para o modo Conta (CLI).',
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
