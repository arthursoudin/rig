import crypto from 'node:crypto';
import fs from 'node:fs';
import { Router } from 'express';
import { z } from 'zod';
import { resolveSafeStoragePath } from '../config.js';
import { probeMedia } from '../media/ffmpeg.js';
import { buildFcpxml, buildOtio } from '../media/timelineExport.js';
import {
  annotateTranscriptSegments,
  buildKeptRanges,
  buildVadFallbackSegments,
} from '../media/transcriptEditor.js';
import { transcribeAudio, type WhisperTranscriptSegment } from '../media/whisper.js';
import { ENGINE_IDS, type EngineId } from '../types.js';
import { safeJsonParse, type RouteDeps } from './context.js';

interface TranscriptRow {
  id: string;
  library_item_id: string | null;
  language: string | null;
  backend: string;
  full_text: string;
  segments_json: string;
  created_at: string;
}

interface LibraryRow {
  id: string;
  engine: EngineId;
  name: string;
  handle: string;
  file_path: string | null;
}

const generateSchema = z.object({
  libraryItemId: z.string().trim().min(1),
  language: z.string().trim().max(16).optional(),
  allowFallback: z.boolean().optional(),
  force: z.boolean().optional(),
});

const applyCutsSchema = z.object({
  cutSegmentIds: z.array(z.string().trim()).default([]),
  engine: z.enum(ENGINE_IDS).optional(),
  format: z.enum(['9:16', '16:9', '1:1']).optional(),
  voiceEnhance: z.boolean().optional(),
  autoReframe: z.boolean().optional(),
  normalizeAudio: z.boolean().optional(),
  exportFormat: z.enum(['fcpxml', 'otio']).optional(),
  title: z.string().trim().max(160).optional(),
});

function formatTranscriptResponse(row: TranscriptRow, totalDurationSec = 0) {
  const rawSegments = safeJsonParse<WhisperTranscriptSegment[]>(row.segments_json, []);
  const segments = annotateTranscriptSegments(rawSegments);
  const derivedDuration =
    totalDurationSec > 0
      ? totalDurationSec
      : Math.max(...segments.map((s) => s.endSec), 0);
  return {
    id: row.id,
    library_item_id: row.library_item_id,
    language: row.language,
    backend: row.backend,
    full_text: row.full_text,
    segments,
    summary: {
      segmentCount: segments.length,
      badTakeCount: segments.filter((s) => s.isBadTake).length,
      fillerCount: segments.filter((s) => s.isFiller).length,
      suggestedCutCount: segments.filter((s) => s.suggestedCut).length,
      totalDurationSec: Number(derivedDuration.toFixed(2)),
    },
    created_at: row.created_at,
  };
}

export function createTranscriptsRouter(deps: RouteDeps): Router {
  const router = Router();

  router.get('/', (req, res) => {
    const libraryItemId =
      typeof req.query.libraryItemId === 'string' ? req.query.libraryItemId.trim() : '';
    if (!libraryItemId) {
      res.status(400).json({ error: 'Informe libraryItemId.' });
      return;
    }

    const row = deps.db
      .prepare(
        `SELECT * FROM transcripts WHERE library_item_id = ? ORDER BY created_at DESC LIMIT 1`
      )
      .get(libraryItemId) as TranscriptRow | undefined;

    if (!row) {
      res.json({ transcript: null });
      return;
    }
    res.json({ transcript: formatTranscriptResponse(row) });
  });

  router.post('/generate', async (req, res, next) => {
    try {
      const parsed = generateSchema.parse(req.body);
      const item = deps.db
        .prepare(`SELECT id, engine, name, handle, file_path FROM library_items WHERE id = ?`)
        .get(parsed.libraryItemId) as LibraryRow | undefined;

      if (!item || !item.file_path) {
        res.status(404).json({ error: 'Vídeo não encontrado na biblioteca.' });
        return;
      }

      const fullPath = resolveSafeStoragePath(deps.storageDir, item.file_path);
      if (!fullPath || !fs.existsSync(fullPath)) {
        res.status(404).json({ error: 'Arquivo de vídeo não encontrado no disco.' });
        return;
      }

      if (!parsed.force) {
        const existing = deps.db
          .prepare(
            `SELECT * FROM transcripts WHERE library_item_id = ? ORDER BY created_at DESC LIMIT 1`
          )
          .get(item.id) as TranscriptRow | undefined;
        if (existing) {
          const probe = await probeMedia(fullPath).catch(() => null);
          res.json({
            transcript: formatTranscriptResponse(existing, probe?.durationSec ?? 0),
            reused: true,
          });
          return;
        }
      }

      let row: TranscriptRow | undefined;
      let usedFallback = false;
      let totalDur = 0;

      try {
        const created = await transcribeAudio({
          db: deps.db,
          libraryItemId: item.id,
          inputMediaPath: fullPath,
          language: parsed.language,
        });
        row = deps.db
          .prepare(`SELECT * FROM transcripts WHERE id = ?`)
          .get(created.id) as TranscriptRow | undefined;
      } catch (err) {
        if (parsed.allowFallback === false) {
          throw err;
        }
        usedFallback = true;
        const vad = await buildVadFallbackSegments(fullPath);
        totalDur = vad.durationSec;
        const id = crypto.randomUUID();
        const now = new Date().toISOString();
        deps.db
          .prepare(
            `INSERT INTO transcripts (id, library_item_id, language, backend, full_text, segments_json, created_at)
             VALUES (?, ?, ?, 'vad-fallback', ?, ?, ?)`
          )
          .run(id, item.id, parsed.language ?? 'pt', vad.fullText, JSON.stringify(vad.segments), now);
        row = deps.db
          .prepare(`SELECT * FROM transcripts WHERE id = ?`)
          .get(id) as TranscriptRow | undefined;
      }

      if (!row) {
        res.status(500).json({ error: 'Não foi possível salvar a transcrição.' });
        return;
      }

      if (totalDur <= 0) {
        const probe = await probeMedia(fullPath).catch(() => null);
        totalDur = probe?.durationSec ?? 0;
      }

      res.status(201).json({
        transcript: formatTranscriptResponse(row, totalDur),
        usedFallback,
        reused: false,
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/:id/apply-cuts', async (req, res, next) => {
    try {
      const parsed = applyCutsSchema.parse(req.body);
      const row = deps.db
        .prepare(`SELECT * FROM transcripts WHERE id = ?`)
        .get(req.params.id) as TranscriptRow | undefined;

      if (!row) {
        res.status(404).json({ error: 'Transcrição não encontrada.' });
        return;
      }

      const item = row.library_item_id
        ? (deps.db
            .prepare(`SELECT id, engine, name, handle, file_path FROM library_items WHERE id = ?`)
            .get(row.library_item_id) as LibraryRow | undefined)
        : undefined;

      if (!item || !item.file_path) {
        res.status(404).json({ error: 'Vídeo original associado não encontrado.' });
        return;
      }

      const fullPath = resolveSafeStoragePath(deps.storageDir, item.file_path);
      if (!fullPath || !fs.existsSync(fullPath)) {
        res.status(404).json({ error: 'Arquivo de vídeo ausente no disco.' });
        return;
      }

      const probe = await probeMedia(fullPath).catch(() => null);
      const totalDurationSec = probe?.durationSec ?? 0;
      const rawSegments = safeJsonParse<WhisperTranscriptSegment[]>(row.segments_json, []);
      const annotated = annotateTranscriptSegments(rawSegments);
      const keepRanges = buildKeptRanges(annotated, parsed.cutSegmentIds, totalDurationSec);

      if (keepRanges.length === 0) {
        res.status(400).json({ error: 'Você desmarcou todos os trechos. Mantenha ao menos um.' });
        return;
      }

      const format = parsed.format ?? '9:16';
      const title = parsed.title?.trim() || `${item.name} (Cortado)`;

      if (parsed.exportFormat === 'fcpxml' || parsed.exportFormat === 'otio') {
        const exportInput = {
          title,
          format,
          fps: 30,
          clips: keepRanges.map((r, idx) => ({
            title: `${item.name} #${idx + 1}`,
            sourcePath: fullPath,
            startSec: r.startSec,
            endSec: r.endSec,
            durationSec: totalDurationSec || r.endSec,
            format,
          })),
        };
        const safeFile = item.handle.replace(/[^a-z0-9_-]/gi, '_') || 'rig_timeline';
        if (parsed.exportFormat === 'otio') {
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.setHeader('Content-Disposition', `attachment; filename="${safeFile}.otio"`);
          res.send(buildOtio(exportInput));
        } else {
          res.setHeader('Content-Type', 'application/xml; charset=utf-8');
          res.setHeader('Content-Disposition', `attachment; filename="${safeFile}.fcpxml"`);
          res.send(buildFcpxml(exportInput));
        }
        return;
      }

      const jobId = crypto.randomUUID();
      const engine: EngineId = parsed.engine ?? item.engine ?? 'editor';
      const now = new Date().toISOString();
      const params = {
        format,
        keepRanges,
        voiceEnhance: parsed.voiceEnhance === true,
        autoReframe: parsed.autoReframe === true,
        normalizeAudio: parsed.normalizeAudio ?? true,
        cutFromTranscriptId: row.id,
        cutCount: parsed.cutSegmentIds.length,
      };

      deps.db
        .prepare(
          `INSERT INTO render_queue (
             id, conversation_id, engine, title, status, review_status, progress,
             input_path, output_path, params_json, error_message, created_at, updated_at
           ) VALUES (?, NULL, ?, ?, 'queued', 'pending', 0, ?, NULL, ?, NULL, ?, ?)`
        )
        .run(jobId, engine, title, item.file_path, JSON.stringify(params), now, now);

      const jobRow = deps.db
        .prepare(`SELECT * FROM render_queue WHERE id = ?`)
        .get(jobId) as Record<string, unknown>;
      const job = {
        ...jobRow,
        output_url: null,
        params,
      };

      deps.events.emit('queue:updated', { action: 'created', job });
      deps.queueWorker?.wake();

      res.status(201).json({
        ok: true,
        job,
        keptCount: keepRanges.length,
        cutCount: parsed.cutSegmentIds.length,
        keptDurationSec: Number(
          keepRanges.reduce((acc, r) => acc + r.durationSec, 0).toFixed(2)
        ),
      });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
