import crypto from 'node:crypto';
import path from 'node:path';
import { Router } from 'express';
import { z } from 'zod';
import { resolveSafeStoragePath } from '../config.js';
import { parseTimecodeToSeconds } from '../media/ffmpeg.js';
import { buildFcpxml, buildOtio, type TimelineExportClip } from '../media/timelineExport.js';
import { ENGINE_IDS, type EngineId, type TimelineRecord } from '../types.js';
import { safeJsonParse, type RouteDeps } from './context.js';

const engineSchema = z.enum(ENGINE_IDS);

const createTimelineSchema = z.object({
  conversation_id: z.string().trim().min(1).nullable().optional(),
  engine: engineSchema,
  title: z.string().trim().min(1).max(200),
  data: z.record(z.unknown()),
});

interface TimelineRow {
  id: string;
  conversation_id: string | null;
  engine: EngineId;
  title: string;
  version: number;
  data_json: string;
  created_at: string;
  updated_at: string;
}

export function mapTimelineRow(row: TimelineRow): TimelineRecord {
  return {
    id: row.id,
    conversation_id: row.conversation_id,
    engine: row.engine,
    title: row.title,
    version: row.version,
    data: safeJsonParse<Record<string, unknown>>(row.data_json, {}),
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export function createTimelinesRouter(deps: RouteDeps): Router {
  const router = Router();

  router.get('/', (req, res, next) => {
    try {
      const conditions: string[] = [];
      const params: unknown[] = [];

      if (typeof req.query.conversationId === 'string' && req.query.conversationId.trim()) {
        conditions.push('conversation_id = ?');
        params.push(req.query.conversationId.trim());
      }

      if (typeof req.query.engine === 'string' && req.query.engine.trim()) {
        conditions.push('engine = ?');
        params.push(engineSchema.parse(req.query.engine.trim()));
      }

      const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      const rows = deps.db
        .prepare(
          `SELECT * FROM timelines ${whereClause}
           ORDER BY version DESC, updated_at DESC`
        )
        .all(...params) as TimelineRow[];

      res.json({ timelines: rows.map(mapTimelineRow) });
    } catch (err) {
      next(err);
    }
  });

  router.post('/', (req, res, next) => {
    try {
      const parsed = createTimelineSchema.parse(req.body);
      const convId = parsed.conversation_id ?? null;

      const maxRow = (
        convId
          ? deps.db
              .prepare(`SELECT MAX(version) AS maxVer FROM timelines WHERE conversation_id = ?`)
              .get(convId)
          : deps.db
              .prepare(
                `SELECT MAX(version) AS maxVer FROM timelines
                 WHERE conversation_id IS NULL AND engine = ? AND title = ?`
              )
              .get(parsed.engine, parsed.title)
      ) as { maxVer: number | null } | undefined;

      const nextVersion = (maxRow?.maxVer ?? 0) + 1;
      const id = crypto.randomUUID();
      const now = new Date().toISOString();

      deps.db
        .prepare(
          `INSERT INTO timelines (id, conversation_id, engine, title, version, data_json, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          id,
          convId,
          parsed.engine,
          parsed.title,
          nextVersion,
          JSON.stringify(parsed.data),
          now,
          now
        );

      const row = deps.db.prepare(`SELECT * FROM timelines WHERE id = ?`).get(id) as TimelineRow;
      const timeline = mapTimelineRow(row);
      deps.events.emit('timeline:updated', { action: 'created', timeline });
      res.status(201).json(timeline);
    } catch (err) {
      next(err);
    }
  });

  router.get('/:id/export', (req, res) => {
    const row = deps.db
      .prepare(`SELECT * FROM timelines WHERE id = ?`)
      .get(req.params.id) as TimelineRow | undefined;
    if (!row) {
      res.status(404).json({ error: 'Timeline não encontrada.' });
      return;
    }

    const fmt = req.query.format === 'otio' ? 'otio' : 'fcpxml';
    const data = safeJsonParse<Record<string, unknown>>(row.data_json, {});
    const rawClips = Array.isArray(data.clips)
      ? data.clips
      : Array.isArray((data.tracks as { video?: unknown[] } | undefined)?.video)
        ? (data.tracks as { video: unknown[] }).video
        : [];

    const clips: TimelineExportClip[] = rawClips
      .filter((c): c is Record<string, unknown> => Boolean(c && typeof c === 'object'))
      .map((c, idx) => {
        const rawSrc =
          typeof c.sourcePath === 'string'
            ? c.sourcePath
            : typeof c.input_path === 'string'
              ? c.input_path
              : typeof c.file_path === 'string'
                ? c.file_path
                : '';
        const safeFull = rawSrc ? resolveSafeStoragePath(deps.storageDir, rawSrc) : null;
        const startSec =
          parseTimecodeToSeconds((c.startSec ?? c.start) as string | number | undefined) ?? 0;
        const endRaw = parseTimecodeToSeconds((c.endSec ?? c.end) as string | number | undefined);
        const durSec =
          typeof c.durationSec === 'number' && Number.isFinite(c.durationSec)
            ? c.durationSec
            : undefined;
        const endSec = endRaw !== undefined && endRaw > startSec ? endRaw : startSec + (durSec ?? 5);
        return {
          title: typeof c.title === 'string' && c.title.trim() ? c.title.trim() : `Clip ${idx + 1}`,
          sourcePath: safeFull ?? path.join(deps.storageDir, 'uploads', rawSrc || `clip_${idx + 1}.mp4`),
          startSec,
          endSec,
          durationSec: Math.max(durSec ?? 0, endSec),
          notes: typeof c.notes === 'string' ? c.notes : undefined,
        };
      });

    if (clips.length === 0) {
      clips.push({
        title: row.title,
        sourcePath: path.join(deps.storageDir, 'uploads', 'placeholder.mp4'),
        startSec: 0,
        endSec: 5,
        durationSec: 5,
      });
    }

    const safeName =
      row.title
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .slice(0, 40) || 'rig_timeline';

    if (fmt === 'otio') {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${safeName}-v${row.version}.otio"`);
      res.send(buildOtio({ title: row.title, clips }));
      return;
    }

    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${safeName}-v${row.version}.fcpxml"`);
    res.send(buildFcpxml({ title: row.title, clips }));
  });

  router.post('/:id/restore', (req, res, next) => {
    try {
      const existing = deps.db
        .prepare(`SELECT * FROM timelines WHERE id = ?`)
        .get(req.params.id) as TimelineRow | undefined;
      if (!existing) {
        res.status(404).json({ error: 'Versão de timeline não encontrada.' });
        return;
      }

      const maxRow = (
        existing.conversation_id
          ? deps.db
              .prepare(`SELECT MAX(version) AS maxVer FROM timelines WHERE conversation_id = ?`)
              .get(existing.conversation_id)
          : deps.db
              .prepare(
                `SELECT MAX(version) AS maxVer FROM timelines
                 WHERE conversation_id IS NULL AND engine = ? AND title = ?`
              )
              .get(existing.engine, existing.title)
      ) as { maxVer: number | null } | undefined;

      const nextVersion = (maxRow?.maxVer ?? existing.version) + 1;
      const id = crypto.randomUUID();
      const now = new Date().toISOString();

      deps.db
        .prepare(
          `INSERT INTO timelines (id, conversation_id, engine, title, version, data_json, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          id,
          existing.conversation_id,
          existing.engine,
          existing.title,
          nextVersion,
          existing.data_json,
          now,
          now
        );

      const row = deps.db.prepare(`SELECT * FROM timelines WHERE id = ?`).get(id) as TimelineRow;
      const timeline = mapTimelineRow(row);
      deps.events.emit('timeline:updated', {
        action: 'restored',
        restoredFromId: existing.id,
        timeline,
      });
      res.status(201).json(timeline);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
