import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import type Database from 'better-sqlite3';
import { createApp } from '../src/app.js';
import { ensureStorageDirs } from '../src/config.js';
import { createDatabase } from '../src/db/index.js';
import type { EventBus } from '../src/services/events.js';

let tmpRoot: string;
let storageDir: string;
let dbPath: string;
let db: Database.Database;
let events: EventBus;
let server: http.Server;
let baseUrl: string;

before(async () => {
  tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rig-api-test-'));
  storageDir = path.join(tmpRoot, 'storage');
  dbPath = path.join(tmpRoot, 'data', 'rig.sqlite');
  ensureStorageDirs(storageDir, dbPath);
  db = createDatabase(dbPath);
  const created = createApp({
    db,
    storageDir,
    host: '127.0.0.1',
    port: 0,
  });
  events = created.events;
  server = created.app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const address = server.address();
  assert(address && typeof address === 'object');
  baseUrl = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  events?.closeAll();
  await new Promise<void>((resolve) => server.close(() => resolve()));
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

describe('RIG Fase 1 REST API', () => {
  it('returns health and system status', async () => {
    const health = await apiJson('/api/health');
    assert.equal(health.status, 200);
    assert.equal(health.data.ok, true);
    assert.equal(health.data.db, 'ok');

    const status = await apiJson('/api/system/status');
    assert.equal(status.status, 200);
    assert.equal(status.data.ok, true);
    assert.ok(status.data.engines.editor);
    assert.ok(status.data.engines.creator);
    assert.equal(status.data.counts.workflows, 4);
  });

  it('persists settings, masks secrets, and preserves existing secrets on masked/omitted PATCH', async () => {
    const initial = await apiJson('/api/settings');
    assert.equal(initial.status, 200);
    assert.equal(initial.data.theme, 'dark');
    assert.equal(initial.data.accent, 'cobalt-blue');
    assert.equal(initial.data.byoa_providers.anthropic.configured, false);

    const updated = await apiJson('/api/settings', {
      method: 'PATCH',
      body: JSON.stringify({
        theme: 'paper',
        accent: 'signal-orange',
        byoa_providers: {
          anthropic: { enabled: true, apiKey: 'sk-ant-secret-key-9876' },
        },
        telegram: {
          enabled: true,
          botToken: '123456:ABCDEF-REAL-TOKEN-5555',
          botUsername: 'RigTestBot',
        },
      }),
    });
    assert.equal(updated.status, 200);
    assert.equal(updated.data.theme, 'paper');
    assert.equal(updated.data.accent, 'signal-orange');
    assert.equal(updated.data.byoa_providers.anthropic.configured, true);
    assert.ok(updated.data.byoa_providers.anthropic.apiKey.startsWith('••••'));
    assert.ok(!updated.data.byoa_providers.anthropic.apiKey.includes('secret-key'));
    assert.equal(updated.data.telegram.configured, true);
    assert.ok(updated.data.telegram.botToken.startsWith('••••'));

    // Re-send masked sentinel and change only theme — raw secrets must NOT be clobbered.
    const secondPatch = await apiJson('/api/settings', {
      method: 'PATCH',
      body: JSON.stringify({
        theme: 'dark',
        byoa_providers: {
          anthropic: { enabled: true, apiKey: updated.data.byoa_providers.anthropic.apiKey },
        },
      }),
    });
    assert.equal(secondPatch.status, 200);
    assert.equal(secondPatch.data.theme, 'dark');

    const rawRow = db
      .prepare(`SELECT value FROM settings WHERE key = 'byoa_providers'`)
      .get() as { value: string };
    const parsedProviders = JSON.parse(rawRow.value);
    assert.equal(parsedProviders.anthropic.apiKey, 'sk-ant-secret-key-9876');

    const rawTg = db.prepare(`SELECT value FROM settings WHERE key = 'telegram'`).get() as {
      value: string;
    };
    assert.equal(JSON.parse(rawTg.value).botToken, '123456:ABCDEF-REAL-TOKEN-5555');
  });

  it('enforces engine isolation on conversations, submodes, and messages CRUD with plan approval', async () => {
    const badSubmode = await apiJson('/api/conversations', {
      method: 'POST',
      body: JSON.stringify({ engine: 'editor', title: 'Inválida', submode: 'roblox' }),
    });
    assert.equal(badSubmode.status, 400);

    const editorConv = await apiJson('/api/conversations', {
      method: 'POST',
      body: JSON.stringify({ engine: 'editor', title: 'Podcast Ep 12', submode: 'clipper' }),
    });
    assert.equal(editorConv.status, 201);

    const creatorConv = await apiJson('/api/conversations', {
      method: 'POST',
      body: JSON.stringify({ engine: 'creator', title: 'História Roblox', submode: 'roblox' }),
    });
    assert.equal(creatorConv.status, 201);

    const editorList = await apiJson('/api/conversations?engine=editor');
    assert.equal(editorList.status, 200);
    assert.equal(editorList.data.items.length, 1);
    assert.equal(editorList.data.items[0].id, editorConv.data.id);

    const creatorList = await apiJson('/api/conversations?engine=creator');
    assert.equal(creatorList.data.items.length, 1);
    assert.equal(creatorList.data.items[0].id, creatorConv.data.id);

    const msg = await apiJson(`/api/conversations/${editorConv.data.id}/messages`, {
      method: 'POST',
      body: JSON.stringify({
        role: 'agent',
        content: 'Plano de cortes pronto para aprovação.',
        tasks: [
          { id: 't1', label: 'extrair_audio_wav', status: 'completed' },
          { id: 't2', label: 'whisper_transcribe', status: 'completed' },
        ],
        plan: { clips: [{ title: 'Gancho #1', start: '00:14:22', end: '00:15:10' }] },
      }),
    });
    assert.equal(msg.status, 201);
    assert.equal(msg.data.plan_status, 'pending');
    assert.equal(msg.data.tasks.length, 2);

    const approved = await apiJson(
      `/api/conversations/${editorConv.data.id}/messages/${msg.data.id}`,
      {
        method: 'PATCH',
        body: JSON.stringify({ plan_status: 'approved' }),
      }
    );
    assert.equal(approved.status, 200);
    assert.equal(approved.data.plan_status, 'approved');

    // Create workflow from conversation
    const wfFromConv = await apiJson(`/api/workflows/from-conversation/${editorConv.data.id}`, {
      method: 'POST',
      body: JSON.stringify({
        name: 'Fluxo Ep 12',
        slash_command: '/ep-12-fluxo',
      }),
    });
    assert.equal(wfFromConv.status, 201);
    assert.equal(wfFromConv.data.slash_command, '/ep-12-fluxo');
    assert.equal(wfFromConv.data.engine, 'editor');
    assert.ok(wfFromConv.data.steps.length >= 2);
  });

  it('handles real multipart uploads, engine isolation, pagination, Range 206 streaming, and disk cleanup', async () => {
    // Reject cross-engine upload and ensure no stray temp file remains.
    const badForm = new FormData();
    badForm.append('engine', 'editor');
    badForm.append('category', 'voices'); // belongs to creator!
    badForm.append('file', new Blob(['bad-payload'], { type: 'text/plain' }), 'bad.txt');
    const badUpload = await apiJson('/api/library/upload', {
      method: 'POST',
      body: badForm,
    });
    assert.equal(badUpload.status, 400);
    const uploadsAfterBad = fs.readdirSync(path.join(storageDir, 'uploads'));
    assert.equal(uploadsAfterBad.length, 0);

    // Put file BEFORE text fields to verify field-order independence.
    const rawForm = new FormData();
    const payload = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
    rawForm.append('file', new Blob([payload], { type: 'video/mp4' }), 'podcast_raw.mp4');
    rawForm.append('engine', 'editor');
    rawForm.append('category', 'raw_videos');
    rawForm.append('name', 'Podcast Bruto 01');

    const rawUpload = await apiJson('/api/library/upload', {
      method: 'POST',
      body: rawForm,
    });
    assert.equal(rawUpload.status, 201);
    assert.ok(rawUpload.data.file_path.startsWith('uploads/'));
    assert.ok(fs.existsSync(path.join(storageDir, rawUpload.data.file_path)));

    // Upload a creator asset to storage/assets/
    const assetForm = new FormData();
    assetForm.append('engine', 'creator');
    assetForm.append('category', 'assets_gameplays');
    assetForm.append('name', 'Obby Parkour 01');
    assetForm.append('file', new Blob(['gameplay-bytes'], { type: 'video/mp4' }), 'obby_01.mp4');
    const assetUpload = await apiJson('/api/library/upload', {
      method: 'POST',
      body: assetForm,
    });
    assert.equal(assetUpload.status, 201);
    assert.ok(assetUpload.data.file_path.startsWith('assets/'));

    // Verify Range 206 streaming
    const rangeRes = await fetch(`${baseUrl}/api/library/${rawUpload.data.id}/file`, {
      headers: { Range: 'bytes=0-9' },
    });
    assert.equal(rangeRes.status, 206);
    assert.equal(rangeRes.headers.get('content-range'), `bytes 0-9/${payload.length}`);
    assert.equal(await rangeRes.text(), '0123456789');

    // Verify engine isolation & pagination (limit=5)
    for (let i = 1; i <= 6; i += 1) {
      const created = await apiJson('/api/library', {
        method: 'POST',
        body: JSON.stringify({
          engine: 'editor',
          category: 'cut_skills',
          name: `Skill Corte ${i}`,
        }),
      });
      assert.equal(created.status, 201);
    }

    const page1 = await apiJson('/api/library?engine=editor&limit=5&offset=0');
    assert.equal(page1.status, 200);
    assert.equal(page1.data.items.length, 5);
    assert.equal(page1.data.total, 7);
    assert.equal(page1.data.hasMore, true);
    assert.ok(page1.data.items.every((item: any) => item.engine === 'editor'));

    // Deleting library item removes physical file from disk
    const deleted = await apiJson(`/api/library/${rawUpload.data.id}`, { method: 'DELETE' });
    assert.equal(deleted.status, 200);
    assert.equal(fs.existsSync(path.join(storageDir, rawUpload.data.file_path)), false);
  });

  it('upserts global and conversation-scoped preferences without duplicating rows', async () => {
    const conv = await apiJson('/api/conversations', {
      method: 'POST',
      body: JSON.stringify({ engine: 'editor', title: 'Prefs Test' }),
    });
    assert.equal(conv.status, 201);

    await apiJson('/api/preferences', {
      method: 'PUT',
      body: JSON.stringify({
        engine: 'editor',
        conversation_id: null,
        preferences: { formato: '9:16', legenda: 'amarela_dinamica' },
      }),
    });
    await apiJson('/api/preferences', {
      method: 'PUT',
      body: JSON.stringify({
        engine: 'editor',
        conversation_id: null,
        preferences: { formato: '16:9' },
      }),
    });

    await apiJson('/api/preferences', {
      method: 'PUT',
      body: JSON.stringify({
        engine: 'editor',
        conversation_id: conv.data.id,
        preferences: { formato: '9:16', ritmo: 'acelerado' },
      }),
    });

    const globals = await apiJson('/api/preferences?engine=editor&scope=global');
    assert.equal(globals.data.items.length, 2);
    const globalFormat = globals.data.items.find((p: any) => p.key === 'formato');
    assert.equal(globalFormat.value, '16:9');

    const merged = await apiJson(
      `/api/preferences?engine=editor&conversationId=${conv.data.id}&scope=merged`
    );
    assert.equal(merged.data.items.length, 3);
    const mergedFormat = merged.data.items.find((p: any) => p.key === 'formato');
    assert.equal(mergedFormat.value, '9:16');
  });

  it('enforces unique slash_command on workflows (409) and tracks render queue summary', async () => {
    const dup = await apiJson('/api/workflows', {
      method: 'POST',
      body: JSON.stringify({
        engine: 'editor',
        name: 'Duplicado',
        slash_command: '/podcast-shorts',
        steps: [],
      }),
    });
    assert.equal(dup.status, 409);

    const job1 = await apiJson('/api/queue', {
      method: 'POST',
      body: JSON.stringify({ engine: 'editor', title: 'Short #1' }),
    });
    const job2 = await apiJson('/api/queue', {
      method: 'POST',
      body: JSON.stringify({ engine: 'editor', title: 'Short #2' }),
    });
    assert.equal(job1.status, 201);
    assert.equal(job2.status, 201);

    const patched = await apiJson(`/api/queue/${job1.data.id}`, {
      method: 'PATCH',
      body: JSON.stringify({
        status: 'completed',
        review_status: 'approved',
        output_path: 'exports/short_1.mp4',
      }),
    });
    assert.equal(patched.status, 200);
    assert.equal(patched.data.progress, 100);
    assert.equal(patched.data.output_url, '/storage/exports/short_1.mp4');
    assert.equal(patched.data.review_status, 'approved');

    const list = await apiJson('/api/queue?engine=editor');
    assert.equal(list.data.summary.total, 2);
    assert.equal(list.data.summary.completed, 1);
    assert.equal(list.data.summary.queued, 1);
  });

  it('streams connected event on SSE /api/events', async () => {
    const controller = new AbortController();
    const res = await fetch(`${baseUrl}/api/events`, { signal: controller.signal });
    assert.equal(res.status, 200);
    assert.ok(res.headers.get('content-type')?.includes('text/event-stream'));

    const reader = res.body?.getReader();
    assert(reader);
    const chunk = await reader.read();
    const text = new TextDecoder().decode(chunk.value);
    assert.ok(text.includes('event: connected'));
    controller.abort();
    await reader.cancel().catch(() => {});
  });
});
