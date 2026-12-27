import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import { z } from 'zod';
import { resolveSafeStoragePath } from '../config.js';
import {
  extractLastFrame,
  generateThumbnail,
  parseTimecodeToSeconds,
  stitchClips,
} from '../media/ffmpeg.js';
import { buildFcpxml, buildOtio, type TimelineExportClip } from '../media/timelineExport.js';
import {
  ENGINE_IDS,
  type EngineId,
  type FlowTransition,
  type LibraryCategory,
  type RenderJob,
  type RenderStatus,
  type ReviewStatus,
} from '../types.js';
import { safeJsonParse, type RouteDeps } from './context.js';

const engineSchema = z.enum(ENGINE_IDS);
const statusSchema = z.enum(['queued', 'processing', 'completed', 'failed', 'cancelled']);
const reviewStatusSchema = z.enum(['pending', 'approved', 'needs_revision']);

const createJobSchema = z.object({
  conversation_id: z.string().trim().min(1).nullable().optional(),
  engine: engineSchema.optional(),
  title: z.string().trim().min(1).max(200),
  input_path: z.string().trim().max(500).nullable().optional(),
  params: z.record(z.unknown()).optional(),
});

const stitchSchema = z.object({
  engine: engineSchema,
  jobIds: z.array(z.string().trim().min(1)).optional(),
  title: z.string().trim().max(160).optional(),
  format: z.enum(['9:16', '16:9', '1:1']).optional(),
  transition: z.enum(['cut', 'fade']).optional(),
});

const updateJobSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  status: statusSchema.optional(),
  review_status: reviewStatusSchema.optional(),
  progress: z.number().int().min(0).max(100).optional(),
  output_path: z.string().trim().max(500).nullable().optional(),
  params: z.record(z.unknown()).optional(),
  error_message: z.string().max(2000).nullable().optional(),
});

interface QueueRow {
  id: string;
  conversation_id: string | null;
  engine: EngineId;
  title: string;
  status: RenderStatus;
  review_status: ReviewStatus;
  progress: number;
  input_path: string | null;
  output_path: string | null;
  params_json: string;
  error_message: string | null;
  created_at: string;
  updated_at: string;
}

function slugifyHandle(raw: string): string {
  return (
    raw
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 48) || 'cena'
  );
}

function mapQueueRow(row: QueueRow): RenderJob {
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
    params: safeJsonParse<Record<string, unknown>>(row.params_json, {}),
    error_message: row.error_message,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function computeSummary(items: RenderJob[]) {
  return items.reduce(
    (acc, item) => {
      acc.total += 1;
      acc[item.status] += 1;
      return acc;
    },
    {
      total: 0,
      queued: 0,
      processing: 0,
      completed: 0,
      failed: 0,
      cancelled: 0,
    }
  );
}

export function createQueueRouter(deps: RouteDeps): Router {
  const router = Router();

  router.get('/', (req, res, next) => {
    try {
      const conditions: string[] = [];
      const params: unknown[] = [];

      if (typeof req.query.conversationId === 'string' && req.query.conversationId.trim()) {
        conditions.push('conversation_id = ?');
        params.push(req.query.conversationId.trim());
      }
      if (req.query.engine !== undefined) {
        conditions.push('engine = ?');
        params.push(engineSchema.parse(req.query.engine));
      }
      if (req.query.status !== undefined) {
        conditions.push('status = ?');
        params.push(statusSchema.parse(req.query.status));
      }

      const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      const rows = deps.db
        .prepare(`SELECT * FROM render_queue ${whereClause} ORDER BY created_at DESC, rowid DESC`)
        .all(...params) as QueueRow[];

      const items = rows.map(mapQueueRow);
      res.json({
        items,
        summary: computeSummary(items),
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/', (req, res, next) => {
    try {
      const parsed = createJobSchema.parse(req.body);
      let engine: EngineId = parsed.engine ?? 'editor';
      const conversationId = parsed.conversation_id ?? null;

      if (conversationId) {
        const conv = deps.db
          .prepare(`SELECT id, engine FROM conversations WHERE id = ?`)
          .get(conversationId) as { id: string; engine: EngineId } | undefined;
        if (!conv) {
          res.status(404).json({ error: 'Conversa não encontrada.' });
          return;
        }
        engine = conv.engine;
      }

      const id = crypto.randomUUID();
      const now = new Date().toISOString();

      deps.db
        .prepare(
          `INSERT INTO render_queue (
            id, conversation_id, engine, title, status, review_status, progress, input_path, output_path, params_json, error_message, created_at, updated_at
          ) VALUES (?, ?, ?, ?, 'queued', 'pending', 0, ?, NULL, ?, NULL, ?, ?)`
        )
        .run(
          id,
          conversationId,
          engine,
          parsed.title,
          parsed.input_path ?? null,
          JSON.stringify(parsed.params ?? {}),
          now,
          now
        );

      const row = deps.db.prepare(`SELECT * FROM render_queue WHERE id = ?`).get(id) as QueueRow;
      const job = mapQueueRow(row);
      deps.events.emit('queue:updated', { action: 'created', job });
      deps.queueWorker?.wake();
      res.status(201).json(job);
    } catch (err) {
      next(err);
    }
  });

  // Register /export-timeline BEFORE /:id routes so Express does not treat it as a job ID
  router.get('/export-timeline', (req, res, next) => {
    try {
      const engine = engineSchema.parse(req.query.engine ?? 'editor');
      const format = req.query.format === 'otio' ? 'otio' : 'fcpxml';
      const jobIdsRaw = typeof req.query.jobIds === 'string' ? req.query.jobIds.trim() : '';
      const jobIds = jobIdsRaw
        ? jobIdsRaw.split(',').map((s) => s.trim()).filter(Boolean)
        : [];

      let rows: QueueRow[];
      if (jobIds.length > 0) {
        rows = jobIds
          .map(
            (id) =>
              deps.db
                .prepare(`SELECT * FROM render_queue WHERE id = ? AND engine = ?`)
                .get(id, engine) as QueueRow | undefined
          )
          .filter((r): r is QueueRow => Boolean(r));
      } else {
        rows = deps.db
          .prepare(
            `SELECT * FROM render_queue WHERE engine = ? AND status IN ('completed', 'queued', 'processing')
             ORDER BY created_at ASC`
          )
          .all(engine) as QueueRow[];
      }

      if (rows.length === 0) {
        res.status(404).json({ error: 'Nenhum clipe disponível para exportar a timeline.' });
        return;
      }

      const clips: TimelineExportClip[] = rows.map((row) => {
        const params = safeJsonParse<Record<string, unknown>>(row.params_json, {});
        const preferredRel = row.input_path || row.output_path || '';
        const safeFull = preferredRel
          ? resolveSafeStoragePath(deps.storageDir, preferredRel)
          : null;
        const startSec =
          row.input_path
            ? (parseTimecodeToSeconds(params.start as string | number | undefined) ?? 0)
            : 0;
        const endRaw =
          row.input_path
            ? parseTimecodeToSeconds(params.end as string | number | undefined)
            : undefined;
        const durSec =
          typeof params.durationSec === 'number' && Number.isFinite(params.durationSec)
            ? params.durationSec
            : undefined;
        const endSec =
          endRaw !== undefined && endRaw > startSec ? endRaw : startSec + (durSec ?? 5);
        const fmtRaw = params.format;
        const clipFmt: '9:16' | '16:9' | '1:1' =
          fmtRaw === '16:9' || fmtRaw === '1:1' ? fmtRaw : '9:16';

        return {
          title: row.title,
          sourcePath: safeFull ?? path.join(deps.storageDir, 'uploads', `${row.id}.mp4`),
          startSec,
          endSec,
          durationSec: Math.max(durSec ?? 0, endSec),
          notes: typeof params.notes === 'string' ? params.notes : undefined,
          format: clipFmt,
        };
      });

      const title = `RIG ${engine === 'editor' ? 'Editor' : 'Creator'} Timeline`;
      const baseName = `rig_${engine}_timeline`;
      if (format === 'otio') {
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="${baseName}.otio"`);
        res.send(buildOtio({ title, format: clips[0]?.format ?? '9:16', clips }));
        return;
      }

      res.setHeader('Content-Type', 'application/xml; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${baseName}.fcpxml"`);
      res.send(buildFcpxml({ title, format: clips[0]?.format ?? '9:16', clips }));
    } catch (err) {
      next(err);
    }
  });

  // Register /stitch BEFORE /:id routes so Express does not treat "stitch" as an ID
  router.post('/stitch', async (req, res, next) => {
    try {
      const parsed = stitchSchema.parse(req.body);
      let rows: QueueRow[];
      if (parsed.jobIds && parsed.jobIds.length > 0) {
        rows = parsed.jobIds
          .map(
            (id) =>
              deps.db
                .prepare(`SELECT * FROM render_queue WHERE id = ? AND engine = ?`)
                .get(id, parsed.engine) as QueueRow | undefined
          )
          .filter((r): r is QueueRow => Boolean(r));
      } else {
        rows = deps.db
          .prepare(
            `SELECT * FROM render_queue WHERE engine = ? AND status = 'completed' AND output_path IS NOT NULL
             ORDER BY created_at ASC`
          )
          .all(parsed.engine) as QueueRow[];
      }

      const inputs: string[] = [];
      for (const row of rows) {
        if (row.status !== 'completed' || !row.output_path) continue;
        const full = resolveSafeStoragePath(deps.storageDir, row.output_path);
        if (full && fs.existsSync(full)) {
          inputs.push(full);
        }
      }

      const minRequired = parsed.jobIds && parsed.jobIds.length === 1 ? 1 : 2;
      if (inputs.length < minRequired) {
        res.status(400).json({
          error:
            inputs.length === 0
              ? 'Nenhum clipe concluído com arquivo no disco para costurar.'
              : 'Conclua pelo menos 2 clipes para costurar uma sequência.',
        });
        return;
      }

      const aspectRatio = parsed.format ?? '9:16';
      const transition: FlowTransition = parsed.transition ?? 'cut';
      const title = parsed.title?.trim() || `Sequência Flow (${inputs.length} cenas)`;
      const jobId = crypto.randomUUID();
      const filename = `${Date.now()}-${jobId.slice(0, 8)}-${slugifyHandle(title)}.mp4`;
      const relOutput = path.posix.join('exports', filename);
      const fullOutput = path.join(deps.storageDir, relOutput);

      const result = await stitchClips({
        inputs,
        outputPath: fullOutput,
        aspectRatio,
        transition,
      });

      const thumbRel = path.posix.join('assets', `thumb-${jobId.slice(0, 8)}.jpg`);
      const thumbOk = await generateThumbnail(
        fullOutput,
        path.join(deps.storageDir, thumbRel)
      );
      const thumbnailUrl = thumbOk ? `/storage/${thumbRel}` : undefined;

      const now = new Date().toISOString();
      const paramsJson = JSON.stringify({
        format: aspectRatio,
        transition,
        stitchedFrom: rows.map((r) => r.id),
        clipCount: result.clipCount,
        durationSec: result.durationSec,
        ...(thumbnailUrl ? { thumbnailUrl } : {}),
      });

      deps.db
        .prepare(
          `INSERT INTO render_queue (
            id, conversation_id, engine, title, status, review_status, progress, input_path, output_path, params_json, error_message, created_at, updated_at
          ) VALUES (?, ?, ?, ?, 'completed', 'pending', 100, NULL, ?, ?, NULL, ?, ?)`
        )
        .run(
          jobId,
          rows[0]?.conversation_id ?? null,
          parsed.engine,
          title,
          relOutput,
          paramsJson,
          now,
          now
        );

      const category: LibraryCategory =
        parsed.engine === 'editor' ? 'generated_clips' : 'assets_gameplays';
      const libId = crypto.randomUUID();
      const baseHandle = slugifyHandle(title);
      let handle = baseHandle;
      let suffix = 2;
      while (
        deps.db
          .prepare(`SELECT 1 FROM library_items WHERE engine = ? AND handle = ?`)
          .get(parsed.engine, handle)
      ) {
        handle = `${baseHandle}_${suffix}`;
        suffix += 1;
      }

      deps.db
        .prepare(
          `INSERT INTO library_items (id, engine, category, name, handle, file_path, metadata_json, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          libId,
          parsed.engine,
          category,
          title,
          handle,
          relOutput,
          JSON.stringify({
            mimeType: 'video/mp4',
            sizeBytes: result.sizeBytes,
            durationSec: result.durationSec,
            format: aspectRatio,
            transition,
            clipCount: result.clipCount,
            stitched: true,
            ...(thumbnailUrl ? { thumbnailUrl } : {}),
            renderJobId: jobId,
          }),
          now
        );

      const jobRow = deps.db
        .prepare(`SELECT * FROM render_queue WHERE id = ?`)
        .get(jobId) as QueueRow;
      const job = mapQueueRow(jobRow);
      deps.events.emit('queue:updated', { action: 'stitched', job });
      deps.events.emit('library:updated', { action: 'stitched', id: libId });
      res.status(201).json({
        ok: true,
        job,
        outputUrl: job.output_url,
        clipCount: result.clipCount,
        durationSec: result.durationSec,
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/:id/capture-frame', async (req, res, next) => {
    try {
      const existing = deps.db
        .prepare(`SELECT * FROM render_queue WHERE id = ?`)
        .get(req.params.id) as QueueRow | undefined;
      if (!existing) {
        res.status(404).json({ error: 'Job da fila não encontrado.' });
        return;
      }
      if (existing.status !== 'completed' || !existing.output_path) {
        res.status(400).json({ error: 'O clipe ainda não possui arquivo renderizado.' });
        return;
      }
      const fullVideo = resolveSafeStoragePath(deps.storageDir, existing.output_path);
      if (!fullVideo || !fs.existsSync(fullVideo)) {
        res.status(404).json({ error: 'Arquivo do clipe não encontrado no disco.' });
        return;
      }

      const libId = crypto.randomUUID();
      const shortId = libId.slice(0, 8);
      const relFrame = path.posix.join('assets', `frame-${shortId}.jpg`);
      const fullFrame = path.join(deps.storageDir, relFrame);
      const ok = await extractLastFrame(fullVideo, fullFrame);
      if (!ok) {
        res.status(500).json({ error: 'Não foi possível extrair o último frame.' });
        return;
      }

      const stat = fs.statSync(fullFrame);
      const name = `Frame ${existing.title.slice(0, 36)}`;
      const baseHandle = `frame_${slugifyHandle(existing.title).slice(0, 36)}`;
      let handle = baseHandle;
      let suffix = 2;
      while (
        deps.db
          .prepare(`SELECT 1 FROM library_items WHERE engine = ? AND handle = ?`)
          .get(existing.engine, handle)
      ) {
        handle = `${baseHandle}_${suffix}`;
        suffix += 1;
      }
      const category: LibraryCategory =
        existing.engine === 'editor' ? 'raw_videos' : 'assets_gameplays';
      const now = new Date().toISOString();
      const metadata = {
        mimeType: 'image/jpeg',
        sizeBytes: stat.size,
        isIngredient: true,
        capturedFromJobId: existing.id,
        thumbnailUrl: `/storage/${relFrame}`,
      };

      deps.db
        .prepare(
          `INSERT INTO library_items (id, engine, category, name, handle, file_path, metadata_json, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          libId,
          existing.engine,
          category,
          name,
          handle,
          relFrame,
          JSON.stringify(metadata),
          now
        );

      const item = {
        id: libId,
        engine: existing.engine,
        category,
        name,
        handle,
        file_path: relFrame,
        file_url: `/api/library/${libId}/file`,
        metadata,
        created_at: now,
      };
      deps.events.emit('library:updated', { action: 'frame_captured', item });
      res.status(201).json({
        ok: true,
        item,
        frameUrl: `/storage/${relFrame}`,
      });
    } catch (err) {
      next(err);
    }
  });

  router.get('/:id', (req, res) => {
    const row = deps.db
      .prepare(`SELECT * FROM render_queue WHERE id = ?`)
      .get(req.params.id) as QueueRow | undefined;
    if (!row) {
      res.status(404).json({ error: 'Job da fila não encontrado.' });
      return;
    }
    res.json(mapQueueRow(row));
  });

  router.patch('/:id', (req, res, next) => {
    try {
      const existing = deps.db
        .prepare(`SELECT * FROM render_queue WHERE id = ?`)
        .get(req.params.id) as QueueRow | undefined;
      if (!existing) {
        res.status(404).json({ error: 'Job da fila não encontrado.' });
        return;
      }

      const parsed = updateJobSchema.parse(req.body);
      const nextStatus = parsed.status ?? existing.status;
      const nextProgress =
        parsed.progress !== undefined
          ? parsed.progress
          : nextStatus === 'completed'
            ? 100
            : nextStatus === 'queued'
              ? 0
              : existing.progress;
      const existingParams = safeJsonParse<Record<string, unknown>>(existing.params_json, {});
      const nextParams = parsed.params ? { ...existingParams, ...parsed.params } : existingParams;
      const now = new Date().toISOString();

      deps.db
        .prepare(
          `UPDATE render_queue
           SET title = ?, status = ?, review_status = ?, progress = ?, output_path = ?, params_json = ?, error_message = ?, updated_at = ?
           WHERE id = ?`
        )
        .run(
          parsed.title ?? existing.title,
          nextStatus,
          parsed.review_status ?? existing.review_status,
          nextProgress,
          parsed.output_path !== undefined ? parsed.output_path : existing.output_path,
          JSON.stringify(nextParams),
          parsed.error_message !== undefined ? parsed.error_message : existing.error_message,
          now,
          existing.id
        );

      if (nextStatus === 'cancelled') {
        deps.queueWorker?.cancelJob(existing.id);
      } else if (nextStatus === 'queued') {
        deps.queueWorker?.wake();
      }

      const updated = deps.db
        .prepare(`SELECT * FROM render_queue WHERE id = ?`)
        .get(existing.id) as QueueRow;
      const job = mapQueueRow(updated);
      deps.events.emit('queue:updated', { action: 'updated', job });
      res.json(job);
    } catch (err) {
      next(err);
    }
  });

  router.delete('/:id', (req, res) => {
    deps.queueWorker?.cancelJob(req.params.id);
    const info = deps.db.prepare(`DELETE FROM render_queue WHERE id = ?`).run(req.params.id);
    if (info.changes === 0) {
      res.status(404).json({ error: 'Job da fila não encontrado.' });
      return;
    }
    deps.events.emit('queue:updated', { action: 'deleted', id: req.params.id });
    res.json({ ok: true, id: req.params.id });
  });

  return router;
}
