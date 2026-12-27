import type Database from 'better-sqlite3';
import type { EventBus } from '../services/events.js';

export interface RouteDeps {
  db: Database.Database;
  storageDir: string;
  events: EventBus;
  host: string;
  port: number;
}

export function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}
