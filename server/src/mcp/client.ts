import type { McpServerEntry } from '../types.js';

export interface DiscoveredMcpTool {
  name: string;
  description: string;
  inputSchema?: Record<string, unknown>;
}

export interface DiscoverMcpResult {
  ok: boolean;
  serverInfo?: { name?: string; version?: string };
  tools: DiscoveredMcpTool[];
  latencyMs: number;
  message: string;
}

interface JsonRpcResponse {
  jsonrpc?: string;
  id?: string | number | null;
  result?: Record<string, unknown>;
  error?: { code?: number; message?: string; data?: unknown };
}

function parseRpcPayload(raw: string): JsonRpcResponse {
  const trimmed = raw.trim();
  if (!trimmed) return {};
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    const parsed = JSON.parse(trimmed);
    return Array.isArray(parsed) ? (parsed[0] ?? {}) : parsed;
  }
  // Handle SSE-framed responses (`data: {...}`)
  const dataLines = trimmed
    .split(/\r?\n/)
    .filter((line) => line.startsWith('data:'))
    .map((line) => line.slice(5).trim())
    .filter((line) => line && line !== '[DONE]');
  if (dataLines.length > 0) {
    return JSON.parse(dataLines[dataLines.length - 1]) as JsonRpcResponse;
  }
  throw new Error('Resposta MCP em formato não reconhecido.');
}

async function postJsonRpc(
  server: Pick<McpServerEntry, 'url' | 'headers'>,
  body: Record<string, unknown>,
  timeoutMs = 6000,
  externalSignal?: AbortSignal
): Promise<JsonRpcResponse> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  timer.unref?.();

  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  try {
    const res = await fetch(server.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        ...(server.headers ?? {}),
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });

    const text = await res.text();
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}: ${text.slice(0, 180) || res.statusText}`);
    }
    const parsed = parseRpcPayload(text);
    if (parsed.error) {
      throw new Error(parsed.error.message || `Erro RPC ${parsed.error.code ?? ''}`);
    }
    return parsed;
  } finally {
    clearTimeout(timer);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }
}

export async function discoverMcpTools(
  server: Pick<McpServerEntry, 'name' | 'url' | 'headers'>
): Promise<DiscoverMcpResult> {
  const started = Date.now();
  try {
    const initRes = await postJsonRpc(
      server,
      {
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2024-11-05',
          capabilities: {},
          clientInfo: { name: 'rig-client', version: '1.0.0' },
        },
      },
      6000
    );

    const serverInfo =
      initRes.result?.serverInfo && typeof initRes.result.serverInfo === 'object'
        ? (initRes.result.serverInfo as { name?: string; version?: string })
        : undefined;

    const listRes = await postJsonRpc(
      server,
      {
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/list',
        params: {},
      },
      6000
    );

    const rawTools = Array.isArray(listRes.result?.tools) ? listRes.result.tools : [];
    const tools: DiscoveredMcpTool[] = rawTools
      .filter((t): t is Record<string, unknown> => Boolean(t && typeof t === 'object'))
      .map((t) => ({
        name: String(t.name ?? ''),
        description: String(t.description ?? ''),
        ...(t.inputSchema && typeof t.inputSchema === 'object'
          ? { inputSchema: t.inputSchema as Record<string, unknown> }
          : {}),
      }))
      .filter((t) => t.name.length > 0);

    const latencyMs = Date.now() - started;
    return {
      ok: true,
      serverInfo,
      tools,
      latencyMs,
      message: `${tools.length} ferramenta(s) descoberta(s) em ${latencyMs}ms.`,
    };
  } catch (err) {
    const latencyMs = Date.now() - started;
    return {
      ok: false,
      tools: [],
      latencyMs,
      message:
        (err as Error)?.name === 'AbortError'
          ? 'Tempo limite excedido (6s) ao conectar no servidor MCP.'
          : err instanceof Error
            ? err.message
            : 'Falha ao conectar no servidor MCP.',
    };
  }
}

export async function callMcpTool(
  server: Pick<McpServerEntry, 'url' | 'headers'>,
  toolName: string,
  args: Record<string, unknown>,
  signal?: AbortSignal
): Promise<Record<string, unknown>> {
  const rpcRes = await postJsonRpc(
    server,
    {
      jsonrpc: '2.0',
      id: Date.now(),
      method: 'tools/call',
      params: {
        name: toolName,
        arguments: args,
      },
    },
    15_000,
    signal
  );

  return {
    ok: rpcRes.result?.isError !== true,
    result: rpcRes.result ?? {},
  };
}
