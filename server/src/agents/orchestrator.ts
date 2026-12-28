import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type Database from 'better-sqlite3';
import { isFfmpegAvailable, probeMedia } from '../media/ffmpeg.js';
import type { RenderQueueWorker } from '../media/queueWorker.js';
import { resolveSafeStoragePath } from '../config.js';
import type { EventBus } from '../services/events.js';
import { readRawSettings } from '../services/settingsStore.js';
import { discoverMcpTools, callMcpTool } from '../mcp/client.js';
import {
  parseLearnedStylePreset,
  preferencesToPreset,
  stripPresetTag,
} from '../media/styleAnalyzer.js';
import { generateContactSheet, generateVideoProxy } from '../media/visionEngine.js';
import type {
  CaptionSize,
  CaptionStyle,
  ClipMotionOptions,
  ColorGradePreset,
  Conversation,
  EngineId,
  McpServerEntry,
  MemoryItem,
  Message,
  MessageTask,
  MessageUsage,
  MotionTheme,
  PlanStatus,
  RenderJob,
  RenderQualityPreset,
} from '../types.js';
import { parseModelSelection, sendByoaChat, type ByoaMessage } from './byoa.js';
import {
  ECONOMY_PROFILES,
  buildDynamicTurnContext,
  buildStaticSystemPrompt,
  compactToolResult,
  isDeterministicFastPathEligible,
  selectToolsForTurn,
} from './tokenEconomy.js';
import {
  RIG_TOOL_DEFINITIONS,
  executeRigTool,
  forgeSkillOnDemand,
  learnVideoStyleHabit,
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
  usage_json: string | null;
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
    usage: safeJson<MessageUsage | null>(row.usage_json, null),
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
  usage: MessageUsage;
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

const SKILL_STOPWORDS = new Set([
  'com', 'para', 'uma', 'uns', 'umas', 'que', 'esse', 'essa', 'este', 'esta',
  'isso', 'quero', 'faz', 'fazer', 'video', 'videos', 'meu', 'minha', 'como',
  'mais', 'por', 'dos', 'das', 'nos', 'nas', 'sem', 'sobre', 'aqui', 'the',
  'and', 'for', 'with', 'this', 'that', 'make', 'create', 'edit',
]);

const SKILL_INTENT_ALIASES: ReadonlyArray<{ handle: string; patterns: RegExp[] }> = [
  { handle: 'demo_tela_cursor', patterns: [/\b(cursor|clique|cliques|click|demo|tutorial|saas|interface|tela)\b/i] },
  { handle: 'showcase_produto_3d', patterns: [/\b(3d|showcase|perspectiva|tilt|orbit|orbita|produto|app)\b/i] },
  { handle: 'launch_motion_3d', patterns: [/\b(launch|lancamento|teaser|3d|showcase|perspectiva)\b/i] },
  { handle: 'ui_story_vertical', patterns: [/\b(ui\s*story|story|vertical|9[:x]16|reels)\b/i] },
  { handle: 'podcast_clipper', patterns: [/\b(podcast|live|entrevista|cortes?)\b/i] },
  { handle: 'viral_shorts_916', patterns: [/\b(shorts?|reels?|tiktok|vertical|9[:x]16)\b/i] },
  { handle: 'motion_editorial', patterns: [/\b(motion|tipografia|kinetic|editorial|lettering)\b/i] },
  { handle: 'edicao_invisivel', patterns: [/\b(invisivel|pouca edicao|natural|discret[oa]|minim[oa])\b/i] },
  { handle: 'highlight_cirurgico', patterns: [/\b(highlight|cirurgico|melhores momentos)\b/i] },
  { handle: 'vlog_cinema', patterns: [/\b(vlog|cinema|cinematic[oa]?|filme)\b/i] },
  { handle: 'corte_limpo_youtube', patterns: [/\b(youtube|longo|limpo|16[:x]9)\b/i] },
  { handle: 'roblox_story_viral', patterns: [/\b(roblox|gameplay|jogo)\b/i] },
  { handle: 'storytelling_dark', patterns: [/\b(storytelling|dark|misterio|suspense|narracao)\b/i] },
  { handle: 'explicador_2d', patterns: [/\b(explicador|2d|animacao|animad[oa])\b/i] },
  { handle: 'broll_pesquisa_auto', patterns: [/\b(b-?roll|banco de imagem|pesquis[ae]|imagem de apoio|overlay)\b/i] },
  { handle: 'revisao_critico_qa', patterns: [/\b(critico|nota|avaliar|revis[ao]|qualidade|qa)\b/i] },
  { handle: 'composicao_html_hf', patterns: [/\b(hyperframes|html|css|composicao|after effects|quadrado|angulo)\b/i] },
  { handle: 'explicador_hyperframes', patterns: [/\b(hyperframes|por codigo|motion design|after effects|camadas)\b/i] },
];

function tokenizeNormalized(text: string): string[] {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((tok) => tok.length >= 3 && !SKILL_STOPWORDS.has(tok));
}

function autoMatchSkillForPrompt(prompt: string, skills: SkillRow[]): SkillRow | null {
  if (skills.length === 0 || prompt.trim().length < 6) return null;
  const normalizedPrompt = prompt
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
  const promptTokens = new Set(tokenizeNormalized(prompt));
  if (promptTokens.size === 0) return null;

  let best: SkillRow | null = null;
  let bestScore = 0;

  for (const skill of skills) {
    let score = 0;
    const handleLower = skill.handle.toLowerCase();

    for (const alias of SKILL_INTENT_ALIASES) {
      if (alias.handle === handleLower && alias.patterns.some((re) => re.test(normalizedPrompt))) {
        score += 3;
      }
    }

    const titleTokens = new Set([
      ...tokenizeNormalized(skill.handle.replace(/_/g, ' ')),
      ...tokenizeNormalized(skill.name),
    ]);
    for (const tok of titleTokens) {
      if (promptTokens.has(tok)) score += 2;
    }

    const meta = safeJson<Record<string, unknown>>(skill.metadata_json, {});
    const bodyText = `${typeof meta.description === 'string' ? meta.description : ''} ${typeof meta.prompt === 'string' ? meta.prompt : ''}`;
    const bodyTokens = new Set(tokenizeNormalized(bodyText));
    for (const tok of bodyTokens) {
      if (promptTokens.has(tok)) score += 1;
    }

    if (score > bestScore) {
      bestScore = score;
      best = skill;
    }
  }

  return bestScore >= 3 ? best : null;
}

const VALID_OVERLAY_TYPES = new Set([
  'hook_banner',
  'lower_third',
  'callout_badge',
  'chapter_card',
]);

const VALID_MOTION_THEMES = new Set<MotionTheme>([
  'none',
  'kinetic_type',
  'cinema_hairline',
  'highlight_slash',
  'broadcast_lower',
]);

const VALID_CAPTION_STYLES = new Set<CaptionStyle>([
  'whisper_clean',
  'editorial',
  'kinetic_highlight',
  'pop_yellow',
  'clean',
]);

const VALID_COLOR_GRADES = new Set<ColorGradePreset>([
  'natural',
  'clean_punch',
  'film_warm',
  'moody_cinema',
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
  if (typeof src.punchInCuts === 'boolean') preset.punchInCuts = src.punchInCuts;
  if (typeof src.fadeInOut === 'boolean') preset.fadeInOut = src.fadeInOut;
  if (typeof src.keepOriginalAspect === 'boolean') {
    preset.keepOriginalAspect = src.keepOriginalAspect;
  }
  if (typeof src.silenceNoiseDb === 'number' && Number.isFinite(src.silenceNoiseDb)) {
    preset.silenceNoiseDb = src.silenceNoiseDb;
  }
  if (typeof src.minSilenceSec === 'number' && Number.isFinite(src.minSilenceSec)) {
    preset.minSilenceSec = src.minSilenceSec;
  }
  if (typeof src.speechPadSec === 'number' && Number.isFinite(src.speechPadSec)) {
    preset.speechPadSec = src.speechPadSec;
  }
  if (
    src.renderQuality === 'draft' ||
    src.renderQuality === 'standard' ||
    src.renderQuality === 'master'
  ) {
    preset.renderQuality = src.renderQuality as RenderQualityPreset;
  }
  if (
    typeof src.motionTheme === 'string' &&
    VALID_MOTION_THEMES.has(src.motionTheme as MotionTheme)
  ) {
    preset.motionTheme = src.motionTheme as MotionTheme;
  }
  if (
    typeof src.captionStyle === 'string' &&
    VALID_CAPTION_STYLES.has(src.captionStyle as CaptionStyle)
  ) {
    preset.captionStyle = src.captionStyle as CaptionStyle;
  }
  if (src.captionSize === 'sm' || src.captionSize === 'md' || src.captionSize === 'lg') {
    preset.captionSize = src.captionSize as CaptionSize;
  }
  if (
    src.cameraMove === 'static' ||
    src.cameraMove === 'dolly_in' ||
    src.cameraMove === 'pan_left' ||
    src.cameraMove === 'pan_right' ||
    src.cameraMove === 'handheld'
  ) {
    preset.cameraMove = src.cameraMove;
  }
  if (typeof src.voiceEnhance === 'boolean') {
    preset.voiceEnhance = src.voiceEnhance;
  }
  if (typeof src.autoReframe === 'boolean') {
    preset.autoReframe = src.autoReframe;
  }
  if (
    src.overlayEngine === 'auto' ||
    src.overlayEngine === 'ass' ||
    src.overlayEngine === 'commercial_png'
  ) {
    preset.overlayEngine = src.overlayEngine;
  }
  if (
    typeof src.colorGrade === 'string' &&
    VALID_COLOR_GRADES.has(src.colorGrade as ColorGradePreset)
  ) {
    preset.colorGrade = src.colorGrade as ColorGradePreset;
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

const PREFERENCES_CHECKLIST_TEXT = [
  'Modo Preferências — responda tudo em 1 linha (ex.: `1B, 2C M, 3A, 4 9:16`):',
  '1. Corte: A) Natural (pouca edição) | B) Moderado (jump cuts) | C) Highlight rápido',
  '2. Legenda + tam (P/M/G): A) Off | B) Limpa | C) Destaque',
  '3. Efeitos/cor: A) Nenhum (natural) | B) Cinema hairline | C) Highlight slash | D) Tipografia',
  '4. Formato: 9:16 | 16:9 | 1:1 | original',
].join('\n');

function parseCompactPreferencesReply(raw: string): Record<string, string> | null {
  const text = raw.trim();
  const lower = text.toLowerCase();
  const result: Record<string, string> = {};

  // Numeric shorthand: e.g. "1C, 2B M, 3A, 4 9:16"
  const m1 = /\b1\s*[:.)-]?\s*([abc])\b/i.exec(text);
  if (m1) {
    result.tipo_corte =
      m1[1].toLowerCase() === 'a'
        ? 'Natural (pouca edição)'
        : m1[1].toLowerCase() === 'b'
          ? 'Moderado (jump cuts)'
          : 'Highlight rápido';
  }
  const m2 = /\b2\s*[:.)-]?\s*([abc])(?:\s+(p|m|g|sm|md|lg))?\b/i.exec(text);
  if (m2) {
    result.legenda =
      m2[1].toLowerCase() === 'a'
        ? 'Off'
        : m2[1].toLowerCase() === 'b'
          ? 'Limpa (whisper_clean)'
          : 'Destaque (kinetic_highlight)';
    if (m2[2]) {
      const sz = m2[2].toLowerCase();
      result.tamanho_legenda =
        sz === 'p' || sz === 'sm' ? 'sm' : sz === 'g' || sz === 'lg' ? 'lg' : 'md';
    }
  }
  const m3 = /\b3\s*[:.)-]?\s*([abcd])\b/i.exec(text);
  if (m3) {
    const ch = m3[1].toLowerCase();
    result.efeitos =
      ch === 'a'
        ? 'Nenhum (natural)'
        : ch === 'b'
          ? 'Cinema hairline'
          : ch === 'c'
            ? 'Highlight slash'
            : 'Tipografia cinética';
  }
  const m4 = /\b4\s*[:.)-]?\s*(9:16|16:9|1:1|original)\b/i.exec(text);
  if (m4) {
    result.formato = m4[1].toLowerCase();
  }

  // Fallback keyword parsing when user replies in natural Portuguese
  if (!result.tipo_corte) {
    if (/(pouca edi[cç][aã]o|natural|invis[ií]vel)/.test(lower)) result.tipo_corte = 'Natural (pouca edição)';
    else if (/(highlight|cl[ií]max|r[aá]pid)/.test(lower)) result.tipo_corte = 'Highlight rápido';
    else if (/(jump\s*cut|moderad|corte\s+limpo)/.test(lower)) result.tipo_corte = 'Moderado (jump cuts)';
  }
  if (!result.legenda) {
    if (/(sem legenda|legenda\s+off)/.test(lower)) result.legenda = 'Off';
    else if (/(legenda.*destaque|destaque)/.test(lower)) result.legenda = 'Destaque (kinetic_highlight)';
    else if (/(legenda.*limpa|limpa)/.test(lower)) result.legenda = 'Limpa (whisper_clean)';
  }
  if (!result.tamanho_legenda) {
    if (/\btam(?:anho)?\s*[:=]?\s*(p|pequen[oa]|sm)\b/i.test(text)) result.tamanho_legenda = 'sm';
    else if (/\btam(?:anho)?\s*[:=]?\s*(g|grande|lg)\b/i.test(text)) result.tamanho_legenda = 'lg';
    else if (/\btam(?:anho)?\s*[:=]?\s*(m|m[eé]di[oa]|md)\b/i.test(text)) result.tamanho_legenda = 'md';
  }
  if (!result.formato) {
    if (lower.includes('9:16')) result.formato = '9:16';
    else if (lower.includes('16:9')) result.formato = '16:9';
    else if (lower.includes('1:1')) result.formato = '1:1';
    else if (lower.includes('original')) result.formato = 'original';
  }

  return Object.keys(result).length >= 2 ? result : null;
}

function mergeSkillPresetIntoPlan(plan: ProposedPlan, preset: SkillPreset | null): ProposedPlan {
  if (!preset) return plan;
  return {
    ...plan,
    items: plan.items.map((item) => {
      const mergedOverlays =
        item.overlays && item.overlays.length > 0
          ? item.overlays
          : preset.overlays;
      const resolvedOverlays = mergedOverlays?.map((ov) => ({
        ...ov,
        text: ov.text.replace(/\{\{TITLE\}\}/g, item.title.slice(0, 42)),
      }));
      return {
        ...preset,
        ...item,
        format: item.format ?? preset.format,
        ...(resolvedOverlays && resolvedOverlays.length > 0
          ? { overlays: resolvedOverlays }
          : {}),
      };
    }),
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

    const runStartedAt = Date.now();
    try {
      this.emitStream(conversation.id, { phase: 'started', tasks: [] });

      const settings = readRawSettings(this.db);
      const economyMode = settings.token_economy ?? 'balanced';
      const profile = ECONOMY_PROFILES[economyMode];
      const modelSelection = parseModelSelection(input.model, settings);

      const usageAcc: MessageUsage = {
        inputTokens: 0,
        outputTokens: 0,
        cachedTokens: 0,
        totalTokens: 0,
        durationMs: 0,
        llmCalls: 0,
        economyMode,
      };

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

      // Gather context trimmed per economy profile
      const preferences = this.db
        .prepare(
          `SELECT key, value FROM preferences
           WHERE engine = ? AND (conversation_id = ? OR conversation_id IS NULL)`
        )
        .all(conversation.engine, conversation.id) as Array<{ key: string; value: string }>;

      const libraryItems = this.db
        .prepare(
          `SELECT id, category, name, handle, file_path, metadata_json FROM library_items
           WHERE engine = ? ORDER BY created_at DESC LIMIT ?`
        )
        .all(conversation.engine, profile.libraryLimit) as Array<{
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
           LIMIT ?`
        )
        .all(conversation.engine, profile.memoryLimit) as MemoryRow[];
      if (memoryRows.length > 0) {
        const usedAt = new Date().toISOString();
        const touchMem = this.db.prepare(`UPDATE memories SET last_used_at = ? WHERE id = ?`);
        for (const mem of memoryRows) {
          touchMem.run(usedAt, mem.id);
        }
      }

      // Resolve referenced @skill handles from active engine (with Lazy Auto-Forge from memories)
      const referencedSkills: Array<{
        handle: string;
        name: string;
        prompt: string;
        editLevel?: string;
        preset: SkillPreset | null;
      }> = [];
      let mergedSkillPreset: SkillPreset = {};
      let hasSkillPreset = false;
      for (const h of handles) {
        const lowerHandle = h.toLowerCase();
        let found = this.db
          .prepare(
            `SELECT id, name, handle, category, metadata_json FROM library_items
             WHERE engine = ? AND LOWER(handle) = ?
               AND category IN ('cut_skills', 'creation_skills', 'styles')`
          )
          .get(conversation.engine, lowerHandle) as SkillRow | undefined;

        // Lazy Auto-Forge: if @handle matches a learned style habit in memories, materialize it on demand
        if (!found) {
          const memHabit = this.db
            .prepare(
              `SELECT key, content FROM memories
               WHERE engine IN (?, 'global')
                 AND (LOWER(key) = ? OR LOWER(key) = ?)
                 AND content LIKE '%[preset:%'
               ORDER BY CASE WHEN engine = ? THEN 0 ELSE 1 END, updated_at DESC
               LIMIT 1`
            )
            .get(
              conversation.engine,
              lowerHandle,
              `estilo_${lowerHandle}`,
              conversation.engine
            ) as { key: string; content: string } | undefined;

          if (memHabit && parseLearnedStylePreset(memHabit.content)) {
            const forged = forgeSkillOnDemand({
              db: this.db,
              events: this.events,
              engine: conversation.engine,
              name: memHabit.key
                .replace(/^estilo_/i, '')
                .replace(/_/g, ' ')
                .replace(/\b\w/g, (c) => c.toUpperCase()),
              handle: memHabit.key,
              description: stripPresetTag(memHabit.content).slice(0, 220),
              sourceMemoryKey: memHabit.key,
              conversationId: conversation.id,
            });
            if (forged.ok) {
              pushTask({
                id: `t-forge-${forged.item.handle}`,
                label: 'skill_forge',
                status: 'completed',
                detail: `@${forged.item.handle} (sob demanda)`,
              });
              found = {
                id: forged.item.id,
                name: forged.item.name,
                handle: forged.item.handle,
                category: forged.item.category,
                metadata_json: JSON.stringify(forged.item.metadata),
              };
            }
          }
        }

        if (!found) continue;
        const meta = safeJson<Record<string, unknown>>(found.metadata_json, {});
        const preset = normalizeSkillPreset(meta.preset);
        referencedSkills.push({
          handle: found.handle,
          name: found.name,
          prompt: typeof meta.prompt === 'string' ? meta.prompt : '',
          editLevel: typeof meta.editLevel === 'string' ? meta.editLevel : undefined,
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

      // Auto-select the best matching skill for the active engine when user did not type @skill
      if (referencedSkills.length === 0) {
        const engineSkills = this.db
          .prepare(
            `SELECT id, name, handle, category, metadata_json FROM library_items
             WHERE engine = ?
               AND category IN ('cut_skills', 'creation_skills', 'styles')`
          )
          .all(conversation.engine) as SkillRow[];
        const autoSkill = autoMatchSkillForPrompt(input.content, engineSkills);
        if (autoSkill) {
          const meta = safeJson<Record<string, unknown>>(autoSkill.metadata_json, {});
          const preset = normalizeSkillPreset(meta.preset);
          referencedSkills.push({
            handle: autoSkill.handle,
            name: autoSkill.name,
            prompt: typeof meta.prompt === 'string' ? meta.prompt : '',
            editLevel: typeof meta.editLevel === 'string' ? meta.editLevel : undefined,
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
          pushTask({
            id: `t-auto-skill-${autoSkill.handle}`,
            label: 'auto_skill',
            status: 'completed',
            detail: `@${autoSkill.handle} (automática)`,
          });
        }
      }

      // Preferences baseline: user's Modo Preferências shapes plans automatically; explicit @skill overrides it
      const prefPreset = preferencesToPreset(preferences);
      const hasPrefPreset = Object.keys(prefPreset).length > 0;
      const activeSkillPreset: SkillPreset | null =
        hasPrefPreset || hasSkillPreset
          ? {
              ...prefPreset,
              ...mergedSkillPreset,
              overlays:
                mergedSkillPreset.overlays && mergedSkillPreset.overlays.length > 0
                  ? mergedSkillPreset.overlays
                  : prefPreset.overlays,
            }
          : null;

      // Resolve target video early for pre-flight FFmpeg inspection (0 LLM tokens)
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

      const enabledSubagents = settings.subagents
        .filter((sa) => sa.enabled)
        .map((sa) => sa.name);

      const isPrefsChecklistTrigger =
        /^(\/prefer[eê]ncias|modo prefer[eê]ncias|configurar meu jeito)\b/i.test(trimmed);
      const isLearnStyleTrigger = /^Aprender\s+estilo\s+d[eo]\s+@[a-z0-9_]+/i.test(trimmed);

      // Check if user is replying compactly right after a Modo Preferências checklist
      const lastAgentMsg = this.db
        .prepare(
          `SELECT content FROM messages WHERE conversation_id = ? AND role = 'agent' ORDER BY created_at DESC LIMIT 1`
        )
        .get(conversation.id) as { content: string } | undefined;
      const compactPrefsReply =
        !isPrefsChecklistTrigger &&
        !isLearnStyleTrigger &&
        !workflow &&
        (lastAgentMsg?.content?.includes('Modo Preferências') ||
          /\b1\s*[:.)-]?\s*[abc]\b/i.test(trimmed))
          ? parseCompactPreferencesReply(trimmed)
          : null;

      const forceLocalAction =
        isPrefsChecklistTrigger || isLearnStyleTrigger || Boolean(compactPrefsReply);

      const useFastPath =
        forceLocalAction ||
        (profile.allowZeroTokenFastPath &&
          isDeterministicFastPathEligible(trimmed, {
            hasWorkflow: Boolean(workflow),
            hasReferencedSkill: referencedSkills.length > 0,
            hasVideo: Boolean(targetVideo),
          }));

      const needsPreflight =
        !forceLocalAction &&
        Boolean(targetVideo?.file_path) &&
        (Boolean(workflow) ||
          referencedSkills.length > 0 ||
          /(cort|short|highlight|sil[eê]ncio|edita|plano|clipe|podcast|vlog|natural)/i.test(trimmed));

      let preflightHooks: Array<{
        title: string;
        start: string;
        end: string;
        reason: string;
      }> = [];
      let preflightSilenceCount = 0;
      let preflightDuration = 0;
      let preflightSummary: string | null = null;
      const hasFfmpeg = await isFfmpegAvailable();

      if (needsPreflight && targetVideo?.file_path && hasFfmpeg) {
        pushTask({
          id: 't-preflight',
          label: 'preflight_ffmpeg',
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
        preflightSilenceCount = Number(silRes.silence_count ?? 0);
        preflightDuration = Number(silRes.duration_sec ?? 0);
        preflightHooks = Array.isArray(silRes.hooks) ? (silRes.hooks as any[]) : [];
        preflightSummary = `@${targetVideo.handle} dur=${preflightDuration.toFixed(1)}s silencios=${preflightSilenceCount} ganchos=${preflightHooks.length}`;
        pushTask({
          id: 't-preflight',
          label: 'preflight_ffmpeg',
          status: 'completed',
          detail: `${preflightDuration.toFixed(1)}s • ${preflightSilenceCount} sil.`,
        });
      }

      if (modelSelection.configured && !useFastPath) {
        providerUsed = `${modelSelection.provider}:${modelSelection.model}`;

        const externalMcp = await this.loadExternalMcpTools(
          settings.connectors.mcpServers ?? []
        );
        const combinedTools: RigToolDefinition[] = [
          ...RIG_TOOL_DEFINITIONS,
          ...externalMcp.definitions,
        ];
        const prunedTools = selectToolsForTurn(combinedTools, {
          engine: conversation.engine,
          userText: trimmed,
          hasVideo: Boolean(targetVideo),
          economyMode,
        });

        const historyRows = this.db
          .prepare(
            `SELECT role, content FROM messages WHERE conversation_id = ? ORDER BY created_at DESC LIMIT ?`
          )
          .all(conversation.id, profile.historyLimit) as Array<{ role: string; content: string }>;
        historyRows.reverse();

        const staticPrefix = buildStaticSystemPrompt();
        let visionNote = '';
        let attachedImages: Array<{ mimeType: string; base64: string }> | undefined;
        let attachedVideos: Array<{ mimeType: string; base64: string }> | undefined;
        const tempVisionFiles: string[] = [];

        const visualIntent =
          /(olh|ver|assist|visual|cena|enquadr|b-?roll|reframe|rosto|frame|hook|analis|rea[cç][aã]o|timing)/i.test(
            trimmed
          );
        const shouldAttachVision =
          Boolean(targetVideo?.file_path) &&
          hasFfmpeg &&
          (economyMode !== 'ultra_eco' || visualIntent);

        if (shouldAttachVision && targetVideo?.file_path) {
          const fullVideoPath = resolveSafeStoragePath(this.storageDir, targetVideo.file_path);
          if (fullVideoPath && fs.existsSync(fullVideoPath)) {
            const wantsGeminiVideo =
              modelSelection.provider === 'gemini' &&
              modelSelection.authMode === 'api_key' &&
              (economyMode === 'quality' ||
                /(assist|ver o v[ií]deo|rea[cç][aã]o|timing)/i.test(trimmed));

            if (wantsGeminiVideo) {
              try {
                pushTask({
                  id: 't-vision',
                  label: 'vision_gemini_video',
                  status: 'running',
                  detail: '360p 2fps',
                });
                const proxyPath = path.join(
                  os.tmpdir(),
                  `rig-vproxy-${crypto.randomUUID()}.mp4`
                );
                tempVisionFiles.push(proxyPath);
                const proxy = await generateVideoProxy(fullVideoPath, proxyPath, 90);
                if (proxy.sizeBytes > 0 && proxy.sizeBytes <= 12 * 1024 * 1024) {
                  attachedVideos = [
                    {
                      mimeType: 'video/mp4',
                      base64: fs.readFileSync(proxyPath).toString('base64'),
                    },
                  ];
                  visionNote = `VISÃO ATIVA: proxy de vídeo 360p/2fps (${proxy.durationSec}s) anexado à mensagem do usuário.`;
                  pushTask({
                    id: 't-vision',
                    label: 'vision_gemini_video',
                    status: 'completed',
                    detail: `${proxy.durationSec}s • ${Math.round(proxy.sizeBytes / 1024)} KB`,
                  });
                } else {
                  pushTask({
                    id: 't-vision',
                    label: 'vision_gemini_video',
                    status: 'failed',
                    detail: 'proxy acima do limite',
                  });
                }
              } catch {
                pushTask({
                  id: 't-vision',
                  label: 'vision_gemini_video',
                  status: 'failed',
                  detail: 'fallback texto',
                });
              }
            }

            if (!attachedVideos && !attachedImages) {
              try {
                const cols = economyMode === 'quality' ? 4 : 3;
                const rows = economyMode === 'quality' ? 3 : 2;
                pushTask({
                  id: 't-vision',
                  label: 'vision_contact_sheet',
                  status: 'running',
                  detail: `${cols}x${rows} c/ timecode`,
                });
                const sheetPath = path.join(
                  os.tmpdir(),
                  `rig-csheet-${crypto.randomUUID()}.jpg`
                );
                tempVisionFiles.push(sheetPath);
                const sheet = await generateContactSheet(fullVideoPath, sheetPath, cols, rows);
                if (sheet.sizeBytes > 0 && sheet.sizeBytes <= 500 * 1024) {
                  attachedImages = [
                    {
                      mimeType: 'image/jpeg',
                      base64: fs.readFileSync(sheetPath).toString('base64'),
                    },
                  ];
                  const tcList = sheet.timestampsSec.map((s) => `${Math.round(s)}s`).join(', ');
                  visionNote = `VISÃO ATIVA: grade ${cols}x${rows} com timecodes anexada (${tcList}).`;
                  pushTask({
                    id: 't-vision',
                    label: 'vision_contact_sheet',
                    status: 'completed',
                    detail: `${sheet.frameCount} quadros c/ timecode`,
                  });
                }
              } catch {
                pushTask({
                  id: 't-vision',
                  label: 'vision_contact_sheet',
                  status: 'failed',
                  detail: 'indisponível',
                });
              }
            }
          }
        }

        const dynamicContext = buildDynamicTurnContext({
          engine: conversation.engine,
          submode: conversation.submode,
          enabledSubagents,
          memories: memoryRows,
          preferences,
          libraryItems,
          referencedSkills,
          workflowSummary: workflow
            ? `${workflow.slash_command} (${workflow.name}): ${workflow.steps_json}`
            : null,
          preflightSummary: [preflightSummary, visionNote].filter(Boolean).join(' | ') || null,
          externalMcpToolNames: externalMcp.definitions.map((d) => d.name),
        });

        const chatMessages: ByoaMessage[] = [
          { role: 'system', content: staticPrefix },
          { role: 'system', content: dynamicContext },
          ...historyRows.map((h) => ({
            role: (h.role === 'user' ? 'user' : 'assistant') as 'user' | 'assistant',
            content:
              h.content.length > profile.maxMsgChars
                ? `${h.content.slice(0, profile.maxMsgChars)}…`
                : h.content,
          })),
        ];

        if (attachedImages || attachedVideos) {
          for (let i = chatMessages.length - 1; i >= 0; i -= 1) {
            if (chatMessages[i].role === 'user') {
              if (attachedImages) chatMessages[i].images = attachedImages;
              if (attachedVideos) chatMessages[i].videos = attachedVideos;
              break;
            }
          }
        }

        try {
          for (let iter = 0; iter < profile.maxIterations; iter += 1) {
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
              maxTokens: profile.maxTokens,
              staticSystemPrefix: staticPrefix,
              messages: chatMessages,
              tools: prunedTools,
              signal: controller.signal,
            });

            usageAcc.llmCalls += 1;
            if (response.usage) {
              usageAcc.inputTokens += response.usage.inputTokens;
              usageAcc.outputTokens += response.usage.outputTokens;
              usageAcc.cachedTokens += response.usage.cachedTokens;
              if (response.usage.estimated) usageAcc.estimated = true;
            }

            if (response.toolCalls.length === 0) {
              finalContent = response.content.trim();
              break;
            }

            chatMessages.push({
              role: 'assistant',
              content: response.content,
              toolCalls: response.toolCalls,
            });

            const pendingVisionImages: Array<{ mimeType: string; base64: string }> = [];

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

              // Capture real contact sheet pixels from inspect_video_frames without leaking internal path
              if (
                tc.name === 'inspect_video_frames' &&
                result.ok === true &&
                typeof result.contactSheetPath === 'string'
              ) {
                const sheetAbs = result.contactSheetPath;
                delete result.contactSheetPath;
                try {
                  if (fs.existsSync(sheetAbs) && fs.statSync(sheetAbs).size <= 500 * 1024) {
                    pendingVisionImages.push({
                      mimeType: 'image/jpeg',
                      base64: fs.readFileSync(sheetAbs).toString('base64'),
                    });
                  }
                } catch {
                  // Ignore read errors
                }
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

              const compacted = compactToolResult(tc.name, result, economyMode);
              chatMessages.push({
                role: 'tool',
                toolCallId: tc.id,
                toolName: tc.name,
                content: JSON.stringify(compacted),
              });
            }

            if (pendingVisionImages.length > 0) {
              chatMessages.push({
                role: 'user',
                content:
                  'Grade de frames com timecodes do vídeo inspecionado (use o que você vê para propor os cortes):',
                images: pendingVisionImages,
              });
            }

            if (response.content.trim()) {
              finalContent = response.content.trim();
            }
          }
        } finally {
          for (const fp of tempVisionFiles) {
            if (fs.existsSync(fp)) {
              try {
                fs.unlinkSync(fp);
              } catch {
                // Ignore temp vision cleanup failure
              }
            }
          }
        }

        if (!finalContent) {
          finalContent = proposedPlan
            ? 'Plano preparado com base nas ferramentas executadas. Revise os itens abaixo e clique em "Aprovar e Renderizar" para iniciar a fila do FFmpeg.'
            : 'Etapas concluídas.';
        }
      } else {
        // Local deterministic sub-agent inspection OR ultra_eco Zero-Token Fast-Path
        if (useFastPath) {
          usageAcc.zeroTokenFastPath = true;
          providerUsed = 'local-fast-path';
        }

        if (isPrefsChecklistTrigger) {
          pushTask({
            id: 't-prefs-mode',
            label: 'modo_preferencias',
            status: 'completed',
            detail: 'checklist 4 linhas (0 tok)',
          });
          finalContent = PREFERENCES_CHECKLIST_TEXT;
        } else if (compactPrefsReply) {
          pushTask({
            id: 't-prefs-save',
            label: 'save_preferences',
            status: 'running',
            detail: `${Object.keys(compactPrefsReply).length} item(s)`,
          });
          await executeRigTool(
            'save_preferences',
            { preferences: compactPrefsReply },
            {
              db: this.db,
              storageDir: this.storageDir,
              events: this.events,
              engine: conversation.engine,
              conversationId: conversation.id,
              allowRender: false,
            }
          );
          const summaryStr = Object.entries(compactPrefsReply)
            .map(([k, v]) => `${k}=${v}`)
            .join(', ');
          await executeRigTool(
            'remember_memory',
            {
              category: 'preference',
              key: 'jeito_edicao',
              content: `Preferências rápidas: ${summaryStr}`,
              pinned: true,
              engine: conversation.engine,
            },
            {
              db: this.db,
              storageDir: this.storageDir,
              events: this.events,
              engine: conversation.engine,
              conversationId: conversation.id,
              allowRender: false,
            }
          );
          pushTask({
            id: 't-prefs-save',
            label: 'save_preferences',
            status: 'completed',
            detail: summaryStr.slice(0, 64),
          });
          finalContent = `Preferências salvas no painel direito e na Memória Longa (0 tokens):\n${Object.entries(
            compactPrefsReply
          )
            .map(([k, v]) => `• ${k}: ${v}`)
            .join('\n')}\n\nPróximos planos já vão usar esse perfil automaticamente.`;
        } else if (isLearnStyleTrigger) {
          pushTask({ id: 't-learn-cuts', label: 'aprendiz_cortes', status: 'running' });
          pushTask({ id: 't-learn-fx', label: 'aprendiz_efeitos', status: 'running' });
          pushTask({ id: 't-learn-aud', label: 'aprendiz_audio', status: 'running' });
          const learned = await learnVideoStyleHabit({
            db: this.db,
            storageDir: this.storageDir,
            events: this.events,
            engine: conversation.engine,
            fileId: targetVideo?.id ?? primaryHandle,
            saveAsSkill: false,
            signal: controller.signal,
          });
          if (learned.ok) {
            pushTask({
              id: 't-learn-cuts',
              label: 'aprendiz_cortes',
              status: 'completed',
              detail: `${learned.blueprint.metrics.cutsPerMinute}/min`,
            });
            pushTask({
              id: 't-learn-fx',
              label: 'aprendiz_efeitos',
              status: 'completed',
              detail: `${learned.blueprint.suggestedPreset.colorGrade ?? 'natural'} / ${learned.blueprint.suggestedPreset.motionTheme ?? 'none'}`,
            });
            pushTask({
              id: 't-learn-aud',
              label: 'aprendiz_audio',
              status: 'completed',
              detail:
                learned.blueprint.metrics.meanVolumeDb !== null
                  ? `${learned.blueprint.metrics.meanVolumeDb} dB`
                  : 'sem áudio',
            });
            finalContent = [
              `Sub-agentes analisaram ${targetVideo ? `@${targetVideo.handle}` : 'o vídeo'} (0 tokens):`,
              `• Cortes: ${learned.blueprint.subagentFindings.cuts}`,
              `• Efeitos/Cor: ${learned.blueprint.subagentFindings.effects}`,
              `• Áudio: ${learned.blueprint.subagentFindings.audio}`,
              '',
              `Hábito leve salvo na Memória Longa como \`${learned.blueprint.styleKey}\`. Nenhuma skill foi criada ainda — quando quiser usar, chame \`@${learned.blueprint.styleKey}\` no chat (criação sob demanda) ou clique em "Criar Skill".`,
            ].join('\n');
          } else {
            pushTask({ id: 't-learn-cuts', label: 'aprendiz_cortes', status: 'failed', detail: learned.error });
            pushTask({ id: 't-learn-fx', label: 'aprendiz_efeitos', status: 'failed' });
            pushTask({ id: 't-learn-aud', label: 'aprendiz_audio', status: 'failed' });
            finalContent = `Não consegui analisar o vídeo: ${learned.error}`;
          }
        } else {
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

        let detectedHooks = preflightHooks;
        let silenceCount = preflightSilenceCount;
        let probedDuration = preflightDuration;

        if (!needsPreflight && targetVideo?.file_path && hasFfmpeg) {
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
        } else if (!needsPreflight && targetVideo?.file_path) {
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
                  format:
                    activeSkillPreset?.format ?? (conversation.engine === 'editor' ? '9:16' : '16:9'),
                  notes: hook.reason,
                  ...(targetVideo ? { handle: `@${targetVideo.handle}`, library_item_id: targetVideo.id } : {}),
                }))
              : steps.map((s) => ({
                  ...(activeSkillPreset ?? {}),
                  title: s.label,
                  format:
                    activeSkillPreset?.format ?? (conversation.engine === 'editor' ? '9:16' : '16:9'),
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
          finalContent = `Fluxo ${workflow.slash_command} preparado${
            useFastPath ? ' via atalho local (0 tokens)' : ' com ferramentas locais'
          }.${
            targetVideo
              ? ` Vídeo: @${targetVideo.handle} (${probedDuration.toFixed(1)}s, ${silenceCount} silêncio(s)).`
              : ''
          }${
            referencedSkills.length > 0
              ? ` Receita: ${referencedSkills.map((s) => s.name).join(', ')}.`
              : ''
          }\n\nRevise o plano abaixo e clique em "Aprovar e Renderizar".`;
        } else if (
          detectedHooks.length > 0 ||
          referencedSkills.length > 0 ||
          /(plano|cortes?|shorts?|highlight|roteiro|cenas?|editar|criar|gerar|viral|motion|legenda|vlog|natural)/i.test(trimmed)
        ) {
          const planItems: ProposedPlanItem[] =
            detectedHooks.length > 0
              ? detectedHooks.slice(0, 3).map((hook) => ({
                  ...(activeSkillPreset ?? {}),
                  title: hook.title,
                  start: hook.start,
                  end: hook.end,
                  format:
                    activeSkillPreset?.format ?? (conversation.engine === 'editor' ? '9:16' : '16:9'),
                  notes: hook.reason,
                  ...(targetVideo ? { handle: `@${targetVideo.handle}`, library_item_id: targetVideo.id } : {}),
                }))
              : conversation.engine === 'editor'
                ? [
                    {
                      ...(activeSkillPreset ?? {}),
                      title: referencedSkills[0]?.name
                        ? `Corte #1 — ${referencedSkills[0].name}`
                        : 'Corte #1 — Trecho principal',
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
                        : 'Cena #1 — Abertura',
                      start: '00:00:00',
                      end: '00:00:04',
                      format: activeSkillPreset?.format ?? '9:16',
                      notes: 'Renderização de card H.264/AAC via FFmpeg',
                    },
                  ];

          await executeRigTool(
            'propose_edit_plan',
            {
              summary: useFastPath
                ? 'Plano gerado localmente (0 tokens) com receita pronta.'
                : 'Plano local preparado via FFmpeg/biblioteca. Aguardando aprovação.',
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
            ? `Analisei @${targetVideo.handle} localmente (${probedDuration.toFixed(1)}s, ${silenceCount} silêncio(s))${
                referencedSkills.length > 0
                  ? ` com ${referencedSkills.map((s) => s.name).join(', ')}`
                  : ''
              }${useFastPath ? ' — 0 tokens gastos' : ''}.\n\nAjuste os controles abaixo se desejar e clique em "Aprovar e Renderizar".`
            : `Preparei o plano inicial abaixo${
                referencedSkills.length > 0
                  ? ` com a receita ${referencedSkills.map((s) => s.name).join(', ')}`
                  : ''
              }${useFastPath ? ' (0 tokens gastos)' : ''}. Envie um vídeo na biblioteca ou clique em "Aprovar e Renderizar".`;
        } else {
          finalContent = `Nenhum provedor BYOA está ativo no momento. As ferramentas locais de biblioteca e FFmpeg já estão prontas (${hasFfmpeg ? 'FFmpeg OK' : 'FFmpeg ausente'}).\n\nConfigure Anthropic, Gemini, OpenAI, OpenCode ou Ollama em Agentes & Motor, ou clique em uma receita pronta.`;
        }
        }
      }

      usageAcc.totalTokens = usageAcc.inputTokens + usageAcc.outputTokens;
      usageAcc.durationMs = Date.now() - runStartedAt;

      const nowAgent = new Date().toISOString();
      const agentMsgId = crypto.randomUUID();
      this.db.transaction(() => {
        this.db
          .prepare(
            `INSERT INTO messages (id, conversation_id, role, content, tasks_json, plan_json, plan_status, usage_json, created_at)
             VALUES (?, ?, 'agent', ?, ?, ?, ?, ?, ?)`
          )
          .run(
            agentMsgId,
            conversation.id,
            finalContent,
            tasks.length > 0 ? JSON.stringify(tasks) : null,
            proposedPlan ? JSON.stringify(proposedPlan) : null,
            proposedPlan ? 'pending' : null,
            JSON.stringify(usageAcc),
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

      return { userMessage, agentMessage, providerUsed, usage: usageAcc };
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
