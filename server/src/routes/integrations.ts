import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Router } from 'express';
import { z } from 'zod';
import { discoverMcpTools } from '../mcp/client.js';
import { isMaskedValue, readRawSettings } from '../services/settingsStore.js';
import { getLanAddresses } from './health.js';
import type { RouteDeps } from './context.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export function createIntegrationsRouter(deps: RouteDeps): Router {
  const router = Router();

  router.get('/telegram/status', (_req, res) => {
    if (!deps.telegram) {
      res.json({
        active: false,
        configured: false,
        enabled: false,
        botUsername: '',
        lastError: null,
        recentActivity: [],
      });
      return;
    }
    res.json(deps.telegram.getStatus());
  });

  router.post('/telegram/test', async (req, res, next) => {
    try {
      const parsed = z
        .object({ botToken: z.string().max(500).optional() })
        .parse(req.body ?? {});
      const settings = readRawSettings(deps.db);
      const token =
        parsed.botToken && parsed.botToken.trim() && !isMaskedValue(parsed.botToken)
          ? parsed.botToken.trim()
          : settings.telegram.botToken;

      if (!deps.telegram) {
        res.status(503).json({ ok: false, message: 'Integração Telegram não inicializada.' });
        return;
      }
      const result = await deps.telegram.testToken(token);
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post('/telegram/sync', async (_req, res, next) => {
    try {
      if (!deps.telegram) {
        res.status(503).json({ ok: false, message: 'Integração Telegram não inicializada.' });
        return;
      }
      await deps.telegram.syncFromSettings();
      res.json(deps.telegram.getStatus());
    } catch (err) {
      next(err);
    }
  });

  router.post('/webhook/test', async (req, res, next) => {
    try {
      const parsed = z
        .object({ webhookUrl: z.string().max(500).optional() })
        .parse(req.body ?? {});
      const settings = readRawSettings(deps.db);
      const targetUrl = (parsed.webhookUrl?.trim() || settings.connectors.webhookUrl).trim();
      if (!targetUrl) {
        res.status(400).json({ ok: false, status: 400, latencyMs: 0, message: 'Informe uma URL de webhook.' });
        return;
      }

      const started = Date.now();
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      timer.unref?.();

      try {
        const response = await fetch(targetUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            event: 'rig.test',
            source: 'rig-server',
            timestamp: new Date().toISOString(),
          }),
          signal: controller.signal,
        });
        const latencyMs = Date.now() - started;
        res.json({
          ok: response.ok,
          status: response.status,
          latencyMs,
          message: response.ok
            ? `Webhook respondeu HTTP ${response.status} (${latencyMs}ms).`
            : `Webhook retornou HTTP ${response.status} (${latencyMs}ms).`,
        });
      } catch (err) {
        const latencyMs = Date.now() - started;
        res.json({
          ok: false,
          status: 0,
          latencyMs,
          message:
            (err as Error)?.name === 'AbortError'
              ? 'Tempo limite excedido (5s).'
              : err instanceof Error
                ? err.message
                : 'Erro ao testar webhook.',
        });
      } finally {
        clearTimeout(timer);
      }
    } catch (err) {
      next(err);
    }
  });

  router.post('/mcp/discover', async (req, res, next) => {
    try {
      const parsed = z
        .object({
          serverId: z.string().max(120).optional(),
          name: z.string().max(120).optional(),
          url: z.string().url().max(500).optional(),
          headers: z.record(z.string()).optional(),
        })
        .parse(req.body ?? {});

      let targetName = parsed.name?.trim() || 'MCP Server';
      let targetUrl = parsed.url?.trim() || '';
      let targetHeaders = parsed.headers;

      if (parsed.serverId && !targetUrl) {
        const settings = readRawSettings(deps.db);
        const match = (settings.connectors.mcpServers ?? []).find(
          (s) => s.id === parsed.serverId
        );
        if (!match) {
          res.status(404).json({ ok: false, tools: [], latencyMs: 0, message: 'Servidor MCP não encontrado.' });
          return;
        }
        targetName = match.name;
        targetUrl = match.url;
        targetHeaders = match.headers;
      }

      if (!targetUrl) {
        res.status(400).json({ ok: false, tools: [], latencyMs: 0, message: 'Informe a URL do servidor MCP.' });
        return;
      }

      const result = await discoverMcpTools({
        name: targetName,
        url: targetUrl,
        headers: targetHeaders,
      });
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  router.get('/mcp/config', (_req, res) => {
    const lanIps = getLanAddresses();
    const primaryHost = lanIps[0] ?? '127.0.0.1';
    const localHttpUrl = `http://127.0.0.1:${deps.port}/api/mcp`;
    const lanHttpUrl = `http://${primaryHost}:${deps.port}/api/mcp`;
    const stdioPath = path.resolve(__dirname, '../mcp/stdio.js');

    const httpSnippet = JSON.stringify(
      {
        mcpServers: {
          rig: {
            url: localHttpUrl,
          },
        },
      },
      null,
      2
    );

    const stdioSnippet = JSON.stringify(
      {
        mcpServers: {
          rig: {
            command: 'node',
            args: [stdioPath],
          },
        },
      },
      null,
      2
    );

    res.json({
      httpUrl: localHttpUrl,
      lanHttpUrl,
      stdioPath,
      httpSnippet,
      stdioSnippet,
    });
  });

  return router;
}
