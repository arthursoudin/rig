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
import { buildMotionGraphicsAss } from '../src/media/motionGraphics.js';
import { analyzeVideoStyle } from '../src/media/styleAnalyzer.js';
import type { EventBus } from '../src/services/events.js';

const execFileAsync = promisify(execFile);

let tmpRoot: string;
let storageDir: string;
let dbPath: string;
let db: Database.Database;
let events: EventBus;
let server: http.Server;
let baseUrl: string;
let sampleVideoPath: string;
let sampleVideoId: string;

before(async () => {
  tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rig-phase7-test-'));
  storageDir = path.join(tmpRoot, 'storage');
  dbPath = path.join(tmpRoot, 'data', 'rig.sqlite');
  ensureStorageDirs(storageDir, dbPath);

  // Synthesize a 4s 1280x720 multi-scene clip (2 distinct color scenes -> triggers shot cut detection)
  sampleVideoPath = path.join(storageDir, 'uploads', 'multi-scene-ref.mp4');
  await execFileAsync('ffmpeg', [
    '-y',
    '-hide_banner',
    '-loglevel',
    'error',
    '-f', 'lavfi', '-i', 'color=c=#C05030:s=1280x720:r=24:d=2',
    '-f', 'lavfi', '-i', 'color=c=#203050:s=1280x720:r=24:d=2',
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1.2',
    '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=stereo:d=1.0',
    '-f', 'lavfi', '-i', 'sine=frequency=520:duration=1.8',
    '-filter_complex',
    '[0:v][1:v]concat=n=2:v=1:a=0[v];[2:a][3:a][4:a]concat=n=3:v=0:a=1[a]',
    '-map', '[v]', '-map', '[a]',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-ar', '44100', '-ac', '2',
    '-shortest',
    sampleVideoPath,
  ]);

  db = createDatabase(dbPath, { seedSkills: true });

  // Simulate legacy DB storing only original 3 sub-agents to verify merge
  db.prepare(`UPDATE settings SET value = ? WHERE key = 'subagents'`).run(
    JSON.stringify([
      {
        id: 'cut-rhythm',
        name: 'Agente de Corte & Ritmo',
        description: 'FFmpeg + Silêncio',
        enabled: false,
        capabilities: ['Corte'],
      },
      {
        id: 'captions-retention',
        name: 'Agente de Legendas & Retenção',
        description: 'Whisper + Estilo',
        enabled: true,
        capabilities: ['Legendas'],
      },
      {
        id: 'script-2d',
        name: 'Agente de Roteiro & 2D',
        description: 'Storyboard + Canvas',
        enabled: true,
        capabilities: ['Roteiro'],
      },
    ])
  );

  // Register sampleVideo in editor library
  sampleVideoId = 'vid-ref-phase7';
  db.prepare(
    `INSERT INTO library_items (id, engine, category, name, handle, file_path, metadata_json, created_at)
     VALUES (?, 'editor', 'raw_videos', 'Referência Multi-Cena', 'ref_multicena', 'uploads/multi-scene-ref.mp4', '{}', ?)`
  ).run(sampleVideoId, new Date().toISOString());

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
  db?.close();
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

describe('Phase 7 — Video-Learning Sub-Agents, On-Demand Skill Forge & Fast Preferences Mode', () => {
  it('merges 6 default sub-agents while preserving existing toggle and prunes learn/forge tools cleanly', async () => {
    const res = await fetch(`${baseUrl}/api/settings`);
    assert.equal(res.status, 200);
    const settings = (await res.json()) as {
      subagents: Array<{ id: string; enabled: boolean }>;
    };
    const ids = settings.subagents.map((s) => s.id);
    assert.equal(settings.subagents.length, 6);
    assert.ok(ids.includes('cut-learner'));
    assert.ok(ids.includes('effects-learner'));
    assert.ok(ids.includes('skill-forge'));

    const cutRhythm = settings.subagents.find((s) => s.id === 'cut-rhythm');
    assert.equal(cutRhythm?.enabled, false, 'existing user toggle must be preserved');

    // Plain turn prunes learn_video_style and forge_skill
    const plainTools = selectToolsForTurn(RIG_TOOL_DEFINITIONS, {
      engine: 'editor',
      userText: 'Corte o trecho inicial em 9:16',
      hasVideo: true,
      economyMode: 'balanced',
    }).map((t) => t.name);
    assert.ok(!plainTools.includes('learn_video_style'));
    assert.ok(!plainTools.includes('forge_skill'));

    // Relevant learning/forging turn preserves them
    const learnTools = selectToolsForTurn(RIG_TOOL_DEFINITIONS, {
      engine: 'editor',
      userText: 'Aprenda o estilo deste vídeo de referência e crie uma skill com meu jeito',
      hasVideo: true,
      economyMode: 'balanced',
    }).map((t) => t.name);
    assert.ok(learnTools.includes('learn_video_style'));
    assert.ok(learnTools.includes('forge_skill'));
  });

  it('analyzes video DNA via FFmpeg sub-agents, saves lightweight habit without polluting library, and forges on demand', async () => {
    const directBlueprint = await analyzeVideoStyle(sampleVideoPath, {
      styleName: 'Meu Vlog Direto',
      engine: 'editor',
      sourceHandle: 'ref_multicena',
    });
    assert.ok(directBlueprint.metrics.durationSec >= 3.5);
    assert.ok(directBlueprint.metrics.shotCutCount >= 1, `expected shotCutCount >= 1, got ${directBlueprint.metrics.shotCutCount}`);
    assert.ok(directBlueprint.metrics.meanVolumeDb !== null);
    assert.ok(directBlueprint.subagentFindings.cuts.includes('corte'));
    assert.ok(directBlueprint.subagentFindings.effects.includes('Luma'));

    const libBefore = (await (
      await fetch(`${baseUrl}/api/library?engine=editor&category=cut_skills&limit=50`)
    ).json()) as { total: number };

    // Learn via API with save_as_skill=false (default lazy behavior)
    const learnRes = await fetch(`${baseUrl}/api/library/learn-video`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        engine: 'editor',
        file_id: sampleVideoId,
        style_name: 'Ritmo Casa',
        save_as_skill: false,
      }),
    });
    assert.equal(learnRes.status, 200);
    const learnBody = (await learnRes.json()) as {
      ok: boolean;
      blueprint: { styleKey: string; name: string };
      memory: { key: string; content: string };
      skill: null | { handle: string };
    };
    assert.equal(learnBody.ok, true);
    assert.equal(learnBody.skill, null, 'must NOT create skill before it is called');
    assert.ok(learnBody.memory.content.includes('[preset:'));

    const libAfterLearn = (await (
      await fetch(`${baseUrl}/api/library?engine=editor&category=cut_skills&limit=50`)
    ).json()) as { total: number };
    assert.equal(libAfterLearn.total, libBefore.total, 'cut_skills must remain unchanged after learning');

    // Forge explicitly via REST
    const forgeRes = await fetch(`${baseUrl}/api/library/forge-skill`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        engine: 'editor',
        name: 'Ritmo Casa',
        source_memory_key: learnBody.blueprint.styleKey,
      }),
    });
    assert.equal(forgeRes.status, 201);
    const forgeBody = (await forgeRes.json()) as {
      ok: boolean;
      item: { handle: string; category: string; metadata: { forgedOnDemand: boolean } };
    };
    assert.equal(forgeBody.ok, true);
    assert.equal(forgeBody.item.category, 'cut_skills');
    assert.equal(forgeBody.item.metadata.forgedOnDemand, true);

    // Lazy auto-forge when calling a SECOND learned memory habit via @handle in chat
    const learn2Res = await fetch(`${baseUrl}/api/library/learn-video`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        engine: 'editor',
        file_id: sampleVideoId,
        style_name: 'Corte Auto',
        save_as_skill: false,
      }),
    });
    const learn2 = (await learn2Res.json()) as { blueprint: { styleKey: string } };
    const lazyHandle = learn2.blueprint.styleKey;

    const convRes = await fetch(`${baseUrl}/api/conversations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ engine: 'editor', title: 'Teste Lazy Forge', submode: 'shorts' }),
    });
    const conv = (await convRes.json()) as { id: string };

    const chatRes = await fetch(`${baseUrl}/api/conversations/${conv.id}/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: `Use @${lazyHandle} neste vídeo e monte o plano.` }),
    });
    assert.equal(chatRes.status, 201);
    const chatBody = (await chatRes.json()) as {
      agentMessage: {
        tasks: Array<{ label: string; detail?: string }> | null;
        plan: { items: Array<Record<string, unknown>> } | null;
      };
    };
    assert.ok(
      chatBody.agentMessage.tasks?.some((t) => t.label === 'skill_forge'),
      'expected skill_forge task during lazy auto-forge'
    );
    assert.ok(chatBody.agentMessage.plan && chatBody.agentMessage.plan.items.length > 0);

    // Verify materialized skill now exists in library
    const libFinal = (await (
      await fetch(`${baseUrl}/api/library?engine=editor&category=cut_skills&limit=50`)
    ).json()) as { items: Array<{ handle: string }> };
    assert.ok(libFinal.items.some((i) => i.handle === lazyHandle));
  });

  it('runs fast 4-line Modo Preferências, parses compact reply, propagates captionSize, and scales ASS font', async () => {
    // 1. ASS font size scaling sm vs lg
    const assSm = buildMotionGraphicsAss({
      width: 1080,
      height: 1920,
      durationSec: 4,
      captionStyle: 'kinetic_highlight',
      captionSize: 'sm',
    });
    const assLg = buildMotionGraphicsAss({
      width: 1080,
      height: 1920,
      durationSec: 4,
      captionStyle: 'kinetic_highlight',
      captionSize: 'lg',
    });
    const smMatch = /Style:\s*CaptionKinetic,[^,]+,(\d+),/.exec(assSm);
    const lgMatch = /Style:\s*CaptionKinetic,[^,]+,(\d+),/.exec(assLg);
    assert.ok(smMatch && lgMatch);
    assert.ok(
      Number(lgMatch[1]) > Number(smMatch[1]),
      `expected lg (${lgMatch[1]}) > sm (${smMatch[1]})`
    );

    // 2. /preferencias checklist + compact reply parsing + plan propagation
    const convRes = await fetch(`${baseUrl}/api/conversations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ engine: 'editor', title: 'Teste Preferências', submode: 'shorts' }),
    });
    const conv = (await convRes.json()) as { id: string };

    const askRes = await fetch(`${baseUrl}/api/conversations/${conv.id}/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: '/preferencias' }),
    });
    assert.equal(askRes.status, 201);
    const askBody = (await askRes.json()) as {
      agentMessage: {
        content: string;
        usage?: { totalTokens: number; zeroTokenFastPath?: boolean };
      };
    };
    assert.ok(askBody.agentMessage.content.includes('1. Corte'));
    assert.ok(askBody.agentMessage.content.includes('2. Legenda + tam'));
    assert.equal(askBody.agentMessage.usage?.totalTokens, 0);
    assert.equal(askBody.agentMessage.usage?.zeroTokenFastPath, true);

    const replyRes = await fetch(`${baseUrl}/api/conversations/${conv.id}/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: '1C, 2C G, 3C, 4 9:16' }),
    });
    assert.equal(replyRes.status, 201);

    const prefsRes = (await (
      await fetch(`${baseUrl}/api/preferences?engine=editor&conversationId=${conv.id}`)
    ).json()) as { items: Array<{ key: string; value: string }> };
    const prefMap = new Map(prefsRes.items.map((p) => [p.key, p.value]));
    assert.equal(prefMap.get('tamanho_legenda'), 'lg');
    assert.equal(prefMap.get('formato'), '9:16');

    const planRes = await fetch(`${baseUrl}/api/conversations/${conv.id}/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: 'Monte o plano do vídeo @ref_multicena' }),
    });
    assert.equal(planRes.status, 201);
    const planBody = (await planRes.json()) as {
      agentMessage: {
        plan: { items: Array<Record<string, unknown>> } | null;
      };
    };
    const item = planBody.agentMessage.plan?.items?.[0];
    assert.ok(item);
    assert.equal(item.captionSize, 'lg');
    assert.equal(item.motionTheme, 'highlight_slash');
    assert.equal(item.punchInCuts, true);
  });
});
