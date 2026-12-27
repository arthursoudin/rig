import crypto from 'node:crypto';
import fs from 'node:fs';
import type Database from 'better-sqlite3';
import { resolveSafeStoragePath } from '../config.js';
import {
  detectSilences,
  formatSecondsToTimecode,
  isFfmpegAvailable,
  probeMedia,
} from '../media/ffmpeg.js';
import { transcribeAudio, type WhisperTranscriptSegment } from '../media/whisper.js';
import type { EventBus } from '../services/events.js';
import type { EngineId } from '../types.js';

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
    description: 'Salva ou atualiza preferências no painel direito.',
    parameters: {
      type: 'object',
      properties: {
        preferences: {
          type: 'object',
          description: 'Mapa chave-valor das preferências definidas durante a conversa.',
        },
      },
      required: ['preferences'],
    },
  },
  {
    name: 'transcribe_video',
    description: 'Extrai áudio e gera transcrição com timestamps (Whisper).',
    parameters: {
      type: 'object',
      properties: {
        file_id: {
          type: 'string',
          description: 'ID ou @handle do item de vídeo na biblioteca.',
        },
      },
      required: ['file_id'],
    },
  },
  {
    name: 'detect_silence_and_hooks',
    description: 'Identifica silêncios e melhores ganchos usando FFmpeg e/ou transcrição.',
    parameters: {
      type: 'object',
      properties: {
        transcript_id: {
          type: 'string',
          description: 'ID da transcrição gerada (opcional se file_id for informado).',
        },
        file_id: {
          type: 'string',
          description: 'ID ou @handle do vídeo na biblioteca para análise de silêncio.',
        },
        mode: {
          type: 'string',
          description: 'Submodo de edição (ex.: shorts, clipper, long).',
        },
      },
      required: ['mode'],
    },
  },
  {
    name: 'propose_edit_plan',
    description: 'Envia o plano de cortes ou cenas para aprovação do usuário antes de renderizar.',
    parameters: {
      type: 'object',
      properties: {
        summary: {
          type: 'string',
          description: 'Resumo curto do plano proposto.',
        },
        clips_or_scenes: {
          type: 'array',
          description: 'Lista de cortes ou cenas propostas com title, start, end, format e notes.',
        },
      },
      required: ['clips_or_scenes'],
    },
  },
  {
    name: 'enqueue_render',
    description:
      'Adiciona cortes ou cenas aprovados na fila real do FFmpeg. Bloqueado até aprovação explícita do plano pelo usuário.',
    parameters: {
      type: 'object',
      properties: {
        job_params: {
          type: 'object',
          description: 'Parâmetros de corte, formato 9:16, legendas queimadas e exportação.',
        },
      },
      required: ['job_params'],
    },
  },
  {
    name: 'list_library',
    description: 'Consulta arquivos, estilos e skills disponíveis no motor ativo.',
    parameters: {
      type: 'object',
      properties: {
        engine: {
          type: 'string',
          description: 'Motor alvo: editor ou creator.',
        },
        category: {
          type: 'string',
          description: 'Categoria exclusiva do motor selecionado.',
        },
      },
      required: ['engine'],
    },
  },
];

export interface ProposedPlanItem {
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

      const items: ProposedPlanItem[] = rawList
        .filter((entry) => entry && typeof entry === 'object')
        .map((entry: any, idx) => ({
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
        }));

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

    default:
      return { ok: false, error: `Ferramenta desconhecida: ${name}` };
  }
}
