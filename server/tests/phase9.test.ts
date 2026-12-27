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
import { renderCommercialOverlayPng } from '../src/media/commercialOverlay.js';
import { renderClip } from '../src/media/ffmpeg.js';
import { RenderQueueWorker } from '../src/media/queueWorker.js';
import { annotateTranscriptSegments } from '../src/media/transcriptEditor.js';
import { detectSubjectAnchorX, generateContactSheet } from '../src/media/visionEngine.js';
import type { EventBus } from '../src/services/events.js';

const execFileAsync = promisify(execFile);

let tmpRoot: string;
let storageDir: string;
let dbPath: string;
let db: Database.Database;
let events: EventBus;
let worker: RenderQueueWorker;
let server: http.Server;
let baseUrl: string;
let rightSubjectClip: string;
let speechClip: string;
let speechClipId: string;

before(async () => {
  tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rig-phase9-test-'));
  storageDir = path.join(tmpRoot, 'storage');
  dbPath = path.join(tmpRoot, 'data', 'rig.sqlite');
  ensureStorageDirs(storageDir, dbPath);

  // 16:9 2s clip with a bright skin-toned moving subject on the far right (x ~ 460..600 / 640)
  rightSubjectClip = path.join(storageDir, 'uploads', 'right-subject.mp4');
  await execFileAsync('ffmpeg', [
    '-y',
    '-hide_banner',
    '-loglevel',
    'error',
    '-f', 'lavfi', '-i', 'color=c=#111317:s=640x360:r=15:d=2',
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2',
    '-vf', "drawbox=x='460+18*sin(t*5)':y=50:w=135:h=210:color=#E0A882:t=fill",
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-ar', '44100', '-ac', '2',
    '-shortest',
    rightSubjectClip,
  ]);

  // 3s speech-like clip with a silence gap in the middle for VAD fallback transcript cutting
  speechClip = path.join(storageDir, 'uploads', 'podcast-broll-demo.mp4');
  await execFileAsync('ffmpeg', [
    '-y',
    '-hide_banner',
    '-loglevel',
    'error',
    '-f', 'lavfi', '-i', 'color=c=#222831:s=640x360:r=24:d=3.0',
    '-f', 'lavfi', '-i', 'sine=frequency=380:duration=1.1',
    '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=stereo:d=0.8',
    '-f', 'lavfi', '-i', 'sine=frequency=480:duration=1.1',
    '-filter_complex', '[1:a][2:a][3:a]concat=n=3:v=0:a=1[a]',
    '-map', '0:v', '-map', '[a]',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-ar', '44100', '-ac', '2',
    '-shortest',
    speechClip,
  ]);

  db = createDatabase(dbPath, { seedSkills: true });
  speechClipId = 'vid-speech-p9';
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO library_items (id, engine, category, name, handle, file_path, metadata_json, created_at)
     VALUES (?, 'editor', 'raw_videos', 'Podcast Demo Cafe', 'podcast_demo', 'uploads/podcast-broll-demo.mp4', ?, ?)`
  ).run(speechClipId, JSON.stringify({ mimeType: 'video/mp4', durationSec: 3.0 }), now);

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

describe('Phase 9 — Pro-Bridge (FCPXML/OTIO, Transcript Cuts, Auto-Reframe, Studio Voice, Overlays, B-Roll, Simple/Pro HUD)', () => {
  it('exports valid FCPXML 1.10 and OpenTimelineIO Timeline.1 from timelines and queue', async () => {
    const tlRes = await fetch(`${baseUrl}/api/timelines`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        engine: 'editor',
        title: 'Corte DaVinci Teste',
        data: {
          clips: [
            {
              title: 'Abertura',
              sourcePath: 'uploads/podcast-broll-demo.mp4',
              startSec: 0,
              endSec: 1.5,
              durationSec: 3.0,
            },
          ],
        },
      }),
    });
    assert.equal(tlRes.status, 201);
    const tl = (await tlRes.json()) as { id: string };

    const fcpxmlRes = await fetch(`${baseUrl}/api/timelines/${tl.id}/export?format=fcpxml`);
    assert.equal(fcpxmlRes.status, 200);
    const fcpxml = await fcpxmlRes.text();
    assert.ok(fcpxml.includes('<fcpxml version="1.10">'));
    assert.ok(fcpxml.includes('<asset-clip'));
    assert.ok(fcpxml.includes('file://'));

    const otioRes = await fetch(`${baseUrl}/api/timelines/${tl.id}/export?format=otio`);
    assert.equal(otioRes.status, 200);
    const otio = (await otioRes.json()) as {
      OTIO_SCHEMA: string;
      tracks: { children: Array<{ children: Array<{ OTIO_SCHEMA: string }> }> };
    };
    assert.equal(otio.OTIO_SCHEMA, 'Timeline.1');
    assert.equal(otio.tracks.children[0].children[0].OTIO_SCHEMA, 'Clip.2');

    // Queue export route registered before /:id
    const qRes = await fetch(`${baseUrl}/api/queue`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        engine: 'editor',
        title: 'Clipe Fila FCPXML',
        input_path: 'uploads/podcast-broll-demo.mp4',
        params: { start: '00:00:00', end: '00:00:02', format: '9:16', durationSec: 2 },
      }),
    });
    assert.equal(qRes.status, 201);

    const qExportRes = await fetch(`${baseUrl}/api/queue/export-timeline?engine=editor&format=fcpxml`);
    assert.equal(qExportRes.status, 200);
    const qXml = await qExportRes.text();
    assert.ok(qXml.includes('<fcpxml version="1.10">'));
    assert.ok(qXml.includes('Clipe Fila FCPXML'));
  });

  it('detects PT-BR fillers and bad takes, generates VAD fallback transcript, exports FCPXML cuts, and renders keepRanges', async () => {
    const annotated = annotateTranscriptSegments([
      { startSec: 0.0, endSec: 2.0, text: 'Hoje eu vou mostrar como configurar o RIG no seu PC' },
      { startSec: 2.4, endSec: 3.1, text: 'ééé tipo assim' },
      { startSec: 3.5, endSec: 6.0, text: 'Hoje eu vou mostrar como configurar o RIG no PC rápido' },
    ]);
    assert.equal(annotated[0].isBadTake, true, 'Earlier retake should be flagged as bad take');
    assert.equal(annotated[0].suggestedCut, true);
    assert.equal(annotated[1].isFiller, true, 'Filler phrase should be flagged');
    assert.equal(annotated[1].suggestedCut, true);
    assert.equal(annotated[2].isBadTake, false, 'Final clean take must be preserved');

    const genRes = await fetch(`${baseUrl}/api/transcripts/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        libraryItemId: speechClipId,
        allowFallback: true,
        force: true,
      }),
    });
    assert.equal(genRes.status, 201);
    const genBody = (await genRes.json()) as {
      transcript: { id: string; backend: string; segments: Array<{ id: string }> };
      usedFallback: boolean;
    };
    assert.ok(genBody.transcript.segments.length >= 1);

    const cutIds =
      genBody.transcript.segments.length >= 2 ? [genBody.transcript.segments[0].id] : [];

    // Direct FCPXML export of transcript cuts
    const xmlCutRes = await fetch(
      `${baseUrl}/api/transcripts/${genBody.transcript.id}/apply-cuts`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          cutSegmentIds: cutIds,
          format: '9:16',
          exportFormat: 'fcpxml',
        }),
      }
    );
    assert.equal(xmlCutRes.status, 200);
    const xmlText = await xmlCutRes.text();
    assert.ok(xmlText.includes('<fcpxml version="1.10">'));

    // Enqueue real keepRanges cut job
    const jobCutRes = await fetch(
      `${baseUrl}/api/transcripts/${genBody.transcript.id}/apply-cuts`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          cutSegmentIds: cutIds,
          engine: 'editor',
          format: '9:16',
          voiceEnhance: true,
          autoReframe: true,
        }),
      }
    );
    assert.equal(jobCutRes.status, 201);
    const jobCutBody = (await jobCutRes.json()) as {
      ok: boolean;
      job: { id: string; params: { keepRanges?: unknown[] } };
      keptCount: number;
    };
    assert.equal(jobCutBody.ok, true);
    assert.ok(jobCutBody.keptCount >= 1);
    assert.ok(Array.isArray(jobCutBody.job.params.keepRanges));
  });

  it('detects right-side subject anchor, generates 3x2 contact sheet, renders commercial PNG overlay + Studio Voice + Auto-Reframe', async () => {
    const anchor = await detectSubjectAnchorX(rightSubjectClip);
    assert.ok(
      anchor.anchorX > 0.58,
      `Expected right-side subject anchorX > 0.58, got ${anchor.anchorX} (method=${anchor.method})`
    );

    const sheetPath = path.join(storageDir, 'assets', 'test-sheet.jpg');
    const sheet = await generateContactSheet(rightSubjectClip, sheetPath, 3, 2);
    assert.ok(fs.existsSync(sheetPath));
    assert.ok(sheet.sizeBytes > 1000, `Expected contact sheet > 1KB, got ${sheet.sizeBytes}`);

    const pngPath = path.join(storageDir, 'assets', 'test-commercial-ov.png');
    const renderedPng = await renderCommercialOverlayPng({
      width: 720,
      height: 1280,
      title: 'Corte Limpo Sem Slop',
      subtitle: 'RIG STUDIO',
      accentHex: '#E85D2A',
      motionTheme: 'highlight_slash',
      outputPngPath: pngPath,
    });
    assert.ok(renderedPng && fs.existsSync(renderedPng), 'Commercial RGBA PNG should be generated');

    const outMp4 = path.join(storageDir, 'exports', 'phase9-pro-render.mp4');
    const renderRes = await renderClip({
      inputPath: rightSubjectClip,
      outputPath: outMp4,
      aspectRatio: '9:16',
      renderQuality: 'draft',
      autoReframe: true,
      reframeAnchorX: anchor.anchorX,
      voiceEnhance: true,
      normalizeAudio: true,
      commercialOverlayPath: renderedPng,
      commercialOverlayStartSec: 0.1,
      commercialOverlayEndSec: 1.8,
    });
    assert.equal(renderRes.usedStreamCopy, false);
    assert.equal(renderRes.usedMotionGraphics, true);
    assert.ok(renderRes.sizeBytes > 2000, `Expected MP4 > 2KB, got ${renderRes.sizeBytes}`);
    assert.ok(fs.existsSync(outMp4));
  });

  it('persists ui_mode, masks pexelsApiKey, searches local B-roll, prunes Phase 9 tools, and passes setup doctor', async () => {
    const getBefore = (await (await fetch(`${baseUrl}/api/settings`)).json()) as {
      ui_mode: string;
    };
    assert.equal(getBefore.ui_mode, 'simple');

    const patchRes = await fetch(`${baseUrl}/api/settings`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ui_mode: 'pro',
        connectors: { pexelsApiKey: 'px_secret_1234567890' },
      }),
    });
    assert.equal(patchRes.status, 200);
    const patched = (await patchRes.json()) as {
      ui_mode: string;
      connectors: { pexelsApiKey?: string };
    };
    assert.equal(patched.ui_mode, 'pro');
    assert.ok(
      patched.connectors.pexelsApiKey?.startsWith('••••'),
      `Expected masked Pexels key, got ${patched.connectors.pexelsApiKey}`
    );

    const brollRes = await fetch(`${baseUrl}/api/library/broll-search`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ engine: 'editor', query: 'cafe' }),
    });
    assert.equal(brollRes.status, 200);
    const brollBody = (await brollRes.json()) as {
      candidates: Array<{ source: string; handle?: string }>;
    };
    assert.ok(
      brollBody.candidates.some((c) => c.source === 'local' && c.handle === 'podcast_demo'),
      'Expected local library B-roll match'
    );

    const plainTools = selectToolsForTurn(RIG_TOOL_DEFINITIONS, {
      engine: 'editor',
      userText: 'Corte o silêncio inicial e exporte em 9:16',
      hasVideo: true,
      economyMode: 'balanced',
    }).map((t) => t.name);
    assert.ok(!plainTools.includes('inspect_video_frames'));
    assert.ok(!plainTools.includes('export_editable_timeline'));
    assert.ok(!plainTools.includes('search_broll'));

    const proTools = selectToolsForTurn(RIG_TOOL_DEFINITIONS, {
      engine: 'editor',
      userText: 'Olhe os frames para enquadrar, busque B-roll e exporte FCPXML para o DaVinci',
      hasVideo: true,
      economyMode: 'balanced',
    }).map((t) => t.name);
    assert.ok(proTools.includes('inspect_video_frames'));
    assert.ok(proTools.includes('export_editable_timeline'));
    assert.ok(proTools.includes('search_broll'));

    const setupScript = path.resolve(process.cwd(), '..', 'scripts', 'setup.mjs');
    const { stdout } = await execFileAsync('node', [setupScript, '--check'], {
      timeout: 10_000,
    });
    assert.ok(stdout.includes('RIG // Setup Doctor'));
  });
});
