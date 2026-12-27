import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type Database from 'better-sqlite3';
import type { EventBus } from '../services/events.js';
import { readRawSettings } from '../services/settingsStore.js';
import { generateThumbnail } from './ffmpeg.js';

const WATCH_EXTENSIONS = new Set([
  '.mp4',
  '.mov',
  '.mkv',
  '.webm',
  '.avi',
  '.mp3',
  '.wav',
  '.m4a',
]);

function normalizeHandle(raw: string): string {
  const cleaned = raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);
  return cleaned || 'video';
}

export class WatchFolderService {
  private readonly db: Database.Database;
  private readonly storageDir: string;
  private readonly events: EventBus;
  private watcher: fs.FSWatcher | null = null;
  private timers = new Map<string, NodeJS.Timeout>();

  constructor(options: {
    db: Database.Database;
    storageDir: string;
    events: EventBus;
  }) {
    this.db = options.db;
    this.storageDir = options.storageDir;
    this.events = options.events;
  }

  syncFromSettings(): void {
    const settings = readRawSettings(this.db);
    if (!settings.connectors.watchFolder.enabled) {
      this.stop();
      return;
    }
    this.start();
  }

  start(): void {
    if (this.watcher) return;
    const uploadsDir = path.join(this.storageDir, 'uploads');
    fs.mkdirSync(uploadsDir, { recursive: true });

    try {
      this.watcher = fs.watch(uploadsDir, (_eventType, filename) => {
        if (!filename) return;
        const base = path.basename(filename);
        if (base.startsWith('.')) return;
        const ext = path.extname(base).toLowerCase();
        if (!WATCH_EXTENSIONS.has(ext)) return;

        const existingTimer = this.timers.get(base);
        if (existingTimer) clearTimeout(existingTimer);
        const timer = setTimeout(() => {
          this.timers.delete(base);
          void this.importIfNew(uploadsDir, base);
        }, 1200);
        timer.unref?.();
        this.timers.set(base, timer);
      });
    } catch {
      this.watcher = null;
    }
  }

  stop(): void {
    for (const timer of this.timers.values()) {
      clearTimeout(timer);
    }
    this.timers.clear();
    if (this.watcher) {
      this.watcher.close();
      this.watcher = null;
    }
  }

  private async importIfNew(uploadsDir: string, filename: string): Promise<void> {
    const fullPath = path.join(uploadsDir, filename);
    if (!fs.existsSync(fullPath)) return;

    const relativePath = path.posix.join('uploads', filename);
    const exists = this.db
      .prepare(`SELECT id FROM library_items WHERE file_path = ?`)
      .get(relativePath);
    if (exists) return;

    let stat: fs.Stats;
    try {
      stat = fs.statSync(fullPath);
      if (!stat.isFile() || stat.size === 0) return;
    } catch {
      return;
    }

    const ext = path.extname(filename).toLowerCase();
    const stem = path.basename(filename, ext);
    const id = crypto.randomUUID();
    const baseHandle = normalizeHandle(stem);
    let handle = baseHandle;
    let suffix = 2;
    while (
      this.db
        .prepare(`SELECT 1 FROM library_items WHERE engine = 'editor' AND handle = ?`)
        .get(handle)
    ) {
      handle = `${baseHandle}_${suffix}`;
      suffix += 1;
    }

    let thumbnailPath: string | null = null;
    if (['.mp4', '.mov', '.mkv', '.webm', '.avi'].includes(ext)) {
      const thumbRel = path.posix.join('assets', `thumb-${id.slice(0, 8)}.jpg`);
      const ok = await generateThumbnail(fullPath, path.join(this.storageDir, thumbRel));
      if (ok) thumbnailPath = thumbRel;
    }

    const mimeType =
      ext === '.mp3'
        ? 'audio/mpeg'
        : ext === '.wav'
          ? 'audio/wav'
          : ext === '.webm'
            ? 'video/webm'
            : ext === '.mov'
              ? 'video/quicktime'
              : 'video/mp4';

    this.db
      .prepare(
        `INSERT INTO library_items (id, engine, category, name, handle, file_path, metadata_json, created_at)
         VALUES (?, 'editor', 'raw_videos', ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        stem,
        handle,
        relativePath,
        JSON.stringify({
          originalName: filename,
          mimeType,
          sizeBytes: stat.size,
          source: 'watch_folder',
          ...(thumbnailPath ? { thumbnailUrl: `/storage/${thumbnailPath}` } : {}),
        }),
        new Date().toISOString()
      );

    this.events.emit('library:updated', { action: 'watch_imported', id });
  }
}
