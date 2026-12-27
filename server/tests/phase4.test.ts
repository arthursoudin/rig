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
import type { TelegramIntegration } from '../src/integrations/telegram.js';
import type { EventBus } from '../src/services/events.js';

let tmpRoot: string;
let storageDir: string;
let dbPath: string;
let db: Database.Database;
let events: EventBus;
let telegram: TelegramIntegration;
let server: http.Server;
let baseUrl: string;

let mockOpenCodeServer: http.Server;
let mockOpenCodeUrl: string;
let openCodeTurn = 0;

let mockWebhookServer: http.Server;
let mockWebhookUrl: string;
const receivedWebhooks: Array<Record<string, unknown>> = [];

let mockTgServer: http.Server;
let mockTgUrl: string;
const tgSentMessages: Array<Record<string, unknown>> = [];
const tgCallbackAnswers: Array<Record<string, unknown>> = [];
let pendingTgUpdates: Array<Record<string, unknown>> = [];

before(async () => {
  tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'rig-phase4-test-'));
  storageDir = path.join(tmpRoot, 'storage');
  dbPath = path.join(tmpRoot, 'data', 'rig.sqlite');
  ensureStorageDirs(storageDir, dbPath);

  // 1. Mock OpenCode local HTTP server (port 4096 protocol)
  mockOpenCodeServer = http.createServer(async (req, res) => {
    if (req.url === '/global/health' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
      return;
    }
    if (req.url === '/session' && req.method === 'POST') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ id: 'oc-session-1' }));
      return;
    }
    if (req.url === '/session/oc-session-1/message' && req.method === 'POST') {
      openCodeTurn += 1;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      if (openCodeTurn === 1) {
        res.end(
          JSON.stringify({
            parts: [
              {
                type: 'text',
                text: '```rig-tool\n{"name":"save_preferences","arguments":{"preferences":{"origem":"opencode"}}}\n```',
              },
            ],
          })
        );
      } else {
        res.end(
          JSON.stringify({
            parts: [
              {
                type: 'text',
                text: 'Resposta concluída via servidor OpenCode local.',
              },
            ],
          })
        );
      }
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise<void>((resolve) =>
    mockOpenCodeServer.listen(0, '127.0.0.1', () => resolve())
  );
  const ocAddr = mockOpenCodeServer.address();
  assert(ocAddr && typeof ocAddr === 'object');
  mockOpenCodeUrl = `http://127.0.0.1:${ocAddr.port}`;

  // 2. Mock Webhook receiver
  mockWebhookServer = http.createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk.toString('utf-8');
    receivedWebhooks.push(JSON.parse(body));
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ received: true }));
  });
  await new Promise<void>((resolve) =>
    mockWebhookServer.listen(0, '127.0.0.1', () => resolve())
  );
  const whAddr = mockWebhookServer.address();
  assert(whAddr && typeof whAddr === 'object');
  mockWebhookUrl = `http://127.0.0.1:${whAddr.port}/hook`;

  // 3. Mock Telegram Bot API server
  mockTgServer = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
    if (reqUrl.pathname.endsWith('/getMe')) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          ok: true,
          result: { username: 'RigMockBot', first_name: 'RIG Mock' },
        })
      );
      return;
    }
    if (reqUrl.pathname.endsWith('/getUpdates')) {
      const batch = pendingTgUpdates.splice(0, pendingTgUpdates.length);
      if (batch.length === 0) {
        await new Promise((r) => setTimeout(r, 80));
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, result: batch }));
      return;
    }
    if (reqUrl.pathname.endsWith('/sendMessage')) {
      let body = '';
      for await (const chunk of req) body += chunk.toString('utf-8');
      tgSentMessages.push(JSON.parse(body));
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, result: { message_id: tgSentMessages.length } }));
      return;
    }
    if (reqUrl.pathname.endsWith('/answerCallbackQuery')) {
      let body = '';
      for await (const chunk of req) body += chunk.toString('utf-8');
      tgCallbackAnswers.push(JSON.parse(body));
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, result: true }));
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise<void>((resolve) =>
    mockTgServer.listen(0, '127.0.0.1', () => resolve())
  );
  const tgAddr = mockTgServer.address();
  assert(tgAddr && typeof tgAddr === 'object');
  mockTgUrl = `http://127.0.0.1:${tgAddr.port}`;

  db = createDatabase(dbPath);
  const created = createApp({
    db,
    storageDir,
    host: '127.0.0.1',
    port: 0,
    telegramApiBaseUrl: mockTgUrl,
  });
  events = created.events;
  telegram = created.telegram;

  server = created.app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const addr = server.address();
  assert(addr && typeof addr === 'object');
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

after(async () => {
  await telegram?.stop();
  events?.closeAll();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await new Promise<void>((resolve) => mockOpenCodeServer.close(() => resolve()));
  await new Promise<void>((resolve) => mockWebhookServer.close(() => resolve()));
  await new Promise<void>((resolve) => mockTgServer.close(() => resolve()));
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

describe('RIG Fase 4 — Fluxos, Telegram, QR Mobile, Contas BYOA & OpenCode', () => {
  it('generates real QR SVG/PNG for local pairing and rejects arbitrary external URLs', async () => {
    const qr = await apiJson('/api/system/qr');
    assert.equal(qr.status, 200);
    assert.equal(qr.data.ok, true);
    assert.ok(qr.data.svg.includes('<svg'));
    assert.ok(qr.data.dataUrl.startsWith('data:image/png;base64,'));

    const rejected = await apiJson('/api/system/qr?url=https://evil.example.com');
    assert.equal(rejected.status, 400);
  });

  it('supports BYOA account CLI probe, OpenCode server mode, and rig-tool fence execution', async () => {
    // CLI probe using existing `node` binary succeeds; bogus CLI fails gracefully
    const cliOk = await apiJson('/api/agents/test-provider', {
      method: 'POST',
      body: JSON.stringify({
        provider: 'anthropic',
        authMode: 'account',
        cliCommand: 'node',
      }),
    });
    assert.equal(cliOk.status, 200);
    assert.equal(cliOk.data.ok, true);

    const cliFail = await apiJson('/api/agents/test-provider', {
      method: 'POST',
      body: JSON.stringify({
        provider: 'openai',
        authMode: 'account',
        cliCommand: 'nonexistent-rig-cli-xyz',
      }),
    });
    assert.equal(cliFail.status, 200);
    assert.equal(cliFail.data.ok, false);

    // Save account mode + OpenCode server mode
    const patched = await apiJson('/api/settings', {
      method: 'PATCH',
      body: JSON.stringify({
        default_model: 'opencode:default',
        byoa_providers: {
          anthropic: { authMode: 'account', cliCommand: 'claude' },
          gemini: { authMode: 'account', cliCommand: 'gemini' },
          openai: { authMode: 'account', cliCommand: 'codex' },
          opencode: {
            enabled: true,
            authMode: 'server',
            baseUrl: mockOpenCodeUrl,
            model: '',
          },
        },
      }),
    });
    assert.equal(patched.status, 200);
    assert.equal(patched.data.byoa_providers.anthropic.authMode, 'account');
    assert.equal(patched.data.byoa_providers.opencode.authMode, 'server');
    assert.equal(patched.data.byoa_providers.opencode.configured, true);

    const ocTest = await apiJson('/api/agents/test-provider', {
      method: 'POST',
      body: JSON.stringify({ provider: 'opencode' }),
    });
    assert.equal(ocTest.status, 200);
    assert.equal(ocTest.data.ok, true);

    // Send chat message through OpenCode server and verify rig-tool fence ran save_preferences
    const conv = await apiJson('/api/conversations', {
      method: 'POST',
      body: JSON.stringify({ engine: 'editor', title: 'Teste OpenCode' }),
    });
    const chatRes = await apiJson(`/api/conversations/${conv.data.id}/chat`, {
      method: 'POST',
      body: JSON.stringify({ content: 'Salve origem=opencode', model: 'opencode:default' }),
    });
    assert.equal(chatRes.status, 201);
    assert.ok(chatRes.data.providerUsed.startsWith('opencode:'));
    assert.ok(chatRes.data.agentMessage.content.includes('OpenCode'));

    const prefs = await apiJson(
      `/api/preferences?engine=editor&conversationId=${conv.data.id}&scope=conversation`
    );
    assert.ok(prefs.data.items.some((p: any) => p.key === 'origem' && p.value === 'opencode'));
  });

  it('runs a saved workflow via POST /api/workflows/:id/run and updates run_count', async () => {
    // Disable OpenCode so run executes deterministically with local workflow plan
    await apiJson('/api/settings', {
      method: 'PATCH',
      body: JSON.stringify({ byoa_providers: { opencode: { enabled: false } } }),
    });

    const wfs = await apiJson('/api/workflows?engine=editor');
    const podShort = wfs.data.items.find((w: any) => w.slash_command === '/podcast-shorts');
    assert.ok(podShort);

    const runRes = await apiJson(`/api/workflows/${podShort.id}/run`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
    assert.equal(runRes.status, 201);
    assert.equal(runRes.data.agentMessage.plan_status, 'pending');
    assert.equal(runRes.data.workflow.run_count, podShort.run_count + 1);
  });

  it('tests and runs Telegram bot (/status, /podcast-shorts, inline approval) and webhook dispatch', async () => {
    // Test webhook
    const whTest = await apiJson('/api/integrations/webhook/test', {
      method: 'POST',
      body: JSON.stringify({ webhookUrl: mockWebhookUrl }),
    });
    assert.equal(whTest.status, 200);
    assert.equal(whTest.data.ok, true);
    assert.equal(receivedWebhooks.length, 1);
    assert.equal(receivedWebhooks[0].event, 'rig.test');

    // Test Telegram token
    const tgTest = await apiJson('/api/integrations/telegram/test', {
      method: 'POST',
      body: JSON.stringify({ botToken: '123:MOCK' }),
    });
    assert.equal(tgTest.status, 200);
    assert.equal(tgTest.data.ok, true);
    assert.equal(tgTest.data.username, 'RigMockBot');

    // Queue /status and /podcast-shorts updates before enabling bot
    pendingTgUpdates.push(
      {
        update_id: 1,
        message: { message_id: 1, chat: { id: 999, type: 'private' }, text: '/status' },
      },
      {
        update_id: 2,
        message: {
          message_id: 2,
          chat: { id: 999, type: 'private' },
          text: '/podcast-shorts',
        },
      }
    );

    await apiJson('/api/settings', {
      method: 'PATCH',
      body: JSON.stringify({
        connectors: { webhookUrl: mockWebhookUrl },
        telegram: {
          enabled: true,
          botToken: '123:MOCK',
          botUsername: 'RigMockBot',
          allowSlashWorkflows: true,
          autoSendPreview: true,
        },
      }),
    });

    // Wait for bot to process both messages
    for (let i = 0; i < 40; i += 1) {
      if (tgSentMessages.length >= 2) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    assert.ok(tgSentMessages.length >= 2, `Expected >=2 TG replies, got ${tgSentMessages.length}`);
    assert.ok(String(tgSentMessages[0].text).includes('RIG Status'));

    const planReply = tgSentMessages.find((m) => m.reply_markup);
    assert.ok(planReply, 'Expected inline approval keyboard on workflow reply');
    const kb = (planReply.reply_markup as any).inline_keyboard[0];
    const approveCallbackData = kb[0].callback_data as string;
    assert.ok(approveCallbackData.startsWith('approve:'));

    // Send callback_query approving the plan from Telegram
    pendingTgUpdates.push({
      update_id: 3,
      callback_query: {
        id: 'cb-approve-1',
        data: approveCallbackData,
        message: { chat: { id: 999 }, message_id: 2 },
      },
    });

    for (let i = 0; i < 40; i += 1) {
      if (tgCallbackAnswers.length >= 1) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    assert.equal(tgCallbackAnswers.length, 1);

    const statusRes = await apiJson('/api/integrations/telegram/status');
    assert.equal(statusRes.data.active, true);
    assert.ok(statusRes.data.recentActivity.length >= 3);

    // Emit completed job -> webhook dispatcher sends render.completed JSON
    events.emit('queue:updated', {
      action: 'updated',
      job: {
        id: 'job-wh-1',
        title: 'Short Telegram',
        engine: 'editor',
        status: 'completed',
        output_url: '/storage/exports/short.mp4',
        error_message: null,
      },
    });
    for (let i = 0; i < 20; i += 1) {
      if (receivedWebhooks.length >= 2) break;
      await new Promise((r) => setTimeout(r, 50));
    }
    assert.ok(receivedWebhooks.some((w) => w.event === 'render.completed'));
  });
});
