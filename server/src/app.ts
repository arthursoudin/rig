import fs from 'node:fs';
import path from 'node:path';
import type Database from 'better-sqlite3';
import cors from 'cors';
import express, { type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import { ZodError } from 'zod';
import { AgentOrchestrator } from './agents/orchestrator.js';
import { TelegramIntegration } from './integrations/telegram.js';
import type { RenderQueueWorker } from './media/queueWorker.js';
import type { WatchFolderService } from './media/watchFolder.js';
import { handleMcpJsonRpc, type McpJsonRpcRequest } from './mcp/server.js';
import { createAgentsRouter } from './routes/agents.js';
import { createConversationsRouter } from './routes/conversations.js';
import { createHealthRouter } from './routes/health.js';
import { createIntegrationsRouter } from './routes/integrations.js';
import { createLibraryRouter } from './routes/library.js';
import { createMemoriesRouter } from './routes/memories.js';
import { createPreferencesRouter } from './routes/preferences.js';
import { createQueueRouter } from './routes/queue.js';
import { createSettingsRouter } from './routes/settings.js';
import { createTimelinesRouter } from './routes/timelines.js';
import { createTranscriptsRouter } from './routes/transcripts.js';
import { createWorkflowsRouter } from './routes/workflows.js';
import { EventBus } from './services/events.js';

export interface CreateAppOptions {
  db: Database.Database;
  storageDir: string;
  host: string;
  port: number;
  clientDistDir?: string;
  events?: EventBus;
  queueWorker?: RenderQueueWorker;
  telegram?: TelegramIntegration;
  telegramApiBaseUrl?: string;
  watchFolder?: WatchFolderService;
}

export interface CreatedApp {
  app: express.Express;
  events: EventBus;
  orchestrator: AgentOrchestrator;
  telegram: TelegramIntegration;
}

export function createApp(options: CreateAppOptions): CreatedApp {
  const events = options.events ?? new EventBus();
  const orchestrator = new AgentOrchestrator({
    db: options.db,
    storageDir: options.storageDir,
    events,
    queueWorker: options.queueWorker,
  });
  const telegram =
    options.telegram ??
    new TelegramIntegration({
      db: options.db,
      storageDir: options.storageDir,
      events,
      orchestrator,
      apiBaseUrl: options.telegramApiBaseUrl,
    });

  const deps = {
    db: options.db,
    storageDir: options.storageDir,
    events,
    host: options.host,
    port: options.port,
    orchestrator,
    queueWorker: options.queueWorker,
    telegram,
    watchFolder: options.watchFolder,
  };

  const app = express();
  app.disable('x-powered-by');
  app.use(cors());
  app.use(express.json({ limit: '10mb' }));
  app.use(express.urlencoded({ extended: true }));

  app.use(
    '/storage',
    express.static(options.storageDir, {
      dotfiles: 'ignore',
      index: false,
      setHeaders: (res) => {
        res.setHeader('X-Content-Type-Options', 'nosniff');
      },
    })
  );

  app.use('/api', createHealthRouter(deps));
  app.use('/api/agents', createAgentsRouter(deps));
  app.use('/api/integrations', createIntegrationsRouter(deps));
  app.use('/api/conversations', createConversationsRouter(deps));
  app.use('/api/library', createLibraryRouter(deps));
  app.use('/api/memories', createMemoriesRouter(deps));
  app.use('/api/timelines', createTimelinesRouter(deps));
  app.use('/api/transcripts', createTranscriptsRouter(deps));
  app.use('/api/preferences', createPreferencesRouter(deps));
  app.use('/api/workflows', createWorkflowsRouter(deps));
  app.use('/api/queue', createQueueRouter(deps));
  app.use('/api/settings', createSettingsRouter(deps));

  app.post('/api/mcp', async (req, res, next) => {
    try {
      const rpcRes = await handleMcpJsonRpc(
        (req.body ?? {}) as McpJsonRpcRequest,
        {
          db: options.db,
          storageDir: options.storageDir,
          events,
        }
      );
      if (rpcRes === null) {
        res.status(204).end();
        return;
      }
      res.json(rpcRes);
    } catch (err) {
      next(err);
    }
  });

  app.use('/api/*', (_req, res) => {
    res.status(404).json({ error: 'Endpoint de API não encontrado.' });
  });

  if (options.clientDistDir) {
    const indexHtmlPath = path.join(options.clientDistDir, 'index.html');
    if (fs.existsSync(indexHtmlPath)) {
      app.use(express.static(options.clientDistDir));
      app.get('*', (req, res, next) => {
        if (req.path.startsWith('/api/') || req.path.startsWith('/storage/')) {
          next();
          return;
        }
        res.sendFile(indexHtmlPath);
      });
    }
  }

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof ZodError) {
      res.status(400).json({
        error: 'Dados inválidos.',
        details: err.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message,
        })),
      });
      return;
    }

    if (err instanceof multer.MulterError) {
      const status = err.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
      res.status(status).json({
        error: err.code === 'LIMIT_FILE_SIZE' ? 'Arquivo excede o limite de upload.' : err.message,
        code: err.code,
      });
      return;
    }

    if (
      err &&
      typeof err === 'object' &&
      'code' in err &&
      typeof (err as { code?: unknown }).code === 'string'
    ) {
      const code = (err as { code: string }).code;
      if (code.startsWith('SQLITE_CONSTRAINT')) {
        res.status(409).json({
          error: 'Conflito de integridade no banco de dados.',
          code,
        });
        return;
      }
    }

    console.error('[RIG Server Error]', err);
    res.status(500).json({
      error: 'Erro interno no servidor RIG.',
    });
  });

  return { app, events, orchestrator, telegram };
}
