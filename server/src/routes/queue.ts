import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { ENGINE_IDS, type EngineId, type RenderJob, type RenderStatus, type ReviewStatus } from '../types.js';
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
