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
import { renderClip } from '../src/media/ffmpeg.js';
import {
  detectDynamicReframeTrack,
  generateContactSheet,
} from '../src/media/visionEngine.js';
import type { EventBus } from '../src/services/events.js';

const execFileAsync = promisify(execFile);

let tmpRoot: string;
let storageDir: string;
let dbPath: string;
let db: Database.Database;
let events: EventBus;
let server: http.Server;
let baseUrl: string;
let mockOpenAiServer: http.Server;
let mockOpenAiUrl: string;
let lastOpenAiBody: unknown = null;
let mockGeminiServer: http.Server;
let mockGeminiUrl: string;
let lastGeminiBody: unknown = null;
let movingClipPath: string;
let movingClipId: string;

function readReqBody(req: http.IncomingMessage): Promise<string> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf-8')));
  });
}

before(async () => {
  tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rig-phase10-test-'));
  storageDir = path.join(tmpRoot, 'storage');
  dbPath = path.join(tmpRoot, 'data', 'rig.sqlite');
  ensureStorageDirs(storageDir, dbPath);

  // 3s 16:9 clip where a bright skin-toned subject moves smoothly from left (x=50) to right (x=470)
  movingClipPath = path.join(storageDir, 'uploads', 'moving-speaker.mp4');
  await execFileAsync('ffmpeg', [
    '-y',
    '-hide_banner',
    '-loglevel',
    'error',
    '-f', 'lavfi', '-i', 'color=c=#111317:s=640x360:r=15:d=3.0',
    '-f', 'lavfi', '-i', 'color=c=#E2A882:s=120x200:r=15:d=3.0',
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=3.0',
    '-filter_complex', "[0:v][1:v]overlay=x='40+430*(t/3.0)':y=60:shortest=1[v]",
    '-map', '[v]',
    '-map', '2:a',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-ar', '44100', '-ac', '2',
    '-shortest',
    movingClipPath,
  ]);

  // Mock OpenAI-compatible server capturing multimodal payloads
  mockOpenAiServer = http.createServer(async (req, res) => {
    const raw = await readReqBody(req);
    try {
      lastOpenAiBody = JSON.parse(raw);
    } catch {
      lastOpenAiBody = raw;
    }
    res.setHeader('Content-Type', 'application/json');
    res.end(
      JSON.stringify({
        choices: [{ message: { content: 'Vi a grade de frames com timecodes!' } }],
        usage: { prompt_tokens: 120, completion_tokens: 24 },
      })
    );
  });
  mockOpenAiServer.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => mockOpenAiServer.once('listening', resolve));
  const oAddr = mockOpenAiServer.address();
  assert(oAddr && typeof oAddr === 'object');
  mockOpenAiUrl = `http://127.0.0.1:${oAddr.port}/v1`;

  // Mock Gemini server capturing native video inlineData payloads
  mockGeminiServer = http.createServer(async (req, res) => {
    const raw = await readReqBody(req);
    try {
      lastGeminiBody = JSON.parse(raw);
    } catch {
      lastGeminiBody = raw;
    }
    res.setHeader('Content-Type', 'application/json');
    res.end(
      JSON.stringify({
        candidates: [
          {
            content: {
              parts: [{ text: 'Assisti o proxy de vídeo e notei o movimento esquerda→direita.' }],
            },
          },
        ],
        usageMetadata: { promptTokenCount: 180, candidatesTokenCount: 28 },
      })
    );
  });
  mockGeminiServer.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => mockGeminiServer.once('listening', resolve));
  const gAddr = mockGeminiServer.address();
  assert(gAddr && typeof gAddr === 'object');
  mockGeminiUrl = `http://127.0.0.1:${gAddr.port}`;

  db = createDatabase(dbPath, { seedSkills: true });
  movingClipId = 'vid-moving-p10';
  db.prepare(
    `INSERT INTO library_items (id, engine, category, name, handle, file_path, metadata_json, created_at)
     VALUES (?, 'editor', 'raw_videos', 'Speaker Movendo', 'speaker_mov', 'uploads/moving-speaker.mp4', ?, ?)`
  ).run(
    movingClipId,
    JSON.stringify({ mimeType: 'video/mp4', durationSec: 3.0 }),
    new Date().toISOString()
  );

  const created = createApp({
    db,
    storageDir,
    host: '127.0.0.1',
    port: 0,
  });
  events = created.events;

  server = created.app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const addr = server.address();
  assert(addr && typeof addr === 'object');
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

after(async () => {
  events?.closeAll();
  await Promise.all([
    new Promise<void>((resolve) => server?.close(() => resolve())),
    new Promise<void>((resolve) => mockOpenAiServer?.close(() => resolve())),
    new Promise<void>((resolve) => mockGeminiServer?.close(() => resolve())),
  ]);
  db?.close();
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

describe('Phase 10 — True Multimodal AI Vision & Dynamic Auto-Reframe', () => {
  it('generates timecoded 3x2 contact sheet and attaches real image_url bytes to OpenAI chat requests', async () => {
    const sheetPath = path.join(storageDir, 'assets', 'p10-sheet.jpg');
    const sheet = await generateContactSheet(movingClipPath, sheetPath, 3, 2);
    assert.equal(sheet.timestampsSec.length, 6);
    assert.equal(sheet.frameCount, 6);
    assert.ok(sheet.sizeBytes > 2000, `Expected JPEG > 2KB, got ${sheet.sizeBytes}`);

    // Configure mock OpenAI provider + balanced economy
    const patchRes = await fetch(`${baseUrl}/api/settings`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        token_economy: 'balanced',
        default_model: 'openai:gpt-4.1',
        byoa_providers: {
          openai: {
            enabled: true,
            authMode: 'api_key',
            apiKey: 'sk-test-vision',
            baseUrl: mockOpenAiUrl,
            model: 'gpt-4.1',
          },
        },
      }),
    });
    assert.equal(patchRes.status, 200);

    const convRes = await fetch(`${baseUrl}/api/conversations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ engine: 'editor', title: 'Teste Visão OpenAI' }),
    });
    assert.equal(convRes.status, 201);
    const conv = (await convRes.json()) as { id: string };

    lastOpenAiBody = null;
    const chatRes = await fetch(`${baseUrl}/api/conversations/${conv.id}/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        content: 'Analise @speaker_mov e sugira o melhor gancho visual',
        model: 'openai:gpt-4.1',
      }),
    });
    assert.equal(chatRes.status, 201);

    const serialized = JSON.stringify(lastOpenAiBody ?? {});
    assert.ok(serialized.includes('"type":"image_url"'), 'OpenAI request must contain image_url block');
    assert.ok(
      serialized.includes('data:image/jpeg;base64,'),
      'OpenAI image_url must contain real base64 JPEG contact sheet bytes'
    );
  });

  it('transcodes 360p/2fps proxy MP4 and attaches real inlineData video/mp4 bytes for Gemini', async () => {
    const patchRes = await fetch(`${baseUrl}/api/settings`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        token_economy: 'quality',
        default_model: 'gemini:gemini-2.5-pro',
        byoa_providers: {
          openai: { enabled: false },
          gemini: {
            enabled: true,
            authMode: 'api_key',
            apiKey: 'gem-test-video',
            baseUrl: mockGeminiUrl,
            model: 'gemini-2.5-pro',
          },
        },
      }),
    });
    assert.equal(patchRes.status, 200);

    const convRes = await fetch(`${baseUrl}/api/conversations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ engine: 'editor', title: 'Teste Visão Gemini' }),
    });
    assert.equal(convRes.status, 201);
    const conv = (await convRes.json()) as { id: string };

    lastGeminiBody = null;
    const chatRes = await fetch(`${baseUrl}/api/conversations/${conv.id}/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        content: 'Assista o vídeo @speaker_mov e analise o timing',
        model: 'gemini:gemini-2.5-pro',
      }),
    });
    assert.equal(chatRes.status, 201);

    const serialized = JSON.stringify(lastGeminiBody ?? {});
    assert.ok(serialized.includes('"mimeType":"video/mp4"'), 'Gemini request must contain inline video/mp4');
    const bodyObj = lastGeminiBody as {
      contents?: Array<{ parts?: Array<{ inlineData?: { mimeType?: string; data?: string } }> }>;
    };
    const vidPart = (bodyObj.contents ?? [])
      .flatMap((c) => c.parts ?? [])
      .find((p) => p.inlineData?.mimeType === 'video/mp4');
    assert.ok(vidPart?.inlineData?.data && vidPart.inlineData.data.length > 500);
  });

  it('tracks moving subject left-to-right dynamically and renders smooth 9:16 auto-reframed MP4', async () => {
    const track = await detectDynamicReframeTrack(movingClipPath, 0.75);
    assert.equal(track.isDynamic, true, `Expected dynamic track, got ${JSON.stringify(track)}`);
    assert.ok(
      track.keyframes[0].anchorX < 0.38,
      `Expected start anchorX < 0.38, got ${track.keyframes[0].anchorX}`
    );
    assert.ok(
      track.keyframes[track.keyframes.length - 1].anchorX > 0.62,
      `Expected end anchorX > 0.62, got ${track.keyframes[track.keyframes.length - 1].anchorX}`
    );

    const outMp4 = path.join(storageDir, 'exports', 'p10-dynamic-reframe.mp4');
    const res = await renderClip({
      inputPath: movingClipPath,
      outputPath: outMp4,
      aspectRatio: '9:16',
      renderQuality: 'draft',
      autoReframe: true,
    });
    assert.equal(res.usedStreamCopy, false);
    assert.ok(res.sizeBytes > 2000, `Expected MP4 > 2KB, got ${res.sizeBytes}`);
    assert.ok(fs.existsSync(outMp4));
  });
});
