import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import {
  ENGINE_IDS,
  getDefaultSubmode,
  isValidSubmodeForEngine,
  type Conversation,
  type EngineId,
  type Message,
  type MessageTask,
  type MessageUsage,
  type PlanStatus,
  type RenderJob,
} from '../types.js';
import { safeJsonParse, type RouteDeps } from './context.js';

const engineSchema = z.enum(ENGINE_IDS);

const createConversationSchema = z.object({
  engine: engineSchema,
  title: z.string().trim().min(1).max(200).optional(),
  submode: z.string().trim().min(1).max(80).optional(),
});

const updateConversationSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  submode: z.string().trim().min(1).max(80).optional(),
});

const taskSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  status: z.enum(['pending', 'running', 'completed', 'failed']),
  detail: z.string().optional(),
});

const planStatusSchema = z.enum(['pending', 'approved', 'rejected', 'revised']);

const createMessageSchema = z.object({
  role: z.enum(['user', 'agent', 'system']),
  content: z.string(),
  tasks: z.array(taskSchema).nullable().optional(),
  plan: z.unknown().nullable().optional(),
  plan_status: planStatusSchema.nullable().optional(),
});

const updateMessageSchema = z.object({
  content: z.string().optional(),
  tasks: z.array(taskSchema).nullable().optional(),
  plan: z.unknown().nullable().optional(),
  plan_status: planStatusSchema.nullable().optional(),
});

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

function mapMessage(row: MessageRow): Message {
  return {
    id: row.id,
    conversation_id: row.conversation_id,
    role: row.role,
    content: row.content,
    tasks: safeJsonParse<MessageTask[] | null>(row.tasks_json, null),
    plan: safeJsonParse<unknown | null>(row.plan_json, null),
    plan_status: row.plan_status,
    usage: safeJsonParse<MessageUsage | null>(row.usage_json, null),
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
    params: safeJsonParse<Record<string, unknown>>(row.params_json, {}),
    error_message: row.error_message,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export function createConversationsRouter(deps: RouteDeps): Router {
  const router = Router();

  router.get('/', (req, res, next) => {
    try {
      const engineParam = req.query.engine;
      let rows: Conversation[];
      if (engineParam !== undefined) {
        const engine = engineSchema.parse(engineParam);
        rows = deps.db
          .prepare(
            `SELECT c.*,
               (SELECT COUNT(*) FROM messages m WHERE m.conversation_id = c.id) AS message_count
             FROM conversations c
             WHERE c.engine = ?
             ORDER BY c.updated_at DESC`
          )
          .all(engine) as Conversation[];
      } else {
        rows = deps.db
          .prepare(
            `SELECT c.*,
               (SELECT COUNT(*) FROM messages m WHERE m.conversation_id = c.id) AS message_count
             FROM conversations c
             ORDER BY c.updated_at DESC`
          )
          .all() as Conversation[];
      }
      res.json({ items: rows });
    } catch (err) {
      next(err);
    }
  });

  router.post('/', (req, res, next) => {
    try {
      const parsed = createConversationSchema.parse(req.body);
      const submode = parsed.submode ?? getDefaultSubmode(parsed.engine);
      if (!isValidSubmodeForEngine(parsed.engine, submode)) {
        res.status(400).json({
          error: `Submodo '${submode}' não pertence ao motor '${parsed.engine}'.`,
        });
        return;
      }

      const id = crypto.randomUUID();
      const now = new Date().toISOString();
      const title =
        parsed.title || (parsed.engine === 'editor' ? 'Nova Sessão de Edição' : 'Nova Sessão Criadora');

      deps.db
        .prepare(
          `INSERT INTO conversations (id, engine, title, submode, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?)`
        )
        .run(id, parsed.engine, title, submode, now, now);

      const conversation = deps.db
        .prepare(`SELECT *, 0 AS message_count FROM conversations WHERE id = ?`)
        .get(id) as Conversation;

      deps.events.emit('conversation:updated', { action: 'created', conversation });
      res.status(201).json(conversation);
    } catch (err) {
      next(err);
    }
  });

  router.get('/:id', (req, res) => {
    const conversation = deps.db
      .prepare(
        `SELECT c.*,
           (SELECT COUNT(*) FROM messages m WHERE m.conversation_id = c.id) AS message_count
         FROM conversations c
         WHERE c.id = ?`
      )
      .get(req.params.id) as Conversation | undefined;

    if (!conversation) {
      res.status(404).json({ error: 'Conversa não encontrada.' });
      return;
    }

    const messageRows = deps.db
      .prepare(
        `SELECT * FROM messages WHERE conversation_id = ? ORDER BY created_at ASC, rowid ASC`
      )
      .all(conversation.id) as MessageRow[];

    const preferences = deps.db
      .prepare(
        `SELECT * FROM preferences
         WHERE engine = ? AND (conversation_id = ? OR conversation_id IS NULL)
         ORDER BY CASE WHEN conversation_id IS NULL THEN 0 ELSE 1 END, key ASC`
      )
      .all(conversation.engine, conversation.id);

    const queueRows = deps.db
      .prepare(
        `SELECT * FROM render_queue WHERE conversation_id = ? ORDER BY created_at DESC`
      )
      .all(conversation.id) as QueueRow[];

    res.json({
      conversation,
      messages: messageRows.map(mapMessage),
      preferences,
      queue: queueRows.map(mapQueue),
    });
  });

  router.patch('/:id', (req, res, next) => {
    try {
      const existing = deps.db
        .prepare(`SELECT * FROM conversations WHERE id = ?`)
        .get(req.params.id) as Conversation | undefined;

      if (!existing) {
        res.status(404).json({ error: 'Conversa não encontrada.' });
        return;
      }

      const parsed = updateConversationSchema.parse(req.body);
      const nextTitle = parsed.title ?? existing.title;
      const nextSubmode = parsed.submode ?? existing.submode;

      if (!isValidSubmodeForEngine(existing.engine, nextSubmode)) {
        res.status(400).json({
          error: `Submodo '${nextSubmode}' não pertence ao motor '${existing.engine}'.`,
        });
        return;
      }

      const now = new Date().toISOString();
      deps.db
        .prepare(`UPDATE conversations SET title = ?, submode = ?, updated_at = ? WHERE id = ?`)
        .run(nextTitle, nextSubmode, now, existing.id);

      const updated = deps.db
        .prepare(
          `SELECT c.*,
             (SELECT COUNT(*) FROM messages m WHERE m.conversation_id = c.id) AS message_count
           FROM conversations c WHERE c.id = ?`
        )
        .get(existing.id) as Conversation;

      deps.events.emit('conversation:updated', { action: 'updated', conversation: updated });
      res.json(updated);
    } catch (err) {
      next(err);
    }
  });

  router.delete('/:id', (req, res) => {
    const info = deps.db
      .prepare(`DELETE FROM conversations WHERE id = ?`)
      .run(req.params.id);

    if (info.changes === 0) {
      res.status(404).json({ error: 'Conversa não encontrada.' });
      return;
    }

    deps.events.emit('conversation:updated', { action: 'deleted', id: req.params.id });
    res.json({ ok: true, id: req.params.id });
  });

  router.get('/:id/messages', (req, res) => {
    const exists = deps.db
      .prepare(`SELECT id FROM conversations WHERE id = ?`)
      .get(req.params.id);
    if (!exists) {
      res.status(404).json({ error: 'Conversa não encontrada.' });
      return;
    }

    const rows = deps.db
      .prepare(
        `SELECT * FROM messages WHERE conversation_id = ? ORDER BY created_at ASC, rowid ASC`
      )
      .all(req.params.id) as MessageRow[];

    res.json({ items: rows.map(mapMessage) });
  });

  router.post('/:id/messages', (req, res, next) => {
    try {
      const conversation = deps.db
        .prepare(`SELECT * FROM conversations WHERE id = ?`)
        .get(req.params.id) as Conversation | undefined;

      if (!conversation) {
        res.status(404).json({ error: 'Conversa não encontrada.' });
        return;
      }

      const parsed = createMessageSchema.parse(req.body);
      const id = crypto.randomUUID();
      const now = new Date().toISOString();
      const tasksJson = parsed.tasks != null ? JSON.stringify(parsed.tasks) : null;
      const planJson = parsed.plan !== undefined && parsed.plan !== null ? JSON.stringify(parsed.plan) : null;
      const planStatus = parsed.plan_status ?? (planJson ? 'pending' : null);

      const tx = deps.db.transaction(() => {
        deps.db
          .prepare(
            `INSERT INTO messages (id, conversation_id, role, content, tasks_json, plan_json, plan_status, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(id, conversation.id, parsed.role, parsed.content, tasksJson, planJson, planStatus, now);

        deps.db
          .prepare(`UPDATE conversations SET updated_at = ? WHERE id = ?`)
          .run(now, conversation.id);
      });
      tx();

      const row = deps.db.prepare(`SELECT * FROM messages WHERE id = ?`).get(id) as MessageRow;
      const message = mapMessage(row);
      deps.events.emit('conversation:updated', {
        action: 'message_created',
        conversationId: conversation.id,
        message,
      });
      res.status(201).json(message);
    } catch (err) {
      next(err);
    }
  });

  router.patch('/:id/messages/:messageId', (req, res, next) => {
    try {
      const existing = deps.db
        .prepare(`SELECT * FROM messages WHERE id = ? AND conversation_id = ?`)
        .get(req.params.messageId, req.params.id) as MessageRow | undefined;

      if (!existing) {
        res.status(404).json({ error: 'Mensagem não encontrada.' });
        return;
      }

      const parsed = updateMessageSchema.parse(req.body);
      const content = parsed.content !== undefined ? parsed.content : existing.content;
      const tasksJson =
        parsed.tasks !== undefined
          ? parsed.tasks === null
            ? null
            : JSON.stringify(parsed.tasks)
          : existing.tasks_json;
      const planJson =
        parsed.plan !== undefined
          ? parsed.plan === null
            ? null
            : JSON.stringify(parsed.plan)
          : existing.plan_json;
      const planStatus =
        parsed.plan_status !== undefined ? parsed.plan_status : existing.plan_status;

      const now = new Date().toISOString();
      const tx = deps.db.transaction(() => {
        deps.db
          .prepare(
            `UPDATE messages SET content = ?, tasks_json = ?, plan_json = ?, plan_status = ?
             WHERE id = ? AND conversation_id = ?`
          )
          .run(content, tasksJson, planJson, planStatus, existing.id, req.params.id);

        deps.db
          .prepare(`UPDATE conversations SET updated_at = ? WHERE id = ?`)
          .run(now, req.params.id);
      });
      tx();

      const row = deps.db
        .prepare(`SELECT * FROM messages WHERE id = ?`)
        .get(existing.id) as MessageRow;
      const message = mapMessage(row);
      deps.events.emit('conversation:updated', {
        action: 'message_updated',
        conversationId: req.params.id,
        message,
      });
      res.json(message);
    } catch (err) {
      next(err);
    }
  });

  router.delete('/:id/messages/:messageId', (req, res) => {
    const info = deps.db
      .prepare(`DELETE FROM messages WHERE id = ? AND conversation_id = ?`)
      .run(req.params.messageId, req.params.id);

    if (info.changes === 0) {
      res.status(404).json({ error: 'Mensagem não encontrada.' });
      return;
    }

    deps.events.emit('conversation:updated', {
      action: 'message_deleted',
      conversationId: req.params.id,
      messageId: req.params.messageId,
    });
    res.json({ ok: true, id: req.params.messageId });
  });

  router.post('/:id/chat', async (req, res, next) => {
    try {
      const parsed = z
        .object({
          content: z.string().trim().min(1).max(8000),
          model: z.string().trim().max(160).optional(),
        })
        .parse(req.body);

      const result = await deps.orchestrator.runChat({
        conversationId: req.params.id,
        content: parsed.content,
        model: parsed.model,
      });
      res.status(201).json(result);
    } catch (err) {
      if (err instanceof Error && err.message === 'CONVERSATION_NOT_FOUND') {
        res.status(404).json({ error: 'Conversa não encontrada.' });
        return;
      }
      if ((err as Error)?.name === 'AbortError') {
        res.status(499).json({ error: 'Execução interrompida pelo usuário.' });
        return;
      }
      next(err);
    }
  });

  router.post('/:id/abort', (req, res) => {
    const aborted = deps.orchestrator.abort(req.params.id);
    res.json({ ok: true, aborted });
  });

  router.post('/:id/messages/:messageId/approve-plan', (req, res, next) => {
    try {
      const result = deps.orchestrator.approvePlan({
        conversationId: req.params.id,
        messageId: req.params.messageId,
      });
      res.json(result);
    } catch (err) {
      if (err instanceof Error) {
        if (err.message === 'CONVERSATION_NOT_FOUND') {
          res.status(404).json({ error: 'Conversa não encontrada.' });
          return;
        }
        if (err.message === 'MESSAGE_NOT_FOUND') {
          res.status(404).json({ error: 'Mensagem não encontrada.' });
          return;
        }
        if (err.message === 'PLAN_EMPTY') {
          res.status(400).json({ error: 'Este plano não contém itens para renderizar.' });
          return;
        }
      }
      next(err);
    }
  });

  return router;
}
