import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { promisify } from 'node:util';
import type Database from 'better-sqlite3';
import { executeRigTool } from '../src/agents/tools.js';
import { createApp } from '../src/app.js';
import { ensureStorageDirs } from '../src/config.js';
import { createDatabase } from '../src/db/index.js';
import {
  extractFrames,
  generateThumbnail,
  probeMedia,
  renderClip,
} from '../src/media/ffmpeg.js';
import { writeMotionGraphicsAss } from '../src/media/motionGraphics.js';
import { callMcpTool } from '../src/mcp/client.js';
import type { EventBus } from '../src/services/events.js';

const execFileAsync = promisify(execFile);

let tmpRoot: string;
let storageDir: string;
let dbPath: string;
let db: Database.Database;
let events: EventBus;
let server: http.Server;
let baseUrl: string;

let mockExternalMcp: http.Server;
let mockExternalMcpUrl: string;

before(async () => {
  tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rig-phase5-test-'));
  storageDir = path.join(tmpRoot, 'storage');
  dbPath = path.join(tmpRoot, 'data', 'rig.sqlite');
  ensureStorageDirs(storageDir, dbPath);

  // Mock external MCP HTTP server exposing search_broll
  mockExternalMcp = http.createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk.toString('utf-8');
    const body = raw ? JSON.parse(raw) : {};
    const id = body.id ?? null;

    res.writeHead(200, { 'Content-Type': 'application/json' });
    if (body.method === 'initialize') {
      res.end(
        JSON.stringify({
          jsonrpc: '2.0',
          id,
          result: {
            protocolVersion: '2024-11-05',
            capabilities: { tools: {} },
            serverInfo: { name: 'mock-broll-mcp', version: '0.1.0' },
          },
        })
      );
      return;
    }
    if (body.method === 'tools/list') {
      res.end(
        JSON.stringify({
          jsonrpc: '2.0',
          id,
          result: {
            tools: [
              {
                name: 'search_broll',
                description: 'Busca vídeos B-roll por palavra-chave.',
                inputSchema: {
                  type: 'object',
                  properties: {
                    query: { type: 'string', description: 'Termo de busca.' },
                  },
                  required: ['query'],
                },
              },
            ],
          },
        })
      );
      return;
    }
    if (body.method === 'tools/call') {
      res.end(
        JSON.stringify({
          jsonrpc: '2.0',
          id,
          result: {
            content: [
              {
                type: 'text',
                text: JSON.stringify({
                  hits: [{ id: 'broll-1', query: body.params?.arguments?.query ?? '' }],
                }),
              },
            ],
          },
        })
      );
      return;
    }
    res.end(JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32601, message: 'Unknown method' } }));
  });
  await new Promise<void>((resolve) =>
    mockExternalMcp.listen(0, '127.0.0.1', () => resolve())
  );
  const extAddr = mockExternalMcp.address();
  assert(extAddr && typeof extAddr === 'object');
  mockExternalMcpUrl = `http://127.0.0.1:${extAddr.port}/mcp`;

  db = createDatabase(dbPath, { seedSkills: false });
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
  await new Promise<void>((resolve) => server?.close(() => resolve()));
  await new Promise<void>((resolve) => mockExternalMcp?.close(() => resolve()));
  db?.close();
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

describe('Phase 5: Motion Graphics, Jump Cuts, Memory, Skills, MCP & Timelines', () => {
  it('renders real jump cuts, motion graphics ASS, progress bar, loudnorm, thumbnail, and frames', async () => {
    // Synthesize a 3.0s video with: 1.0s tone (440Hz) + 1.0s silence + 1.0s tone (660Hz)
    const inputPath = path.join(storageDir, 'uploads', 'silence-source.mp4');
    await execFileAsync('ffmpeg', [
      '-y',
      '-hide_banner',
      '-loglevel',
      'error',
      '-f',
      'lavfi',
      '-i',
      'testsrc2=size=640x360:rate=24:duration=3',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440:duration=1',
      '-f',
      'lavfi',
      '-i',
      'anullsrc=r=44100:cl=mono:d=1',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=660:duration=1',
      '-filter_complex',
      '[1:a][2:a][3:a]concat=n=3:v=0:a=1[aout]',
      '-map',
      '0:v',
      '-map',
      '[aout]',
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-t',
      '3',
      inputPath,
    ]);

    const assPath = path.join(tmpRoot, 'test-mg.ass');
    writeMotionGraphicsAss(
      {
        width: 1080,
        height: 1920,
        durationSec: 2.0,
        accentHex: '#E85D2A',
        captionStyle: 'pop_yellow',
        overlays: [
          { type: 'hook_banner', text: 'PRESTA ATENÇÃO', subtitle: 'RIG Harness', startSec: 0, endSec: 1.5 },
          { type: 'lower_third', text: 'Host', subtitle: 'Episódio 01', startSec: 0.2, endSec: 1.8 },
          { type: 'callout_badge', text: 'DICA #1', startSec: 0.5, endSec: 1.9 },
        ],
        captions: [
          { startSec: 0.1, endSec: 1.9, text: 'Cortando silêncios em tempo real com RIG' },
        ],
      },
      assPath
    );

    const outputPath = path.join(storageDir, 'exports', 'mg-jumpcut.mp4');
    const result = await renderClip({
      inputPath,
      outputPath,
      aspectRatio: '9:16',
      motionAssPath: assPath,
      removeSilences: true,
      normalizeAudio: true,
      progressBar: true,
      accentHex: '#E85D2A',
    });

    assert.equal(result.usedMotionGraphics, true);
    assert.ok(result.removedSilenceCount >= 1, `expected removedSilenceCount >= 1, got ${result.removedSilenceCount}`);
    assert.ok(
      result.durationSec >= 1.6 && result.durationSec <= 2.4,
      `expected jump-cut duration ~2.0s, got ${result.durationSec}s`
    );
    assert.ok(result.sizeBytes > 1000);

    const probe = await probeMedia(outputPath);
    assert.equal(probe.width, 1080);
    assert.equal(probe.height, 1920);
    assert.equal(probe.codec, 'h264');
    assert.equal(probe.hasAudio, true);

    const thumbPath = path.join(storageDir, 'assets', 'test-thumb.jpg');
    const thumbOk = await generateThumbnail(outputPath, thumbPath);
    assert.equal(thumbOk, true);
    assert.ok(fs.statSync(thumbPath).size > 500);

    const framesDir = path.join(storageDir, 'assets', 'test-frames');
    const frames = await extractFrames(outputPath, framesDir, 3);
    assert.equal(frames.length, 3);
    for (const fp of frames) {
      assert.ok(fs.existsSync(fp) && fs.statSync(fp).size > 500);
    }
  });

  it('seeds 12 starter skills, preserves engine isolation, manages memories CRUD, and propagates skill preset in orchestrator', async () => {
    const seedRes = await fetch(`${baseUrl}/api/library/seed-skills`, {
      method: 'POST',
    });
    assert.equal(seedRes.status, 200);
    const seedBody = (await seedRes.json()) as { ok: boolean; inserted: number };
    assert.equal(seedBody.ok, true);
    assert.equal(seedBody.inserted, 12);

    // Idempotent re-seed
    const reseed = (await (
      await fetch(`${baseUrl}/api/library/seed-skills`, { method: 'POST' })
    ).json()) as { inserted: number };
    assert.equal(reseed.inserted, 0);

    // Verify strict engine isolation
    const editorLib = (await (
      await fetch(`${baseUrl}/api/library?engine=editor&limit=50`)
    ).json()) as { items: Array<{ handle: string; category: string }> };
    const creatorLib = (await (
      await fetch(`${baseUrl}/api/library?engine=creator&limit=50`)
    ).json()) as { items: Array<{ handle: string; category: string }> };
    assert.ok(editorLib.items.some((i) => i.handle === 'viral_shorts_916'));
    assert.ok(!editorLib.items.some((i) => i.category === 'creation_skills' || i.category === 'styles'));
    assert.ok(creatorLib.items.some((i) => i.category === 'creation_skills' || i.category === 'styles'));
    assert.ok(!creatorLib.items.some((i) => i.category === 'cut_skills'));

    // Memories CRUD
    const createdMemRes = await fetch(`${baseUrl}/api/memories`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        engine: 'global',
        category: 'brand',
        key: 'tom_de_voz',
        content: 'Direto, industrial e sem jargão exagerado.',
        pinned: true,
      }),
    });
    assert.equal(createdMemRes.status, 201);
    const mem = (await createdMemRes.json()) as { id: string; pinned: boolean; key: string };
    assert.equal(mem.pinned, true);

    const listRes = (await (
      await fetch(`${baseUrl}/api/memories?engine=editor`)
    ).json()) as { memories: Array<{ id: string; key: string }> };
    assert.ok(listRes.memories.some((m) => m.key === 'tom_de_voz'));

    const patchRes = await fetch(`${baseUrl}/api/memories/${mem.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pinned: false, content: 'Tom objetivo e claro.' }),
    });
    assert.equal(patchRes.status, 200);
    const patched = (await patchRes.json()) as { pinned: boolean; content: string };
    assert.equal(patched.pinned, false);
    assert.equal(patched.content, 'Tom objetivo e claro.');

    // Agent tools: remember_memory & recall_memory
    const convRes = await fetch(`${baseUrl}/api/conversations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ engine: 'editor', title: 'Teste Skills & Memória', submode: 'shorts' }),
    });
    const conv = (await convRes.json()) as { id: string };

    const remRes = await executeRigTool(
      'remember_memory',
      { category: 'style', key: 'legenda_padrao', content: 'Usar pop amarelo', pinned: true },
      { db, storageDir, events, engine: 'editor', conversationId: conv.id, allowRender: false }
    );
    assert.equal(remRes.ok, true);

    const recRes = await executeRigTool(
      'recall_memory',
      { query: 'amarelo' },
      { db, storageDir, events, engine: 'editor', conversationId: conv.id, allowRender: false }
    );
    assert.equal(recRes.ok, true);
    assert.equal(recRes.count, 1);

    // Orchestrator local fallback propagates @viral_shorts_916 preset
    const chatRes = await fetch(`${baseUrl}/api/conversations/${conv.id}/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: 'Aplique @viral_shorts_916 neste vídeo e monte o plano.' }),
    });
    assert.equal(chatRes.status, 201);
    const chatBody = (await chatRes.json()) as {
      agentMessage: {
        plan_status: string | null;
        plan: { items: Array<Record<string, unknown>> } | null;
      };
    };
    assert.equal(chatBody.agentMessage.plan_status, 'pending');
    assert.ok(chatBody.agentMessage.plan && chatBody.agentMessage.plan.items.length > 0);
    const firstItem = chatBody.agentMessage.plan.items[0];
    assert.equal(firstItem.removeSilences, true);
    assert.equal(firstItem.normalizeAudio, true);
    assert.equal(firstItem.progressBar, true);
    assert.equal(firstItem.dynamicCaptions, true);
    assert.ok(Array.isArray(firstItem.overlays) && (firstItem.overlays as unknown[]).length > 0);

    // Delete memory cleanup
    const delRes = await fetch(`${baseUrl}/api/memories/${mem.id}`, { method: 'DELETE' });
    assert.equal(delRes.status, 200);
  });

  it('supports native RIG MCP server and discovers/calls external MCP server', async () => {
    // 1. initialize
    const initBody = (await (
      await fetch(`${baseUrl}/api/mcp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }),
      })
    ).json()) as { result: { protocolVersion: string; serverInfo: { name: string } } };
    assert.equal(initBody.result.protocolVersion, '2024-11-05');
    assert.equal(initBody.result.serverInfo.name, 'rig-video-harness');

    // 2. tools/list
    const toolsBody = (await (
      await fetch(`${baseUrl}/api/mcp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }),
      })
    ).json()) as { result: { tools: Array<{ name: string }> } };
    const toolNames = toolsBody.result.tools.map((t) => t.name);
    assert.ok(toolNames.includes('remember_memory'));
    assert.ok(toolNames.includes('recall_memory'));
    assert.ok(toolNames.includes('extract_frames'));
    assert.ok(toolNames.includes('save_timeline'));
    assert.ok(toolNames.includes('generate_tts'));
    assert.ok(toolNames.includes('list_library'));

    // 3. tools/call remember_memory & list_library
    const callMem = (await (
      await fetch(`${baseUrl}/api/mcp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 3,
          method: 'tools/call',
          params: {
            name: 'remember_memory',
            arguments: {
              category: 'audience',
              key: 'publico_alvo',
              content: 'Criadores de vídeo e podcasters brasileiros',
            },
          },
        }),
      })
    ).json()) as { result: { isError: boolean; structuredContent: { ok: boolean } } };
    assert.equal(callMem.result.isError, false);
    assert.equal(callMem.result.structuredContent.ok, true);

    const callLib = (await (
      await fetch(`${baseUrl}/api/mcp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 4,
          method: 'tools/call',
          params: { name: 'list_library', arguments: { engine: 'editor' } },
        }),
      })
    ).json()) as { result: { isError: boolean; structuredContent: { ok: boolean; count: number } } };
    assert.equal(callLib.result.isError, false);
    assert.equal(callLib.result.structuredContent.ok, true);
    assert.ok(callLib.result.structuredContent.count >= 5);

    // 4. resources/list & resources/read
    const resList = (await (
      await fetch(`${baseUrl}/api/mcp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 5, method: 'resources/list', params: {} }),
      })
    ).json()) as { result: { resources: Array<{ uri: string }> } };
    assert.ok(resList.result.resources.some((r) => r.uri === 'rig://memories'));

    const resRead = (await (
      await fetch(`${baseUrl}/api/mcp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 6,
          method: 'resources/read',
          params: { uri: 'rig://memories' },
        }),
      })
    ).json()) as { result: { contents: Array<{ text: string }> } };
    assert.ok(resRead.result.contents[0].text.includes('publico_alvo'));

    // 5. External MCP discovery & tool call
    const disc = (await (
      await fetch(`${baseUrl}/api/integrations/mcp/discover`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Mock B-Roll', url: mockExternalMcpUrl }),
      })
    ).json()) as { ok: boolean; tools: Array<{ name: string }> };
    assert.equal(disc.ok, true);
    assert.equal(disc.tools[0].name, 'search_broll');

    const extCall = await callMcpTool({ url: mockExternalMcpUrl }, 'search_broll', {
      query: 'neon studio',
    });
    assert.equal(extCall.ok, true);

    // 6. Ready-to-copy MCP config snippet
    const cfg = (await (
      await fetch(`${baseUrl}/api/integrations/mcp/config`)
    ).json()) as { httpUrl: string; stdioPath: string; httpSnippet: string; stdioSnippet: string };
    assert.ok(cfg.httpUrl.endsWith('/api/mcp'));
    assert.ok(cfg.stdioPath.includes('stdio.js'));
    assert.ok(cfg.httpSnippet.includes('mcpServers'));
    assert.ok(cfg.stdioSnippet.includes('mcpServers'));
  });

  it('creates versioned timelines and restores an earlier version as v3', async () => {
    const convRes = await fetch(`${baseUrl}/api/conversations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ engine: 'editor', title: 'Timeline Teste', submode: 'long' }),
    });
    const conv = (await convRes.json()) as { id: string };

    const v1Res = await fetch(`${baseUrl}/api/timelines`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        conversation_id: conv.id,
        engine: 'editor',
        title: 'Corte Master',
        data: { clips: [{ id: 'c1', start: 0, end: 10 }], label: 'versao-1' },
      }),
    });
    assert.equal(v1Res.status, 201);
    const v1 = (await v1Res.json()) as { id: string; version: number; data: Record<string, unknown> };
    assert.equal(v1.version, 1);

    const v2Res = await fetch(`${baseUrl}/api/timelines`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        conversation_id: conv.id,
        engine: 'editor',
        title: 'Corte Master',
        data: { clips: [{ id: 'c1', start: 2, end: 8 }], label: 'versao-2' },
      }),
    });
    assert.equal(v2Res.status, 201);
    const v2 = (await v2Res.json()) as { version: number };
    assert.equal(v2.version, 2);

    const restoreRes = await fetch(`${baseUrl}/api/timelines/${v1.id}/restore`, {
      method: 'POST',
    });
    assert.equal(restoreRes.status, 201);
    const v3 = (await restoreRes.json()) as { version: number; data: Record<string, unknown> };
    assert.equal(v3.version, 3);
    assert.deepEqual(v3.data, v1.data);

    const listRes = (await (
      await fetch(`${baseUrl}/api/timelines?conversationId=${conv.id}`)
    ).json()) as { timelines: Array<{ version: number }> };
    assert.deepEqual(
      listRes.timelines.map((t) => t.version),
      [3, 2, 1]
    );
  });
});
