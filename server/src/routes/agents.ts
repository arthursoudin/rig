import { Router } from 'express';
import { z } from 'zod';
import { testByoaProvider } from '../agents/byoa.js';
import { RIG_TOOL_DEFINITIONS } from '../agents/tools.js';
import { isMaskedValue, readRawSettings } from '../services/settingsStore.js';
import type { RouteDeps } from './context.js';

const testProviderSchema = z.object({
  provider: z.enum(['anthropic', 'gemini', 'openai', 'ollama']),
  apiKey: z.string().max(500).optional(),
  baseUrl: z.string().trim().max(300).optional(),
  model: z.string().trim().max(160).optional(),
});

export function createAgentsRouter(deps: RouteDeps): Router {
  const router = Router();

  router.get('/tools', (_req, res) => {
    res.json({ items: RIG_TOOL_DEFINITIONS });
  });

  router.post('/test-provider', async (req, res, next) => {
    try {
      const parsed = testProviderSchema.parse(req.body);
      const settings = readRawSettings(deps.db);
      const saved = settings.byoa_providers[parsed.provider];

      const effectiveKey =
        parsed.apiKey !== undefined && parsed.apiKey.trim() && !isMaskedValue(parsed.apiKey)
          ? parsed.apiKey.trim()
          : saved.apiKey;
      const effectiveBaseUrl = parsed.baseUrl?.trim() || saved.baseUrl;
      const effectiveModel = parsed.model?.trim() || saved.model;

      const result = await testByoaProvider({
        provider: parsed.provider,
        apiKey: effectiveKey,
        baseUrl: effectiveBaseUrl,
        model: effectiveModel,
      });

      res.status(result.ok ? 200 : 200).json(result);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
