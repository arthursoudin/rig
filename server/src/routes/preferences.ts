import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { ENGINE_IDS, type Preference } from '../types.js';
import type { RouteDeps } from './context.js';

const engineSchema = z.enum(ENGINE_IDS);

const upsertPreferencesSchema = z.object({
  engine: engineSchema,
  conversation_id: z.string().trim().min(1).nullable().optional(),
  preferences: z.union([
    z.record(z.string()),
    z.array(
      z.object({
        key: z.string().trim().min(1).max(120),
        value: z.string().max(2000),
      })
    ),
  ]),
});

const patchPreferenceSchema = z.object({
  value: z.string().max(2000),
});

export function createPreferencesRouter(deps: RouteDeps): Router {
  const router = Router();

  router.get('/', (req, res, next) => {
    try {
      const engineParam = req.query.engine;
      const conversationId =
        typeof req.query.conversationId === 'string' && req.query.conversationId.trim()
          ? req.query.conversationId.trim()
          : undefined;
      const scope =
        typeof req.query.scope === 'string' ? req.query.scope : conversationId ? 'merged' : 'all';

      const conditions: string[] = [];
      const params: unknown[] = [];

      if (engineParam !== undefined) {
        conditions.push('engine = ?');
        params.push(engineSchema.parse(engineParam));
      }

      if (scope === 'global') {
        conditions.push('conversation_id IS NULL');
      } else if (scope === 'conversation') {
        if (!conversationId) {
          res.status(400).json({ error: "Informe 'conversationId' quando scope=conversation." });
          return;
        }
        conditions.push('conversation_id = ?');
        params.push(conversationId);
      } else if (conversationId) {
        conditions.push('(conversation_id = ? OR conversation_id IS NULL)');
        params.push(conversationId);
      }

      const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      const rows = deps.db
        .prepare(
          `SELECT * FROM preferences ${whereClause}
           ORDER BY CASE WHEN conversation_id IS NULL THEN 0 ELSE 1 END, key ASC`
        )
        .all(...params) as Preference[];

      if (scope === 'merged' && conversationId) {
        const merged = new Map<string, Preference>();
        for (const row of rows) {
          merged.set(`${row.engine}:${row.key}`, row);
        }
        res.json({ items: Array.from(merged.values()) });
        return;
      }

      res.json({ items: rows });
    } catch (err) {
      next(err);
    }
  });

  router.put('/', (req, res, next) => {
    try {
      const parsed = upsertPreferencesSchema.parse(req.body);
      const conversationId = parsed.conversation_id ?? null;

      if (conversationId) {
        const conv = deps.db
          .prepare(`SELECT id, engine FROM conversations WHERE id = ?`)
          .get(conversationId) as { id: string; engine: string } | undefined;
        if (!conv) {
          res.status(404).json({ error: 'Conversa não encontrada.' });
          return;
        }
        if (conv.engine !== parsed.engine) {
          res.status(400).json({
            error: `A conversa pertence ao motor '${conv.engine}', não '${parsed.engine}'.`,
          });
          return;
        }
      }

      const entries = Array.isArray(parsed.preferences)
        ? parsed.preferences
        : Object.entries(parsed.preferences).map(([key, value]) => ({
            key: key.trim(),
            value,
          }));

      const validEntries = entries.filter((entry) => entry.key.length > 0);
      const now = new Date().toISOString();
      const saved: Preference[] = [];

      const tx = deps.db.transaction(() => {
        for (const entry of validEntries) {
          const existing =
            conversationId === null
              ? (deps.db
                  .prepare(
                    `SELECT id FROM preferences WHERE engine = ? AND key = ? AND conversation_id IS NULL`
                  )
                  .get(parsed.engine, entry.key) as { id: string } | undefined)
              : (deps.db
                  .prepare(
                    `SELECT id FROM preferences WHERE engine = ? AND key = ? AND conversation_id = ?`
                  )
                  .get(parsed.engine, entry.key, conversationId) as { id: string } | undefined);

          if (existing) {
            deps.db
              .prepare(`UPDATE preferences SET value = ?, updated_at = ? WHERE id = ?`)
              .run(entry.value, now, existing.id);
            saved.push(
              deps.db
                .prepare(`SELECT * FROM preferences WHERE id = ?`)
                .get(existing.id) as Preference
            );
          } else {
            const id = crypto.randomUUID();
            deps.db
              .prepare(
                `INSERT INTO preferences (id, conversation_id, engine, key, value, updated_at)
                 VALUES (?, ?, ?, ?, ?, ?)`
              )
              .run(id, conversationId, parsed.engine, entry.key, entry.value, now);
            saved.push(
              deps.db.prepare(`SELECT * FROM preferences WHERE id = ?`).get(id) as Preference
            );
          }
        }
      });
      tx();

      deps.events.emit('preferences:updated', {
        engine: parsed.engine,
        conversationId,
        items: saved,
      });
      res.json({ items: saved });
    } catch (err) {
      next(err);
    }
  });

  router.patch('/:id', (req, res, next) => {
    try {
      const existing = deps.db
        .prepare(`SELECT * FROM preferences WHERE id = ?`)
        .get(req.params.id) as Preference | undefined;

      if (!existing) {
        res.status(404).json({ error: 'Preferência não encontrada.' });
        return;
      }

      const parsed = patchPreferenceSchema.parse(req.body);
      const now = new Date().toISOString();
      deps.db
        .prepare(`UPDATE preferences SET value = ?, updated_at = ? WHERE id = ?`)
        .run(parsed.value, now, existing.id);

      const updated = deps.db
        .prepare(`SELECT * FROM preferences WHERE id = ?`)
        .get(existing.id) as Preference;

      deps.events.emit('preferences:updated', {
        engine: updated.engine,
        conversationId: updated.conversation_id,
        items: [updated],
      });
      res.json(updated);
    } catch (err) {
      next(err);
    }
  });

  router.delete('/:id', (req, res) => {
    const existing = deps.db
      .prepare(`SELECT * FROM preferences WHERE id = ?`)
      .get(req.params.id) as Preference | undefined;

    if (!existing) {
      res.status(404).json({ error: 'Preferência não encontrada.' });
      return;
    }

    deps.db.prepare(`DELETE FROM preferences WHERE id = ?`).run(existing.id);
    deps.events.emit('preferences:updated', {
      action: 'deleted',
      id: existing.id,
      engine: existing.engine,
      conversationId: existing.conversation_id,
    });
    res.json({ ok: true, id: existing.id });
  });

  return router;
}
