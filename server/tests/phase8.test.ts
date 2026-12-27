import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { promisify } from 'node:util';
import type Database from 'better-sqlite3';
import { selectToolsForTurn } from '../src/agents/tokenEconomy.js';
import { RIG_TOOL_DEFINITIONS } from '../src/agents/tools.js';
import { createApp } from '../src/app.js';
import { ensureStorageDirs } from '../src/config.js';
import { createDatabase } from '../src/db/index.js';
import { renderClip } from '../src/media/ffmpeg.js';
import { RenderQueueWorker } from '../src/media/queueWorker.js';
import type { EventBus } from '../src/services/events.js';
import type { CameraMove, LiveRenderPayload } from '../src/types.js';

const execFileAsync = promisify(execFile);

let tmpRoot: string;
let storageDir: string;
let dbPath: string;
let db: Database.Database;
let events: EventBus;
let worker: RenderQueueWorker;
let server: http.Server;
let baseUrl: string;
let sampleClipA: string;
let sampleClipB: string;

async function synthesizeClip(outputPath: string, colorHex: string, freqHz: number, durSec: number) {
  await execFileAsync('ffmpeg', [
    '-y',
    '-hide_banner',
    '-loglevel',
    'error',
    '-f', 'lavfi', '-i', `color=c=${colorHex}:s=640x360:r=24:d=${durSec}`,
    '-f', 'lavfi', '-i', `sine=frequency=${freqHz}:duration=${durSec}`,
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-ar', '44100', '-ac', '2',
    '-shortest',
    outputPath,
  ]);
}

before(async () => {
  tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rig-phase8-test-'));
  storageDir = path.join(tmpRoot, 'storage');
  dbPath = path.join(tmpRoot, 'data', 'rig.sqlite');
  ensureStorageDirs(storageDir, dbPath);

  sampleClipA = path.join(storageDir, 'uploads', 'clip-a.mp4');
  sampleClipB = path.join(storageDir, 'uploads', 'clip-b.mp4');
  await synthesizeClip(sampleClipA, '#B8542C', 440, 1.5);
  await synthesizeClip(sampleClipB, '#243242', 520, 1.5);

  db = createDatabase(dbPath, { seedSkills: true });
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO library_items (id, engine, category, name, handle, file_path, metadata_json, created_at)
     VALUES (?, 'editor', 'raw_videos', 'Clipe A', 'clipe_a', 'uploads/clip-a.mp4', '{}', ?)`
  ).run('lib-clip-a', now);
  db.prepare(
    `INSERT INTO library_items (id, engine, category, name, handle, file_path, metadata_json, created_at)
     VALUES (?, 'editor', 'raw_videos', 'Clipe B', 'clipe_b', 'uploads/clip-b.mp4', '{}', ?)`
  ).run('lib-clip-b', now);

  const created = createApp({
    db,
    storageDir,
    host: '127.0.0.1',
    port: 0,
  });
  events = created.events;

  worker = new RenderQueueWorker({
    db,
    storageDir,
    events,
    pollIntervalMs: 100,
    maxConcurrency: 1,
  });

  server = created.app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const addr = server.address();
  assert(addr && typeof addr === 'object');
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

after(async () => {
  worker?.stop();
  events?.closeAll();
  await new Promise<void>((resolve) => server?.close(() => resolve()));
  db?.close();
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

describe('Phase 8 — Live AI Editing Monitor & Google Flow Studio Fusion', () => {
  it('renders camera moves (dolly_in, pan_right, handheld) via FFmpeg without stream copy', async () => {
    const moves: CameraMove[] = ['dolly_in', 'pan_right', 'handheld'];
    for (const move of moves) {
      const outPath = path.join(storageDir, 'exports', `cam-${move}.mp4`);
      const res = await renderClip({
        inputPath: sampleClipA,
        outputPath: outPath,
        aspectRatio: '9:16',
        renderQuality: 'draft',
        cameraMove: move,
      });
      assert.equal(res.usedStreamCopy, false, `${move} must re-encode instead of stream-copy`);
      assert.ok(res.sizeBytes > 1000, `${move} output should be > 1000 bytes, got ${res.sizeBytes}`);
      assert.ok(fs.existsSync(outPath), `${move} output file must exist`);
    }
  });

  it('emits render:live SSE payloads with real JPEG preview frames and completes job', async () => {
    const liveEvents: LiveRenderPayload[] = [];
    let resolveDone!: () => void;
    let rejectDone!: (err: Error) => void;
    const donePromise = new Promise<void>((resolve, reject) => {
      resolveDone = resolve;
      rejectDone = reject;
    });

    const jobRes = await fetch(`${baseUrl}/api/queue`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        engine: 'editor',
        title: 'Monitor Live Clip',
        input_path: 'uploads/clip-a.mp4',
        params: {
          format: '9:16',
          renderQuality: 'draft',
          cameraMove: 'dolly_in',
          motionTheme: 'highlight_slash',
        },
      }),
    });
    assert.equal(jobRes.status, 201);
    const job = (await jobRes.json()) as { id: string };

    const timeout = setTimeout(() => {
      rejectDone(new Error(`Timed out waiting for render:live completion for ${job.id}`));
    }, 30_000);

    const off = events.on('render:live', (raw) => {
      const payload = raw as LiveRenderPayload;
      if (payload.jobId !== job.id) return;
      liveEvents.push(payload);
      if (payload.stage === 'concluido') {
        clearTimeout(timeout);
        resolveDone();
      } else if (payload.stage === 'erro') {
        clearTimeout(timeout);
        rejectDone(new Error(payload.error || 'render:live emitted erro'));
      }
    });

    try {
      worker.start();
      await donePromise;
    } finally {
      off();
      clearTimeout(timeout);
      worker.stop();
    }

    assert.ok(liveEvents.length >= 2, `Expected >=2 render:live events, got ${liveEvents.length}`);
    const completed = liveEvents.find((e) => e.stage === 'concluido');
    assert.ok(completed, 'Must emit concluido stage');
    assert.ok(completed.outputUrl, 'concluido payload must include outputUrl');

    const withFrames = liveEvents.find((e) => e.previewFrames.length > 0);
    assert.ok(withFrames, 'At least one render:live payload must include previewFrames');
    const relFrame = withFrames.previewFrames[0].replace(/^\/storage\//, '');
    const absFrame = path.join(storageDir, relFrame);
    assert.ok(fs.existsSync(absFrame), `Preview frame JPEG should exist at ${absFrame}`);
    assert.ok(fs.statSync(absFrame).size > 200, 'Preview frame JPEG should be non-empty');

    // Capture last frame from this completed job (Test 3)
    const capRes = await fetch(`${baseUrl}/api/queue/${job.id}/capture-frame`, {
      method: 'POST',
    });
    assert.equal(capRes.status, 201);
    const capBody = (await capRes.json()) as {
      ok: boolean;
      item: {
        id: string;
        engine: string;
        file_path: string;
        metadata: { isIngredient?: boolean };
      };
      frameUrl: string;
    };
    assert.equal(capBody.ok, true);
    assert.equal(capBody.item.engine, 'editor');
    assert.equal(capBody.item.metadata.isIngredient, true);
    const capDiskPath = path.join(storageDir, capBody.item.file_path);
    assert.ok(fs.existsSync(capDiskPath), 'Captured last frame JPEG must exist on disk');
    assert.ok(fs.statSync(capDiskPath).size > 200, 'Captured frame must be non-empty');
  });

  it('stitches two completed clips with fade transition via POST /api/queue/stitch', async () => {
    const outRelA = path.posix.join('exports', 'stitch-src-a.mp4');
    const outRelB = path.posix.join('exports', 'stitch-src-b.mp4');
    fs.copyFileSync(sampleClipA, path.join(storageDir, outRelA));
    fs.copyFileSync(sampleClipB, path.join(storageDir, outRelB));

    const now = new Date().toISOString();
    const ins = db.prepare(
      `INSERT INTO render_queue (
         id, conversation_id, engine, title, status, review_status, progress,
         input_path, output_path, params_json, error_message, created_at, updated_at
       ) VALUES (?, NULL, 'editor', ?, 'completed', 'approved', 100, NULL, ?, '{}', NULL, ?, ?)`
    );
    ins.run('stitch-job-1', 'Cena 1', outRelA, now, now);
    ins.run('stitch-job-2', 'Cena 2', outRelB, now, now);

    const res = await fetch(`${baseUrl}/api/queue/stitch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        engine: 'editor',
        jobIds: ['stitch-job-1', 'stitch-job-2'],
        format: '9:16',
        transition: 'fade',
        title: 'Master Teste Flow',
      }),
    });
    assert.equal(res.status, 201);
    const body = (await res.json()) as {
      ok: boolean;
      job: { id: string; output_path: string; output_url: string };
      outputUrl: string;
      clipCount: number;
      durationSec: number;
    };
    assert.equal(body.ok, true);
    assert.equal(body.clipCount, 2);
    assert.ok(body.durationSec > 1.5, `Expected durationSec > 1.5, got ${body.durationSec}`);
    const stitchedDiskPath = path.join(storageDir, body.job.output_path);
    assert.ok(fs.existsSync(stitchedDiskPath), 'Stitched master MP4 must exist');
    assert.ok(fs.statSync(stitchedDiskPath).size > 2000, 'Stitched master MP4 should be non-empty');
  });

  it('generates anti-slop local SVG flow assets isolated by engine and prunes generate_design_asset tool', async () => {
    const res = await fetch(`${baseUrl}/api/library/flow-asset`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        engine: 'creator',
        kind: 'moodboard',
        title: 'Paleta Industrial',
        prompt: 'Estética editorial escura com laranja sinal e papel quente',
        aspect: '9:16',
      }),
    });
    assert.equal(res.status, 201);
    const body = (await res.json()) as {
      ok: boolean;
      source: 'gemini' | 'local-svg';
      fileUrl: string;
      item: {
        id: string;
        engine: string;
        handle: string;
        file_path: string;
        metadata: { isIngredient?: boolean };
      };
    };
    assert.equal(body.ok, true);
    assert.equal(body.source, 'local-svg');
    assert.equal(body.item.engine, 'creator');
    assert.equal(body.item.metadata.isIngredient, true);

    const svgPath = path.join(storageDir, body.item.file_path);
    assert.ok(fs.existsSync(svgPath), 'Generated SVG must exist on disk');
    const svgContent = fs.readFileSync(svgPath, 'utf-8').toLowerCase();
    assert.ok(svgContent.includes('<svg'), 'Must be a valid SVG');
    assert.ok(!svgContent.includes('#8b5cf6'), 'SVG must not contain purple #8b5cf6');
    assert.ok(!svgContent.includes('#a855f7'), 'SVG must not contain purple #a855f7');
    assert.ok(!svgContent.includes('purple'), 'SVG must not contain purple');
    assert.ok(!svgContent.includes('neon'), 'SVG must not contain neon');

    // Verify strict engine isolation
    const editorLibRes = await fetch(`${baseUrl}/api/library?engine=editor&limit=50`);
    assert.equal(editorLibRes.status, 200);
    const editorLib = (await editorLibRes.json()) as {
      items: Array<{ id: string; handle: string }>;
    };
    assert.ok(
      !editorLib.items.some((it) => it.id === body.item.id),
      'Creator flow asset must NOT leak into Editor library'
    );

    // Verify tokenEconomy tool pruning for generate_design_asset
    const plainTools = selectToolsForTurn(RIG_TOOL_DEFINITIONS, {
      engine: 'creator',
      userText: 'Corte o silêncio do áudio e exporte em 9:16',
      hasVideo: true,
      economyMode: 'balanced',
    }).map((t) => t.name);
    assert.ok(
      !plainTools.includes('generate_design_asset'),
      'Plain turn should prune generate_design_asset'
    );

    const flowTools = selectToolsForTurn(RIG_TOOL_DEFINITIONS, {
      engine: 'creator',
      userText: 'Crie um storyboard e moodboard de design estilo Flow para a abertura',
      hasVideo: false,
      economyMode: 'balanced',
    }).map((t) => t.name);
    assert.ok(
      flowTools.includes('generate_design_asset'),
      'Flow/design turn should preserve generate_design_asset'
    );
  });
});
