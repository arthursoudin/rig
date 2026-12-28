import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type Database from 'better-sqlite3';
import { resolveSafeStoragePath } from '../config.js';
import { analyzeVideoDossier } from '../media/analyzer.js';
import { searchBroll } from '../media/broll.js';
import { critiqueRenderedVideo } from '../media/critic.js';
import {
  detectSilences,
  extractFrames,
  formatSecondsToTimecode,
  isFfmpegAvailable,
  probeMedia,
} from '../media/ffmpeg.js';
import {
  generateDesignAsset,
  type FlowAssetKind,
} from '../media/flowStudio.js';
import {
  renderHyperframesComposition,
  type HyperframesTrackItem,
} from '../media/hyperframes.js';
import {
  analyzeVideoStyle,
  formatLearnedStyleMemory,
  parseLearnedStylePreset,
  preferencesToPreset,
} from '../media/styleAnalyzer.js';
import { buildFcpxml, buildOtio } from '../media/timelineExport.js';
import { generateTtsAudio } from '../media/tts.js';
import {
  detectDynamicReframeTrack,
  generateContactSheet,
} from '../media/visionEngine.js';
import { transcribeAudio, type WhisperTranscriptSegment } from '../media/whisper.js';
import type { EventBus } from '../services/events.js';
import { readRawSettings } from '../services/settingsStore.js';
import type {
  CameraMove,
  CaptionSize,
  ClipMotionOptions,
  EditLevel,
  EngineId,
  LearnedStyleBlueprint,
  LibraryCategory,
  LibraryItem,
  MemoryCategory,
  MemoryScope,
  MotionGraphicOverlay,
} from '../types.js';

export interface RigToolDefinition {
  name: string;
  description: string;
  parameters: {
    type: 'object';
    properties: Record<string, { type: string; description: string }>;
    required: string[];
  };
}

/**
 * Ferramentas reais expostas a qualquer modelo BYOA conectado.
 */
export const RIG_TOOL_DEFINITIONS: ReadonlyArray<RigToolDefinition> = [
  {
    name: 'save_preferences',
    description: 'Salva preferências da sessão no painel direito.',
    parameters: {
      type: 'object',
      properties: {
        preferences: { type: 'object', description: 'Chave-valor.' },
      },
      required: ['preferences'],
    },
  },
  {
    name: 'transcribe_video',
    description: 'Transcreve áudio com timestamps (Whisper).',
    parameters: {
      type: 'object',
      properties: {
        file_id: { type: 'string', description: 'ID ou @handle do vídeo.' },
      },
      required: ['file_id'],
    },
  },
  {
    name: 'detect_silence_and_hooks',
    description: 'Detecta silêncios e trechos ativos via FFmpeg.',
    parameters: {
      type: 'object',
      properties: {
        transcript_id: { type: 'string', description: 'ID transcrição (opcional).' },
        file_id: { type: 'string', description: 'ID ou @handle.' },
        mode: { type: 'string', description: 'Submodo (shorts, clipper, long).' },
      },
      required: ['mode'],
    },
  },
  {
    name: 'propose_edit_plan',
    description: 'Envia plano para aprovação antes de renderizar.',
    parameters: {
      type: 'object',
      properties: {
        summary: { type: 'string', description: 'Resumo curto.' },
        clips_or_scenes: {
          type: 'array',
          description:
            'Itens com title, start, end, format, notes, handle/library_item_id, removeSilences, punchInCuts, motionTheme, captionStyle, captionSize (sm|md|lg), colorGrade, normalizeAudio, keepOriginalAspect.',
        },
      },
      required: ['clips_or_scenes'],
    },
  },
  {
    name: 'enqueue_render',
    description: 'Enfileira job no FFmpeg (bloqueado sem aprovação).',
    parameters: {
      type: 'object',
      properties: {
        job_params: { type: 'object', description: 'Parâmetros do render.' },
      },
      required: ['job_params'],
    },
  },
  {
    name: 'list_library',
    description: 'Lista itens/skills do motor ativo.',
    parameters: {
      type: 'object',
      properties: {
        engine: { type: 'string', description: 'editor ou creator.' },
        category: { type: 'string', description: 'Categoria opcional.' },
      },
      required: ['engine'],
    },
  },
  {
    name: 'remember_memory',
    description: 'Salva memória persistente (style/brand/audience/preference/fact/feedback).',
    parameters: {
      type: 'object',
      properties: {
        category: { type: 'string', description: 'Categoria.' },
        key: { type: 'string', description: 'Chave curta.' },
        content: { type: 'string', description: 'Regra.' },
        pinned: { type: 'boolean', description: 'Fixar?' },
        engine: { type: 'string', description: 'editor|creator|global.' },
      },
      required: ['category', 'key', 'content'],
    },
  },
  {
    name: 'recall_memory',
    description: 'Busca memórias de longo prazo.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Termo opcional.' },
        category: { type: 'string', description: 'Categoria opcional.' },
      },
      required: [],
    },
  },
  {
    name: 'extract_frames',
    description: 'Extrai frames JPEG de um vídeo.',
    parameters: {
      type: 'object',
      properties: {
        file_id: { type: 'string', description: 'ID ou @handle.' },
        count: { type: 'number', description: '1-12 (padrão 4).' },
      },
      required: ['file_id'],
    },
  },
  {
    name: 'save_timeline',
    description: 'Salva versão da timeline/EDL.',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Título.' },
        tracks: { type: 'object', description: 'Faixas JSON.' },
      },
      required: ['title', 'tracks'],
    },
  },
  {
    name: 'generate_tts',
    description: 'Gera narração TTS e salva em Vozes.',
    parameters: {
      type: 'object',
      properties: {
        text: { type: 'string', description: 'Texto.' },
        voice: { type: 'string', description: 'Voz opcional.' },
      },
      required: ['text'],
    },
  },
  {
    name: 'learn_video_style',
    description:
      'Analisa vídeo via sub-agentes FFmpeg (cortes, efeitos, áudio) e salva hábito leve na memória sem criar skill até ser chamada.',
    parameters: {
      type: 'object',
      properties: {
        file_id: { type: 'string', description: 'ID ou @handle do vídeo.' },
        style_name: { type: 'string', description: 'Nome opcional do hábito.' },
        save_as_skill: { type: 'boolean', description: 'Criar @skill agora? Padrão false.' },
      },
      required: [],
    },
  },
  {
    name: 'forge_skill',
    description:
      'Materializa uma @skill sob demanda a partir de hábito na memória, preferências atuais ou preset.',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Nome da skill.' },
        handle: { type: 'string', description: 'Atalho @handle opcional.' },
        description: { type: 'string', description: 'Descrição curta.' },
        source_memory_key: { type: 'string', description: 'Chave de hábito salvo em memórias.' },
        preset: { type: 'object', description: 'Preset opcional.' },
      },
      required: ['name'],
    },
  },
  {
    name: 'generate_design_asset',
    description:
      'Gera storyboard, ingrediente visual, card de título ou moodboard estilo Flow (Gemini ou SVG editorial local) e salva na biblioteca.',
    parameters: {
      type: 'object',
      properties: {
        kind: { type: 'string', description: 'storyboard_frame | ingredient | title_card | moodboard' },
        prompt: { type: 'string', description: 'Descrição visual.' },
        title: { type: 'string', description: 'Título opcional.' },
        aspect: { type: 'string', description: '9:16 | 16:9 | 1:1' },
      },
      required: ['kind', 'prompt'],
    },
  },
  {
    name: 'inspect_video_frames',
    description:
      'Gera contact sheet 3x2 (baixo custo) e detecta o foco horizontal (auto-reframe) para vídeos 16:9 -> 9:16.',
    parameters: {
      type: 'object',
      properties: {
        file_id: { type: 'string', description: 'ID ou @handle do vídeo.' },
      },
      required: ['file_id'],
    },
  },
  {
    name: 'export_editable_timeline',
    description:
      'Exporta os clipes da fila como timeline editável FCPXML 1.10 (DaVinci/Premiere/FCP) ou OpenTimelineIO (.otio).',
    parameters: {
      type: 'object',
      properties: {
        format: { type: 'string', description: 'fcpxml | otio' },
        job_ids: { type: 'array', description: 'IDs opcionais de jobs da fila.' },
      },
      required: [],
    },
  },
  {
    name: 'search_broll',
    description:
      'Busca vídeos de apoio (B-roll) na biblioteca local e, se configurada, na API Pexels.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Termo de busca.' },
        orientation: { type: 'string', description: 'portrait | landscape | square' },
      },
      required: ['query'],
    },
  },
  {
    name: 'render_3d_ui_showcase',
    description:
      'Prepara (ou renderiza após aprovação) uma cena 3D de apresentação de tela/produto com inclinação perspectiva, brilho suave, cursor animado clicando e zoom de mola.',
    parameters: {
      type: 'object',
      properties: {
        file_id: { type: 'string', description: 'ID ou @handle do vídeo ou print na biblioteca.' },
        preset: {
          type: 'string',
          description: 'hero_tilt_3d | cursor_click_zoom | orbit_showcase',
        },
        format: { type: 'string', description: '16:9 | 9:16 | 1:1' },
        studio_theme: { type: 'string', description: 'light | dark' },
        headline: { type: 'string', description: 'Título curto editorial opcional.' },
        subtitle: { type: 'string', description: 'Rótulo mono curto opcional.' },
        clicks: {
          type: 'array',
          description: 'Lista opcional de cliques: [{timeSec, x (0..1), y (0..1), zoom}].',
        },
      },
      required: ['file_id'],
    },
  },
  {
    name: 'analyze_video_dossier',
    description:
      'Analisador unificado (0 tokens): retorna duração, resolução, silêncios, ritmo, estilo sugerido e foco horizontal em um único dossiê.',
    parameters: {
      type: 'object',
      properties: {
        file_id: { type: 'string', description: 'ID ou @handle do vídeo.' },
        include_reframe: { type: 'boolean', description: 'Detectar foco horizontal? Padrão true.' },
      },
      required: ['file_id'],
    },
  },
  {
    name: 'critique_render',
    description:
      'Crítico híbrido (0 tokens): avalia um vídeo renderizado vs original e exige nota >= 7 em cada critério e >= 8 na geral.',
    parameters: {
      type: 'object',
      properties: {
        output_path: { type: 'string', description: 'Caminho relativo em storage/ do vídeo renderizado (ou último job concluído).' },
        original_file_id: { type: 'string', description: 'ID ou @handle opcional do vídeo original.' },
        target_aspect: { type: 'string', description: '9:16 | 16:9 | 1:1' },
      },
      required: [],
    },
  },
  {
    name: 'build_hyperframes_composition',
    description:
      'Gera uma composição multi-faixa determinística em HTML/CSS 3D (compatível com HyperFrames CLI) com vídeo, imagens, shapes, textos e legendas.',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Título da composição.' },
        format: { type: 'string', description: '9:16 | 16:9 | 1:1' },
        duration_sec: { type: 'number', description: 'Duração total em segundos.' },
        background_hex: { type: 'string', description: 'Cor de fundo hex opcional.' },
        accent_hex: { type: 'string', description: 'Cor de destaque hex opcional.' },
        tracks: { type: 'array', description: 'Lista de faixas {id, kind, layer, startSec, endSec, src?, text?, background?, from?, to?}.' },
      },
      required: ['title', 'tracks'],
    },
  },
];

export interface ProposedPlanItem extends ClipMotionOptions {
  title: string;
  start?: string;
  end?: string;
  format?: string;
  notes?: string;
  input_path?: string;
  library_item_id?: string;
  handle?: string;
  transcript_id?: string;
}

export interface ProposedPlan {
  summary: string;
  items: ProposedPlanItem[];
}

export interface ToolExecutionContext {
  db: Database.Database;
  storageDir: string;
  events: EventBus;
  engine: EngineId;
  conversationId: string;
  allowRender: boolean;
  signal?: AbortSignal;
  onPlanProposed?: (plan: ProposedPlan) => void;
  onJobEnqueued?: () => void;
}

interface LibraryRow {
  id: string;
  engine: EngineId;
  category: string;
  name: string;
  handle: string;
  file_path: string | null;
  metadata_json: string;
  created_at: string;
}

function resolveLibraryItem(
  db: Database.Database,
  engine: EngineId,
  fileIdOrHandle: string | undefined
): LibraryRow | undefined {
  if (fileIdOrHandle && fileIdOrHandle.trim()) {
    const raw = fileIdOrHandle.trim();
    const byId = db
      .prepare(`SELECT * FROM library_items WHERE id = ? AND engine = ?`)
      .get(raw, engine) as LibraryRow | undefined;
    if (byId) return byId;

    const cleanHandle = raw.replace(/^@+/, '').toLowerCase();
    const byHandle = db
      .prepare(`SELECT * FROM library_items WHERE engine = ? AND LOWER(handle) = ?`)
      .get(engine, cleanHandle) as LibraryRow | undefined;
    if (byHandle) return byHandle;
  }

  return undefined;
}

function resolveLatestVideo(
  db: Database.Database,
  engine: EngineId
): LibraryRow | undefined {
  return db
    .prepare(
      `SELECT * FROM library_items
       WHERE engine = ? AND file_path IS NOT NULL
         AND (LOWER(file_path) LIKE '%.mp4' OR LOWER(file_path) LIKE '%.mov'
              OR LOWER(file_path) LIKE '%.mkv' OR LOWER(file_path) LIKE '%.webm'
              OR LOWER(file_path) LIKE '%.avi')
       ORDER BY created_at DESC LIMIT 1`
    )
    .get(engine) as LibraryRow | undefined;
}

function safeJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function normalizeSkillHandle(raw: string): string {
  const cleaned = raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/^@+/, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64);
  return cleaned || 'skill';
}

function ensureUniqueSkillHandle(
  db: Database.Database,
  engine: EngineId,
  base: string
): string {
  const root = normalizeSkillHandle(base);
  const existsStmt = db.prepare(`SELECT 1 FROM library_items WHERE engine = ? AND handle = ?`);
  if (!existsStmt.get(engine, root)) return root;
  let suffix = 2;
  while (suffix < 1000) {
    const candidate = `${root}_${suffix}`;
    if (!existsStmt.get(engine, candidate)) return candidate;
    suffix += 1;
  }
  return `${root}_${Date.now()}`;
}

export interface ForgeSkillInput {
  db: Database.Database;
  events: EventBus;
  engine: EngineId;
  name: string;
  handle?: string;
  description?: string;
  sourceMemoryKey?: string;
  prompt?: string;
  preset?: Record<string, unknown>;
  conversationId?: string;
}

export function forgeSkillOnDemand(
  input: ForgeSkillInput
): { ok: true; item: LibraryItem; reused?: boolean } | { ok: false; error: string } {
  const cleanName = input.name.trim().slice(0, 120);
  if (!cleanName) {
    return { ok: false, error: 'Informe um nome para criar a skill sob demanda.' };
  }

  const category: LibraryCategory =
    input.engine === 'editor' ? 'cut_skills' : 'creation_skills';

  let resolvedPreset: ClipMotionOptions & { format?: string; editLevel?: EditLevel } = {};
  let resolvedDesc = input.description?.trim() || '';
  let resolvedPrompt = input.prompt?.trim() || '';

  if (input.sourceMemoryKey?.trim()) {
    const memKey = input.sourceMemoryKey.trim().replace(/^@+/, '');
    const memRow = input.db
      .prepare(
        `SELECT key, content FROM memories
         WHERE engine IN (?, 'global') AND (LOWER(key) = ? OR LOWER(key) = ?)
         ORDER BY CASE WHEN engine = ? THEN 0 ELSE 1 END, updated_at DESC
         LIMIT 1`
      )
      .get(
        input.engine,
        memKey.toLowerCase(),
        `estilo_${memKey.toLowerCase()}`,
        input.engine
      ) as { key: string; content: string } | undefined;

    if (memRow) {
      const parsed = parseLearnedStylePreset(memRow.content);
      if (parsed) resolvedPreset = { ...parsed };
      if (!resolvedDesc) {
        resolvedDesc = memRow.content.replace(/\s*\[preset:\{.*$/s, '').trim().slice(0, 220);
      }
      if (!resolvedPrompt) {
        resolvedPrompt = `Aplicar hábito aprendido ${memRow.key}: ${resolvedDesc}`;
      }

      // Reuse already-materialized skill if exact handle matches this memory key
      const desiredHandle = normalizeSkillHandle(input.handle || memRow.key);
      const existingByHandle = input.db
        .prepare(
          `SELECT * FROM library_items
           WHERE engine = ? AND LOWER(handle) = ?
             AND category IN ('cut_skills', 'creation_skills', 'styles')`
        )
        .get(input.engine, desiredHandle) as LibraryRow | undefined;
      if (existingByHandle) {
        return {
          ok: true,
          reused: true,
          item: {
            id: existingByHandle.id,
            engine: existingByHandle.engine,
            category: existingByHandle.category as LibraryCategory,
            name: existingByHandle.name,
            handle: existingByHandle.handle,
            file_path: existingByHandle.file_path,
            file_url: existingByHandle.file_path ? `/api/library/${existingByHandle.id}/file` : null,
            metadata: safeJson<Record<string, unknown>>(existingByHandle.metadata_json, {}),
            created_at: existingByHandle.created_at,
          },
        };
      }
    }
  }

  if (Object.keys(resolvedPreset).length === 0 && input.preset && typeof input.preset === 'object') {
    resolvedPreset = { ...(input.preset as ClipMotionOptions & { format?: string; editLevel?: EditLevel }) };
  }

  if (Object.keys(resolvedPreset).length === 0) {
    const prefRows = input.conversationId
      ? (input.db
          .prepare(
            `SELECT key, value FROM preferences
             WHERE engine = ? AND (conversation_id = ? OR conversation_id IS NULL)
             ORDER BY CASE WHEN conversation_id IS NULL THEN 0 ELSE 1 END`
          )
          .all(input.engine, input.conversationId) as Array<{ key: string; value: string }>)
      : (input.db
          .prepare(
            `SELECT key, value FROM preferences WHERE engine = ? ORDER BY updated_at DESC`
          )
          .all(input.engine) as Array<{ key: string; value: string }>);
    resolvedPreset = preferencesToPreset(prefRows);
  }

  const editLevel: EditLevel = resolvedPreset.editLevel ?? 'moderate';
  if (!resolvedDesc) {
    resolvedDesc = `Skill criada sob demanda (${editLevel}) a partir das suas preferências/hábitos.`;
  }
  if (!resolvedPrompt) {
    resolvedPrompt = `Aplicar skill "${cleanName}" (${editLevel}): respeitar motionTheme=${resolvedPreset.motionTheme ?? 'none'}, colorGrade=${resolvedPreset.colorGrade ?? 'natural'}${resolvedPreset.captionSize ? `, legenda ${resolvedPreset.captionSize}` : ''}.`;
  }

  const id = crypto.randomUUID();
  const handle = ensureUniqueSkillHandle(
    input.db,
    input.engine,
    input.handle || input.sourceMemoryKey || cleanName
  );
  const now = new Date().toISOString();
  const metadata = {
    description: resolvedDesc,
    beginnerLabel: cleanName,
    editLevel,
    prompt: resolvedPrompt,
    preset: resolvedPreset,
    forgedOnDemand: true,
    ...(input.sourceMemoryKey ? { sourceMemoryKey: input.sourceMemoryKey } : {}),
  };

  input.db
    .prepare(
      `INSERT INTO library_items (id, engine, category, name, handle, file_path, metadata_json, created_at)
       VALUES (?, ?, ?, ?, ?, NULL, ?, ?)`
    )
    .run(id, input.engine, category, cleanName, handle, JSON.stringify(metadata), now);

  const item: LibraryItem = {
    id,
    engine: input.engine,
    category,
    name: cleanName,
    handle,
    file_path: null,
    file_url: null,
    metadata,
    created_at: now,
  };
  input.events.emit('library:updated', { action: 'skill_forged', item });
  return { ok: true, item };
}

export interface LearnVideoStyleInput {
  db: Database.Database;
  storageDir: string;
  events: EventBus;
  engine: EngineId;
  fileId?: string;
  styleName?: string;
  saveAsSkill?: boolean;
  signal?: AbortSignal;
}

export async function learnVideoStyleHabit(input: LearnVideoStyleInput): Promise<
  | {
      ok: true;
      blueprint: LearnedStyleBlueprint;
      memory: {
        id: string;
        engine: MemoryScope;
        category: MemoryCategory;
        key: string;
        content: string;
        source: string;
        pinned: boolean;
      };
      skill: LibraryItem | null;
    }
  | { ok: false; error: string }
> {
  const item =
    resolveLibraryItem(input.db, input.engine, input.fileId) ??
    resolveLatestVideo(input.db, input.engine);

  if (!item || !item.file_path) {
    return { ok: false, error: 'Nenhum vídeo encontrado na biblioteca para analisar.' };
  }

  const fullPath = resolveSafeStoragePath(input.storageDir, item.file_path);
  if (!fullPath || !fs.existsSync(fullPath)) {
    return { ok: false, error: 'Arquivo físico do vídeo ausente no disco.' };
  }

  const blueprint = await analyzeVideoStyle(fullPath, {
    signal: input.signal,
    styleName: input.styleName,
    engine: input.engine,
    sourceHandle: item.handle,
    sourceItemId: item.id,
  });

  const memContent = formatLearnedStyleMemory(blueprint);
  const now = new Date().toISOString();
  const existing = input.db
    .prepare(`SELECT id, pinned FROM memories WHERE engine = ? AND key = ?`)
    .get(input.engine, blueprint.styleKey) as { id: string; pinned: number } | undefined;

  let memoryId: string;
  if (existing) {
    memoryId = existing.id;
    input.db
      .prepare(
        `UPDATE memories SET category = 'style', content = ?, source = 'subagent:style-learner', updated_at = ? WHERE id = ?`
      )
      .run(memContent, now, memoryId);
  } else {
    memoryId = crypto.randomUUID();
    input.db
      .prepare(
        `INSERT INTO memories (id, engine, category, key, content, source, pinned, created_at, updated_at, last_used_at)
         VALUES (?, ?, 'style', ?, ?, 'subagent:style-learner', 0, ?, ?, NULL)`
      )
      .run(memoryId, input.engine, blueprint.styleKey, memContent, now, now);
  }

  input.events.emit('memories:updated', {
    action: existing ? 'updated' : 'created',
    id: memoryId,
  });

  let forgedSkill: LibraryItem | null = null;
  if (input.saveAsSkill) {
    const forged = forgeSkillOnDemand({
      db: input.db,
      events: input.events,
      engine: input.engine,
      name: blueprint.name,
      handle: blueprint.styleKey,
      description: `${blueprint.subagentFindings.cuts} | ${blueprint.subagentFindings.effects}`,
      sourceMemoryKey: blueprint.styleKey,
      prompt: blueprint.suggestedPrompt,
      preset: blueprint.suggestedPreset as Record<string, unknown>,
    });
    if (forged.ok) {
      forgedSkill = forged.item;
      blueprint.materializedSkillHandle = forged.item.handle;
    }
  }

  return {
    ok: true,
    blueprint,
    memory: {
      id: memoryId,
      engine: input.engine,
      category: 'style',
      key: blueprint.styleKey,
      content: memContent,
      source: 'subagent:style-learner',
      pinned: existing ? existing.pinned === 1 : false,
    },
    skill: forgedSkill,
  };
}

export async function executeRigTool(
  name: string,
  args: Record<string, unknown>,
  ctx: ToolExecutionContext
): Promise<Record<string, unknown>> {
  switch (name) {
    case 'save_preferences': {
      const prefs = args.preferences;
      if (!prefs || typeof prefs !== 'object' || Array.isArray(prefs)) {
        return { ok: false, error: 'Parâmetro "preferences" deve ser um objeto chave-valor.' };
      }
      const entries = Object.entries(prefs as Record<string, unknown>)
        .map(([k, v]) => [k.trim(), String(v ?? '').trim()] as const)
        .filter(([k]) => k.length > 0);

      const now = new Date().toISOString();
      const tx = ctx.db.transaction(() => {
        for (const [key, value] of entries) {
          const existing = ctx.db
            .prepare(
              `SELECT id FROM preferences WHERE engine = ? AND conversation_id = ? AND key = ?`
            )
            .get(ctx.engine, ctx.conversationId, key) as { id: string } | undefined;
          if (existing) {
            ctx.db
              .prepare(`UPDATE preferences SET value = ?, updated_at = ? WHERE id = ?`)
              .run(value, now, existing.id);
          } else {
            ctx.db
              .prepare(
                `INSERT INTO preferences (id, conversation_id, engine, key, value, updated_at)
                 VALUES (?, ?, ?, ?, ?, ?)`
              )
              .run(crypto.randomUUID(), ctx.conversationId, ctx.engine, key, value, now);
          }
        }
      });
      tx();

      ctx.events.emit('preferences:updated', {
        engine: ctx.engine,
        conversationId: ctx.conversationId,
      });
      return { ok: true, saved: entries.length, keys: entries.map(([k]) => k) };
    }

    case 'list_library': {
      const requestedEngine =
        typeof args.engine === 'string' && args.engine.trim()
          ? args.engine.trim()
          : ctx.engine;
      if (requestedEngine !== ctx.engine) {
        return {
          ok: false,
          error: `Isolamento de motor: não é permitido consultar '${requestedEngine}' estando no motor '${ctx.engine}'.`,
        };
      }

      const category =
        typeof args.category === 'string' && args.category.trim()
          ? args.category.trim()
          : undefined;

      const rows = (
        category
          ? ctx.db
              .prepare(
                `SELECT * FROM library_items WHERE engine = ? AND category = ? ORDER BY created_at DESC LIMIT 50`
              )
              .all(ctx.engine, category)
          : ctx.db
              .prepare(
                `SELECT * FROM library_items WHERE engine = ? ORDER BY created_at DESC LIMIT 50`
              )
              .all(ctx.engine)
      ) as LibraryRow[];

      return {
        ok: true,
        engine: ctx.engine,
        count: rows.length,
        items: rows.map((r) => ({
          id: r.id,
          category: r.category,
          name: r.name,
          handle: `@${r.handle}`,
          has_file: Boolean(r.file_path),
          file_path: r.file_path,
          metadata: safeJson<Record<string, unknown>>(r.metadata_json, {}),
        })),
      };
    }

    case 'transcribe_video': {
      const fileId = typeof args.file_id === 'string' ? args.file_id : undefined;
      const item =
        resolveLibraryItem(ctx.db, ctx.engine, fileId) ??
        resolveLatestVideo(ctx.db, ctx.engine);
      if (!item || !item.file_path) {
        return { ok: false, error: 'Vídeo não encontrado na biblioteca deste motor.' };
      }
      const fullPath = resolveSafeStoragePath(ctx.storageDir, item.file_path);
      if (!fullPath || !fs.existsSync(fullPath)) {
        return { ok: false, error: 'Arquivo físico ausente no armazenamento.' };
      }

      try {
        const transcript = await transcribeAudio({
          db: ctx.db,
          libraryItemId: item.id,
          inputMediaPath: fullPath,
          signal: ctx.signal,
        });
        return {
          ok: true,
          transcript_id: transcript.id,
          library_item_id: item.id,
          language: transcript.language,
          backend: transcript.backend,
          full_text: transcript.full_text.slice(0, 3000),
          segment_count: transcript.segments.length,
          segments: transcript.segments.slice(0, 40),
        };
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : 'Falha na transcrição.',
        };
      }
    }

    case 'detect_silence_and_hooks': {
      const mode = typeof args.mode === 'string' ? args.mode : 'shorts';
      const transcriptId =
        typeof args.transcript_id === 'string' ? args.transcript_id.trim() : '';
      const fileId = typeof args.file_id === 'string' ? args.file_id.trim() : '';

      let libraryItem: LibraryRow | undefined;
      let transcriptSegments: WhisperTranscriptSegment[] = [];

      if (transcriptId) {
        const tr = ctx.db
          .prepare(`SELECT * FROM transcripts WHERE id = ?`)
          .get(transcriptId) as
          | { library_item_id: string | null; segments_json: string }
          | undefined;
        if (tr) {
          transcriptSegments = safeJson<WhisperTranscriptSegment[]>(tr.segments_json, []);
          if (tr.library_item_id) {
            libraryItem = resolveLibraryItem(ctx.db, ctx.engine, tr.library_item_id);
          }
        }
      }

      if (!libraryItem) {
        libraryItem =
          resolveLibraryItem(ctx.db, ctx.engine, fileId) ??
          resolveLatestVideo(ctx.db, ctx.engine);
      }

      let silences: Array<{ startSec: number; endSec: number; durationSec: number }> = [];
      let speechSegments: Array<{ startSec: number; endSec: number; durationSec: number }> = [];
      let durationSec = 0;
      let usedFfmpeg = false;

      if (libraryItem?.file_path && (await isFfmpegAvailable())) {
        const fullPath = resolveSafeStoragePath(ctx.storageDir, libraryItem.file_path);
        if (fullPath && fs.existsSync(fullPath)) {
          try {
            const detected = await detectSilences(fullPath, {
              noiseDb: -32,
              minDurationSec: 0.45,
              signal: ctx.signal,
            });
            silences = detected.silences;
            speechSegments = detected.speechSegments;
            durationSec = detected.durationSec;
            usedFfmpeg = true;
          } catch {
            const probe = await probeMedia(fullPath).catch(() => null);
            if (probe) durationSec = probe.durationSec;
          }
        }
      }

      // Derive ranked candidate hooks from speech segments / transcript segments
      const hooks: Array<{
        title: string;
        start: string;
        end: string;
        durationSec: number;
        score: number;
        reason: string;
      }> = [];

      if (transcriptSegments.length > 0) {
        for (const [idx, seg] of transcriptSegments.slice(0, 5).entries()) {
          hooks.push({
            title: `Gancho #${idx + 1} — ${seg.text.slice(0, 42)}`,
            start: formatSecondsToTimecode(seg.startSec),
            end: formatSecondsToTimecode(Math.min(seg.endSec + 10, durationSec || seg.endSec + 10)),
            durationSec: Number(Math.max(1, seg.endSec - seg.startSec).toFixed(2)),
            score: Math.max(70, 96 - idx * 5),
            reason: 'Trecho com fala identificada via Whisper',
          });
        }
      } else if (speechSegments.length > 0) {
        for (const [idx, seg] of speechSegments.slice(0, 5).entries()) {
          hooks.push({
            title: `Trecho ativo #${idx + 1} (${mode})`,
            start: formatSecondsToTimecode(seg.startSec),
            end: formatSecondsToTimecode(seg.endSec),
            durationSec: seg.durationSec,
            score: Math.max(72, 94 - idx * 4),
            reason: 'Intervalo de áudio ativo após detecção de silêncio FFmpeg',
          });
        }
      } else if (durationSec > 0) {
        hooks.push({
          title: `Corte principal (${mode})`,
          start: '00:00:00',
          end: formatSecondsToTimecode(Math.min(durationSec, 60)),
          durationSec: Number(Math.min(durationSec, 60).toFixed(2)),
          score: 85,
          reason: 'Duração detectada via ffprobe',
        });
      }

      return {
        ok: true,
        mode,
        used_ffmpeg: usedFfmpeg,
        library_item_id: libraryItem?.id ?? null,
        handle: libraryItem ? `@${libraryItem.handle}` : null,
        duration_sec: durationSec,
        silence_count: silences.length,
        silences: silences.slice(0, 20),
        hooks,
      };
    }

    case 'propose_edit_plan': {
      const rawList = args.clips_or_scenes;
      if (!Array.isArray(rawList) || rawList.length === 0) {
        return {
          ok: false,
          error: 'Informe ao menos um item em "clips_or_scenes".',
        };
      }

      const validOverlayTypes = new Set([
        'hook_banner',
        'lower_third',
        'callout_badge',
        'chapter_card',
      ]);

      const items: ProposedPlanItem[] = rawList
        .filter((entry) => entry && typeof entry === 'object')
        .map((entry: any, idx) => {
          const overlays: MotionGraphicOverlay[] | undefined = Array.isArray(entry.overlays)
            ? entry.overlays
                .filter((ov: any) => ov && typeof ov === 'object' && typeof ov.text === 'string')
                .map((ov: any) => ({
                  type: validOverlayTypes.has(ov.type) ? ov.type : 'callout_badge',
                  text: ov.text.trim(),
                  ...(typeof ov.subtitle === 'string' && ov.subtitle.trim()
                    ? { subtitle: ov.subtitle.trim() }
                    : {}),
                  startSec: Number.isFinite(Number(ov.startSec)) ? Math.max(0, Number(ov.startSec)) : 0,
                  endSec: Number.isFinite(Number(ov.endSec)) ? Math.max(0.5, Number(ov.endSec)) : 3,
                  ...(typeof ov.accentHex === 'string' && ov.accentHex.trim()
                    ? { accentHex: ov.accentHex.trim() }
                    : {}),
                }))
                .filter((ov: MotionGraphicOverlay) => ov.text.length > 0)
            : undefined;

          return {
            title:
              typeof entry.title === 'string' && entry.title.trim()
                ? entry.title.trim()
                : `Corte #${idx + 1}`,
            ...(typeof entry.start === 'string' ? { start: entry.start } : {}),
            ...(typeof entry.end === 'string' ? { end: entry.end } : {}),
            ...(typeof entry.format === 'string' ? { format: entry.format } : {}),
            ...(typeof entry.notes === 'string' ? { notes: entry.notes } : {}),
            ...(typeof entry.input_path === 'string' ? { input_path: entry.input_path } : {}),
            ...(typeof entry.library_item_id === 'string'
              ? { library_item_id: entry.library_item_id }
              : {}),
            ...(typeof entry.handle === 'string' ? { handle: entry.handle } : {}),
            ...(typeof entry.transcript_id === 'string'
              ? { transcript_id: entry.transcript_id }
              : {}),
            ...(typeof entry.removeSilences === 'boolean'
              ? { removeSilences: entry.removeSilences }
              : {}),
            ...(typeof entry.normalizeAudio === 'boolean'
              ? { normalizeAudio: entry.normalizeAudio }
              : {}),
            ...(typeof entry.progressBar === 'boolean' ? { progressBar: entry.progressBar } : {}),
            ...(typeof entry.dynamicCaptions === 'boolean'
              ? { dynamicCaptions: entry.dynamicCaptions }
              : {}),
            ...(entry.motionTheme === 'none' ||
            entry.motionTheme === 'kinetic_type' ||
            entry.motionTheme === 'cinema_hairline' ||
            entry.motionTheme === 'highlight_slash' ||
            entry.motionTheme === 'broadcast_lower'
              ? { motionTheme: entry.motionTheme }
              : {}),
            ...(entry.captionStyle === 'whisper_clean' ||
            entry.captionStyle === 'editorial' ||
            entry.captionStyle === 'kinetic_highlight' ||
            entry.captionStyle === 'pop_yellow' ||
            entry.captionStyle === 'clean'
              ? { captionStyle: entry.captionStyle }
              : {}),
            ...(entry.captionSize === 'sm' ||
            entry.captionSize === 'md' ||
            entry.captionSize === 'lg'
              ? { captionSize: entry.captionSize as CaptionSize }
              : {}),
            ...(entry.colorGrade === 'natural' ||
            entry.colorGrade === 'clean_punch' ||
            entry.colorGrade === 'film_warm' ||
            entry.colorGrade === 'moody_cinema'
              ? { colorGrade: entry.colorGrade }
              : {}),
            ...(typeof entry.punchInCuts === 'boolean'
              ? { punchInCuts: entry.punchInCuts }
              : {}),
            ...(entry.cameraMove === 'static' ||
            entry.cameraMove === 'dolly_in' ||
            entry.cameraMove === 'pan_left' ||
            entry.cameraMove === 'pan_right' ||
            entry.cameraMove === 'handheld'
              ? { cameraMove: entry.cameraMove as CameraMove }
              : {}),
            ...(typeof entry.voiceEnhance === 'boolean'
              ? { voiceEnhance: entry.voiceEnhance }
              : {}),
            ...(typeof entry.autoReframe === 'boolean'
              ? { autoReframe: entry.autoReframe }
              : {}),
            ...(entry.overlayEngine === 'auto' ||
            entry.overlayEngine === 'ass' ||
            entry.overlayEngine === 'commercial_png'
              ? { overlayEngine: entry.overlayEngine }
              : {}),
            ...(typeof entry.fadeInOut === 'boolean'
              ? { fadeInOut: entry.fadeInOut }
              : {}),
            ...(typeof entry.keepOriginalAspect === 'boolean'
              ? { keepOriginalAspect: entry.keepOriginalAspect }
              : {}),
            ...(typeof entry.silenceNoiseDb === 'number' && Number.isFinite(entry.silenceNoiseDb)
              ? { silenceNoiseDb: entry.silenceNoiseDb }
              : {}),
            ...(typeof entry.minSilenceSec === 'number' && Number.isFinite(entry.minSilenceSec)
              ? { minSilenceSec: entry.minSilenceSec }
              : {}),
            ...(typeof entry.speechPadSec === 'number' && Number.isFinite(entry.speechPadSec)
              ? { speechPadSec: entry.speechPadSec }
              : {}),
            ...(entry.renderQuality === 'draft' ||
            entry.renderQuality === 'standard' ||
            entry.renderQuality === 'master'
              ? { renderQuality: entry.renderQuality }
              : {}),
            ...(typeof entry.accentHex === 'string' && entry.accentHex.trim()
              ? { accentHex: entry.accentHex.trim() }
              : {}),
            ...(overlays && overlays.length > 0 ? { overlays } : {}),
            ...(typeof entry.bgMusicPath === 'string' && entry.bgMusicPath.trim()
              ? { bgMusicPath: entry.bgMusicPath.trim() }
              : {}),
            ...(typeof entry.bgMusicVolume === 'number'
              ? { bgMusicVolume: entry.bgMusicVolume }
              : {}),
            ...(typeof entry.voiceoverPath === 'string' && entry.voiceoverPath.trim()
              ? { voiceoverPath: entry.voiceoverPath.trim() }
              : {}),
          };
        });

      const plan: ProposedPlan = {
        summary:
          typeof args.summary === 'string' && args.summary.trim()
            ? args.summary.trim()
            : 'Plano pronto para aprovação antes da renderização.',
        items,
      };

      ctx.onPlanProposed?.(plan);
      return {
        ok: true,
        status: 'pending_approval',
        count: items.length,
      };
    }

    case 'enqueue_render': {
      if (!ctx.allowRender) {
        return {
          ok: false,
          blocked: true,
          error:
            'Aprovação obrigatória antes de renderizar: chame propose_edit_plan e aguarde o usuário clicar em "Aprovar e Renderizar".',
        };
      }

      const jobParams =
        args.job_params && typeof args.job_params === 'object' && !Array.isArray(args.job_params)
          ? (args.job_params as Record<string, unknown>)
          : {};

      const title =
        typeof jobParams.title === 'string' && jobParams.title.trim()
          ? jobParams.title.trim()
          : 'Render aprovado';
      const inputPath =
        typeof jobParams.input_path === 'string' && jobParams.input_path.trim()
          ? jobParams.input_path.trim()
          : null;

      const id = crypto.randomUUID();
      const now = new Date().toISOString();
      ctx.db
        .prepare(
          `INSERT INTO render_queue (
            id, conversation_id, engine, title, status, review_status, progress, input_path, output_path, params_json, error_message, created_at, updated_at
          ) VALUES (?, ?, ?, ?, 'queued', 'pending', 0, ?, NULL, ?, NULL, ?, ?)`
        )
        .run(id, ctx.conversationId, ctx.engine, title, inputPath, JSON.stringify(jobParams), now, now);

      ctx.events.emit('queue:updated', { action: 'created', id });
      ctx.onJobEnqueued?.();
      return { ok: true, job_id: id, title, status: 'queued' };
    }

    case 'remember_memory': {
      const validCategories = new Set<MemoryCategory>([
        'style',
        'brand',
        'audience',
        'preference',
        'fact',
        'feedback',
      ]);
      const validScopes = new Set<MemoryScope>(['editor', 'creator', 'global']);
      const rawCategory = String(args.category ?? 'preference').trim() as MemoryCategory;
      const category: MemoryCategory = validCategories.has(rawCategory)
        ? rawCategory
        : 'preference';
      const rawEngine = typeof args.engine === 'string' ? args.engine.trim() : ctx.engine;
      const engine: MemoryScope = validScopes.has(rawEngine as MemoryScope)
        ? (rawEngine as MemoryScope)
        : ctx.engine;
      const key = typeof args.key === 'string' ? args.key.trim().slice(0, 120) : '';
      const content = typeof args.content === 'string' ? args.content.trim().slice(0, 2000) : '';
      const pinned = args.pinned === true;

      if (!key || !content) {
        return { ok: false, error: 'Informe "key" e "content" para salvar a memória.' };
      }

      const now = new Date().toISOString();
      const existing = ctx.db
        .prepare(`SELECT id, pinned FROM memories WHERE engine = ? AND key = ?`)
        .get(engine, key) as { id: string; pinned: number } | undefined;

      let id: string;
      if (existing) {
        id = existing.id;
        ctx.db
          .prepare(
            `UPDATE memories SET category = ?, content = ?, source = 'agent', pinned = ?, updated_at = ? WHERE id = ?`
          )
          .run(category, content, args.pinned !== undefined ? (pinned ? 1 : 0) : existing.pinned, now, id);
      } else {
        id = crypto.randomUUID();
        ctx.db
          .prepare(
            `INSERT INTO memories (id, engine, category, key, content, source, pinned, created_at, updated_at, last_used_at)
             VALUES (?, ?, ?, ?, ?, 'agent', ?, ?, ?, NULL)`
          )
          .run(id, engine, category, key, content, pinned ? 1 : 0, now, now);
      }

      ctx.events.emit('memories:updated', { action: existing ? 'updated' : 'created', id });
      return { ok: true, id, engine, category, key, content, pinned };
    }

    case 'recall_memory': {
      const conditions = [`engine IN (?, 'global')`];
      const params: unknown[] = [ctx.engine];

      if (typeof args.category === 'string' && args.category.trim()) {
        conditions.push('category = ?');
        params.push(args.category.trim());
      }
      if (typeof args.query === 'string' && args.query.trim()) {
        const like = `%${args.query.trim().toLowerCase()}%`;
        conditions.push('(LOWER(key) LIKE ? OR LOWER(content) LIKE ?)');
        params.push(like, like);
      }

      const rows = ctx.db
        .prepare(
          `SELECT * FROM memories WHERE ${conditions.join(' AND ')}
           ORDER BY pinned DESC, updated_at DESC LIMIT 20`
        )
        .all(...params) as Array<{
          id: string;
          engine: string;
          category: string;
          key: string;
          content: string;
          pinned: number;
          updated_at: string;
        }>;

      if (rows.length > 0) {
        const now = new Date().toISOString();
        const touch = ctx.db.prepare(`UPDATE memories SET last_used_at = ? WHERE id = ?`);
        for (const r of rows) {
          touch.run(now, r.id);
        }
      }

      return {
        ok: true,
        count: rows.length,
        memories: rows.map((r) => ({
          id: r.id,
          engine: r.engine,
          category: r.category,
          key: r.key,
          content: r.content,
          pinned: r.pinned === 1,
        })),
      };
    }

    case 'extract_frames': {
      const fileId = typeof args.file_id === 'string' ? args.file_id : undefined;
      const count = typeof args.count === 'number' && Number.isFinite(args.count) ? args.count : 4;
      const item =
        resolveLibraryItem(ctx.db, ctx.engine, fileId) ??
        resolveLatestVideo(ctx.db, ctx.engine);
      if (!item || !item.file_path) {
        return { ok: false, error: 'Vídeo não encontrado na biblioteca deste motor.' };
      }
      const fullPath = resolveSafeStoragePath(ctx.storageDir, item.file_path);
      if (!fullPath || !fs.existsSync(fullPath)) {
        return { ok: false, error: 'Arquivo físico do vídeo ausente.' };
      }
      const shortId = item.id.slice(0, 8);
      const outDir = path.join(ctx.storageDir, 'assets', `frames-${shortId}`);
      try {
        const framePaths = await extractFrames(fullPath, outDir, count);
        const urls = framePaths.map(
          (fp) => `/storage/assets/frames-${shortId}/${path.basename(fp)}`
        );
        return {
          ok: true,
          library_item_id: item.id,
          count: urls.length,
          frame_urls: urls,
        };
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : 'Falha ao extrair frames.',
        };
      }
    }

    case 'save_timeline': {
      const title =
        typeof args.title === 'string' && args.title.trim()
          ? args.title.trim().slice(0, 200)
          : 'Timeline sem título';
      const tracks =
        args.tracks && typeof args.tracks === 'object' && !Array.isArray(args.tracks)
          ? (args.tracks as Record<string, unknown>)
          : { tracks: [] };

      const maxRow = ctx.db
        .prepare(`SELECT MAX(version) AS maxVer FROM timelines WHERE conversation_id = ?`)
        .get(ctx.conversationId) as { maxVer: number | null } | undefined;
      const version = (maxRow?.maxVer ?? 0) + 1;
      const id = crypto.randomUUID();
      const now = new Date().toISOString();

      ctx.db
        .prepare(
          `INSERT INTO timelines (id, conversation_id, engine, title, version, data_json, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(id, ctx.conversationId, ctx.engine, title, version, JSON.stringify(tracks), now, now);

      ctx.events.emit('timeline:updated', { action: 'created', id, version });
      return { ok: true, id, title, version };
    }

    case 'generate_tts': {
      const text = typeof args.text === 'string' ? args.text.trim() : '';
      if (!text) {
        return { ok: false, error: 'Informe o parâmetro "text" para gerar narração TTS.' };
      }
      const voice = typeof args.voice === 'string' && args.voice.trim() ? args.voice.trim() : undefined;
      const shortId = crypto.randomUUID().slice(0, 8);
      const settings = readRawSettings(ctx.db);
      const ext = settings.byoa_providers.openai.apiKey?.trim() ? 'mp3' : 'wav';
      const filename = `tts-${Date.now()}-${shortId}.${ext}`;
      const relPath = path.posix.join('assets', filename);
      const fullPath = path.join(ctx.storageDir, relPath);

      try {
        const tts = await generateTtsAudio({
          db: ctx.db,
          text,
          outputPath: fullPath,
          voice,
          signal: ctx.signal,
        });

        const libId = crypto.randomUUID();
        const handle = `voz_${shortId}`;
        const now = new Date().toISOString();
        ctx.db
          .prepare(
            `INSERT INTO library_items (id, engine, category, name, handle, file_path, metadata_json, created_at)
             VALUES (?, 'creator', 'voices', ?, ?, ?, ?, ?)`
          )
          .run(
            libId,
            `TTS: ${text.slice(0, 36)}`,
            handle,
            relPath,
            JSON.stringify({
              mimeType: ext === 'mp3' ? 'audio/mpeg' : 'audio/wav',
              backend: tts.backend,
              voice: voice ?? 'default',
              durationSec: tts.durationSec,
              sizeBytes: tts.sizeBytes,
            }),
            now
          );
        ctx.events.emit('library:updated', { action: 'tts_created', id: libId });
        return {
          ok: true,
          library_item_id: libId,
          handle: `@${handle}`,
          backend: tts.backend,
          file_path: relPath,
          file_url: `/storage/${relPath}`,
          duration_sec: tts.durationSec,
        };
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : 'Falha ao gerar narração TTS.',
        };
      }
    }

    case 'learn_video_style': {
      const fileId = typeof args.file_id === 'string' ? args.file_id : undefined;
      const styleName = typeof args.style_name === 'string' ? args.style_name : undefined;
      const saveAsSkill = args.save_as_skill === true;
      const res = await learnVideoStyleHabit({
        db: ctx.db,
        storageDir: ctx.storageDir,
        events: ctx.events,
        engine: ctx.engine,
        fileId,
        styleName,
        saveAsSkill,
        signal: ctx.signal,
      });
      if (!res.ok) return { ok: false, error: res.error };
      return {
        ok: true,
        style_key: res.blueprint.styleKey,
        name: res.blueprint.name,
        findings: res.blueprint.subagentFindings,
        suggested_preset: res.blueprint.suggestedPreset,
        saved_to_memory: true,
        materialized_skill: res.skill ? `@${res.skill.handle}` : null,
      };
    }

    case 'forge_skill': {
      const nameVal = typeof args.name === 'string' ? args.name : '';
      const forged = forgeSkillOnDemand({
        db: ctx.db,
        events: ctx.events,
        engine: ctx.engine,
        name: nameVal,
        handle: typeof args.handle === 'string' ? args.handle : undefined,
        description: typeof args.description === 'string' ? args.description : undefined,
        sourceMemoryKey:
          typeof args.source_memory_key === 'string' ? args.source_memory_key : undefined,
        preset:
          args.preset && typeof args.preset === 'object' && !Array.isArray(args.preset)
            ? (args.preset as Record<string, unknown>)
            : undefined,
        conversationId: ctx.conversationId,
      });
      if (!forged.ok) return { ok: false, error: forged.error };
      return {
        ok: true,
        handle: `@${forged.item.handle}`,
        name: forged.item.name,
        reused: Boolean(forged.reused),
      };
    }

    case 'generate_design_asset': {
      const validKinds = new Set<FlowAssetKind>([
        'storyboard_frame',
        'ingredient',
        'title_card',
        'moodboard',
      ]);
      const rawKind = String(args.kind ?? 'storyboard_frame').trim() as FlowAssetKind;
      const kind: FlowAssetKind = validKinds.has(rawKind) ? rawKind : 'storyboard_frame';
      const promptText = typeof args.prompt === 'string' ? args.prompt.trim() : '';
      if (!promptText) {
        return { ok: false, error: 'Informe "prompt" para gerar o asset de design.' };
      }
      const rawAspect = String(args.aspect ?? '9:16').trim();
      const aspect: '9:16' | '16:9' | '1:1' =
        rawAspect === '16:9' || rawAspect === '1:1' ? rawAspect : '9:16';
      const res = await generateDesignAsset({
        db: ctx.db,
        storageDir: ctx.storageDir,
        events: ctx.events,
        engine: ctx.engine,
        kind,
        prompt: promptText,
        title: typeof args.title === 'string' ? args.title : undefined,
        aspect,
      });
      return {
        ok: true,
        library_item_id: res.item.id,
        handle: `@${res.item.handle}`,
        file_url: res.fileUrl,
        source: res.source,
        ...(res.warning ? { warning: res.warning } : {}),
      };
    }

    case 'inspect_video_frames': {
      const fileId = typeof args.file_id === 'string' ? args.file_id.trim() : '';
      const item =
        resolveLibraryItem(ctx.db, ctx.engine, fileId) ??
        resolveLatestVideo(ctx.db, ctx.engine);
      if (!item?.file_path) {
        return { ok: false, error: 'Vídeo não encontrado na biblioteca para inspeção.' };
      }
      const fullPath = resolveSafeStoragePath(ctx.storageDir, item.file_path);
      if (!fullPath || !fs.existsSync(fullPath)) {
        return { ok: false, error: 'Arquivo de vídeo ausente no disco.' };
      }
      const shortId = item.id.slice(0, 8);
      const sheetRel = path.posix.join('assets', `sheet-${shortId}-${Date.now()}.jpg`);
      const sheetFull = path.join(ctx.storageDir, sheetRel);
      const [sheet, track] = await Promise.all([
        generateContactSheet(fullPath, sheetFull, 3, 2),
        detectDynamicReframeTrack(fullPath, 1.0),
      ]);
      return {
        ok: true,
        library_item_id: item.id,
        handle: `@${item.handle}`,
        contactSheetUrl: `/storage/${sheetRel}`,
        contactSheetPath: sheetFull,
        timestampsSec: sheet.timestampsSec,
        frameCount: sheet.frameCount,
        sizeBytes: sheet.sizeBytes,
        subjectAnchorX: track.avgAnchorX,
        isDynamicReframe: track.isDynamic,
        keyframeCount: track.keyframes.length,
        method: track.method,
      };
    }

    case 'export_editable_timeline': {
      const fmt = args.format === 'otio' ? 'otio' : 'fcpxml';
      const ids = Array.isArray(args.job_ids)
        ? args.job_ids.filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
        : [];
      const rows = (
        ids.length > 0
          ? ids
              .map(
                (id) =>
                  ctx.db
                    .prepare(`SELECT id, title, input_path, output_path, params_json FROM render_queue WHERE id = ? AND engine = ?`)
                    .get(id, ctx.engine) as
                    | {
                        id: string;
                        title: string;
                        input_path: string | null;
                        output_path: string | null;
                        params_json: string;
                      }
                    | undefined
              )
              .filter(Boolean)
          : ctx.db
              .prepare(
                `SELECT id, title, input_path, output_path, params_json FROM render_queue
                 WHERE engine = ? AND status IN ('completed', 'queued', 'processing')
                 ORDER BY created_at ASC`
              )
              .all(ctx.engine)
      ) as Array<{
        id: string;
        title: string;
        input_path: string | null;
        output_path: string | null;
        params_json: string;
      }>;

      if (rows.length === 0) {
        return { ok: false, error: 'Nenhum clipe na fila para exportar timeline.' };
      }

      const clips = rows.map((r) => {
        const p = safeJson<Record<string, unknown>>(r.params_json, {});
        const rel = r.input_path || r.output_path || '';
        const abs = rel ? resolveSafeStoragePath(ctx.storageDir, rel) : null;
        const dur = typeof p.durationSec === 'number' ? p.durationSec : 5;
        return {
          title: r.title,
          sourcePath: abs ?? path.join(ctx.storageDir, 'uploads', `${r.id}.mp4`),
          startSec: 0,
          endSec: Math.max(0.5, dur),
          durationSec: Math.max(0.5, dur),
        };
      });

      const outName = `timeline-${ctx.engine}-${Date.now()}.${fmt}`;
      const outRel = path.posix.join('exports', outName);
      const outFull = path.join(ctx.storageDir, outRel);
      fs.mkdirSync(path.dirname(outFull), { recursive: true });
      const content =
        fmt === 'otio'
          ? buildOtio({ title: `RIG ${ctx.engine}`, clips })
          : buildFcpxml({ title: `RIG ${ctx.engine}`, clips });
      fs.writeFileSync(outFull, content, 'utf-8');
      return {
        ok: true,
        format: fmt,
        clipCount: clips.length,
        downloadUrl: `/storage/${outRel}`,
      };
    }

    case 'search_broll': {
      const query = typeof args.query === 'string' ? args.query.trim() : '';
      const rawOri = typeof args.orientation === 'string' ? args.orientation : undefined;
      const orientation =
        rawOri === 'portrait' || rawOri === 'landscape' || rawOri === 'square'
          ? rawOri
          : undefined;
      const res = await searchBroll({
        db: ctx.db,
        engine: ctx.engine,
        query,
        orientation,
        limit: 8,
      });
      return {
        ok: true,
        pexels_enabled: res.pexelsEnabled,
        candidates: res.candidates,
      };
    }

    case 'render_3d_ui_showcase': {
      const target = resolveLibraryItem(
        ctx.db,
        ctx.engine,
        typeof args.file_id === 'string' ? args.file_id : undefined
      );
      if (!target || !target.file_path) {
        return { ok: false, error: 'Vídeo ou print não encontrado na biblioteca deste motor.' };
      }
      const rawPreset = typeof args.preset === 'string' ? args.preset : 'hero_tilt_3d';
      const cameraMove =
        rawPreset === 'cursor_click_zoom'
          ? 'zoom_click'
          : rawPreset === 'orbit_showcase'
            ? 'orbit_3d'
            : 'tilt_3d';
      const format =
        args.format === '9:16' || args.format === '1:1' ? args.format : '16:9';
      const studioTheme = args.studio_theme === 'light' ? 'light' : 'dark';
      const headline = typeof args.headline === 'string' ? args.headline.trim() : '';
      const subtitle = typeof args.subtitle === 'string' ? args.subtitle.trim() : '';
      const clicks = Array.isArray(args.clicks)
        ? (args.clicks as Array<Record<string, unknown>>)
            .filter((c) => c && Number.isFinite(Number(c.x)) && Number.isFinite(Number(c.y)))
            .map((c) => ({
              timeSec: Number.isFinite(Number(c.timeSec)) ? Number(c.timeSec) : 1.6,
              x: Math.max(0.05, Math.min(0.95, Number(c.x))),
              y: Math.max(0.05, Math.min(0.95, Number(c.y))),
              ...(Number.isFinite(Number(c.zoom)) ? { zoom: Number(c.zoom) } : {}),
            }))
        : undefined;

      const planItem: ProposedPlanItem = {
        title: headline || `Showcase 3D — ${target.name}`,
        format,
        library_item_id: target.id,
        handle: target.handle,
        input_path: target.file_path,
        cameraMove,
        showcase3d: true,
        studioTheme,
        ...(clicks && clicks.length > 0 ? { uiClicks: clicks } : {}),
        motionTheme: 'none',
        fadeInOut: true,
        accentHex: '#2563EB',
        notes:
          cameraMove === 'zoom_click'
            ? 'Motion 3D com cursor animado clicando e zoom de mola suave.'
            : cameraMove === 'orbit_3d'
              ? 'Motion 3D com órbita horizontal e brilho de estúdio.'
              : 'Motion 3D em perspectiva com iluminação Azul Studio.',
        ...(headline
          ? {
              overlays: [
                {
                  type: 'callout_badge',
                  text: headline,
                  ...(subtitle ? { subtitle } : {}),
                  startSec: 0,
                  endSec: 4,
                },
              ],
            }
          : {}),
      };

      if (!ctx.allowRender) {
        ctx.onPlanProposed?.({
          summary: `Cena 3D (${rawPreset}) pronta para aprovação com @${target.handle}.`,
          items: [planItem],
        });
        return {
          ok: true,
          status: 'awaiting_approval',
          preset: rawPreset,
          cameraMove,
          item: planItem,
        };
      }

      const jobId = crypto.randomUUID();
      const now = new Date().toISOString();
      ctx.db
        .prepare(
          `INSERT INTO render_queue (
            id, conversation_id, engine, title, status, review_status, progress, input_path, output_path, params_json, error_message, created_at, updated_at
          ) VALUES (?, ?, ?, ?, 'queued', 'pending', 0, ?, NULL, ?, NULL, ?, ?)`
        )
        .run(
          jobId,
          ctx.conversationId,
          ctx.engine,
          planItem.title,
          target.file_path,
          JSON.stringify(planItem),
          now,
          now
        );
      ctx.events.emit('queue:updated', { action: 'enqueued', jobId });
      ctx.onJobEnqueued?.();
      return { ok: true, status: 'queued', jobId, cameraMove };
    }

    case 'analyze_video_dossier': {
      const fileId = typeof args.file_id === 'string' ? args.file_id.trim() : '';
      const item =
        resolveLibraryItem(ctx.db, ctx.engine, fileId) ??
        resolveLatestVideo(ctx.db, ctx.engine);
      if (!item?.file_path) {
        return { ok: false, error: 'Vídeo não encontrado na biblioteca para análise.' };
      }
      const fullPath = resolveSafeStoragePath(ctx.storageDir, item.file_path);
      if (!fullPath || !fs.existsSync(fullPath)) {
        return { ok: false, error: 'Arquivo de vídeo ausente no disco.' };
      }
      const dossier = await analyzeVideoDossier(fullPath, {
        includeReframe: args.include_reframe !== false,
      });
      return {
        ok: true,
        handle: `@${item.handle}`,
        ...dossier,
      };
    }

    case 'critique_render': {
      let relOutput = typeof args.output_path === 'string' ? args.output_path.trim() : '';
      let fallbackInputRel: string | null = null;
      if (!relOutput) {
        const lastJob = ctx.db
          .prepare(
            `SELECT output_path, input_path FROM render_queue
             WHERE engine = ? AND status = 'completed' AND output_path IS NOT NULL
             ORDER BY updated_at DESC LIMIT 1`
          )
          .get(ctx.engine) as { output_path: string; input_path: string | null } | undefined;
        if (!lastJob) {
          return { ok: false, error: 'Nenhum vídeo renderizado encontrado para avaliar.' };
        }
        relOutput = lastJob.output_path;
        fallbackInputRel = lastJob.input_path;
      }
      const outFull = resolveSafeStoragePath(ctx.storageDir, relOutput);
      if (!outFull || !fs.existsSync(outFull)) {
        return { ok: false, error: 'Arquivo renderizado não encontrado no disco.' };
      }
      let origFull: string | null = null;
      if (typeof args.original_file_id === 'string' && args.original_file_id.trim()) {
        const origItem = resolveLibraryItem(ctx.db, ctx.engine, args.original_file_id.trim());
        if (origItem?.file_path) {
          origFull = resolveSafeStoragePath(ctx.storageDir, origItem.file_path);
        }
      } else if (fallbackInputRel) {
        origFull = resolveSafeStoragePath(ctx.storageDir, fallbackInputRel);
      }
      const rawAspect = typeof args.target_aspect === 'string' ? args.target_aspect : undefined;
      const targetAspect =
        rawAspect === '9:16' || rawAspect === '16:9' || rawAspect === '1:1'
          ? rawAspect
          : undefined;
      const report = await critiqueRenderedVideo({
        outputPath: outFull,
        originalPath: origFull && fs.existsSync(origFull) ? origFull : null,
        targetAspect,
      });
      return {
        ok: true,
        ...report,
      };
    }

    case 'build_hyperframes_composition': {
      const title =
        typeof args.title === 'string' && args.title.trim()
          ? args.title.trim().slice(0, 120)
          : 'Composição HyperFrames';
      const rawTracks = Array.isArray(args.tracks)
        ? (args.tracks as HyperframesTrackItem[])
        : [];
      if (rawTracks.length === 0) {
        return { ok: false, error: 'Informe ao menos uma faixa em "tracks".' };
      }
      const rawFormat = String(args.format ?? '9:16');
      const dims =
        rawFormat === '16:9'
          ? { width: 1280, height: 720 }
          : rawFormat === '1:1'
            ? { width: 1080, height: 1080 }
            : { width: 720, height: 1280 };
      const maxTrackEnd = rawTracks.reduce(
        (acc, t) => Math.max(acc, Number.isFinite(Number(t?.endSec)) ? Number(t.endSec) : 0),
        0
      );
      const durationSec = Math.max(
        1,
        Math.min(
          120,
          Number.isFinite(Number(args.duration_sec)) && Number(args.duration_sec) > 0
            ? Number(args.duration_sec)
            : maxTrackEnd || 5
        )
      );
      const id = crypto.randomUUID().slice(0, 8);
      const relHtml = path.posix.join('assets', `hf-${id}.html`);
      const fullHtml = path.join(ctx.storageDir, relHtml);
      const rendered = await renderHyperframesComposition({
        composition: {
          title,
          width: dims.width,
          height: dims.height,
          durationSec,
          backgroundHex:
            typeof args.background_hex === 'string' ? args.background_hex : '#0D0E10',
          accentHex: typeof args.accent_hex === 'string' ? args.accent_hex : '#2563EB',
          tracks: rawTracks,
        },
        htmlOutputPath: fullHtml,
      });
      return {
        ok: true,
        html_url: `/storage/${relHtml}`,
        backend: rendered.backend,
        duration_sec: rendered.durationSec,
        track_count: rendered.trackCount,
        ...(rendered.warning ? { warning: rendered.warning } : {}),
      };
    }

    default:
      return { ok: false, error: `Ferramenta desconhecida: ${name}` };
  }
}
