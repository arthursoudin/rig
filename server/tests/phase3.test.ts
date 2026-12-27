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
import { detectSilences, probeMedia } from '../src/media/ffmpeg.js';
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

let mockOllamaServer: http.Server;
let mockOllamaUrl: string;
let mockCallCount = 0;
let unapprovedEnqueueToolResult: Record<string, unknown> | null = null;
let sampleVideoPath: string;
let uploadedVideoId: string;
let uploadedVideoHandle: string;

before(async () => {
  tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rig-phase3-test-'));
  storageDir = path.join(tmpRoot, 'storage');
  dbPath = path.join(tmpRoot, 'data', 'rig.sqlite');
  ensureStorageDirs(storageDir, dbPath);

  // Generate a real 3-second test video (1s tone, 1s silence, 1s tone)
  sampleVideoPath = path.join(tmpRoot, 'sample_input.mp4');
  await execFileAsync('ffmpeg', [
    '-y',
    '-hide_banner',
    '-f',
    'lavfi',
    '-i',
    'testsrc=size=640x360:rate=24:duration=3',
    '-f',
    'lavfi',
    '-i',
    "aevalsrc='if(between(t,1.0,2.0),0,0.4*sin(2*PI*440*t))':s=44100:d=3",
    '-c:v',
    'libx264',
    '-preset',
    'ultrafast',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    sampleVideoPath,
  ]);

  // Spin up local Ollama-compatible HTTP mock server exercising real tool-calling loop
  mockOllamaServer = http.createServer(async (req, res) => {
    if (req.url === '/api/tags' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ models: [{ name: 'rig-test-model' }] }));
      return;
    }

    if (req.url === '/api/chat' && req.method === 'POST') {
      let body = '';
      for await (const chunk of req) {
        body += chunk.toString('utf-8');
      }
      const parsed = JSON.parse(body) as {
        messages: Array<{ role: string; content: string }>;
      };
      mockCallCount += 1;

      // Capture the tool response for enqueue_render to prove the Plan Gate blocked it
      if (mockCallCount === 2) {
        const lastToolMsg = parsed.messages
          .filter((m) => m.role === 'tool')
          .map((m) => {
            try {
              return JSON.parse(m.content) as Record<string, unknown>;
            } catch {
              return {};
            }
          })
          .find((obj) => obj.blocked === true);
        if (lastToolMsg) {
          unapprovedEnqueueToolResult = lastToolMsg;
        }
      }

      res.writeHead(200, { 'Content-Type': 'application/json' });

      if (mockCallCount === 1) {
        // Attempt save_preferences, list_library, detect_silence_and_hooks, propose_edit_plan, AND an unauthorized enqueue_render!
        res.end(
          JSON.stringify({
            message: {
              content: '',
              tool_calls: [
                {
                  id: 'c1',
                  function: {
                    name: 'save_preferences',
                    arguments: { preferences: { formato: '9:16', legenda: 'dinamica' } },
                  },
                },
                {
                  id: 'c2',
                  function: {
                    name: 'list_library',
                    arguments: { engine: 'editor' },
                  },
                },
                {
                  id: 'c3',
                  function: {
                    name: 'detect_silence_and_hooks',
                    arguments: { file_id: uploadedVideoHandle, mode: 'shorts' },
                  },
                },
                {
                  id: 'c4',
                  function: {
                    name: 'enqueue_render',
                    arguments: { job_params: { title: 'Render sem aprovação' } },
                  },
                },
                {
                  id: 'c5',
                  function: {
                    name: 'propose_edit_plan',
                    arguments: {
                      summary: 'Plano de teste 9:16',
                      clips_or_scenes: [
                        {
                          title: 'Short Teste 9:16',
                          start: '00:00:00',
                          end: '00:00:02',
                          format: '9:16',
                          library_item_id: uploadedVideoId,
                          notes: 'Corte gerado no teste da Fase 3',
                        },
                      ],
                    },
                  },
                },
              ],
            },
          })
        );
        return;
      }

      res.end(
        JSON.stringify({
          message: {
            content:
              'Analisei o vídeo com FFmpeg, salvei suas preferências e enviei o plano para sua aprovação.',
            tool_calls: [],
          },
        })
      );
      return;
    }

    res.writeHead(404);
    res.end();
  });

  await new Promise<void>((resolve) =>
    mockOllamaServer.listen(0, '127.0.0.1', () => resolve())
  );
  const mockAddr = mockOllamaServer.address();
  assert(mockAddr && typeof mockAddr === 'object');
  mockOllamaUrl = `http://127.0.0.1:${mockAddr.port}`;

  db = createDatabase(dbPath);
  events = new EventBus();
  worker = new RenderQueueWorker({
    db,
    storageDir,
    events,
    pollIntervalMs: 250,
  });
  const created = createApp({
    db,
    storageDir,
    host: '127.0.0.1',
    port: 0,
    events,
    queueWorker: worker,
  });
  worker.start();

  server = created.app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const addr = server.address();
  assert(addr && typeof addr === 'object');
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

after(async () => {
  worker?.stop();
  events?.closeAll();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await new Promise<void>((resolve) => mockOllamaServer.close(() => resolve()));
  db?.close();
  if (tmpRoot && fs.existsSync(tmpRoot)) {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

async function apiJson<T = any>(
  urlPath: string,
  init?: RequestInit
): Promise<{ status: number; data: T }> {
  const res = await fetch(`${baseUrl}${urlPath}`, {
    ...init,
    headers: {
      ...(init?.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
      ...init?.headers,
    },
  });
  const data = (await res.json()) as T;
  return { status: res.status, data };
}

describe('RIG Fase 3 — Motor de Vídeo + BYOA + Sub-agentes', () => {
  it('probes media and detects real silence interval via FFmpeg', async () => {
    const probe = await probeMedia(sampleVideoPath);
    assert.equal(probe.hasVideo, true);
    assert.equal(probe.hasAudio, true);
    assert.ok(probe.durationSec >= 2.8 && probe.durationSec <= 3.3);
    assert.equal(probe.width, 640);
    assert.equal(probe.height, 360);

    const detected = await detectSilences(sampleVideoPath, {
      noiseDb: -32,
      minDurationSec: 0.4,
    });
    assert.ok(
      detected.silences.length >= 1,
      `Expected >=1 silence segment, got ${JSON.stringify(detected.silences)}`
    );
    assert.ok(detected.speechSegments.length >= 1);
  });

  it('runs BYOA tool-calling orchestrator, enforces Plan Gate, renders real 9:16 MP4, and streams Range 206', async () => {
    // 1. Upload real video into Modo Editor library
    const fileBytes = fs.readFileSync(sampleVideoPath);
    const form = new FormData();
    form.append('engine', 'editor');
    form.append('category', 'raw_videos');
    form.append('name', 'Sample Podcast 3s');
    form.append('file', new Blob([fileBytes], { type: 'video/mp4' }), 'sample.mp4');
    const uploaded = await apiJson('/api/library/upload', { method: 'POST', body: form });
    assert.equal(uploaded.status, 201);
    uploadedVideoId = uploaded.data.id;
    uploadedVideoHandle = uploaded.data.handle;

    // 2. Configure & test local Ollama BYOA provider
    const patched = await apiJson('/api/settings', {
      method: 'PATCH',
      body: JSON.stringify({
        default_model: 'ollama:rig-test-model',
        byoa_providers: {
          ollama: {
            enabled: true,
            baseUrl: mockOllamaUrl,
            model: 'rig-test-model',
          },
        },
      }),
    });
    assert.equal(patched.status, 200);

    const testRes = await apiJson('/api/agents/test-provider', {
      method: 'POST',
      body: JSON.stringify({ provider: 'ollama' }),
    });
    assert.equal(testRes.status, 200);
    assert.equal(testRes.data.ok, true);
    assert.ok(testRes.data.models.includes('rig-test-model'));

    // 3. Create conversation & run orchestrator chat
    const conv = await apiJson('/api/conversations', {
      method: 'POST',
      body: JSON.stringify({ engine: 'editor', title: 'Teste Fase 3', submode: 'shorts' }),
    });
    assert.equal(conv.status, 201);

    const chatRes = await apiJson(`/api/conversations/${conv.data.id}/chat`, {
      method: 'POST',
      body: JSON.stringify({
        content: `Gere um short 9:16 do @${uploadedVideoHandle}`,
        model: 'ollama:rig-test-model',
      }),
    });
    assert.equal(chatRes.status, 201);
    assert.equal(chatRes.data.providerUsed, 'ollama:rig-test-model');
    assert.equal(chatRes.data.agentMessage.plan_status, 'pending');
    assert.ok(chatRes.data.agentMessage.tasks.length >= 4);

    // Verify Plan Gate blocked unauthorized enqueue_render tool call!
    assert.ok(unapprovedEnqueueToolResult);
    assert.equal(unapprovedEnqueueToolResult.blocked, true);

    // Verify preferences were persisted by save_preferences tool
    const prefs = await apiJson(
      `/api/preferences?engine=editor&conversationId=${conv.data.id}&scope=conversation`
    );
    assert.equal(prefs.data.items.length, 2);

    // Verify NO job entered render_queue before approval
    const queueBefore = await apiJson(`/api/queue?conversationId=${conv.data.id}`);
    assert.equal(queueBefore.data.summary.total, 0);

    // 4. Approve plan -> RenderQueueWorker renders real 1080x1920 H.264 MP4
    const approved = await apiJson(
      `/api/conversations/${conv.data.id}/messages/${chatRes.data.agentMessage.id}/approve-plan`,
      { method: 'POST' }
    );
    assert.equal(approved.status, 200);
    assert.equal(approved.data.message.plan_status, 'approved');
    assert.equal(approved.data.jobs.length, 1);

    const jobId = approved.data.jobs[0].id as string;

    // Poll until RenderQueueWorker completes (max 25s)
    let finalJob: any = null;
    for (let i = 0; i < 100; i += 1) {
      await new Promise((r) => setTimeout(r, 250));
      const check = await apiJson(`/api/queue/${jobId}`);
      if (check.data.status === 'completed' || check.data.status === 'failed') {
        finalJob = check.data;
        break;
      }
    }

    assert.ok(finalJob, 'Render job did not finish within timeout');
    assert.equal(finalJob.status, 'completed', `Job failed: ${finalJob.error_message}`);
    assert.equal(finalJob.progress, 100);
    assert.ok(finalJob.output_url?.startsWith('/storage/exports/'));

    // Verify exported MP4 with ffprobe
    const exportedPath = path.join(storageDir, finalJob.output_path);
    assert.ok(fs.existsSync(exportedPath));
    const exportProbe = await probeMedia(exportedPath);
    assert.equal(exportProbe.hasVideo, true);
    assert.equal(exportProbe.codec, 'h264');
    assert.equal(exportProbe.width, 1080);
    assert.equal(exportProbe.height, 1920);
    assert.ok(exportProbe.durationSec >= 1.5);

    // Verify HTTP Range 206 playback on exported MP4
    const rangeRes = await fetch(`${baseUrl}${finalJob.output_url}`, {
      headers: { Range: 'bytes=0-63' },
    });
    assert.equal(rangeRes.status, 206);
    assert.equal((await rangeRes.arrayBuffer()).byteLength, 64);

    // Verify generated clip was auto-registered in Modo Editor library
    const genClips = await apiJson('/api/library?engine=editor&category=generated_clips');
    assert.equal(genClips.data.total, 1);
    assert.equal(genClips.data.items[0].file_path, finalJob.output_path);
  });
});
