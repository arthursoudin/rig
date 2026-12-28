import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { promisify } from 'node:util';
import type Database from 'better-sqlite3';
import { createApp } from '../src/app.js';
import { ensureStorageDirs } from '../src/config.js';
import { createDatabase } from '../src/db/index.js';
import { STARTER_SKILLS, STARTER_WORKFLOWS } from '../src/db/schema.js';
import { selectToolsForTurn } from '../src/agents/tokenEconomy.js';
import { RIG_TOOL_DEFINITIONS } from '../src/agents/tools.js';
import { probeMedia } from '../src/media/ffmpeg.js';
import { render3dUiShowcase } from '../src/media/motion3d.js';
import { RenderQueueWorker } from '../src/media/queueWorker.js';
import { EventBus } from '../src/services/events.js';

const execFileAsync = promisify(execFile);

let tmpRoot: string;
let storageDir: string;
let dbPath: string;
let db: Database.Database;
let events: EventBus;
let worker: RenderQueueWorker;
let server: http.Server;
let baseUrl: string;
let uiCardPath: string;

before(async () => {
  tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rig-phase11-test-'));
  storageDir = path.join(tmpRoot, 'storage');
  dbPath = path.join(tmpRoot, 'data', 'rig.sqlite');
  ensureStorageDirs(storageDir, dbPath);

  // Create a clean synthetic UI card PNG via FFmpeg (no external assets needed)
  uiCardPath = path.join(storageDir, 'uploads', 'ui-card.png');
  await execFileAsync('ffmpeg', [
    '-y',
    '-hide_banner',
    '-loglevel',
    'error',
    '-f', 'lavfi',
    '-i', 'color=c=#F8FAFC:s=960x540:d=1',
    '-vf',
    "drawbox=x=24:y=24:w=912:h=56:color=#FFFFFF:t=fill," +
      "drawbox=x=24:y=96:w=220:h=420:color=#F1F5F9:t=fill," +
      "drawbox=x=264:y=96:w=672:h=420:color=#FFFFFF:t=fill," +
      "drawbox=x=520:y=280:w=180:h=52:color=#2563EB:t=fill",
    '-frames:v', '1',
    uiCardPath,
  ]);

  db = createDatabase(dbPath, { seedSkills: true });
  events = new EventBus();
  worker = new RenderQueueWorker({
    db,
    storageDir,
    events,
    pollIntervalMs: 100,
    maxConcurrency: 1,
  });

  const created = createApp({
    db,
    storageDir,
    host: '127.0.0.1',
    port: 0,
    events,
    queueWorker: worker,
  });

  server = created.app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const addr = server.address();
  assert(addr && typeof addr === 'object');
  baseUrl = `http://127.0.0.1:${addr.port}`;
  worker.start();
});

after(async () => {
  worker?.stop();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  db?.close();
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

describe('Phase 11 — RIG Studio 3D UI Showcase Motion Engine & Skills', () => {
  it('renders a real cursor_click_zoom 3D showcase MP4 from a UI screenshot', async () => {
    const outPath = path.join(storageDir, 'exports', 'showcase-cursor-test.mp4');
    const progressEvents: number[] = [];

    const result = await render3dUiShowcase({
      inputPath: uiCardPath,
      outputPath: outPath,
      aspectRatio: '16:9',
      renderQuality: 'standard',
      durationSec: 2.0,
      fps: 20,
      preset: 'cursor_click_zoom',
      studioTheme: 'light',
      accentHex: '#2563EB',
      compHex: '#EA580C',
      headline: 'RIG Studio',
      subtitle: 'Motion 3D em perspectiva real',
      clicks: [{ timeSec: 0.9, x: 0.63, y: 0.57, zoom: 1.4 }],
      onProgress: (pct) => progressEvents.push(pct),
    });

    assert.ok(fs.existsSync(outPath), 'output mp4 should exist');
    assert.ok(result.sizeBytes > 15_000, `expected > 15KB, got ${result.sizeBytes}`);
    assert.equal(result.width, 1280);
    assert.equal(result.height, 720);
    assert.equal(result.preset, 'cursor_click_zoom');

    const probe = await probeMedia(outPath);
    assert.equal(probe.width, 1280);
    assert.equal(probe.height, 720);
    assert.ok(probe.durationSec > 1.5, `expected duration > 1.5s, got ${probe.durationSec}`);
    assert.ok(probe.codec?.includes('h264'), `expected h264, got ${probe.codec}`);
    assert.equal(probe.hasAudio, true, 'expected silent AAC audio track for smooth editing');
    assert.ok(progressEvents.length >= 1, 'expected progress callbacks from Python renderer');
  });

  it('processes a queued showcase3d tilt_3d job end-to-end via RenderQueueWorker', async () => {
    const liveUpdates: Array<{ jobId: string; stage: string; progress: number }> = [];
    const unsubscribe = events.on('render:live', (payload) => {
      const data = payload as { jobId: string; stage: string; progress: number };
      liveUpdates.push(data);
    });

    try {
      const postRes = await fetch(`${baseUrl}/api/queue`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          engine: 'creator',
          title: 'Intro 3D RIG Studio',
          input_path: 'uploads/ui-card.png',
          params: {
            format: '16:9',
            cameraMove: 'tilt_3d',
            showcase3d: true,
            studioTheme: 'dark',
            accentHex: '#2563EB',
            durationSec: 1.8,
            fps: 18,
          },
        }),
      });
      assert.equal(postRes.status, 201);
      const created = (await postRes.json()) as { id: string };

      const deadline = Date.now() + 30_000;
      let job: { status: string; output_path: string | null; error_message: string | null } | null = null;
      while (Date.now() < deadline) {
        const res = await fetch(`${baseUrl}/api/queue/${created.id}`);
        job = (await res.json()) as {
          status: string;
          output_path: string | null;
          error_message: string | null;
        };
        if (job.status === 'completed' || job.status === 'failed') break;
        await new Promise((r) => setTimeout(r, 250));
      }

      assert.ok(job, 'job should be retrievable');
      assert.equal(job.status, 'completed', `job failed: ${job.error_message ?? 'unknown'}`);
      assert.ok(job.output_path, 'completed job should have output_path');
      const fullOut = path.join(storageDir, job.output_path);
      assert.ok(fs.existsSync(fullOut) && fs.statSync(fullOut).size > 15_000);
      assert.ok(
        liveUpdates.some((e) => e.jobId === created.id),
        'expected render:live updates for 3D job'
      );
    } finally {
      unsubscribe();
    }
  });

  it('registers 4 isolated 3D showcase skills, /launch-3d workflow, and intent-gated tool pruning', () => {
    const handles3d = [
      { handle: 'showcase_produto_3d', engine: 'editor', category: 'cut_skills' },
      { handle: 'demo_tela_cursor', engine: 'editor', category: 'cut_skills' },
      { handle: 'launch_motion_3d', engine: 'creator', category: 'creation_skills' },
      { handle: 'ui_story_vertical', engine: 'creator', category: 'creation_skills' },
    ] as const;

    for (const expected of handles3d) {
      const skill = STARTER_SKILLS.find((s) => s.handle === expected.handle);
      assert.ok(skill, `missing starter skill ${expected.handle}`);
      assert.equal(skill.engine, expected.engine);
      assert.equal(skill.category, expected.category);
      assert.equal(skill.metadata.preset.showcase3d, true);
    }

    assert.ok(
      STARTER_WORKFLOWS.some((w) => w.slash_command === '/launch-3d' && w.engine === 'creator'),
      'expected /launch-3d starter workflow in creator engine'
    );

    const ordinaryTools = selectToolsForTurn(RIG_TOOL_DEFINITIONS, {
      engine: 'editor',
      userText: 'corta os silêncios desse podcast',
      hasVideo: true,
      economyMode: 'balanced',
    });
    assert.ok(
      !ordinaryTools.some((t) => t.name === 'render_3d_ui_showcase'),
      'render_3d_ui_showcase should be pruned on non-3D requests'
    );

    const showcaseTools = selectToolsForTurn(RIG_TOOL_DEFINITIONS, {
      engine: 'creator',
      userText: 'faz um vídeo de apresentação 3D clicando na tela do app',
      hasVideo: false,
      economyMode: 'balanced',
    });
    assert.ok(
      showcaseTools.some((t) => t.name === 'render_3d_ui_showcase'),
      'render_3d_ui_showcase should be included on 3D/showcase intent'
    );
  });
});
