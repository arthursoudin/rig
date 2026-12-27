import { Router } from 'express';
import { z } from 'zod';
import { isMaskedValue, readRawSettings } from '../services/settingsStore.js';
import type { RouteDeps } from './context.js';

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

  return router;
}
