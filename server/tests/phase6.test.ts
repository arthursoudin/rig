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
import { STARTER_SKILLS } from '../src/db/schema.js';
import { clearSilenceCache, probeMedia, renderClip } from '../src/media/ffmpeg.js';
import { writeMotionGraphicsAss } from '../src/media/motionGraphics.js';
import type { EventBus } from '../src/services/events.js';

const execFileAsync = promisify(execFile);

let tmpRoot: string;
let storageDir: string;
let dbPath: string;
let db: Database.Database;
let events: EventBus;
let server: http.Server;
let baseUrl: string;

let mockAnthropic: http.Server;
let mockAnthropicUrl: string;
let mockAnthropicBodies: Array<Record<string, unknown>> = [];

before(async () => {
  tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rig-phase6-test-'));
  storageDir = path.join(tmpRoot, 'storage');
  dbPath = path.join(tmpRoot, 'data', 'rig.sqlite');
  ensureStorageDirs(storageDir, dbPath);

  mockAnthropic = http.createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk.toString('utf-8');
    const body = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
    mockAnthropicBodies.push(body);

    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        id: `msg_mock_${mockAnthropicBodies.length}`,
        type: 'message',
        role: 'assistant',
        model: body.model ?? 'claude-3-7-sonnet',
        content: [
          {
            type: 'text',
            text: 'Plano editorial pronto com respeito ao ritmo natural.',
          },
        ],
        stop_reason: 'end_turn',
        usage: {
          input_tokens: 180,
          output_tokens: 42,
          cache_read_input_tokens: 320,
        },
      })
    );
  });
  await new Promise<void>((resolve) =>
    mockAnthropic.listen(0, '127.0.0.1', () => resolve())
  );
  const addr = mockAnthropic.address();
  assert(addr && typeof addr === 'object');
  mockAnthropicUrl = `http://127.0.0.1:${addr.port}`;

  db = createDatabase(dbPath, { seedSkills: true });
  const created = createApp({
    db,
    storageDir,
    host: '127.0.0.1',
    port: 0,
  });
  events = created.events;

  server = created.app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const appAddr = server.address();
  assert(appAddr && typeof appAddr === 'object');
  baseUrl = `http://127.0.0.1:${appAddr.port}`;
});

after(async () => {
  clearSilenceCache();
  events?.closeAll();
  await new Promise<void>((resolve) => server?.close(() => resolve()));
  await new Promise<void>((resolve) => mockAnthropic?.close(() => resolve()));
  db?.close();
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

describe('Phase 6 — Anti-Slop Craft, FFmpeg Speed & Token Economy', () => {
  it('generates anti-slop ASS themes without boxed bordered dark cards', () => {
    const themes = [
      'none',
      'kinetic_type',
      'cinema_hairline',
      'highlight_slash',
      'broadcast_lower',
    ] as const;

    const results: Record<string, string> = {};
    for (const theme of themes) {
      const assPath = path.join(storageDir, 'assets', `theme-${theme}.ass`);
      writeMotionGraphicsAss(
        {
          width: 1080,
          height: 1920,
          durationSec: 5,
          accentHex: '#E85D2A',
          motionTheme: theme,
          captionStyle: 'whisper_clean',
          overlays: [
            {
              type: theme === 'highlight_slash' ? 'callout_badge' : 'hook_banner',
              text: 'Corte de Destaque',
              subtitle: 'Capítulo 01',
              startSec: 0,
              endSec: 2.5,
            },
          ],
          captions: [],
        },
        assPath
      );
      const content = fs.readFileSync(assPath, 'utf-8');
      results[theme] = content;

      // Never emit old boxed bordered dark card
      assert.ok(
        !content.includes('\\3c#2A2E35\\bord2'),
        `theme ${theme} must not contain old boxed border`
      );
      assert.ok(
        !content.includes('\\3c&H00352E2A&'),
        `theme ${theme} must not contain old ASS dark box border`
      );
    }

    // "none" emits zero overlay Dialogue lines
    const noneDialogues = results.none
      .split('\n')
      .filter((line) => line.startsWith('Dialogue:'));
    assert.equal(noneDialogues.length, 0);

    // "highlight_slash" emits diagonal chamfered parallelogram drawing
    assert.match(
      results.highlight_slash,
      /m [1-9]\d* 0 l \d+ 0 \d+ \d+ 0 \d+/,
      'highlight_slash must emit a slanted parallelogram drawing'
    );

    // "cinema_hairline" uses Liberation Serif
    assert.ok(
      results.cinema_hairline.includes('Liberation Serif'),
      'cinema_hairline must use Liberation Serif'
    );
  });

  it('supports lossless stream-copy, draft 720p, and human-paced punch-in + film_warm render', async () => {
    // Generate synthetic 1280x720 3.0s video with audio (1s tone, 1s silence, 1s tone)
    const inputPath = path.join(storageDir, 'uploads', 'craft-sample.mp4');
    await execFileAsync('ffmpeg', [
      '-y',
      '-f', 'lavfi', '-i', 'testsrc=duration=3:size=1280x720:rate=24',
      '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1',
      '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=mono:d=1',
      '-f', 'lavfi', '-i', 'sine=frequency=550:duration=1',
      '-filter_complex', '[1:a][2:a][3:a]concat=n=3:v=0:a=1[a]',
      '-map', '0:v', '-map', '[a]',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-ar', '44100', '-ac', '2',
      '-shortest',
      inputPath,
    ]);

    // 1. Lossless stream-copy fast cut (no filters, no overlays, keep original aspect)
    const copyOut = path.join(storageDir, 'exports', 'fast-copy.mp4');
    const copyRes = await renderClip({
      inputPath,
      outputPath: copyOut,
      keepOriginalAspect: true,
      removeSilences: false,
      normalizeAudio: false,
      progressBar: false,
      colorGrade: 'natural',
      punchInCuts: false,
      fadeInOut: false,
      renderQuality: 'standard',
      startSec: 0,
      endSec: 2,
    });
    assert.equal(copyRes.usedStreamCopy, true);
    assert.equal(copyRes.encoder, 'copy');
    assert.ok(copyRes.sizeBytes > 1000);

    // 2. Draft 720p vertical export (720x1280 H.264)
    const draftOut = path.join(storageDir, 'exports', 'draft-720p.mp4');
    const draftRes = await renderClip({
      inputPath,
      outputPath: draftOut,
      aspectRatio: '9:16',
      renderQuality: 'draft',
      normalizeAudio: true,
    });
    assert.equal(draftRes.usedStreamCopy, false);
    const draftProbe = await probeMedia(draftOut);
    assert.equal(draftProbe.width, 720);
    assert.equal(draftProbe.height, 1280);
    assert.equal(draftProbe.codec, 'h264');

    // 3. Human-paced jump cuts + punchInCuts + film_warm + cinema_hairline ASS
    const cinemaAss = path.join(storageDir, 'assets', 'cinema-craft.ass');
    writeMotionGraphicsAss(
      {
        width: 1080,
        height: 1920,
        durationSec: 2.5,
        accentHex: '#E85D2A',
        motionTheme: 'cinema_hairline',
        captionStyle: 'whisper_clean',
        overlays: [
          {
            type: 'hook_banner',
            text: 'Bastidores do Corte',
            subtitle: 'Cena 01',
            startSec: 0,
            endSec: 1.8,
          },
        ],
      },
      cinemaAss
    );
    const craftOut = path.join(storageDir, 'exports', 'craft-full.mp4');
    const craftRes = await renderClip({
      inputPath,
      outputPath: craftOut,
      aspectRatio: '9:16',
      motionAssPath: cinemaAss,
      removeSilences: true,
      minSilenceSec: 0.4,
      speechPadSec: 0.08,
      punchInCuts: true,
      colorGrade: 'film_warm',
      fadeInOut: true,
      normalizeAudio: true,
      renderQuality: 'standard',
    });
    assert.equal(craftRes.usedMotionGraphics, true);
    assert.ok(
      craftRes.removedSilenceCount >= 1,
      `expected removedSilenceCount >= 1, got ${craftRes.removedSilenceCount}`
    );
    assert.ok(craftRes.sizeBytes > 1000);
  });

  it('prunes tools, sends Anthropic cache_control, persists usage, and runs zero-token fast-path', async () => {
    // 1. Tool pruning
    const fakeMcp = {
      name: 'mcp_broll_search',
      description: 'Busca B-roll externo.',
      parameters: { type: 'object' as const, properties: {} },
    };
    const pruned = selectToolsForTurn([...RIG_TOOL_DEFINITIONS, fakeMcp], {
      engine: 'editor',
      userText: 'Corte as pausas deste vídeo em 9:16',
      hasVideo: true,
      economyMode: 'balanced',
    }).map((t) => t.name);

    assert.ok(!pruned.includes('enqueue_render'), 'enqueue_render must always be pruned');
    assert.ok(!pruned.includes('generate_tts'), 'generate_tts must be pruned for plain editor cut');
    assert.ok(!pruned.includes('extract_frames'), 'extract_frames must be pruned when not requested');
    assert.ok(pruned.includes('mcp_broll_search'), 'mcp_* tools must always be preserved');

    // Configure mock Anthropic provider in balanced mode
    const patchBalanced = await fetch(`${baseUrl}/api/settings`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        token_economy: 'balanced',
        byoa_providers: {
          anthropic: {
            enabled: true,
            authMode: 'api_key',
            apiKey: 'sk-ant-mock-test',
            model: 'claude-3-7-sonnet',
            baseUrl: mockAnthropicUrl,
          },
        },
      }),
    });
    assert.equal(patchBalanced.status, 200);

    const convRes = await fetch(`${baseUrl}/api/conversations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ engine: 'editor', title: 'Teste Economia', submode: 'shorts' }),
    });
    assert.equal(convRes.status, 201);
    const conv = (await convRes.json()) as { id: string };

    // 2. Anthropic prompt caching + real usage persistence
    mockAnthropicBodies = [];
    const chatRes = await fetch(`${baseUrl}/api/conversations/${conv.id}/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        content: 'Monte uma sugestão criativa de título e ritmo.',
        model: 'anthropic:claude-3-7-sonnet',
      }),
    });
    assert.equal(chatRes.status, 201);
    const chatBody = (await chatRes.json()) as {
      agentMessage: {
        usage?: {
          inputTokens: number;
          outputTokens: number;
          cachedTokens: number;
          totalTokens: number;
          llmCalls: number;
          zeroTokenFastPath?: boolean;
        } | null;
      };
    };

    assert.equal(mockAnthropicBodies.length, 1);
    const sent = mockAnthropicBodies[0];
    assert.ok(Array.isArray(sent.system), 'Anthropic system must be an array of blocks');
    const systemBlocks = sent.system as Array<{ cache_control?: { type: string } }>;
    assert.deepEqual(systemBlocks[0]?.cache_control, { type: 'ephemeral' });

    assert.ok(Array.isArray(sent.tools) && sent.tools.length > 0);
    const sentTools = sent.tools as Array<{ cache_control?: { type: string } }>;
    assert.deepEqual(sentTools[sentTools.length - 1]?.cache_control, { type: 'ephemeral' });

    assert.ok(chatBody.agentMessage.usage);
    assert.equal(chatBody.agentMessage.usage.inputTokens, 180);
    assert.equal(chatBody.agentMessage.usage.outputTokens, 42);
    assert.equal(chatBody.agentMessage.usage.cachedTokens, 320);
    assert.equal(chatBody.agentMessage.usage.totalTokens, 222);
    assert.equal(chatBody.agentMessage.usage.llmCalls, 1);

    // 3. Zero-Token Fast-Path in ultra_eco mode
    const patchEco = await fetch(`${baseUrl}/api/settings`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token_economy: 'ultra_eco' }),
    });
    assert.equal(patchEco.status, 200);

    mockAnthropicBodies = [];
    const fastRes = await fetch(`${baseUrl}/api/conversations/${conv.id}/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        content: 'Aplique @edicao_invisivel neste vídeo e monte o plano.',
        model: 'anthropic:claude-3-7-sonnet',
      }),
    });
    assert.equal(fastRes.status, 201);
    const fastBody = (await fastRes.json()) as {
      providerUsed: string;
      agentMessage: {
        usage?: { totalTokens: number; zeroTokenFastPath?: boolean } | null;
        plan?: { items: Array<Record<string, unknown>> } | null;
      };
    };

    assert.equal(mockAnthropicBodies.length, 0, 'fast-path must not call Anthropic');
    assert.equal(fastBody.agentMessage.usage?.totalTokens, 0);
    assert.equal(fastBody.agentMessage.usage?.zeroTokenFastPath, true);
    const fastItem = fastBody.agentMessage.plan?.items?.[0];
    assert.ok(fastItem);
    assert.equal(fastItem.motionTheme, 'none');
    assert.equal(fastItem.keepOriginalAspect, true);
  });

  it('audits 20 starter skills with zero clickbait clichés', () => {
    assert.equal(STARTER_SKILLS.length, 20);
    const editorHandles = STARTER_SKILLS.filter((s) => s.engine === 'editor').map(
      (s) => s.handle
    );
    const creatorHandles = STARTER_SKILLS.filter((s) => s.engine === 'creator').map(
      (s) => s.handle
    );
    assert.ok(editorHandles.includes('edicao_invisivel'));
    assert.ok(editorHandles.includes('highlight_cirurgico'));
    assert.ok(editorHandles.includes('vlog_cinema'));
    assert.ok(editorHandles.includes('showcase_produto_3d'));
    assert.ok(editorHandles.includes('demo_tela_cursor'));
    assert.ok(creatorHandles.includes('launch_motion_3d'));
    assert.ok(creatorHandles.includes('ui_story_vertical'));

    const bannedPhrases = [
      'PRESTA ATENÇÃO',
      'ASSISTA ATÉ O FIM',
      'VOCÊ NÃO VAI ACREDITAR',
      'EDIÇÃO PROFISSIONAL',
    ];
    const serialized = JSON.stringify(STARTER_SKILLS).toUpperCase();
    for (const phrase of bannedPhrases) {
      assert.ok(
        !serialized.includes(phrase),
        `STARTER_SKILLS must not contain cliché "${phrase}"`
      );
    }
  });
});
