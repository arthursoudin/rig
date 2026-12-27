import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type Database from 'better-sqlite3';
import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { forgeSkillOnDemand, learnVideoStyleHabit } from '../agents/tools.js';
import { MAX_UPLOAD_BYTES, resolveSafeStoragePath } from '../config.js';
import { seedStarterSkills } from '../db/index.js';
import { importBrollClip, searchBroll } from '../media/broll.js';
import { generateThumbnail } from '../media/ffmpeg.js';
import { generateDesignAsset } from '../media/flowStudio.js';
import {
  CATEGORY_STORAGE_SUBDIR,
  ENGINE_IDS,
  isValidCategoryForEngine,
  type EngineId,
  type LibraryCategory,
  type LibraryItem,
} from '../types.js';
import { safeJsonParse, type RouteDeps } from './context.js';

const engineSchema = z.enum(ENGINE_IDS);

const createLibraryItemSchema = z.object({
  engine: engineSchema,
  category: z.string().trim().min(1).max(80),
  name: z.string().trim().min(1).max(200),
  handle: z.string().trim().min(1).max(120).optional(),
  metadata: z.record(z.unknown()).optional(),
});

const updateLibraryItemSchema = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  handle: z.string().trim().min(1).max(120).optional(),
  metadata: z.record(z.unknown()).optional(),
});

const learnVideoSchema = z.object({
  engine: engineSchema,
  file_id: z.string().trim().max(160).optional(),
  style_name: z.string().trim().max(120).optional(),
  save_as_skill: z.boolean().optional(),
});

const forgeSkillSchema = z.object({
  engine: engineSchema,
  name: z.string().trim().min(1).max(120),
  handle: z.string().trim().max(80).optional(),
  description: z.string().trim().max(400).optional(),
  source_memory_key: z.string().trim().max(120).optional(),
  prompt: z.string().trim().max(600).optional(),
  preset: z.record(z.unknown()).optional(),
  conversation_id: z.string().trim().max(120).optional(),
});

const flowAssetSchema = z.object({
  engine: engineSchema,
  kind: z.enum(['storyboard_frame', 'ingredient', 'title_card', 'moodboard']),
  prompt: z.string().trim().min(1).max(600),
  title: z.string().trim().max(120).optional(),
  aspect: z.enum(['9:16', '16:9', '1:1']).optional(),
  accentHex: z.string().trim().max(16).optional(),
});

const MIME_BY_EXT: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.mkv': 'video/x-matroska',
  '.avi': 'video/x-msvideo',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.m4a': 'audio/mp4',
  '.flac': 'audio/flac',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.srt': 'application/x-subrip; charset=utf-8',
  '.vtt': 'text/vtt; charset=utf-8',
};

interface LibraryRow {
  id: string;
  engine: EngineId;
  category: LibraryCategory;
  name: string;
  handle: string;
  file_path: string | null;
  metadata_json: string;
  created_at: string;
}

function mapLibraryRow(row: LibraryRow): LibraryItem {
  return {
    id: row.id,
    engine: row.engine,
    category: row.category,
    name: row.name,
    handle: row.handle,
    file_path: row.file_path,
    file_url: row.file_path ? `/api/library/${row.id}/file` : null,
    metadata: safeJsonParse<Record<string, unknown>>(row.metadata_json, {}),
    created_at: row.created_at,
  };
}

function normalizeHandle(raw: string): string {
  const cleaned = raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/^@+/, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64);
  return cleaned || 'item';
}

function ensureUniqueHandle(db: Database.Database, engine: EngineId, base: string): string {
  const root = normalizeHandle(base);
  const existsStmt = db.prepare(`SELECT 1 FROM library_items WHERE engine = ? AND handle = ?`);
  if (!existsStmt.get(engine, root)) {
    return root;
  }
  let suffix = 2;
  while (suffix < 10_000) {
    const candidate = `${root}_${suffix}`;
    if (!existsStmt.get(engine, candidate)) {
      return candidate;
    }
    suffix += 1;
  }
  return `${root}_${Date.now()}`;
}

function sanitizeFilename(originalName: string): string {
  const base = path.basename(originalName || 'file.bin');
  const ext = path.extname(base).toLowerCase().replace(/[^a-z0-9.]/g, '');
  const stem = path
    .basename(base, path.extname(base))
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 80);
  return `${stem || 'asset'}${ext}`;
}

function safeUnlink(filePath: string | undefined): void {
  if (!filePath) return;
  try {
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  } catch {
    // Best-effort cleanup
  }
}

export function createLibraryRouter(deps: RouteDeps): Router {
  const router = Router();

  // Stage uploads into uploads/.tmp-<uuid> so req.body fields are fully parsed before validating engine/category.
  const upload = multer({
    storage: multer.diskStorage({
      destination: (_req, _file, cb) => {
        const tmpDir = path.join(deps.storageDir, 'uploads');
        fs.mkdirSync(tmpDir, { recursive: true });
        cb(null, tmpDir);
      },
      filename: (_req, _file, cb) => {
        cb(null, `.tmp-${crypto.randomUUID()}`);
      },
    }),
    limits: {
      fileSize: MAX_UPLOAD_BYTES,
    },
  });

  router.get('/', (req, res, next) => {
    try {
      const engineParam = req.query.engine;
      const categoryParam = req.query.category;
      const queryParam = typeof req.query.q === 'string' ? req.query.q.trim() : '';

      const rawLimit = Number(req.query.limit ?? 50);
      const rawOffset = Number(req.query.offset ?? 0);
      const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(Math.trunc(rawLimit), 1), 200) : 50;
      const offset = Number.isFinite(rawOffset) ? Math.max(Math.trunc(rawOffset), 0) : 0;

      if (categoryParam !== undefined && engineParam === undefined) {
        res.status(400).json({
          error: 'Informe o parâmetro engine ao filtrar por category.',
        });
        return;
      }

      const conditions: string[] = [];
      const params: unknown[] = [];

      if (engineParam !== undefined) {
        const engine = engineSchema.parse(engineParam);
        conditions.push('engine = ?');
        params.push(engine);

        if (categoryParam !== undefined) {
          const category = String(categoryParam);
          if (!isValidCategoryForEngine(engine, category)) {
            res.status(400).json({
              error: `Categoria '${category}' não pertence ao motor '${engine}'.`,
            });
            return;
          }
          conditions.push('category = ?');
          params.push(category);
        }
      }

      if (queryParam) {
        conditions.push('(LOWER(name) LIKE ? OR LOWER(handle) LIKE ?)');
        const like = `%${queryParam.toLowerCase()}%`;
        params.push(like, like);
      }

      const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      const totalRow = deps.db
        .prepare(`SELECT COUNT(*) AS total FROM library_items ${whereClause}`)
        .get(...params) as { total: number };

      const rows = deps.db
        .prepare(
          `SELECT * FROM library_items ${whereClause}
           ORDER BY created_at DESC, rowid DESC
           LIMIT ? OFFSET ?`
        )
        .all(...params, limit, offset) as LibraryRow[];

      res.json({
        items: rows.map(mapLibraryRow),
        total: totalRow.total,
        limit,
        offset,
        hasMore: offset + rows.length < totalRow.total,
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/', (req, res, next) => {
    try {
      const parsed = createLibraryItemSchema.parse(req.body);
      if (!isValidCategoryForEngine(parsed.engine, parsed.category)) {
        res.status(400).json({
          error: `Categoria '${parsed.category}' não pertence ao motor '${parsed.engine}'.`,
        });
        return;
      }

      const id = crypto.randomUUID();
      const handle = ensureUniqueHandle(deps.db, parsed.engine, parsed.handle || parsed.name);
      const now = new Date().toISOString();

      deps.db
        .prepare(
          `INSERT INTO library_items (id, engine, category, name, handle, file_path, metadata_json, created_at)
           VALUES (?, ?, ?, ?, ?, NULL, ?, ?)`
        )
        .run(
          id,
          parsed.engine,
          parsed.category,
          parsed.name,
          handle,
          JSON.stringify(parsed.metadata ?? {}),
          now
        );

      const row = deps.db.prepare(`SELECT * FROM library_items WHERE id = ?`).get(id) as LibraryRow;
      const item = mapLibraryRow(row);
      deps.events.emit('library:updated', { action: 'created', item });
      res.status(201).json(item);
    } catch (err) {
      next(err);
    }
  });

  router.post('/upload', upload.single('file'), async (req, res, next) => {
    const tmpFilePath = req.file?.path;
    try {
      if (!req.file || !tmpFilePath) {
        res.status(400).json({ error: 'Arquivo não enviado no campo multipart "file".' });
        return;
      }

      const engineParsed = engineSchema.safeParse(req.body?.engine);
      if (!engineParsed.success) {
        safeUnlink(tmpFilePath);
        res.status(400).json({ error: "Campo 'engine' inválido. Use 'editor' ou 'creator'." });
        return;
      }

      const engine = engineParsed.data;
      const category = typeof req.body?.category === 'string' ? req.body.category.trim() : '';
      if (!isValidCategoryForEngine(engine, category)) {
        safeUnlink(tmpFilePath);
        res.status(400).json({
          error: `Categoria '${category}' não pertence ao motor '${engine}'.`,
        });
        return;
      }

      let extraMetadata: Record<string, unknown> = {};
      if (typeof req.body?.metadata === 'string' && req.body.metadata.trim()) {
        try {
          const parsedMeta = JSON.parse(req.body.metadata);
          if (parsedMeta && typeof parsedMeta === 'object' && !Array.isArray(parsedMeta)) {
            extraMetadata = parsedMeta as Record<string, unknown>;
          }
        } catch {
          safeUnlink(tmpFilePath);
          res.status(400).json({ error: "Campo 'metadata' deve ser um JSON válido." });
          return;
        }
      }

      const originalName = req.file.originalname || 'arquivo';
      const defaultName = path.basename(originalName, path.extname(originalName)) || originalName;
      const name =
        typeof req.body?.name === 'string' && req.body.name.trim()
          ? req.body.name.trim().slice(0, 200)
          : defaultName.slice(0, 200);

      const requestedHandle =
        typeof req.body?.handle === 'string' && req.body.handle.trim()
          ? req.body.handle.trim()
          : name;

      const handle = ensureUniqueHandle(deps.db, engine, requestedHandle);
      const id = crypto.randomUUID();
      const shortId = id.slice(0, 8);
      const subdir = CATEGORY_STORAGE_SUBDIR[category];
      const safeName = sanitizeFilename(originalName);
      const storedFilename = `${Date.now()}-${shortId}-${safeName}`;
      const relativePath = path.posix.join(subdir, storedFilename);
      const finalDir = path.join(deps.storageDir, subdir);
      const finalPath = path.join(finalDir, storedFilename);

      fs.mkdirSync(finalDir, { recursive: true });
      fs.renameSync(tmpFilePath, finalPath);

      const ext = path.extname(safeName).toLowerCase();
      const mimeType = req.file.mimetype || 'application/octet-stream';
      const isVideo =
        ['.mp4', '.mov', '.mkv', '.webm', '.avi'].includes(ext) ||
        mimeType.startsWith('video/');
      let thumbnailUrl: string | undefined;
      if (isVideo) {
        const thumbRel = path.posix.join('assets', `thumb-${shortId}.jpg`);
        const thumbFull = path.join(deps.storageDir, thumbRel);
        const ok = await generateThumbnail(finalPath, thumbFull);
        if (ok) thumbnailUrl = `/storage/${thumbRel}`;
      }

      const metadata: Record<string, unknown> = {
        ...extraMetadata,
        originalName,
        mimeType,
        sizeBytes: req.file.size,
        ...(thumbnailUrl ? { thumbnailUrl } : {}),
      };

      const now = new Date().toISOString();
      deps.db
        .prepare(
          `INSERT INTO library_items (id, engine, category, name, handle, file_path, metadata_json, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(id, engine, category, name, handle, relativePath, JSON.stringify(metadata), now);

      const row = deps.db.prepare(`SELECT * FROM library_items WHERE id = ?`).get(id) as LibraryRow;
      const item = mapLibraryRow(row);
      deps.events.emit('library:updated', { action: 'uploaded', item });
      res.status(201).json(item);
    } catch (err) {
      safeUnlink(tmpFilePath);
      next(err);
    }
  });

  router.post('/seed-skills', (_req, res, next) => {
    try {
      const inserted = seedStarterSkills(deps.db);
      deps.events.emit('library:updated', { action: 'seeded_skills', inserted });
      res.json({ ok: true, inserted });
    } catch (err) {
      next(err);
    }
  });

  router.post('/learn-video', async (req, res, next) => {
    try {
      const parsed = learnVideoSchema.parse(req.body);
      const result = await learnVideoStyleHabit({
        db: deps.db,
        storageDir: deps.storageDir,
        events: deps.events,
        engine: parsed.engine,
        fileId: parsed.file_id,
        styleName: parsed.style_name,
        saveAsSkill: parsed.save_as_skill === true,
      });
      if (!result.ok) {
        res.status(404).json({ ok: false, error: result.error });
        return;
      }
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post('/forge-skill', (req, res, next) => {
    try {
      const parsed = forgeSkillSchema.parse(req.body);
      const result = forgeSkillOnDemand({
        db: deps.db,
        events: deps.events,
        engine: parsed.engine,
        name: parsed.name,
        handle: parsed.handle,
        description: parsed.description,
        sourceMemoryKey: parsed.source_memory_key,
        prompt: parsed.prompt,
        preset: parsed.preset,
        conversationId: parsed.conversation_id,
      });
      if (!result.ok) {
        res.status(400).json({ ok: false, error: result.error });
        return;
      }
      res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post('/flow-asset', async (req, res, next) => {
    try {
      const parsed = flowAssetSchema.parse(req.body);
      const result = await generateDesignAsset({
        db: deps.db,
        storageDir: deps.storageDir,
        events: deps.events,
        engine: parsed.engine,
        kind: parsed.kind,
        prompt: parsed.prompt,
        title: parsed.title,
        aspect: parsed.aspect,
        accentHex: parsed.accentHex,
      });
      res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post('/broll-search', async (req, res, next) => {
    try {
      const parsed = z
        .object({
          engine: engineSchema,
          query: z.string().trim().max(120).default(''),
          orientation: z.enum(['portrait', 'landscape', 'square']).optional(),
          limit: z.number().int().min(1).max(20).optional(),
        })
        .parse(req.body);
      const result = await searchBroll({
        db: deps.db,
        engine: parsed.engine,
        query: parsed.query,
        orientation: parsed.orientation,
        limit: parsed.limit,
      });
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post('/broll-import', async (req, res, next) => {
    try {
      const parsed = z
        .object({
          engine: engineSchema,
          title: z.string().trim().min(1).max(140),
          downloadUrl: z.string().trim().url().max(600),
          sourceId: z.string().trim().max(80).optional(),
        })
        .parse(req.body);
      const item = await importBrollClip({
        db: deps.db,
        storageDir: deps.storageDir,
        events: deps.events,
        engine: parsed.engine,
        title: parsed.title,
        downloadUrl: parsed.downloadUrl,
        sourceId: parsed.sourceId,
      });
      res.status(201).json({ ok: true, item });
    } catch (err) {
      next(err);
    }
  });

  router.get('/:id', (req, res) => {
    const row = deps.db
      .prepare(`SELECT * FROM library_items WHERE id = ?`)
      .get(req.params.id) as LibraryRow | undefined;
    if (!row) {
      res.status(404).json({ error: 'Item da biblioteca não encontrado.' });
      return;
    }
    res.json(mapLibraryRow(row));
  });

  router.get('/:id/file', (req, res) => {
    const row = deps.db
      .prepare(`SELECT * FROM library_items WHERE id = ?`)
      .get(req.params.id) as LibraryRow | undefined;

    if (!row || !row.file_path) {
      res.status(404).json({ error: 'Arquivo não encontrado para este item.' });
      return;
    }

    const fullPath = resolveSafeStoragePath(deps.storageDir, row.file_path);
    if (!fullPath || !fs.existsSync(fullPath)) {
      res.status(404).json({ error: 'Arquivo ausente no disco.' });
      return;
    }

    const stat = fs.statSync(fullPath);
    const totalSize = stat.size;
    const ext = path.extname(fullPath).toLowerCase();
    const metadata = safeJsonParse<Record<string, unknown>>(row.metadata_json, {});
    const mimeType =
      MIME_BY_EXT[ext] ||
      (typeof metadata.mimeType === 'string' && metadata.mimeType !== 'application/octet-stream'
        ? metadata.mimeType
        : 'application/octet-stream');

    res.setHeader('Content-Type', mimeType);
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('X-Content-Type-Options', 'nosniff');

    const rangeHeader = req.headers.range;
    if (rangeHeader) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
      if (!match) {
        res.setHeader('Content-Range', `bytes */${totalSize}`);
        res.status(416).end();
        return;
      }

      const startStr = match[1];
      const endStr = match[2];
      let start = startStr ? Number.parseInt(startStr, 10) : 0;
      let end = endStr ? Number.parseInt(endStr, 10) : totalSize - 1;

      if (!startStr && endStr) {
        const suffixLength = Number.parseInt(endStr, 10);
        start = Math.max(0, totalSize - suffixLength);
        end = totalSize - 1;
      }

      if (
        Number.isNaN(start) ||
        Number.isNaN(end) ||
        start < 0 ||
        start >= totalSize ||
        end < start
      ) {
        res.setHeader('Content-Range', `bytes */${totalSize}`);
        res.status(416).end();
        return;
      }

      end = Math.min(end, totalSize - 1);
      const chunkSize = end - start + 1;

      res.status(206);
      res.setHeader('Content-Range', `bytes ${start}-${end}/${totalSize}`);
      res.setHeader('Content-Length', String(chunkSize));
      fs.createReadStream(fullPath, { start, end }).pipe(res);
      return;
    }

    res.setHeader('Content-Length', String(totalSize));
    fs.createReadStream(fullPath).pipe(res);
  });

  router.patch('/:id', (req, res, next) => {
    try {
      const existing = deps.db
        .prepare(`SELECT * FROM library_items WHERE id = ?`)
        .get(req.params.id) as LibraryRow | undefined;

      if (!existing) {
        res.status(404).json({ error: 'Item da biblioteca não encontrado.' });
        return;
      }

      const parsed = updateLibraryItemSchema.parse(req.body);
      const nextName = parsed.name ?? existing.name;
      const nextHandle = parsed.handle ? normalizeHandle(parsed.handle) : existing.handle;

      if (nextHandle !== existing.handle) {
        const conflict = deps.db
          .prepare(`SELECT id FROM library_items WHERE engine = ? AND handle = ? AND id != ?`)
          .get(existing.engine, nextHandle, existing.id);
        if (conflict) {
          res.status(409).json({
            error: `O atalho @${nextHandle} já está em uso neste motor.`,
          });
          return;
        }
      }

      const existingMeta = safeJsonParse<Record<string, unknown>>(existing.metadata_json, {});
      const nextMeta = parsed.metadata ? { ...existingMeta, ...parsed.metadata } : existingMeta;

      deps.db
        .prepare(
          `UPDATE library_items SET name = ?, handle = ?, metadata_json = ? WHERE id = ?`
        )
        .run(nextName, nextHandle, JSON.stringify(nextMeta), existing.id);

      const updated = deps.db
        .prepare(`SELECT * FROM library_items WHERE id = ?`)
        .get(existing.id) as LibraryRow;
      const item = mapLibraryRow(updated);
      deps.events.emit('library:updated', { action: 'updated', item });
      res.json(item);
    } catch (err) {
      next(err);
    }
  });

  router.delete('/:id', (req, res) => {
    const existing = deps.db
      .prepare(`SELECT * FROM library_items WHERE id = ?`)
      .get(req.params.id) as LibraryRow | undefined;

    if (!existing) {
      res.status(404).json({ error: 'Item da biblioteca não encontrado.' });
      return;
    }

    deps.db.prepare(`DELETE FROM library_items WHERE id = ?`).run(existing.id);

    if (existing.file_path) {
      const fullPath = resolveSafeStoragePath(deps.storageDir, existing.file_path);
      if (fullPath) {
        safeUnlink(fullPath);
      }
    }

    deps.events.emit('library:updated', {
      action: 'deleted',
      id: existing.id,
      engine: existing.engine,
    });
    res.json({ ok: true, id: existing.id });
  });

  return router;
}
