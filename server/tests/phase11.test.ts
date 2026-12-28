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

  it('reports real 5h/weekly quota usage, host RAM/disk/CPU telemetry, quota_limits updates, and safe temp cleanup', async () => {
    const convRes = await fetch(`${baseUrl}/api/conversations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ engine: 'editor', title: 'Sessão Telemetria' }),
    });
    assert.equal(convRes.status, 201);
    const conv = (await convRes.json()) as { id: string };

    const recentTs = new Date(Date.now() - 30 * 60_000).toISOString();
    const olderWeekTs = new Date(Date.now() - 2 * 24 * 3_600_000).toISOString();

    db.prepare(
      `INSERT INTO messages (id, conversation_id, role, content, tasks_json, plan_json, plan_status, usage_json, created_at)
       VALUES (?, ?, 'agent', 'Resposta recente', NULL, NULL, NULL, ?, ?)`
    ).run(
      'msg-tel-5h',
      conv.id,
      JSON.stringify({
        inputTokens: 40_000,
        outputTokens: 10_000,
        cachedTokens: 20_000,
        totalTokens: 50_000,
        llmCalls: 2,
        durationMs: 900,
        estimated: false,
        zeroTokenFastPath: false,
      }),
      recentTs
    );

    db.prepare(
      `INSERT INTO messages (id, conversation_id, role, content, tasks_json, plan_json, plan_status, usage_json, created_at)
       VALUES (?, ?, 'agent', 'Resposta 2d atrás', NULL, NULL, NULL, ?, ?)`
    ).run(
      'msg-tel-week',
      conv.id,
      JSON.stringify({
        inputTokens: 20_000,
        outputTokens: 5_000,
        cachedTokens: 0,
        totalTokens: 25_000,
        llmCalls: 1,
        durationMs: 600,
        estimated: false,
        zeroTokenFastPath: false,
      }),
      olderWeekTs
    );

    db.prepare(
      `INSERT INTO messages (id, conversation_id, role, content, tasks_json, plan_json, plan_status, usage_json, created_at)
       VALUES (?, ?, 'agent', 'Fast path local', NULL, NULL, NULL, ?, ?)`
    ).run(
      'msg-tel-zero',
      conv.id,
      JSON.stringify({
        inputTokens: 0,
        outputTokens: 0,
        cachedTokens: 0,
        totalTokens: 0,
        llmCalls: 0,
        durationMs: 25,
        estimated: false,
        zeroTokenFastPath: true,
      }),
      recentTs
    );

    const telRes1 = await fetch(`${baseUrl}/api/system/telemetry`);
    assert.equal(telRes1.status, 200);
    const tel1 = (await telRes1.json()) as {
      ok: boolean;
      quota: {
        planLabel: string;
        trackedLocally: boolean;
        window5h: {
          usedTokens: number;
          limitTokens: number;
          percentUsed: number;
          llmCalls: number;
          zeroTokenTurns: number;
          resetsInMinutes: number | null;
        };
        weekly: {
          usedTokens: number;
          limitTokens: number;
          percentUsed: number;
          zeroTokenTurns: number;
          resetsInMinutes: number | null;
        };
      };
      pc: {
        ram: { totalBytes: number; usedBytes: number; freeBytes: number; usedPct: number };
        storage: { diskTotalBytes: number | null; tempBytes: number };
        cpu: { cores: number; status: string };
      };
    };

    assert.equal(tel1.ok, true);
    assert.equal(tel1.quota.trackedLocally, true);
    assert.equal(tel1.quota.window5h.usedTokens, 50_000);
    assert.equal(tel1.quota.window5h.limitTokens, 250_000);
    assert.equal(tel1.quota.window5h.percentUsed, 20);
    assert.equal(tel1.quota.window5h.llmCalls, 2);
    assert.equal(tel1.quota.window5h.zeroTokenTurns, 1);
    assert.ok(tel1.quota.window5h.resetsInMinutes !== null && tel1.quota.window5h.resetsInMinutes > 0);
    assert.equal(tel1.quota.weekly.usedTokens, 75_000);
    assert.equal(tel1.quota.weekly.percentUsed, 3);
    assert.ok(tel1.pc.ram.totalBytes > 0);
    assert.ok(tel1.pc.ram.usedBytes >= 0 && tel1.pc.ram.freeBytes >= 0);
    assert.ok(tel1.pc.cpu.cores >= 1);
    assert.ok(['folgado', 'moderado', 'alto'].includes(tel1.pc.cpu.status));

    // Patch quota_limits to Leve (100k / 1M) and confirm percentUsed updates dynamically
    const patchRes = await fetch(`${baseUrl}/api/settings`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        quota_limits: { window5hTokens: 100_000, weeklyTokens: 1_000_000, planLabel: 'Leve' },
      }),
    });
    assert.equal(patchRes.status, 200);

    const tel2 = (await (await fetch(`${baseUrl}/api/system/telemetry`)).json()) as typeof tel1;
    assert.equal(tel2.quota.planLabel, 'Leve');
    assert.equal(tel2.quota.window5h.percentUsed, 50);
    assert.equal(tel2.quota.weekly.percentUsed, 7.5);

    // Seed a temp asset file and verify clean-temp deletes only temp assets
    const tempFile = path.join(storageDir, 'assets', 'live-test-frame.jpg');
    fs.mkdirSync(path.dirname(tempFile), { recursive: true });
    fs.writeFileSync(tempFile, Buffer.alloc(4096, 1));

    const cleanRes = await fetch(`${baseUrl}/api/system/storage/clean-temp`, {
      method: 'POST',
    });
    assert.equal(cleanRes.status, 200);
    const cleanBody = (await cleanRes.json()) as {
      ok: boolean;
      freedBytes: number;
      removedCount: number;
    };
    assert.equal(cleanBody.ok, true);
    assert.ok(cleanBody.removedCount >= 1);
    assert.ok(cleanBody.freedBytes >= 4096);
    assert.equal(fs.existsSync(tempFile), false, 'temp asset should be removed');
    assert.equal(fs.existsSync(uiCardPath), true, 'uploaded user file must stay untouched');
  });

  it('persists onboarding_completed/user_profile and idempotently seeds a real demo MP4', async () => {
    const initial = (await (await fetch(`${baseUrl}/api/settings`)).json()) as {
      onboarding_completed: boolean;
      user_profile: { name: string; focus: string; pace: string };
    };
    assert.equal(initial.onboarding_completed, false);

    const patched = (await (
      await fetch(`${baseUrl}/api/settings`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          onboarding_completed: true,
          user_profile: { name: 'Arthur', focus: 'showcase3d', pace: 'agil' },
        }),
      })
    ).json()) as typeof initial;
    assert.equal(patched.onboarding_completed, true);
    assert.equal(patched.user_profile.name, 'Arthur');
    assert.equal(patched.user_profile.focus, 'showcase3d');
    assert.equal(patched.user_profile.pace, 'agil');

    const seed1Res = await fetch(`${baseUrl}/api/system/seed-demo`, { method: 'POST' });
    assert.equal(seed1Res.status, 201);
    const seed1 = (await seed1Res.json()) as {
      ok: boolean;
      created: boolean;
      item: { handle: string; file_path: string };
    };
    assert.equal(seed1.ok, true);
    assert.equal(seed1.created, true);
    assert.equal(seed1.item.handle, 'demo_rig');
    const demoFull = path.join(storageDir, seed1.item.file_path);
    assert.ok(fs.existsSync(demoFull) && fs.statSync(demoFull).size > 10_000);

    const demoProbe = await probeMedia(demoFull);
    assert.ok(demoProbe.codec?.includes('h264'));
    assert.equal(demoProbe.hasAudio, true);
    assert.ok(demoProbe.durationSec >= 3.5);

    const seed2Res = await fetch(`${baseUrl}/api/system/seed-demo`, { method: 'POST' });
    assert.equal(seed2Res.status, 200);
    const seed2 = (await seed2Res.json()) as { created: boolean };
    assert.equal(seed2.created, false);
  });
});
