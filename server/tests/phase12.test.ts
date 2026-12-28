import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { promisify } from 'node:util';
import type { Server } from 'node:http';
import { createApp } from '../src/app.js';
import { createDatabase } from '../src/db/index.js';
import { analyzeVideoDossier } from '../src/media/analyzer.js';
import { critiqueRenderedVideo } from '../src/media/critic.js';
import {
  buildHyperframesHtml,
  renderHyperframesComposition,
} from '../src/media/hyperframes.js';
import { RenderQueueWorker } from '../src/media/queueWorker.js';
import { EventBus } from '../src/services/events.js';

const execFileAsync = promisify(execFile);

describe('Phase 12 — Analisador, Crítico 7/8, HyperFrames & Plugins de Criação', () => {
  let tmpDir: string;
  let storageDir: string;
  let server: Server;
  let baseUrl: string;
  let db: ReturnType<typeof createDatabase>;
  let worker: RenderQueueWorker;
  let sampleVideoPath: string;

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rig-phase12-'));
    storageDir = path.join(tmpDir, 'storage');
    for (const sub of ['uploads', 'clips', 'exports', 'assets']) {
      fs.mkdirSync(path.join(storageDir, sub), { recursive: true });
    }

    sampleVideoPath = path.join(storageDir, 'uploads', 'sample.mp4');
    await execFileAsync(
      'ffmpeg',
      [
        '-y',
        '-hide_banner',
        '-loglevel',
        'error',
        '-f',
        'lavfi',
        '-i',
        'testsrc=duration=2:size=640x360:rate=24',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=440:duration=2',
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        '-shortest',
        sampleVideoPath,
      ],
      { timeout: 15_000 }
    );

    db = createDatabase(path.join(tmpDir, 'rig.sqlite'), { seedSkills: true });
    const created = createApp({
      db,
      storageDir,
      host: '127.0.0.1',
      port: 0,
    });
    worker = new RenderQueueWorker({
      db,
      storageDir,
      events: created.events,
      pollIntervalMs: 120,
      maxConcurrency: 1,
    });
    server = created.app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const addr = server.address();
    if (!addr || typeof addr === 'string') {
      throw new Error('Failed to bind test server');
    }
    baseUrl = `http://127.0.0.1:${addr.port}`;
    worker.start();
  });

  after(async () => {
    worker.stop();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('generates deterministic multi-track HyperFrames HTML with CSS 3D and seek clock', async () => {
    const html = buildHyperframesHtml({
      title: 'Demo HyperFrames',
      width: 1280,
      height: 720,
      durationSec: 4,
      accentHex: '#2563EB',
      tracks: [
        {
          id: 'bg-card',
          kind: 'shape',
          layer: 1,
          startSec: 0,
          endSec: 4,
          background: '#1E293B',
          from: { rotateY: -12, scale: 0.92, opacity: 0 },
          to: { rotateY: 4, scale: 1, opacity: 1 },
        },
        {
          id: 'headline',
          kind: 'text',
          layer: 2,
          startSec: 0.4,
          endSec: 3.8,
          text: 'RIG + HyperFrames',
        },
      ],
    });
    assert.ok(html.includes('data-start="0"'));
    assert.ok(html.includes('data-layer="2"'));
    assert.ok(html.includes('window.__RIG_SEEK__'));
    assert.ok(html.includes('rotateY('));
    assert.ok(html.includes('perspective:'));

    const outHtml = path.join(storageDir, 'assets', 'test-hf.html');
    const rendered = await renderHyperframesComposition({
      composition: {
        title: 'Demo',
        width: 720,
        height: 1280,
        durationSec: 3,
        tracks: [{ id: 't1', kind: 'text', layer: 1, startSec: 0, endSec: 3, text: 'Oi' }],
      },
      htmlOutputPath: outHtml,
    });
    assert.ok(fs.existsSync(rendered.htmlPath));
    assert.equal(rendered.trackCount, 1);
  });

  it('runs unified analyzer dossier and critic rubric (7 per criterion / 8 overall)', async () => {
    const dossier = await analyzeVideoDossier(sampleVideoPath, { includeReframe: false });
    assert.equal(dossier.hasVideo, true);
    assert.equal(dossier.hasAudio, true);
    assert.ok(dossier.durationSec >= 1.5);
    assert.ok(dossier.recommendations.length >= 1);

    const passReport = await critiqueRenderedVideo({
      outputPath: sampleVideoPath,
      originalPath: sampleVideoPath,
      targetAspect: '16:9',
    });
    assert.equal(passReport.passed, true);
    assert.ok(passReport.overallScore >= 8);
    assert.ok(passReport.criteria.every((c) => c.score >= 7));

    const failReport = await critiqueRenderedVideo({
      outputPath: sampleVideoPath,
      originalPath: sampleVideoPath,
      targetAspect: '9:16',
    });
    const resCrit = failReport.criteria.find((c) => c.id === 'resolution');
    assert.ok(resCrit && resCrit.score < 7);
    assert.equal(failReport.passed, false);
  });

  it('persists content-creation-only plugins, masks API keys, and rejects invalid categories', async () => {
    const getRes = await fetch(`${baseUrl}/api/settings`);
    assert.equal(getRes.status, 200);
    const initial = (await getRes.json()) as {
      content_plugins: Array<{ id: string; category: string; enabled: boolean; apiKey?: string }>;
    };
    const ids = initial.content_plugins.map((p) => p.id);
    for (const required of ['higgsfield', 'google-family', 'gemini-agent', 'claude-agent', 'hyperframes']) {
      assert.ok(ids.includes(required), `missing plugin ${required}`);
    }

    const updatedPlugins = initial.content_plugins.map((p) =>
      p.id === 'higgsfield' ? { ...p, enabled: true, apiKey: 'hf_secret_123456' } : p
    );
    const patchRes = await fetch(`${baseUrl}/api/settings`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content_plugins: updatedPlugins }),
    });
    assert.equal(patchRes.status, 200);
    const patched = (await patchRes.json()) as {
      content_plugins: Array<{ id: string; enabled: boolean; apiKey?: string; configured?: boolean }>;
    };
    const hf = patched.content_plugins.find((p) => p.id === 'higgsfield');
    assert.ok(hf);
    assert.equal(hf.enabled, true);
    assert.equal(hf.configured, true);
    assert.ok(hf.apiKey && hf.apiKey.startsWith('••••'));

    const invalidRes = await fetch(`${baseUrl}/api/settings`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        content_plugins: [
          {
            id: 'bad-plugin',
            name: 'ERP Fiscal',
            vendor: 'Other',
            category: 'accounting',
            description: 'Not content creation',
            enabled: true,
          },
        ],
      }),
    });
    assert.equal(invalidRes.status, 400);
  });

  it('automatically attaches criticReport after queue render completes', async () => {
    const enqueueRes = await fetch(`${baseUrl}/api/queue`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        engine: 'editor',
        title: 'Teste Crítico Auto',
        input_path: 'uploads/sample.mp4',
        params: {
          format: '16:9',
          keepOriginalAspect: true,
          renderQuality: 'draft',
        },
      }),
    });
    assert.equal(enqueueRes.status, 201);
    const created = (await enqueueRes.json()) as { id?: string; job?: { id: string } };
    const createdId = created.id ?? created.job?.id;
    assert.ok(createdId, 'POST /api/queue should return job id');

    let completedJob: { status: string; params: { criticReport?: { overallScore: number; passed: boolean } } } | null =
      null;
    const deadline = Date.now() + 25_000;
    while (Date.now() < deadline) {
      const listRes = await fetch(`${baseUrl}/api/queue?engine=editor`);
      const listBody = (await listRes.json()) as {
        items?: Array<{
          id: string;
          status: string;
          params: { criticReport?: { overallScore: number; passed: boolean } };
        }>;
        jobs?: Array<{
          id: string;
          status: string;
          params: { criticReport?: { overallScore: number; passed: boolean } };
        }>;
      };
      const rows = listBody.items ?? listBody.jobs ?? [];
      const found = rows.find((j) => j.id === createdId);
      if (found && (found.status === 'completed' || found.status === 'failed')) {
        completedJob = found;
        break;
      }
      await new Promise((r) => setTimeout(r, 200));
    }

    assert.ok(completedJob, 'job should complete');
    assert.equal(completedJob.status, 'completed');
    assert.ok(completedJob.params.criticReport, 'criticReport must be attached automatically');
    assert.ok(completedJob.params.criticReport.overallScore >= 0);
  });
});
