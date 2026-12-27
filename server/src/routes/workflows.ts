import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import {
  ENGINE_IDS,
  type Conversation,
  type EngineId,
  type MessageTask,
  type Workflow,
  type WorkflowStep,
} from '../types.js';
import { safeJsonParse, type RouteDeps } from './context.js';

const engineSchema = z.enum(ENGINE_IDS);

const workflowStepSchema = z.object({
  id: z.string().optional(),
  label: z.string().trim().min(1).max(200),
  tool: z.string().trim().max(80).optional(),
  params: z.record(z.unknown()).optional(),
});

const createWorkflowSchema = z.object({
  engine: engineSchema,
  name: z.string().trim().min(1).max(160),
  slash_command: z.string().trim().min(1).max(80),
  description: z.string().max(1000).optional(),
  steps: z.array(workflowStepSchema).default([]),
  avg_duration_sec: z.number().int().nonnegative().nullable().optional(),
});

const updateWorkflowSchema = z.object({
  name: z.string().trim().min(1).max(160).optional(),
  slash_command: z.string().trim().min(1).max(80).optional(),
  description: z.string().max(1000).optional(),
  steps: z.array(workflowStepSchema).optional(),
  run_count: z.number().int().nonnegative().optional(),
  avg_duration_sec: z.number().int().nonnegative().nullable().optional(),
});

const fromConversationSchema = z.object({
  name: z.string().trim().min(1).max(160).optional(),
  slash_command: z.string().trim().min(1).max(80).optional(),
  description: z.string().max(1000).optional(),
});

interface WorkflowRow {
  id: string;
  engine: EngineId;
  name: string;
  slash_command: string;
  description: string;
  steps_json: string;
  run_count: number;
  avg_duration_sec: number | null;
  created_at: string;
  updated_at: string;
}

function mapWorkflowRow(row: WorkflowRow): Workflow {
  return {
    id: row.id,
    engine: row.engine,
    name: row.name,
    slash_command: row.slash_command,
    description: row.description,
    steps: safeJsonParse<WorkflowStep[]>(row.steps_json, []),
    run_count: row.run_count,
    avg_duration_sec: row.avg_duration_sec,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function normalizeSlashCommand(raw: string): string {
  const slug = raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/^\/+/, '')
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return `/${slug || 'fluxo'}`;
}

export function createWorkflowsRouter(deps: RouteDeps): Router {
  const router = Router();

  router.get('/', (req, res, next) => {
    try {
      const conditions: string[] = [];
      const params: unknown[] = [];

      if (req.query.engine !== undefined) {
        conditions.push('engine = ?');
        params.push(engineSchema.parse(req.query.engine));
      }

      if (typeof req.query.q === 'string' && req.query.q.trim()) {
        const like = `%${req.query.q.trim().toLowerCase()}%`;
        conditions.push(
          '(LOWER(name) LIKE ? OR LOWER(slash_command) LIKE ? OR LOWER(description) LIKE ?)'
        );
        params.push(like, like, like);
      }

      const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      const rows = deps.db
        .prepare(`SELECT * FROM workflows ${whereClause} ORDER BY updated_at DESC`)
        .all(...params) as WorkflowRow[];

      res.json({ items: rows.map(mapWorkflowRow) });
    } catch (err) {
      next(err);
    }
  });

  router.post('/', (req, res, next) => {
    try {
      const parsed = createWorkflowSchema.parse(req.body);
      const slash = normalizeSlashCommand(parsed.slash_command);
      const conflict = deps.db
        .prepare(`SELECT id FROM workflows WHERE slash_command = ?`)
        .get(slash);

      if (conflict) {
        res.status(409).json({
          error: `O comando ${slash} já existe.`,
        });
        return;
      }

      const id = crypto.randomUUID();
      const now = new Date().toISOString();
      deps.db
        .prepare(
          `INSERT INTO workflows (
            id, engine, name, slash_command, description, steps_json, run_count, avg_duration_sec, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`
        )
        .run(
          id,
          parsed.engine,
          parsed.name,
          slash,
          parsed.description ?? '',
          JSON.stringify(parsed.steps),
          parsed.avg_duration_sec ?? null,
          now,
          now
        );

      const row = deps.db.prepare(`SELECT * FROM workflows WHERE id = ?`).get(id) as WorkflowRow;
      res.status(201).json(mapWorkflowRow(row));
    } catch (err) {
      next(err);
    }
  });

  router.post('/from-conversation/:conversationId', (req, res, next) => {
    try {
      const conversation = deps.db
        .prepare(`SELECT * FROM conversations WHERE id = ?`)
        .get(req.params.conversationId) as Conversation | undefined;

      if (!conversation) {
        res.status(404).json({ error: 'Conversa não encontrada.' });
        return;
      }

      const parsed = fromConversationSchema.parse(req.body ?? {});
      const messageRows = deps.db
        .prepare(
          `SELECT role, content, tasks_json, plan_json FROM messages
           WHERE conversation_id = ? ORDER BY created_at ASC, rowid ASC`
        )
        .all(conversation.id) as Array<{
          role: string;
          content: string;
          tasks_json: string | null;
          plan_json: string | null;
        }>;

      const steps: WorkflowStep[] = [];
      for (const msg of messageRows) {
        const tasks = safeJsonParse<MessageTask[] | null>(msg.tasks_json, null);
        if (tasks && tasks.length > 0) {
          for (const task of tasks) {
            steps.push({ label: task.label, tool: task.label });
          }
        }
        const plan = safeJsonParse<unknown>(msg.plan_json, null);
        if (plan) {
          steps.push({ label: 'Plano aprovado', tool: 'propose_edit_plan' });
        }
      }

      if (steps.length === 0) {
        const firstUserMsg = messageRows.find((m) => m.role === 'user' && m.content.trim());
        steps.push({
          label: firstUserMsg ? firstUserMsg.content.trim().slice(0, 80) : conversation.title,
        });
      }

      const name = parsed.name || conversation.title;
      const baseSlash = normalizeSlashCommand(parsed.slash_command || name);
      let slash = baseSlash;
      let suffix = 2;
      while (deps.db.prepare(`SELECT 1 FROM workflows WHERE slash_command = ?`).get(slash)) {
        slash = `${baseSlash}-${suffix}`;
        suffix += 1;
      }

      const description =
        parsed.description || `Fluxo criado a partir da conversa "${conversation.title}".`;
      const id = crypto.randomUUID();
      const now = new Date().toISOString();

      deps.db
        .prepare(
          `INSERT INTO workflows (
            id, engine, name, slash_command, description, steps_json, run_count, avg_duration_sec, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, 0, NULL, ?, ?)`
        )
        .run(
          id,
          conversation.engine,
          name,
          slash,
          description,
          JSON.stringify(steps),
          now,
          now
        );

      const row = deps.db.prepare(`SELECT * FROM workflows WHERE id = ?`).get(id) as WorkflowRow;
      res.status(201).json(mapWorkflowRow(row));
    } catch (err) {
      next(err);
    }
  });

  router.get('/:id', (req, res) => {
    const row = deps.db
      .prepare(`SELECT * FROM workflows WHERE id = ?`)
      .get(req.params.id) as WorkflowRow | undefined;

    if (!row) {
      res.status(404).json({ error: 'Fluxo não encontrado.' });
      return;
    }
    res.json(mapWorkflowRow(row));
  });

  router.patch('/:id', (req, res, next) => {
    try {
      const existing = deps.db
        .prepare(`SELECT * FROM workflows WHERE id = ?`)
        .get(req.params.id) as WorkflowRow | undefined;

      if (!existing) {
        res.status(404).json({ error: 'Fluxo não encontrado.' });
        return;
      }

      const parsed = updateWorkflowSchema.parse(req.body);
      const nextSlash = parsed.slash_command
        ? normalizeSlashCommand(parsed.slash_command)
        : existing.slash_command;

      if (nextSlash !== existing.slash_command) {
        const conflict = deps.db
          .prepare(`SELECT id FROM workflows WHERE slash_command = ? AND id != ?`)
          .get(nextSlash, existing.id);
        if (conflict) {
          res.status(409).json({
            error: `O comando ${nextSlash} já existe.`,
          });
          return;
        }
      }

      const now = new Date().toISOString();
      deps.db
        .prepare(
          `UPDATE workflows
           SET name = ?, slash_command = ?, description = ?, steps_json = ?, run_count = ?, avg_duration_sec = ?, updated_at = ?
           WHERE id = ?`
        )
        .run(
          parsed.name ?? existing.name,
          nextSlash,
          parsed.description ?? existing.description,
          parsed.steps !== undefined ? JSON.stringify(parsed.steps) : existing.steps_json,
          parsed.run_count ?? existing.run_count,
          parsed.avg_duration_sec !== undefined
            ? parsed.avg_duration_sec
            : existing.avg_duration_sec,
          now,
          existing.id
        );

      const updated = deps.db
        .prepare(`SELECT * FROM workflows WHERE id = ?`)
        .get(existing.id) as WorkflowRow;
      res.json(mapWorkflowRow(updated));
    } catch (err) {
      next(err);
    }
  });

  router.delete('/:id', (req, res) => {
    const info = deps.db.prepare(`DELETE FROM workflows WHERE id = ?`).run(req.params.id);
    if (info.changes === 0) {
      res.status(404).json({ error: 'Fluxo não encontrado.' });
      return;
    }
    res.json({ ok: true, id: req.params.id });
  });

  return router;
}
