import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type Database from 'better-sqlite3';
import type { EventBus } from '../services/events.js';
import { readRawSettings } from '../services/settingsStore.js';
import type { EngineId, LibraryCategory, LibraryItem } from '../types.js';
import { generateThumbnail, probeMedia } from './ffmpeg.js';

export interface BrollCandidate {
  id: string;
  source: 'local' | 'pexels';
  title: string;
  durationSec: number;
  previewUrl: string;
  downloadUrl: string;
  thumbnailUrl?: string;
  width?: number;
  height?: number;
  handle?: string;
}

const ALLOWED_BROLL_HOSTS = new Set([
  'pexels.com',
  'www.pexels.com',
  'videos.pexels.com',
  'images.pexels.com',
  'player.vimeo.com',
]);

function isAllowedHost(urlStr: string): boolean {
  try {
    const parsed = new URL(urlStr);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (ALLOWED_BROLL_HOSTS.has(host)) return true;
    return host.endsWith('.pexels.com');
  } catch {
    return false;
  }
}

function slugify(raw: string): string {
  return (
    raw
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 44) || 'broll'
  );
}

export async function searchBroll(options: {
  db: Database.Database;
  engine: EngineId;
  query: string;
  orientation?: 'portrait' | 'landscape' | 'square';
  limit?: number;
}): Promise<{ candidates: BrollCandidate[]; pexelsEnabled: boolean }> {
  const limit = Math.max(1, Math.min(20, options.limit ?? 8));
  const query = options.query.trim();
  const tokens = query
    .toLowerCase()
    .split(/\s+/)
    .filter((t) => t.length >= 2);

  // 1. Always search local engine library first (zero cost / offline friendly)
  const localRows = options.db
    .prepare(
      `SELECT id, name, handle, file_path, metadata_json
       FROM library_items
       WHERE engine = ? AND file_path IS NOT NULL
       ORDER BY created_at DESC
       LIMIT 60`
    )
    .all(options.engine) as Array<{
    id: string;
    name: string;
    handle: string;
    file_path: string;
    metadata_json: string;
  }>;

  const candidates: BrollCandidate[] = [];
  for (const row of localRows) {
    if (!/\.(mp4|mov|webm|mkv)$/i.test(row.file_path)) continue;
    const hay = `${row.name} ${row.handle}`.toLowerCase();
    if (tokens.length > 0 && !tokens.some((tok) => hay.includes(tok))) continue;
    let meta: Record<string, unknown> = {};
    try {
      meta = JSON.parse(row.metadata_json) as Record<string, unknown>;
    } catch {
      // Ignore malformed metadata
    }
    candidates.push({
      id: `local_${row.id}`,
      source: 'local',
      title: row.name,
      durationSec: typeof meta.durationSec === 'number' ? meta.durationSec : 0,
      previewUrl: `/api/library/${row.id}/file`,
      downloadUrl: `/api/library/${row.id}/file`,
      thumbnailUrl:
        typeof meta.thumbnailUrl === 'string' ? meta.thumbnailUrl : undefined,
      width: typeof meta.width === 'number' ? meta.width : undefined,
      height: typeof meta.height === 'number' ? meta.height : undefined,
      handle: row.handle,
    });
    if (candidates.length >= limit) break;
  }

  // 2. Optionally query Pexels stock videos when configured
  const settings = readRawSettings(options.db);
  const pexelsKey = settings.connectors.pexelsApiKey?.trim() ?? '';
  if (!pexelsKey || !query) {
    return { candidates, pexelsEnabled: Boolean(pexelsKey) };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10_000);
  try {
    const params = new URLSearchParams({
      query,
      per_page: String(Math.max(1, limit - candidates.length)),
    });
    if (options.orientation) {
      params.set('orientation', options.orientation);
    }
    const res = await fetch(`https://api.pexels.com/videos/search?${params.toString()}`, {
      headers: { Authorization: pexelsKey },
      signal: controller.signal,
    });
    if (res.ok) {
      const data = (await res.json()) as {
        videos?: Array<{
          id: number;
          duration?: number;
          image?: string;
          width?: number;
          height?: number;
          user?: { name?: string };
          video_files?: Array<{
            link?: string;
            file_type?: string;
            width?: number;
            height?: number;
            quality?: string;
          }>;
        }>;
      };
      for (const vid of data.videos ?? []) {
        const mp4s = (vid.video_files ?? []).filter(
          (f) => f.file_type === 'video/mp4' && f.link && isAllowedHost(f.link)
        );
        const preferred =
          mp4s.find((f) => f.quality === 'hd') ??
          mp4s.find((f) => f.quality === 'sd') ??
          mp4s[0];
        if (!preferred?.link) continue;
        candidates.push({
          id: `pexels_${vid.id}`,
          source: 'pexels',
          title: `B-Roll ${query} (${vid.user?.name || vid.id})`,
          durationSec: Number(vid.duration ?? 0),
          previewUrl: preferred.link,
          downloadUrl: preferred.link,
          thumbnailUrl: vid.image,
          width: preferred.width ?? vid.width,
          height: preferred.height ?? vid.height,
        });
      }
    }
  } catch {
    // Non-fatal: still return local matches
  } finally {
    clearTimeout(timeout);
  }

  return { candidates, pexelsEnabled: true };
}

export async function importBrollClip(options: {
  db: Database.Database;
  storageDir: string;
  events: EventBus;
  engine: EngineId;
  title: string;
  downloadUrl: string;
  sourceId?: string;
}): Promise<LibraryItem> {
  if (!isAllowedHost(options.downloadUrl)) {
    throw new Error('URL de B-roll não permitida. Use apenas links HTTPS do Pexels.');
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 30_000);
  let bytes: Buffer;
  try {
    const res = await fetch(options.downloadUrl, { signal: controller.signal });
    if (!res.ok) {
      throw new Error(`Falha ao baixar B-roll (HTTP ${res.status}).`);
    }
    const arr = await res.arrayBuffer();
    if (arr.byteLength > 80 * 1024 * 1024) {
      throw new Error('Arquivo de B-roll excede o limite de 80 MB.');
    }
    bytes = Buffer.from(arr);
  } finally {
    clearTimeout(timeout);
  }

  const assetsDir = path.join(options.storageDir, 'assets');
  fs.mkdirSync(assetsDir, { recursive: true });
  const id = crypto.randomUUID();
  const safeName = `broll-${id.slice(0, 8)}-${slugify(options.title)}.mp4`;
  const relPath = path.posix.join('assets', safeName);
  const fullPath = path.join(options.storageDir, relPath);
  fs.writeFileSync(fullPath, bytes);

  const probe = await probeMedia(fullPath).catch(() => null);
  const thumbRel = path.posix.join('assets', `thumb-${id.slice(0, 8)}.jpg`);
  const thumbOk = await generateThumbnail(fullPath, path.join(options.storageDir, thumbRel));

  const category: LibraryCategory =
    options.engine === 'creator' ? 'assets_gameplays' : 'raw_videos';
  const baseHandle = `broll_${slugify(options.title)}`;
  let handle = baseHandle;
  let suffix = 2;
  while (
    options.db
      .prepare(`SELECT 1 FROM library_items WHERE engine = ? AND handle = ?`)
      .get(options.engine, handle)
  ) {
    handle = `${baseHandle}_${suffix}`;
    suffix += 1;
  }

  const now = new Date().toISOString();
  const metadata = {
    mimeType: 'video/mp4',
    sizeBytes: bytes.length,
    durationSec: probe?.durationSec ?? 0,
    width: probe?.width ?? undefined,
    height: probe?.height ?? undefined,
    isBroll: true,
    sourceId: options.sourceId,
    ...(thumbOk ? { thumbnailUrl: `/storage/${thumbRel}` } : {}),
  };

  options.db
    .prepare(
      `INSERT INTO library_items (id, engine, category, name, handle, file_path, metadata_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(id, options.engine, category, options.title.trim().slice(0, 140), handle, relPath, JSON.stringify(metadata), now);

  const item: LibraryItem = {
    id,
    engine: options.engine,
    category,
    name: options.title.trim().slice(0, 140),
    handle,
    file_path: relPath,
    file_url: `/api/library/${id}/file`,
    metadata,
    created_at: now,
  };
  options.events.emit('library:updated', { action: 'broll_imported', item });
  return item;
}
