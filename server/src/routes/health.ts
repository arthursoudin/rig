import { execFile } from 'node:child_process';
import os from 'node:os';
import { promisify } from 'node:util';
import { Router } from 'express';
import { ENGINE_CONFIG } from '../types.js';
import type { RouteDeps } from './context.js';

const execFileAsync = promisify(execFile);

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
      const [ffmpeg, whisperCpp, whisperPy] = await Promise.all([
        probeBinary('ffmpeg', ['-version']),
        probeBinary('whisper-cli', ['--help']),
        probeBinary('whisper', ['--help']),
      ]);

      const lanIps = getLanAddresses();
      const lanUrls = lanIps.map((ip) => `http://${ip}:${deps.port}`);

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

  router.get('/events', (req, res) => {
    deps.events.subscribe(req, res);
  });

  return router;
}
