import type Database from 'better-sqlite3';
import type { AgentOrchestrator } from '../agents/orchestrator.js';
import type { TelegramIntegration } from '../integrations/telegram.js';
import type { RenderQueueWorker } from '../media/queueWorker.js';
import type { WatchFolderService } from '../media/watchFolder.js';
import type { EventBus } from '../services/events.js';

export interface RouteDeps {
  db: Database.Database;
  storageDir: string;
  events: EventBus;
  host: string;
  port: number;
  orchestrator: AgentOrchestrator;
  queueWorker?: RenderQueueWorker;
  telegram?: TelegramIntegration;
  watchFolder?: WatchFolderService;
}

export function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}
