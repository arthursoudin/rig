import crypto from 'node:crypto';
import type Database from 'better-sqlite3';
import { RIG_TOOL_DEFINITIONS, executeRigTool } from '../agents/tools.js';
import type { EventBus } from '../services/events.js';
import { getDefaultSubmode, type EngineId } from '../types.js';

export interface McpJsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

export interface McpServerContext {
  db: Database.Database;
  storageDir: string;
  events: EventBus;
}

export interface McpJsonRpcResponse {
  jsonrpc: '2.0';
  id: string | number | null;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

const MCP_RESOURCES = [
  {
    uri: 'rig://memories',
    name: 'RIG Long-Term Memories',
    description: 'Memórias persistentes de estilo, marca, audiência e feedback.',
    mimeType: 'application/json',
  },
  {
    uri: 'rig://skills',
    name: 'RIG Skills & Styles',
    description: 'Skills de corte, criação e estilos prontos instalados no RIG.',
    mimeType: 'application/json',
  },
  {
    uri: 'rig://library/editor',
    name: 'RIG Library (Editor)',
    description: 'Itens e vídeos da biblioteca do Modo Editor.',
    mimeType: 'application/json',
  },
  {
    uri: 'rig://library/creator',
    name: 'RIG Library (Creator)',
    description: 'Assets, vozes, estilos e skills do Modo Criador.',
    mimeType: 'application/json',
  },
  {
    uri: 'rig://workflows',
    name: 'RIG Workflows',
    description: 'Fluxos reutilizáveis disparáveis via comandos slash (/).',
    mimeType: 'application/json',
  },
];

function ensureMcpConversation(db: Database.Database, engine: EngineId): string {
  const existing = db
    .prepare(
      `SELECT id FROM conversations WHERE engine = ? ORDER BY updated_at DESC LIMIT 1`
    )
    .get(engine) as { id: string } | undefined;
  if (existing) return existing.id;

  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO conversations (id, engine, title, submode, created_at, updated_at)
     VALUES (?, ?, 'Sessão MCP', ?, ?, ?)`
  ).run(id, engine, getDefaultSubmode(engine), now, now);
  return id;
}

function readResource(db: Database.Database, uri: string): { text: string; mimeType: string } | null {
  switch (uri) {
    case 'rig://memories': {
      const rows = db
        .prepare(`SELECT * FROM memories ORDER BY pinned DESC, updated_at DESC`)
        .all();
      return { text: JSON.stringify(rows, null, 2), mimeType: 'application/json' };
    }
    case 'rig://skills': {
      const rows = db
        .prepare(
          `SELECT id, engine, category, name, handle, metadata_json, created_at
           FROM library_items
           WHERE category IN ('cut_skills', 'creation_skills', 'styles')
           ORDER BY engine ASC, name ASC`
        )
        .all();
      return { text: JSON.stringify(rows, null, 2), mimeType: 'application/json' };
    }
    case 'rig://library/editor': {
      const rows = db
        .prepare(`SELECT * FROM library_items WHERE engine = 'editor' ORDER BY created_at DESC`)
        .all();
      return { text: JSON.stringify(rows, null, 2), mimeType: 'application/json' };
    }
    case 'rig://library/creator': {
      const rows = db
        .prepare(`SELECT * FROM library_items WHERE engine = 'creator' ORDER BY created_at DESC`)
        .all();
      return { text: JSON.stringify(rows, null, 2), mimeType: 'application/json' };
    }
    case 'rig://workflows': {
      const rows = db.prepare(`SELECT * FROM workflows ORDER BY created_at ASC`).all();
      return { text: JSON.stringify(rows, null, 2), mimeType: 'application/json' };
    }
    default:
      return null;
  }
}

export async function handleMcpJsonRpc(
  request: McpJsonRpcRequest,
  ctx: McpServerContext
): Promise<McpJsonRpcResponse | null> {
  const id = request.id ?? null;
  const method = request.method ?? '';

  if (method === 'notifications/initialized' && request.id === undefined) {
    return null;
  }

  try {
    switch (method) {
      case 'initialize': {
        return {
          jsonrpc: '2.0',
          id,
          result: {
            protocolVersion: '2024-11-05',
            capabilities: {
              tools: {},
              resources: {},
            },
            serverInfo: {
              name: 'rig-video-harness',
              version: '1.0.0',
            },
          },
        };
      }

      case 'notifications/initialized':
      case 'ping': {
        return {
          jsonrpc: '2.0',
          id,
          result: {},
        };
      }

      case 'tools/list': {
        return {
          jsonrpc: '2.0',
          id,
          result: {
            tools: RIG_TOOL_DEFINITIONS.map((tool) => ({
              name: tool.name,
              description: tool.description,
              inputSchema: tool.parameters,
            })),
          },
        };
      }

      case 'tools/call': {
        const params = request.params ?? {};
        const name = typeof params.name === 'string' ? params.name : '';
        const args =
          params.arguments && typeof params.arguments === 'object' && !Array.isArray(params.arguments)
            ? (params.arguments as Record<string, unknown>)
            : {};

        if (!name) {
          return {
            jsonrpc: '2.0',
            id,
            error: { code: -32602, message: 'Parâmetro "name" é obrigatório em tools/call.' },
          };
        }

        const engine: EngineId = args.engine === 'creator' ? 'creator' : 'editor';
        const conversationId =
          typeof args.conversation_id === 'string' && args.conversation_id.trim()
            ? args.conversation_id.trim()
            : ensureMcpConversation(ctx.db, engine);

        const result = await executeRigTool(name, args, {
          db: ctx.db,
          storageDir: ctx.storageDir,
          events: ctx.events,
          engine,
          conversationId,
          allowRender: false,
        });

        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [
              {
                type: 'text',
                text: JSON.stringify(result, null, 2),
              },
            ],
            structuredContent: result,
            isError: result.ok === false,
          },
        };
      }

      case 'resources/list': {
        return {
          jsonrpc: '2.0',
          id,
          result: {
            resources: MCP_RESOURCES,
          },
        };
      }

      case 'resources/read': {
        const uri = typeof request.params?.uri === 'string' ? request.params.uri : '';
        const found = readResource(ctx.db, uri);
        if (!found) {
          return {
            jsonrpc: '2.0',
            id,
            error: { code: -32002, message: `Recurso MCP não encontrado: ${uri}` },
          };
        }
        return {
          jsonrpc: '2.0',
          id,
          result: {
            contents: [
              {
                uri,
                mimeType: found.mimeType,
                text: found.text,
              },
            ],
          },
        };
      }

      default:
        return {
          jsonrpc: '2.0',
          id,
          error: { code: -32601, message: `Método MCP não suportado: ${method}` },
        };
    }
  } catch (err) {
    return {
      jsonrpc: '2.0',
      id,
      error: {
        code: -32603,
        message: err instanceof Error ? err.message : 'Erro interno no servidor MCP.',
      },
    };
  }
}
