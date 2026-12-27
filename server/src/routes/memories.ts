import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import type { MemoryCategory, MemoryItem, MemoryScope } from '../types.js';
import type { RouteDeps } from './context.js';

const scopeSchema = z.enum(['editor', 'creator', 'global']);
const categorySchema = z.enum([
  'style',
  'brand',
  'audience',
  'preference',
  'fact',
  'feedback',
]);

const createMemorySchema = z.object({
  engine: scopeSchema.default('global'),
  category: categorySchema.default('preference'),
  key: z.string().trim().min(1).max(120),
  content: z.string().trim().min(1).max(2000),
  source: z.string().trim().min(1).max(60).optional(),
  pinned: z.boolean().optional(),
});

const patchMemorySchema = z.object({
  engine: scopeSchema.optional(),
  category: categorySchema.optional(),
  key: z.string().trim().min(1).max(120).optional(),
  content: z.string().trim().min(1).max(2000).optional(),
  pinned: z.boolean().optional(),
});

interface MemoryRow {
  id: string;
  engine: MemoryScope;
  category: MemoryCategory;
  key: string;
  content: string;
  source: string;
  pinned: number;
  created_at: string;
  updated_at: string;
  last_used_at: string | null;
}

export function mapMemoryRow(row: MemoryRow): MemoryItem {
  return {
    id: row.id,
    engine: row.engine,
    category: row.category,
    key: row.key,
    content: row.content,
    source: row.source,
    pinned: row.pinned === 1,
    created_at: row.created_at,
    updated_at: row.updated_at,
    last_used_at: row.last_used_at,
  };
}

export function createMemoriesRouter(deps: RouteDeps): Router {
  const router = Router();

  router.get('/', (req, res, next) => {
    try {
      const conditions: string[] = [];
      const params: unknown[] = [];

      if (typeof req.query.engine === 'string' && req.query.engine.trim()) {
        const engine = scopeSchema.parse(req.query.engine.trim());
        if (engine === 'global') {
          conditions.push('engine = ?');
          params.push('global');
        } else {
          conditions.push(`engine IN (?, 'global')`);
          params.push(engine);
        }
      }

      if (typeof req.query.category === 'string' && req.query.category.trim()) {
        const category = categorySchema.parse(req.query.category.trim());
        conditions.push('category = ?');
        params.push(category);
      }

      if (typeof req.query.q === 'string' && req.query.q.trim()) {
        const like = `%${req.query.q.trim().toLowerCase()}%`;
        conditions.push('(LOWER(key) LIKE ? OR LOWER(content) LIKE ?)');
        params.push(like, like);
      }

      const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      const rows = deps.db
        .prepare(
          `SELECT * FROM memories ${whereClause}
           ORDER BY pinned DESC, updated_at DESC`
        )
        .all(...params) as MemoryRow[];

      res.json({ memories: rows.map(mapMemoryRow) });
    } catch (err) {
      next(err);
    }
  });

  router.post('/', (req, res, next) => {
    try {
      const parsed = createMemorySchema.parse(req.body);
      const now = new Date().toISOString();
      const existing = deps.db
        .prepare(`SELECT * FROM memories WHERE engine = ? AND key = ?`)
        .get(parsed.engine, parsed.key) as MemoryRow | undefined;

      let id: string;
      let statusCode = 201;

      if (existing) {
        id = existing.id;
        statusCode = 200;
        deps.db
          .prepare(
            `UPDATE memories
             SET category = ?, content = ?, source = ?, pinned = ?, updated_at = ?
             WHERE id = ?`
          )
          .run(
            parsed.category,
            parsed.content,
            parsed.source ?? existing.source,
            parsed.pinned !== undefined ? (parsed.pinned ? 1 : 0) : existing.pinned,
            now,
            id
          );
      } else {
        id = crypto.randomUUID();
        deps.db
          .prepare(
            `INSERT INTO memories (id, engine, category, key, content, source, pinned, created_at, updated_at, last_used_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`
          )
          .run(
            id,
            parsed.engine,
            parsed.category,
            parsed.key,
            parsed.content,
            parsed.source ?? 'user',
            parsed.pinned ? 1 : 0,
            now,
            now
          );
      }

      const row = deps.db.prepare(`SELECT * FROM memories WHERE id = ?`).get(id) as MemoryRow;
      const memory = mapMemoryRow(row);
      deps.events.emit('memories:updated', { action: existing ? 'updated' : 'created', memory });
      res.status(statusCode).json(memory);
    } catch (err) {
      next(err);
    }
  });

  router.patch('/:id', (req, res, next) => {
    try {
      const existing = deps.db
        .prepare(`SELECT * FROM memories WHERE id = ?`)
        .get(req.params.id) as MemoryRow | undefined;
      if (!existing) {
        res.status(404).json({ error: 'Memória não encontrada.' });
        return;
      }

      const parsed = patchMemorySchema.parse(req.body);
      const nextEngine = parsed.engine ?? existing.engine;
      const nextKey = parsed.key ?? existing.key;
      const nextCategory = parsed.category ?? existing.category;
      const nextContent = parsed.content ?? existing.content;
      const nextPinned =
        parsed.pinned !== undefined ? (parsed.pinned ? 1 : 0) : existing.pinned;

      if (nextEngine !== existing.engine || nextKey !== existing.key) {
        const conflict = deps.db
          .prepare(`SELECT id FROM memories WHERE engine = ? AND key = ? AND id != ?`)
          .get(nextEngine, nextKey, existing.id);
        if (conflict) {
          res.status(409).json({
            error: `Já existe uma memória '${nextKey}' no escopo '${nextEngine}'.`,
          });
          return;
        }
      }

      const now = new Date().toISOString();
      deps.db
        .prepare(
          `UPDATE memories
           SET engine = ?, category = ?, key = ?, content = ?, pinned = ?, updated_at = ?
           WHERE id = ?`
        )
        .run(nextEngine, nextCategory, nextKey, nextContent, nextPinned, now, existing.id);

      const updated = deps.db
        .prepare(`SELECT * FROM memories WHERE id = ?`)
        .get(existing.id) as MemoryRow;
      const memory = mapMemoryRow(updated);
      deps.events.emit('memories:updated', { action: 'updated', memory });
      res.json(memory);
    } catch (err) {
      next(err);
    }
  });

  router.delete('/:id', (req, res) => {
    const existing = deps.db
      .prepare(`SELECT * FROM memories WHERE id = ?`)
      .get(req.params.id) as MemoryRow | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Memória não encontrada.' });
      return;
    }

    deps.db.prepare(`DELETE FROM memories WHERE id = ?`).run(existing.id);
    deps.events.emit('memories:updated', { action: 'deleted', id: existing.id });
    res.json({ ok: true, id: existing.id });
  });

  return router;
}
