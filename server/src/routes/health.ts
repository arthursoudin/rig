import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { Router } from 'express';
import QRCode from 'qrcode';
import { readRawSettings } from '../services/settingsStore.js';
import {
  ENGINE_CONFIG,
  type MessageUsage,
  type QuotaWindowStats,
  type SystemTelemetryResponse,
} from '../types.js';
import { safeJsonParse, type RouteDeps } from './context.js';

const execFileAsync = promisify(execFile);

const TEMP_ASSET_RE = /^(live-|tmp-|contact-sheet-|proxy-)/i;

interface BinaryStatus {
  available: boolean;
  version: string | null;
}

async function probeBinary(cmd: string, args: string[]): Promise<BinaryStatus> {
  try {
    const { stdout, stderr } = await execFileAsync(cmd, args, {
      timeout: 2000,
    });
    const firstLine = (stdout || stderr || '').trim().split('\n')[0] || null;
    return { available: true, version: firstLine };
  } catch {
    return { available: false, version: null };
  }
}

export function getLanAddresses(): string[] {
  const interfaces = os.networkInterfaces();
  const addresses: string[] = [];
  for (const entries of Object.values(interfaces)) {
    if (!entries) continue;
    for (const entry of entries) {
      if (entry.family === 'IPv4' && !entry.internal) {
        addresses.push(entry.address);
      }
    }
  }
  return addresses;
}

function getAllowedLocalUrls(port: number): { lanIps: string[]; lanUrls: string[]; allowed: string[] } {
  const lanIps = getLanAddresses();
  const lanUrls = lanIps.map((ip) => `http://${ip}:${port}`);
  const allowed = [...lanUrls, `http://localhost:${port}`, `http://127.0.0.1:${port}`];
  return { lanIps, lanUrls, allowed };
}

function readHostRamBytes(): { totalBytes: number; freeBytes: number; usedBytes: number; usedPct: number } {
  const totalBytes = os.totalmem();
  let freeBytes = os.freemem();

  if (process.platform === 'linux') {
    try {
      const meminfo = fs.readFileSync('/proc/meminfo', 'utf-8');
      const match = /^MemAvailable:\s+(\d+)\s+kB$/m.exec(meminfo);
      if (match) {
        freeBytes = Number(match[1]) * 1024;
      }
    } catch {
      // Fallback to os.freemem()
    }
  }

  freeBytes = Math.max(0, Math.min(totalBytes, freeBytes));
  const usedBytes = Math.max(0, totalBytes - freeBytes);
  const usedPct = totalBytes > 0 ? Number(((usedBytes / totalBytes) * 100).toFixed(1)) : 0;
  return { totalBytes, freeBytes, usedBytes, usedPct };
}

function getDirSize(dirPath: string, maxDepth = 3): number {
  let total = 0;
  const walk = (cur: string, depth: number) => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(cur, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(cur, entry.name);
      if (entry.isDirectory()) {
        if (depth < maxDepth) walk(full, depth + 1);
      } else if (entry.isFile()) {
        try {
          total += fs.statSync(full).size;
        } catch {
          // Ignore raced file deletion
        }
      }
    }
  };
  walk(dirPath, 0);
  return total;
}

function getTempAssetsSize(assetsDir: string): number {
  let total = 0;
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(assetsDir, { withFileTypes: true });
  } catch {
    return 0;
  }
  for (const entry of entries) {
    if (!TEMP_ASSET_RE.test(entry.name)) continue;
    const full = path.join(assetsDir, entry.name);
    if (entry.isDirectory()) {
      total += getDirSize(full, 3);
    } else if (entry.isFile()) {
      try {
        total += fs.statSync(full).size;
      } catch {
        // Ignore
      }
    }
  }
  return total;
}

function aggregateQuotaWindow(
  rows: Array<{ usage: MessageUsage; tsMs: number }>,
  nowMs: number,
  windowHours: number,
  limitTokens: number
): QuotaWindowStats {
  const windowMs = windowHours * 3_600_000;
  const cutoffMs = nowMs - windowMs;

  let usedTokens = 0;
  let cachedTokens = 0;
  let inputTokens = 0;
  let llmCalls = 0;
  let zeroTokenTurns = 0;
  let oldestActiveMs: number | null = null;

  for (const row of rows) {
    if (row.tsMs < cutoffMs) continue;
    const total = Math.max(0, Number(row.usage.totalTokens) || 0);
    const cached = Math.max(0, Number(row.usage.cachedTokens) || 0);
    const input = Math.max(0, Number(row.usage.inputTokens) || 0);
    const calls = Math.max(0, Number(row.usage.llmCalls) || 0);

    usedTokens += total;
    cachedTokens += cached;
    inputTokens += input;
    llmCalls += calls;

    if (row.usage.zeroTokenFastPath === true || (total === 0 && calls === 0)) {
      zeroTokenTurns += 1;
    }
    if ((total > 0 || calls > 0) && (oldestActiveMs === null || row.tsMs < oldestActiveMs)) {
      oldestActiveMs = row.tsMs;
    }
  }

  const cacheDenom = inputTokens >= cachedTokens ? inputTokens : inputTokens + cachedTokens;
  const cacheHitPct =
    cacheDenom > 0 ? Math.min(100, Math.round((cachedTokens / cacheDenom) * 100)) : 0;
  const percentUsed =
    limitTokens > 0 ? Math.min(100, Number(((usedTokens / limitTokens) * 100).toFixed(1))) : 0;
  const resetsInMinutes =
    oldestActiveMs !== null && (usedTokens > 0 || llmCalls > 0)
      ? Math.max(1, Math.ceil((oldestActiveMs + windowMs - nowMs) / 60_000))
      : null;

  return {
    windowHours,
    usedTokens,
    limitTokens,
    percentUsed,
    cachedTokens,
    cacheHitPct,
    llmCalls,
    zeroTokenTurns,
    resetsInMinutes,
  };
}

export function createHealthRouter(deps: RouteDeps): Router {
  const router = Router();

  router.get('/health', (_req, res) => {
    const row = deps.db.prepare('SELECT 1 AS ok').get() as { ok: number };
    res.json({
      ok: row?.ok === 1,
      service: 'rig-server',
      version: '0.1.0',
      db: 'ok',
      timestamp: new Date().toISOString(),
    });
  });

  router.get('/system/status', async (_req, res, next) => {
    try {
      const [ffmpeg, whisperCpp, whisperPy, claudeCli, geminiCli, codexCli, opencodeCli] =
        await Promise.all([
          probeBinary('ffmpeg', ['-version']),
          probeBinary('whisper-cli', ['--help']),
          probeBinary('whisper', ['--help']),
          probeBinary('claude', ['--version']),
          probeBinary('gemini', ['--version']),
          probeBinary('codex', ['--version']),
          probeBinary('opencode', ['--version']),
        ]);

      const { lanIps, lanUrls } = getAllowedLocalUrls(deps.port);

      const counts = {
        conversations: (
          deps.db.prepare('SELECT COUNT(*) AS n FROM conversations').get() as { n: number }
        ).n,
        messages: (
          deps.db.prepare('SELECT COUNT(*) AS n FROM messages').get() as { n: number }
        ).n,
        library_items: (
          deps.db.prepare('SELECT COUNT(*) AS n FROM library_items').get() as { n: number }
        ).n,
        workflows: (
          deps.db.prepare('SELECT COUNT(*) AS n FROM workflows').get() as { n: number }
        ).n,
        render_queue: (
          deps.db.prepare('SELECT COUNT(*) AS n FROM render_queue').get() as { n: number }
        ).n,
      };

      res.json({
        ok: true,
        host: deps.host,
        port: deps.port,
        lanIps,
        lanUrls,
        sseClients: deps.events.getClientCount(),
        hardware: {
          ffmpeg,
          whisper: whisperCpp.available
            ? { available: true, version: whisperCpp.version, backend: 'whisper-cli' }
            : whisperPy.available
              ? { available: true, version: whisperPy.version, backend: 'whisper' }
              : { available: false, version: null, backend: null },
          clis: {
            claude: claudeCli,
            gemini: geminiCli,
            codex: codexCli,
            opencode: opencodeCli,
          },
          nodeVersion: process.version,
          platform: process.platform,
          arch: process.arch,
        },
        counts,
        engines: ENGINE_CONFIG,
      });
    } catch (err) {
      next(err);
    }
  });

  router.get('/system/telemetry', (_req, res, next) => {
    try {
      const nowMs = Date.now();
      const weekAgoIso = new Date(nowMs - 7 * 24 * 3_600_000).toISOString();
      const settings = readRawSettings(deps.db);
      const limits = settings.quota_limits ?? {
        window5hTokens: 250_000,
        weeklyTokens: 2_500_000,
        planLabel: 'Padrão',
      };

      const rawRows = deps.db
        .prepare(
          `SELECT usage_json, created_at FROM messages
           WHERE usage_json IS NOT NULL AND created_at >= ?
           ORDER BY created_at ASC`
        )
        .all(weekAgoIso) as Array<{ usage_json: string; created_at: string }>;

      const parsedRows: Array<{ usage: MessageUsage; tsMs: number }> = [];
      for (const row of rawRows) {
        const usage = safeJsonParse<MessageUsage | null>(row.usage_json, null);
        const tsMs = Date.parse(row.created_at);
        if (!usage || !Number.isFinite(tsMs)) continue;
        parsedRows.push({ usage, tsMs });
      }

      const window5h = aggregateQuotaWindow(parsedRows, nowMs, 5, limits.window5hTokens);
      const weekly = aggregateQuotaWindow(parsedRows, nowMs, 168, limits.weeklyTokens);

      const ramHost = readHostRamBytes();
      const rigProcessRssBytes = process.memoryUsage().rss;

      const uploadsBytes = getDirSize(path.join(deps.storageDir, 'uploads'), 3);
      const clipsBytes = getDirSize(path.join(deps.storageDir, 'clips'), 3);
      const exportsBytes = getDirSize(path.join(deps.storageDir, 'exports'), 3);
      const assetsDir = path.join(deps.storageDir, 'assets');
      const tempBytes = getTempAssetsSize(assetsDir);
      const rigBytes = getDirSize(deps.storageDir, 3);

      let diskTotalBytes: number | null = null;
      let diskFreeBytes: number | null = null;
      let diskUsedBytes: number | null = null;
      let diskUsedPct: number | null = null;
      try {
        const fsStats = fs.statfsSync(deps.storageDir);
        const total = Number(fsStats.blocks) * Number(fsStats.bsize);
        const free = Number(fsStats.bavail) * Number(fsStats.bsize);
        if (total > 0 && Number.isFinite(total) && Number.isFinite(free)) {
          diskTotalBytes = total;
          diskFreeBytes = Math.max(0, Math.min(total, free));
          diskUsedBytes = Math.max(0, total - diskFreeBytes);
          diskUsedPct = Number(((diskUsedBytes / total) * 100).toFixed(1));
        }
      } catch {
        // Leave null if filesystem stats unavailable
      }

      const cores = Math.max(1, os.cpus().length || 1);
      const load1m = Number((os.loadavg()[0] || 0).toFixed(2));
      const loadPerCore = load1m / cores;
      const cpuStatus: 'folgado' | 'moderado' | 'alto' =
        loadPerCore < 0.65 ? 'folgado' : loadPerCore < 1.15 ? 'moderado' : 'alto';

      const payload: SystemTelemetryResponse = {
        ok: true,
        timestamp: new Date(nowMs).toISOString(),
        quota: {
          planLabel: limits.planLabel,
          window5h,
          weekly,
          trackedLocally: true,
        },
        pc: {
          ram: {
            ...ramHost,
            rigProcessRssBytes,
          },
          storage: {
            diskTotalBytes,
            diskFreeBytes,
            diskUsedBytes,
            diskUsedPct,
            rigBytes,
            uploadsBytes,
            clipsBytes,
            exportsBytes,
            tempBytes,
          },
          cpu: {
            cores,
            load1m,
            status: cpuStatus,
          },
        },
      };

      res.json(payload);
    } catch (err) {
      next(err);
    }
  });

  router.post('/system/storage/clean-temp', (_req, res, next) => {
    try {
      const assetsDir = path.join(deps.storageDir, 'assets');
      let freedBytes = 0;
      let removedCount = 0;

      if (fs.existsSync(assetsDir)) {
        const entries = fs.readdirSync(assetsDir, { withFileTypes: true });
        for (const entry of entries) {
          if (!TEMP_ASSET_RE.test(entry.name)) continue;
          const full = path.join(assetsDir, entry.name);
          const resolved = path.resolve(full);
          if (!resolved.startsWith(path.resolve(assetsDir) + path.sep)) continue;
          const size = entry.isDirectory()
            ? getDirSize(resolved, 3)
            : (() => {
                try {
                  return fs.statSync(resolved).size;
                } catch {
                  return 0;
                }
              })();
          fs.rmSync(resolved, { recursive: true, force: true });
          freedBytes += size;
          removedCount += 1;
        }
      }

      res.json({ ok: true, freedBytes, removedCount });
    } catch (err) {
      next(err);
    }
  });

  router.post('/system/seed-demo', async (_req, res, next) => {
    try {
      const existing = deps.db
        .prepare(`SELECT * FROM library_items WHERE engine = 'editor' AND handle = 'demo_rig' LIMIT 1`)
        .get() as
        | {
            id: string;
            engine: string;
            category: string;
            name: string;
            handle: string;
            file_path: string | null;
            metadata_json: string;
            created_at: string;
          }
        | undefined;

      if (existing && existing.file_path && fs.existsSync(path.join(deps.storageDir, existing.file_path))) {
        res.json({
          ok: true,
          created: false,
          item: {
            ...existing,
            file_url: `/storage/${existing.file_path.replace(/^\/+/, '')}`,
            metadata: safeJsonParse<Record<string, unknown>>(existing.metadata_json, {}),
          },
        });
        return;
      }

      const relPath = path.posix.join('uploads', 'rig-demo-exemplo.mp4');
      const fullPath = path.join(deps.storageDir, relPath);
      fs.mkdirSync(path.dirname(fullPath), { recursive: true });

      // Generate a crisp 4s 1280x720 H.264/AAC studio demo clip (tone + moving accent bar)
      await execFileAsync(
        'ffmpeg',
        [
          '-y',
          '-hide_banner',
          '-loglevel',
          'error',
          '-f', 'lavfi', '-i', 'color=c=#0B0F17:s=1280x720:r=30:d=4.0',
          '-f', 'lavfi', '-i', 'color=c=#2563EB:s=360x180:r=30:d=4.0',
          '-f', 'lavfi', '-i', 'color=c=#EA580C:s=24x24:r=30:d=4.0',
          '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1.2',
          '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=stereo:d=1.0',
          '-f', 'lavfi', '-i', 'sine=frequency=523:duration=1.8',
          '-filter_complex',
          "[0:v][1:v]overlay=x='180+560*(t/4.0)':y='270':shortest=1[v1];" +
            "[v1][2:v]overlay=x='210+560*(t/4.0)':y='298':shortest=1[v];" +
            "[3:a]aresample=44100,aformat=channel_layouts=stereo[a0];" +
            "[4:a]aresample=44100,aformat=channel_layouts=stereo[a1];" +
            "[5:a]aresample=44100,aformat=channel_layouts=stereo[a2];" +
            "[a0][a1][a2]concat=n=3:v=0:a=1[a]",
          '-map', '[v]',
          '-map', '[a]',
          '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
          '-c:a', 'aac', '-b:a', '128k',
          '-shortest',
          '-movflags', '+faststart',
          fullPath,
        ],
        { timeout: 20_000 }
      );

      const stat = fs.statSync(fullPath);
      const id = existing?.id ?? crypto.randomUUID();
      const now = new Date().toISOString();
      const metadata = {
        mimeType: 'video/mp4',
        sizeBytes: stat.size,
        durationSec: 4.0,
        demoClip: true,
        description: 'Clipe de demonstração gerado localmente para testar cortes e 9:16.',
      };

      if (existing) {
        deps.db
          .prepare(
            `UPDATE library_items SET file_path = ?, metadata_json = ? WHERE id = ?`
          )
          .run(relPath, JSON.stringify(metadata), existing.id);
      } else {
        deps.db
          .prepare(
            `INSERT INTO library_items (id, engine, category, name, handle, file_path, metadata_json, created_at)
             VALUES (?, 'editor', 'raw_videos', 'Vídeo de Exemplo RIG', 'demo_rig', ?, ?, ?)`
          )
          .run(id, relPath, JSON.stringify(metadata), now);
      }

      const item = {
        id,
        engine: 'editor' as const,
        category: 'raw_videos' as const,
        name: 'Vídeo de Exemplo RIG',
        handle: 'demo_rig',
        file_path: relPath,
        file_url: `/storage/${relPath}`,
        metadata,
        created_at: existing?.created_at ?? now,
      };
      deps.events.emit('library:updated', { action: 'created', item });
      res.status(existing ? 200 : 201).json({ ok: true, created: !existing, item });
    } catch (err) {
      next(err);
    }
  });

  router.get('/system/qr', async (req, res, next) => {
    try {
      const { lanUrls, allowed } = getAllowedLocalUrls(deps.port);
      const requested = typeof req.query.url === 'string' ? req.query.url.trim() : '';

      let targetUrl = lanUrls[0] ?? `http://localhost:${deps.port}`;
      if (requested) {
        if (!allowed.includes(requested)) {
          res.status(400).json({
            error: 'URL não permitida para pareamento QR local.',
            allowedUrls: allowed,
          });
          return;
        }
        targetUrl = requested;
      }

      const [svg, dataUrl] = await Promise.all([
        QRCode.toString(targetUrl, {
          type: 'svg',
          margin: 2,
          width: 220,
          color: { dark: '#0D0E10', light: '#FFFFFF' },
        }),
        QRCode.toDataURL(targetUrl, {
          margin: 2,
          width: 260,
          color: { dark: '#0D0E10', light: '#FFFFFF' },
        }),
      ]);

      res.json({
        ok: true,
        url: targetUrl,
        lanUrls: lanUrls.length > 0 ? lanUrls : [`http://localhost:${deps.port}`],
        svg,
        dataUrl,
      });
    } catch (err) {
      next(err);
    }
  });

  router.get('/events', (req, res) => {
    deps.events.subscribe(req, res);
  });

  return router;
}
