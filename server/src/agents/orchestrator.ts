import crypto from 'node:crypto';
import type Database from 'better-sqlite3';
import { isFfmpegAvailable, probeMedia } from '../media/ffmpeg.js';
import type { RenderQueueWorker } from '../media/queueWorker.js';
import { resolveSafeStoragePath } from '../config.js';
import type { EventBus } from '../services/events.js';
import { readRawSettings } from '../services/settingsStore.js';
import { discoverMcpTools, callMcpTool } from '../mcp/client.js';
import type {
  ClipMotionOptions,
  Conversation,
  EngineId,
  McpServerEntry,
  MemoryItem,
  Message,
  MessageTask,
  PlanStatus,
  RenderJob,
} from '../types.js';
import { parseModelSelection, sendByoaChat, type ByoaMessage } from './byoa.js';
import {
  RIG_TOOL_DEFINITIONS,
  executeRigTool,
  type ProposedPlan,
  type ProposedPlanItem,
  type RigToolDefinition,
} from './tools.js';

interface MessageRow {
  id: string;
  conversation_id: string;
  role: Message['role'];
  content: string;
  tasks_json: string | null;
  plan_json: string | null;
  plan_status: PlanStatus | null;
  created_at: string;
}

interface WorkflowRow {
  id: string;
  engine: EngineId;
  name: string;
  slash_command: string;
  description: string;
  steps_json: string;
  run_count: number;
}

interface QueueRow {
  id: string;
  conversation_id: string | null;
  engine: EngineId;
  title: string;
  status: RenderJob['status'];
  review_status: RenderJob['review_status'];
  progress: number;
  input_path: string | null;
  output_path: string | null;
  params_json: string;
  error_message: string | null;
  created_at: string;
  updated_at: string;
}

function safeJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function mapMessage(row: MessageRow): Message {
  return {
    id: row.id,
    conversation_id: row.conversation_id,
    role: row.role,
    content: row.content,
    tasks: safeJson<MessageTask[] | null>(row.tasks_json, null),
    plan: safeJson<unknown | null>(row.plan_json, null),
    plan_status: row.plan_status,
    created_at: row.created_at,
  };
}

function mapQueue(row: QueueRow): RenderJob {
  return {
    id: row.id,
    conversation_id: row.conversation_id,
    engine: row.engine,
    title: row.title,
    status: row.status,
    review_status: row.review_status,
    progress: row.progress,
    input_path: row.input_path,
    output_path: row.output_path,
    output_url: row.output_path ? `/storage/${row.output_path.replace(/^\/+/, '')}` : null,
    params: safeJson<Record<string, unknown>>(row.params_json, {}),
    error_message: row.error_message,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export interface AgentOrchestratorOptions {
  db: Database.Database;
  storageDir: string;
  events: EventBus;
  queueWorker?: RenderQueueWorker;
}

export interface RunChatInput {
  conversationId: string;
  content: string;
  model?: string;
}

export interface RunChatResult {
  userMessage: Message;
  agentMessage: Message;
  providerUsed: string;
}

interface MemoryRow {
  id: string;
  engine: MemoryItem['engine'];
  category: MemoryItem['category'];
  key: string;
  content: string;
  pinned: number;
}

interface SkillRow {
  id: string;
  name: string;
  handle: string;
  category: string;
  metadata_json: string;
}

interface SkillPreset extends ClipMotionOptions {
  format?: string;
}

interface CachedMcpServerTools {
  expiresAt: number;
  tools: RigToolDefinition[];
  server: McpServerEntry;
  toolNames: Map<string, string>;
}

const VALID_OVERLAY_TYPES = new Set([
  'hook_banner',
  'lower_third',
  'callout_badge',
  'chapter_card',
]);

function normalizeSkillPreset(raw: unknown): SkillPreset | null {
  if (!raw || typeof raw !== 'object') return null;
  const src = raw as Record<string, unknown>;
  const preset: SkillPreset = {};
  if (typeof src.format === 'string' && src.format.trim()) preset.format = src.format.trim();
  if (typeof src.removeSilences === 'boolean') preset.removeSilences = src.removeSilences;
  if (typeof src.normalizeAudio === 'boolean') preset.normalizeAudio = src.normalizeAudio;
  if (typeof src.progressBar === 'boolean') preset.progressBar = src.progressBar;
  if (typeof src.dynamicCaptions === 'boolean') preset.dynamicCaptions = src.dynamicCaptions;
  if (
    src.captionStyle === 'editorial' ||
    src.captionStyle === 'pop_yellow' ||
    src.captionStyle === 'clean'
  ) {
    preset.captionStyle = src.captionStyle;
  }
  if (typeof src.accentHex === 'string' && src.accentHex.trim()) {
    preset.accentHex = src.accentHex.trim();
  }
  if (Array.isArray(src.overlays)) {
    const validOverlays = src.overlays
      .filter((ov) => ov && typeof ov === 'object')
      .map((ov: any) => ({
        type: VALID_OVERLAY_TYPES.has(ov.type) ? ov.type : 'callout_badge',
        text: String(ov.text ?? '').trim(),
        ...(typeof ov.subtitle === 'string' && ov.subtitle.trim()
          ? { subtitle: ov.subtitle.trim() }
          : {}),
        startSec: Number.isFinite(Number(ov.startSec)) ? Number(ov.startSec) : 0,
        endSec: Number.isFinite(Number(ov.endSec)) ? Number(ov.endSec) : 3,
        ...(typeof ov.accentHex === 'string' && ov.accentHex.trim()
          ? { accentHex: ov.accentHex.trim() }
          : {}),
      }))
      .filter((ov) => ov.text.length > 0);
    if (validOverlays.length > 0) preset.overlays = validOverlays;
  }
  return preset;
}

function mergeSkillPresetIntoPlan(plan: ProposedPlan, preset: SkillPreset | null): ProposedPlan {
  if (!preset) return plan;
  return {
    ...plan,
    items: plan.items.map((item) => ({
      ...preset,
      ...item,
      format: item.format ?? preset.format,
      overlays:
        item.overlays && item.overlays.length > 0
          ? item.overlays
          : preset.overlays,
    })),
  };
}

export class AgentOrchestrator {
  private readonly db: Database.Database;
  private readonly storageDir: string;
  private readonly events: EventBus;
  private readonly queueWorker?: RenderQueueWorker;
  private readonly activeRuns = new Map<string, AbortController>();
  private readonly mcpCache = new Map<string, CachedMcpServerTools>();

  constructor(options: AgentOrchestratorOptions) {
    this.db = options.db;
    this.storageDir = options.storageDir;
    this.events = options.events;
    this.queueWorker = options.queueWorker;
  }

  private async loadExternalMcpTools(servers: McpServerEntry[]): Promise<{
    definitions: RigToolDefinition[];
    routes: Map<string, { server: McpServerEntry; originalName: string }>;
  }> {
    const definitions: RigToolDefinition[] = [];
    const routes = new Map<string, { server: McpServerEntry; originalName: string }>();
    const now = Date.now();

    for (const server of servers) {
      if (!server.enabled || !server.url?.trim()) continue;
      const cacheKey = `${server.id}:${server.url}`;
      let cached = this.mcpCache.get(cacheKey);
      if (!cached || cached.expiresAt < now) {
        const res = await discoverMcpTools(server).catch(() => null);
        const toolNames = new Map<string, string>();
        const defs: RigToolDefinition[] = [];
        if (res?.ok) {
          for (const tool of res.tools) {
            const safeServerId = server.id.replace(/[^a-zA-Z0-9_]/g, '_').slice(0, 16) || 'mcp';
            const exposedName = `mcp_${safeServerId}_${tool.name}`.slice(0, 64);
            toolNames.set(exposedName, tool.name);
            const rawProps = (tool.inputSchema?.properties ?? {}) as Record<
              string,
              { type?: string; description?: string }
            >;
            const props: Record<string, { type: string; description: string }> = {};
            for (const [k, v] of Object.entries(rawProps)) {
              props[k] = {
                type: typeof v?.type === 'string' ? v.type : 'string',
                description: typeof v?.description === 'string' ? v.description : '',
              };
            }
            defs.push({
              name: exposedName,
              description: `[MCP ${server.name}] ${tool.description || tool.name}`,
              parameters: {
                type: 'object',
                properties: props,
                required: Array.isArray(tool.inputSchema?.required)
                  ? (tool.inputSchema.required as string[])
                  : [],
              },
            });
          }
        }
        cached = {
          expiresAt: now + 60_000,
          tools: defs,
          server,
          toolNames,
        };
        this.mcpCache.set(cacheKey, cached);
      }

      for (const def of cached.tools) {
        const originalName = cached.toolNames.get(def.name);
        if (originalName) {
          definitions.push(def);
          routes.set(def.name, { server: cached.server, originalName });
        }
      }
    }

    return { definitions, routes };
  }

  abort(conversationId: string): boolean {
    const controller = this.activeRuns.get(conversationId);
    if (!controller) return false;
    controller.abort();
    this.activeRuns.delete(conversationId);
    return true;
  }

  private emitStream(
    conversationId: string,
    payload: {
      phase: 'started' | 'task' | 'delta' | 'done' | 'error';
      tasks: MessageTask[];
      content?: string;
      plan?: ProposedPlan | null;
      message?: Message;
      error?: string;
    }
  ): void {
    this.events.emit('agent:stream', { conversationId, ...payload });
  }

  async runChat(input: RunChatInput): Promise<RunChatResult> {
    const conversation = this.db
      .prepare(`SELECT * FROM conversations WHERE id = ?`)
      .get(input.conversationId) as Conversation | undefined;
    if (!conversation) {
      throw new Error('CONVERSATION_NOT_FOUND');
    }

    // Cancel any previous run on the same conversation
    this.abort(conversation.id);
    const controller = new AbortController();
    this.activeRuns.set(conversation.id, controller);

    const nowUser = new Date().toISOString();
    const userMsgId = crypto.randomUUID();
    const trimmed = input.content.trim();

    const priorCount = (
      this.db
        .prepare(`SELECT COUNT(*) AS n FROM messages WHERE conversation_id = ?`)
        .get(conversation.id) as { n: number }
    ).n;

    this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO messages (id, conversation_id, role, content, tasks_json, plan_json, plan_status, created_at)
           VALUES (?, ?, 'user', ?, NULL, NULL, NULL, ?)`
        )
        .run(userMsgId, conversation.id, trimmed, nowUser);

      if (
        priorCount === 0 &&
        (conversation.title === 'Nova Sessão de Edição' ||
          conversation.title === 'Nova Sessão Criadora')
      ) {
        this.db
          .prepare(`UPDATE conversations SET title = ?, updated_at = ? WHERE id = ?`)
          .run(trimmed.slice(0, 48), nowUser, conversation.id);
      } else {
        this.db
          .prepare(`UPDATE conversations SET updated_at = ? WHERE id = ?`)
          .run(nowUser, conversation.id);
      }
    })();

    const userMessage = mapMessage(
      this.db.prepare(`SELECT * FROM messages WHERE id = ?`).get(userMsgId) as MessageRow
    );
    this.events.emit('conversation:updated', {
      action: 'message_created',
      conversationId: conversation.id,
      message: userMessage,
    });

    const tasks: MessageTask[] = [];
    let proposedPlan: ProposedPlan | null = null;
    let finalContent = '';
    let providerUsed = 'local-pipeline';

    const pushTask = (task: MessageTask) => {
      const idx = tasks.findIndex((t) => t.id === task.id);
      if (idx >= 0) {
        tasks[idx] = task;
      } else {
        tasks.push(task);
      }
      this.emitStream(conversation.id, {
        phase: 'task',
        tasks: [...tasks],
        plan: proposedPlan,
      });
    };

    try {
      this.emitStream(conversation.id, { phase: 'started', tasks: [] });

      const settings = readRawSettings(this.db);
      const modelSelection = parseModelSelection(input.model, settings);

      // Resolve slash workflow if invoked
      const workflow = trimmed.startsWith('/')
        ? ((this.db
            .prepare(`SELECT * FROM workflows WHERE LOWER(slash_command) = ?`)
            .get(trimmed.split(/\s+/)[0].toLowerCase()) as WorkflowRow | undefined) ?? null)
        : null;

      if (workflow) {
        this.db
          .prepare(`UPDATE workflows SET run_count = run_count + 1, updated_at = ? WHERE id = ?`)
          .run(new Date().toISOString(), workflow.id);
      }

      const handles = Array.from(trimmed.matchAll(/@([a-zA-Z0-9_-]+)/g)).map((m) => m[1]);
      const primaryHandle = handles[0];

      // Gather context
      const preferences = this.db
        .prepare(
          `SELECT key, value FROM preferences
           WHERE engine = ? AND (conversation_id = ? OR conversation_id IS NULL)`
        )
        .all(conversation.engine, conversation.id) as Array<{ key: string; value: string }>;

      const libraryItems = this.db
        .prepare(
          `SELECT id, category, name, handle, file_path, metadata_json FROM library_items
           WHERE engine = ? ORDER BY created_at DESC LIMIT 30`
        )
        .all(conversation.engine) as Array<{
          id: string;
          category: string;
          name: string;
          handle: string;
          file_path: string | null;
          metadata_json: string;
        }>;

      // Load long-term memories (pinned + top recent) and update last_used_at
      const memoryRows = this.db
        .prepare(
          `SELECT id, engine, category, key, content, pinned FROM memories
           WHERE engine IN (?, 'global')
           ORDER BY pinned DESC, updated_at DESC
           LIMIT 12`
        )
        .all(conversation.engine) as MemoryRow[];
      if (memoryRows.length > 0) {
        const usedAt = new Date().toISOString();
        const touchMem = this.db.prepare(`UPDATE memories SET last_used_at = ? WHERE id = ?`);
        for (const mem of memoryRows) {
          touchMem.run(usedAt, mem.id);
        }
      }

      // Resolve referenced @skill handles from active engine
      const referencedSkills: Array<{
        handle: string;
        name: string;
        prompt: string;
        preset: SkillPreset | null;
      }> = [];
      let mergedSkillPreset: SkillPreset = {};
      let hasSkillPreset = false;
      for (const h of handles) {
        const found = this.db
          .prepare(
            `SELECT id, name, handle, category, metadata_json FROM library_items
             WHERE engine = ? AND LOWER(handle) = ?
               AND category IN ('cut_skills', 'creation_skills', 'styles')`
          )
          .get(conversation.engine, h.toLowerCase()) as SkillRow | undefined;
        if (!found) continue;
        const meta = safeJson<Record<string, unknown>>(found.metadata_json, {});
        const preset = normalizeSkillPreset(meta.preset);
        referencedSkills.push({
          handle: found.handle,
          name: found.name,
          prompt: typeof meta.prompt === 'string' ? meta.prompt : '',
          preset,
        });
        if (preset) {
          hasSkillPreset = true;
          mergedSkillPreset = {
            ...mergedSkillPreset,
            ...preset,
            overlays:
              preset.overlays && preset.overlays.length > 0
                ? preset.overlays
                : mergedSkillPreset.overlays,
          };
        }
      }
      const activeSkillPreset: SkillPreset | null = hasSkillPreset
        ? mergedSkillPreset
        : null;

      const enabledSubagents = settings.subagents
        .filter((sa) => sa.enabled)
        .map((sa) => `${sa.name} (${sa.description})`);

      if (modelSelection.configured) {
        providerUsed = `${modelSelection.provider}:${modelSelection.model}`;

        const externalMcp = await this.loadExternalMcpTools(
          settings.connectors.mcpServers ?? []
        );
        const allTools: RigToolDefinition[] = [
          ...RIG_TOOL_DEFINITIONS,
          ...externalMcp.definitions,
        ];

        const historyRows = this.db
          .prepare(
            `SELECT role, content FROM messages WHERE conversation_id = ? ORDER BY created_at DESC LIMIT 12`
          )
          .all(conversation.id) as Array<{ role: string; content: string }>;
        historyRows.reverse();

        const systemPrompt = [
          `Você é o Agente orquestrador do RIG (motor ativo: ${conversation.engine}, submodo: ${conversation.submode}).`,
          `Responda sempre em português claro e direto, sem mencionar marcas de modelo no texto.`,
          `Sub-agentes internos ativos: ${enabledSubagents.join(', ') || 'nenhum'}.`,
          memoryRows.length > 0
            ? `Memórias de longo prazo (siga estas regras persistentes):\n${memoryRows
                .map((m) => `- [${m.category}${m.pinned ? ', fixada' : ''}] ${m.key}: ${m.content}`)
                .join('\n')}`
            : '',
          referencedSkills.length > 0
            ? `Skills/estilos ativados pelo usuário:\n${referencedSkills
                .map((s) => `- @${s.handle} (${s.name}): ${s.prompt}`)
                .join('\n')}`
            : '',
          `Preferências salvas: ${
            preferences.length > 0
              ? preferences.map((p) => `${p.key}=${p.value}`).join(', ')
              : 'nenhuma ainda'
          }.`,
          `Itens na biblioteca (${conversation.engine}): ${
            libraryItems.length > 0
              ? libraryItems.map((i) => `@${i.handle} [${i.category}, id=${i.id}]`).join(', ')
              : 'biblioteca vazia'
          }.`,
          workflow
            ? `O usuário acionou o fluxo ${workflow.slash_command} (${workflow.name}): ${workflow.description}. Passos: ${workflow.steps_json}.`
            : '',
          externalMcp.definitions.length > 0
            ? `Ferramentas MCP externas disponíveis: ${externalMcp.definitions.map((d) => d.name).join(', ')}.`
            : '',
          `REGRAS OBRIGATÓRIAS:`,
          `1. Use as ferramentas reais (list_library, save_preferences, remember_memory, recall_memory, transcribe_video, detect_silence_and_hooks, extract_frames, save_timeline, generate_tts, propose_edit_plan).`,
          `2. NUNCA tente renderizar direto sem aprovação: use propose_edit_plan para mostrar os cortes/cenas com title, start, end, format, notes e opções de motion graphics/jump cuts.`,
          `3. Ao propor cortes, se houver um vídeo na biblioteca, passe o handle ou library_item_id correspondente.`,
        ]
          .filter(Boolean)
          .join('\n');

        const chatMessages: ByoaMessage[] = [
          { role: 'system', content: systemPrompt },
          ...historyRows.map((h) => ({
            role: (h.role === 'user' ? 'user' : 'assistant') as 'user' | 'assistant',
            content: h.content,
          })),
        ];

        for (let iter = 0; iter < 8; iter += 1) {
          if (controller.signal.aborted) {
            throw Object.assign(new Error('Execução cancelada.'), { name: 'AbortError' });
          }

          const response = await sendByoaChat({
            provider: modelSelection.provider,
            authMode: modelSelection.authMode,
            model: modelSelection.model,
            apiKey: modelSelection.apiKey,
            baseUrl: modelSelection.baseUrl,
            cliCommand: modelSelection.cliCommand,
            messages: chatMessages,
            tools: allTools,
            signal: controller.signal,
          });

          if (response.toolCalls.length === 0) {
            finalContent = response.content.trim();
            break;
          }

          chatMessages.push({
            role: 'assistant',
            content: response.content,
            toolCalls: response.toolCalls,
          });

          for (const tc of response.toolCalls) {
            const taskId = `tool-${tc.id}`;
            pushTask({
              id: taskId,
              label: tc.name,
              status: 'running',
            });

            let result: Record<string, unknown>;
            const extRoute = externalMcp.routes.get(tc.name);
            if (extRoute) {
              try {
                result = await callMcpTool(
                  extRoute.server,
                  extRoute.originalName,
                  tc.arguments,
                  controller.signal
                );
              } catch (err) {
                result = {
                  ok: false,
                  error: err instanceof Error ? err.message : 'Erro ao chamar tool MCP externa.',
                };
              }
            } else {
              result = await executeRigTool(tc.name, tc.arguments, {
                db: this.db,
                storageDir: this.storageDir,
                events: this.events,
                engine: conversation.engine,
                conversationId: conversation.id,
                allowRender: false, // Hard Plan Gate during chat turns
                signal: controller.signal,
                onPlanProposed: (plan) => {
                  proposedPlan = mergeSkillPresetIntoPlan(plan, activeSkillPreset);
                },
                onJobEnqueued: () => {
                  this.queueWorker?.wake();
                },
              });
            }

            const failed = result.ok === false;
            pushTask({
              id: taskId,
              label: tc.name,
              status: failed ? 'failed' : 'completed',
              detail: result.blocked
                ? 'aguardando aprovação'
                : failed
                  ? String(result.error || 'erro').slice(0, 48)
                  : 'OK',
            });

            chatMessages.push({
              role: 'tool',
              toolCallId: tc.id,
              toolName: tc.name,
              content: JSON.stringify(result),
            });
          }

          if (response.content.trim()) {
            finalContent = response.content.trim();
          }
        }

        if (!finalContent) {
          finalContent = proposedPlan
            ? 'Plano preparado com base nas ferramentas executadas. Revise os itens abaixo e clique em "Aprovar e Renderizar" para iniciar a fila do FFmpeg.'
            : 'Etapas concluídas.';
        }
      } else {
        // Local deterministic sub-agent inspection (when no BYOA API key / Ollama URL is enabled)
        pushTask({ id: 't-lib', label: 'list_library', status: 'running' });
        const libRes = await executeRigTool(
          'list_library',
          { engine: conversation.engine },
          {
            db: this.db,
            storageDir: this.storageDir,
            events: this.events,
            engine: conversation.engine,
            conversationId: conversation.id,
            allowRender: false,
            signal: controller.signal,
          }
        );
        pushTask({
          id: 't-lib',
          label: 'list_library',
          status: 'completed',
          detail: `${libRes.count ?? 0} item(s)`,
        });

        if (referencedSkills.length > 0) {
          pushTask({
            id: 't-skill',
            label: 'apply_skill_preset',
            status: 'completed',
            detail: referencedSkills.map((s) => `@${s.handle}`).join(', '),
          });
        }

        const hasFfmpeg = await isFfmpegAvailable();
        let targetVideo = handles
          .map((h) =>
            libraryItems.find(
              (i) => i.handle.toLowerCase() === h.toLowerCase() && i.file_path
            )
          )
          .find(Boolean);
        if (!targetVideo && primaryHandle) {
          targetVideo = libraryItems.find(
            (i) => i.handle.toLowerCase() === primaryHandle.toLowerCase() && i.file_path
          );
        }
        if (!targetVideo) {
          targetVideo = libraryItems.find(
            (i) => i.file_path && /\.(mp4|mov|mkv|webm|avi)$/i.test(i.file_path)
          );
        }

        let detectedHooks: Array<{
          title: string;
          start: string;
          end: string;
          reason: string;
        }> = [];
        let silenceCount = 0;
        let probedDuration = 0;

        if (targetVideo?.file_path && hasFfmpeg) {
          pushTask({
            id: 't-sil',
            label: 'detect_silence_and_hooks',
            status: 'running',
            detail: `@${targetVideo.handle}`,
          });
          const silRes = await executeRigTool(
            'detect_silence_and_hooks',
            { file_id: targetVideo.id, mode: conversation.submode },
            {
              db: this.db,
              storageDir: this.storageDir,
              events: this.events,
              engine: conversation.engine,
              conversationId: conversation.id,
              allowRender: false,
              signal: controller.signal,
            }
          );
          silenceCount = Number(silRes.silence_count ?? 0);
          probedDuration = Number(silRes.duration_sec ?? 0);
          detectedHooks = Array.isArray(silRes.hooks) ? (silRes.hooks as any[]) : [];
          pushTask({
            id: 't-sil',
            label: 'detect_silence_and_hooks',
            status: 'completed',
            detail: `${silenceCount} silêncio(s)`,
          });
        } else if (targetVideo?.file_path) {
          const full = resolveSafeStoragePath(this.storageDir, targetVideo.file_path);
          if (full) {
            const p = await probeMedia(full).catch(() => null);
            if (p) probedDuration = p.durationSec;
          }
        }

        if (workflow) {
          const steps = safeJson<Array<{ label: string; tool?: string }>>(
            workflow.steps_json,
            []
          );
          const planItems: ProposedPlanItem[] =
            detectedHooks.length > 0
              ? detectedHooks.slice(0, 3).map((hook) => ({
                  ...(activeSkillPreset ?? {}),
                  title: hook.title,
                  start: hook.start,
                  end: hook.end,
                  format: activeSkillPreset?.format ?? (conversation.engine === 'editor' ? '9:16' : '16:9'),
                  notes: hook.reason,
                  ...(targetVideo ? { handle: `@${targetVideo.handle}`, library_item_id: targetVideo.id } : {}),
                }))
              : steps.map((s) => ({
                  ...(activeSkillPreset ?? {}),
                  title: s.label,
                  format: activeSkillPreset?.format ?? (conversation.engine === 'editor' ? '9:16' : '16:9'),
                  notes: s.tool ? `Ferramenta: ${s.tool}` : 'Etapa do fluxo',
                  ...(targetVideo ? { handle: `@${targetVideo.handle}`, library_item_id: targetVideo.id } : {}),
                }));

          await executeRigTool(
            'propose_edit_plan',
            {
              summary: `Fluxo ${workflow.slash_command} pronto para aprovação antes do FFmpeg.`,
              clips_or_scenes: planItems,
            },
            {
              db: this.db,
              storageDir: this.storageDir,
              events: this.events,
              engine: conversation.engine,
              conversationId: conversation.id,
              allowRender: false,
              onPlanProposed: (p) => {
                proposedPlan = mergeSkillPresetIntoPlan(p, activeSkillPreset);
              },
            }
          );
          pushTask({
            id: 't-plan',
            label: 'propose_edit_plan',
            status: 'completed',
            detail: `${planItems.length} item(s)`,
          });
          finalContent = `Fluxo ${workflow.slash_command} analisado com ferramentas locais.${
            targetVideo
              ? ` Vídeo selecionado: @${targetVideo.handle} (${probedDuration.toFixed(1)}s, ${silenceCount} silêncios detectados).`
              : ''
          }${
            referencedSkills.length > 0
              ? ` Receita aplicada: ${referencedSkills.map((s) => s.name).join(', ')}.`
              : ''
          }\n\nRevise o plano abaixo e clique em "Aprovar e Renderizar" para enfileirar no FFmpeg real. Para conversação completa por IA, ative um provedor BYOA em Agentes & Motor.`;
        } else if (
          detectedHooks.length > 0 ||
          referencedSkills.length > 0 ||
          /(plano|cortes?|shorts?|roteiro|cenas?|editar|criar|gerar|viral|motion|legenda)/i.test(trimmed)
        ) {
          const planItems: ProposedPlanItem[] =
            detectedHooks.length > 0
              ? detectedHooks.slice(0, 3).map((hook) => ({
                  ...(activeSkillPreset ?? {}),
                  title: hook.title,
                  start: hook.start,
                  end: hook.end,
                  format: activeSkillPreset?.format ?? (conversation.engine === 'editor' ? '9:16' : '16:9'),
                  notes: hook.reason,
                  ...(targetVideo ? { handle: `@${targetVideo.handle}`, library_item_id: targetVideo.id } : {}),
                }))
              : conversation.engine === 'editor'
                ? [
                    {
                      ...(activeSkillPreset ?? {}),
                      title: referencedSkills[0]?.name
                        ? `Corte #1 — ${referencedSkills[0].name}`
                        : 'Corte #1 — Gancho principal',
                      start: '00:00:00',
                      end: '00:00:05',
                      format: activeSkillPreset?.format ?? '9:16',
                      notes: targetVideo
                        ? `Baseado em @${targetVideo.handle}`
                        : 'Envie um vídeo em Vídeos Brutos antes de renderizar',
                      ...(targetVideo ? { handle: `@${targetVideo.handle}`, library_item_id: targetVideo.id } : {}),
                    },
                  ]
                : [
                    {
                      ...(activeSkillPreset ?? {}),
                      title: referencedSkills[0]?.name
                        ? `Cena #1 — ${referencedSkills[0].name}`
                        : 'Cena #1 — Abertura 9:16',
                      start: '00:00:00',
                      end: '00:00:04',
                      format: activeSkillPreset?.format ?? '9:16',
                      notes: 'Renderização de card H.264/AAC via FFmpeg',
                    },
                  ];

          await executeRigTool(
            'propose_edit_plan',
            {
              summary: 'Plano local preparado via FFmpeg/biblioteca. Aguardando aprovação.',
              clips_or_scenes: planItems,
            },
            {
              db: this.db,
              storageDir: this.storageDir,
              events: this.events,
              engine: conversation.engine,
              conversationId: conversation.id,
              allowRender: false,
              onPlanProposed: (p) => {
                proposedPlan = mergeSkillPresetIntoPlan(p, activeSkillPreset);
              },
            }
          );
          pushTask({
            id: 't-plan',
            label: 'propose_edit_plan',
            status: 'completed',
            detail: `${planItems.length} item(s)`,
          });
          finalContent = targetVideo
            ? `Analisei @${targetVideo.handle} localmente (${probedDuration.toFixed(1)}s, ${silenceCount} silêncio(s) via FFmpeg)${
                referencedSkills.length > 0
                  ? ` usando ${referencedSkills.map((s) => s.name).join(', ')}`
                  : ''
              } e montei o plano abaixo.\n\nAtive uma chave BYOA (Anthropic, Gemini, OpenAI ou Ollama) em Agentes & Motor para orquestração conversacional completa.`
            : `Preparei o plano inicial abaixo${
                referencedSkills.length > 0
                  ? ` com a receita ${referencedSkills.map((s) => s.name).join(', ')}`
                  : ''
              }. Envie um vídeo na biblioteca (no Modo Editor) ou clique em "Aprovar e Renderizar" para testar a fila real do FFmpeg.\n\nAtive uma chave BYOA em Agentes & Motor para orquestração conversacional completa.`;
        } else {
          finalContent = `Nenhum provedor BYOA está ativo no momento. As ferramentas locais de biblioteca e FFmpeg já estão prontas (${hasFfmpeg ? 'FFmpeg OK' : 'FFmpeg ausente'}).\n\nConfigure Anthropic, Gemini, OpenAI ou Ollama em Agentes & Motor, ou envie um pedido com @arquivo / /fluxo para gerar um plano de corte.`;
        }
      }

      const nowAgent = new Date().toISOString();
      const agentMsgId = crypto.randomUUID();
      this.db.transaction(() => {
        this.db
          .prepare(
            `INSERT INTO messages (id, conversation_id, role, content, tasks_json, plan_json, plan_status, created_at)
             VALUES (?, ?, 'agent', ?, ?, ?, ?, ?)`
          )
          .run(
            agentMsgId,
            conversation.id,
            finalContent,
            tasks.length > 0 ? JSON.stringify(tasks) : null,
            proposedPlan ? JSON.stringify(proposedPlan) : null,
            proposedPlan ? 'pending' : null,
            nowAgent
          );
        this.db
          .prepare(`UPDATE conversations SET updated_at = ? WHERE id = ?`)
          .run(nowAgent, conversation.id);
      })();

      const agentMessage = mapMessage(
        this.db.prepare(`SELECT * FROM messages WHERE id = ?`).get(agentMsgId) as MessageRow
      );
      this.events.emit('conversation:updated', {
        action: 'message_created',
        conversationId: conversation.id,
        message: agentMessage,
      });
      this.emitStream(conversation.id, {
        phase: 'done',
        tasks,
        content: finalContent,
        plan: proposedPlan,
        message: agentMessage,
      });

      return { userMessage, agentMessage, providerUsed };
    } catch (err) {
      const aborted = (err as Error)?.name === 'AbortError';
      const msg = aborted
        ? 'Execução interrompida pelo usuário.'
        : err instanceof Error
          ? err.message
          : 'Erro inesperado no orquestrador.';
      this.emitStream(conversation.id, {
        phase: 'error',
        tasks,
        error: msg,
      });
      throw err;
    } finally {
      if (this.activeRuns.get(conversation.id) === controller) {
        this.activeRuns.delete(conversation.id);
      }
    }
  }

  approvePlan(params: {
    conversationId: string;
    messageId: string;
  }): { message: Message; jobs: RenderJob[] } {
    const conv = this.db
      .prepare(`SELECT * FROM conversations WHERE id = ?`)
      .get(params.conversationId) as Conversation | undefined;
    if (!conv) {
      throw new Error('CONVERSATION_NOT_FOUND');
    }

    const msgRow = this.db
      .prepare(`SELECT * FROM messages WHERE id = ? AND conversation_id = ?`)
      .get(params.messageId, params.conversationId) as MessageRow | undefined;
    if (!msgRow) {
      throw new Error('MESSAGE_NOT_FOUND');
    }

    const parsedPlan = safeJson<{
      items?: ProposedPlanItem[];
      clips?: ProposedPlanItem[];
      scenes?: ProposedPlanItem[];
    } | null>(msgRow.plan_json, null);

    const items =
      parsedPlan?.items ?? parsedPlan?.clips ?? parsedPlan?.scenes ?? [];
    if (!Array.isArray(items) || items.length === 0) {
      throw new Error('PLAN_EMPTY');
    }

    const now = new Date().toISOString();
    const createdIds: string[] = [];

    const tx = this.db.transaction(() => {
      this.db
        .prepare(`UPDATE messages SET plan_status = 'approved' WHERE id = ?`)
        .run(msgRow.id);
      this.db
        .prepare(`UPDATE conversations SET updated_at = ? WHERE id = ?`)
        .run(now, conv.id);

      const insertJob = this.db.prepare(
        `INSERT INTO render_queue (
          id, conversation_id, engine, title, status, review_status, progress, input_path, output_path, params_json, error_message, created_at, updated_at
        ) VALUES (?, ?, ?, ?, 'queued', 'pending', 0, ?, NULL, ?, NULL, ?, ?)`
      );

      for (const item of items) {
        const jobId = crypto.randomUUID();
        createdIds.push(jobId);

        let inputPath: string | null = item.input_path ?? null;
        if (!inputPath && item.library_item_id) {
          const lib = this.db
            .prepare(`SELECT file_path FROM library_items WHERE id = ? AND engine = ?`)
            .get(item.library_item_id, conv.engine) as { file_path: string | null } | undefined;
          inputPath = lib?.file_path ?? null;
        }
        if (!inputPath && item.handle) {
          const clean = item.handle.replace(/^@+/, '').toLowerCase();
          const lib = this.db
            .prepare(`SELECT file_path FROM library_items WHERE engine = ? AND LOWER(handle) = ?`)
            .get(conv.engine, clean) as { file_path: string | null } | undefined;
          inputPath = lib?.file_path ?? null;
        }

        insertJob.run(
          jobId,
          conv.id,
          conv.engine,
          item.title || 'Corte aprovado',
          inputPath,
          JSON.stringify(item),
          now,
          now
        );
      }
    });
    tx();

    const message = mapMessage(
      this.db.prepare(`SELECT * FROM messages WHERE id = ?`).get(msgRow.id) as MessageRow
    );
    const jobs = createdIds
      .map(
        (id) =>
          this.db.prepare(`SELECT * FROM render_queue WHERE id = ?`).get(id) as
            | QueueRow
            | undefined
      )
      .filter((r): r is QueueRow => Boolean(r))
      .map(mapQueue);

    this.events.emit('conversation:updated', {
      action: 'message_updated',
      conversationId: conv.id,
      message,
    });
    this.events.emit('queue:updated', { action: 'batch_created', count: jobs.length });
    this.queueWorker?.wake();

    return { message, jobs };
  }
}
