import { Router } from 'express';
import { z } from 'zod';
import {
  mergeSecret,
  readRawSettings,
  toPublicSettings,
} from '../services/settingsStore.js';
import {
  ACCENT_IDS,
  ENGINE_IDS,
  RENDER_QUALITY_PRESETS,
  THEME_IDS,
  TOKEN_ECONOMY_MODES,
  UI_MODES,
  type RigSettings,
} from '../types.js';
import type { RouteDeps } from './context.js';

const providerPatchSchema = z
  .object({
    enabled: z.boolean().optional(),
    authMode: z.enum(['api_key', 'account', 'server', 'cli']).optional(),
    apiKey: z.string().max(500).optional(),
    model: z.string().trim().max(160).optional(),
    baseUrl: z.string().trim().max(300).optional(),
    cliCommand: z.string().trim().max(200).optional(),
  })
  .optional();

const subagentSchema = z.object({
  id: z.string().min(1).max(80),
  name: z.string().min(1).max(160),
  description: z.string().max(300),
  enabled: z.boolean(),
  capabilities: z.array(z.string().max(200)),
});

const patchSettingsSchema = z.object({
  theme: z.enum(THEME_IDS).optional(),
  accent: z.enum(ACCENT_IDS).optional(),
  active_engine: z.enum(ENGINE_IDS).optional(),
  default_model: z.string().trim().min(1).max(160).optional(),
  token_economy: z.enum(TOKEN_ECONOMY_MODES).optional(),
  render_quality: z.enum(RENDER_QUALITY_PRESETS).optional(),
  ui_mode: z.enum(UI_MODES).optional(),
  onboarding_completed: z.boolean().optional(),
  user_profile: z
    .object({
      name: z.string().trim().max(60).optional(),
      focus: z.string().trim().max(40).optional(),
      pace: z.string().trim().max(40).optional(),
    })
    .optional(),
  quota_limits: z
    .object({
      window5hTokens: z.number().finite().min(10_000).max(50_000_000).optional(),
      weeklyTokens: z.number().finite().min(50_000).max(500_000_000).optional(),
      planLabel: z.string().trim().min(1).max(40).optional(),
    })
    .optional(),
  byoa_providers: z
    .object({
      anthropic: providerPatchSchema,
      gemini: providerPatchSchema,
      openai: providerPatchSchema,
      opencode: providerPatchSchema,
      ollama: providerPatchSchema,
    })
    .optional(),
  subagents: z.array(subagentSchema).optional(),
  content_plugins: z
    .array(
      z.object({
        id: z.string().trim().min(1).max(60),
        name: z.string().trim().min(1).max(100),
        vendor: z.string().trim().min(1).max(80),
        category: z.enum([
          'video_gen',
          'image_gen',
          'ai_agent',
          'composition',
          'stock_media',
          'media_suite',
        ]),
        description: z.string().trim().max(260),
        enabled: z.boolean(),
        apiKey: z.string().max(500).optional(),
        endpoint: z.string().trim().max(400).optional(),
      })
    )
    .max(30)
    .optional(),
  telegram: z
    .object({
      enabled: z.boolean().optional(),
      botToken: z.string().max(500).optional(),
      botUsername: z.string().trim().max(120).optional(),
      autoSendPreview: z.boolean().optional(),
      allowSlashWorkflows: z.boolean().optional(),
    })
    .optional(),
  connectors: z
    .object({
      googleDrive: z
        .object({
          enabled: z.boolean().optional(),
          folder: z.string().max(300).optional(),
        })
        .optional(),
      youtube: z
        .object({
          enabled: z.boolean().optional(),
          uploadAsDraft: z.boolean().optional(),
        })
        .optional(),
      watchFolder: z
        .object({
          enabled: z.boolean().optional(),
          path: z.string().max(300).optional(),
        })
        .optional(),
      webhookUrl: z.string().max(500).optional(),
      pexelsApiKey: z.string().max(500).optional(),
      mcpServers: z
        .array(
          z.object({
            id: z.string().min(1).max(80),
            name: z.string().trim().min(1).max(120),
            url: z.string().trim().min(1).max(500),
            enabled: z.boolean(),
            headers: z.record(z.string()).optional(),
          })
        )
        .optional(),
    })
    .optional(),
});

export function createSettingsRouter(deps: RouteDeps): Router {
  const router = Router();

  router.get('/', (_req, res) => {
    const raw = readRawSettings(deps.db);
    res.json(toPublicSettings(raw));
  });

  router.patch('/', (req, res, next) => {
    try {
      const parsed = patchSettingsSchema.parse(req.body);
      const current = readRawSettings(deps.db);
      const nextSettings: RigSettings = {
        ...current,
        theme: parsed.theme ?? current.theme,
        accent: parsed.accent ?? current.accent,
        active_engine: parsed.active_engine ?? current.active_engine,
        default_model: parsed.default_model ?? current.default_model,
        token_economy: parsed.token_economy ?? current.token_economy,
        render_quality: parsed.render_quality ?? current.render_quality,
        ui_mode: parsed.ui_mode ?? current.ui_mode,
        onboarding_completed:
          parsed.onboarding_completed ?? current.onboarding_completed ?? false,
        user_profile: {
          name: parsed.user_profile?.name ?? current.user_profile?.name ?? '',
          focus: parsed.user_profile?.focus ?? current.user_profile?.focus ?? 'shorts',
          pace: parsed.user_profile?.pace ?? current.user_profile?.pace ?? 'limpo',
        },
        quota_limits: {
          window5hTokens:
            parsed.quota_limits?.window5hTokens ?? current.quota_limits?.window5hTokens ?? 250_000,
          weeklyTokens:
            parsed.quota_limits?.weeklyTokens ?? current.quota_limits?.weeklyTokens ?? 2_500_000,
          planLabel:
            parsed.quota_limits?.planLabel ?? current.quota_limits?.planLabel ?? 'Padrão',
        },
        byoa_providers: {
          anthropic: {
            ...current.byoa_providers.anthropic,
            ...parsed.byoa_providers?.anthropic,
            apiKey: mergeSecret(
              current.byoa_providers.anthropic.apiKey,
              parsed.byoa_providers?.anthropic?.apiKey
            ),
          },
          gemini: {
            ...current.byoa_providers.gemini,
            ...parsed.byoa_providers?.gemini,
            apiKey: mergeSecret(
              current.byoa_providers.gemini.apiKey,
              parsed.byoa_providers?.gemini?.apiKey
            ),
          },
          openai: {
            ...current.byoa_providers.openai,
            ...parsed.byoa_providers?.openai,
            apiKey: mergeSecret(
              current.byoa_providers.openai.apiKey,
              parsed.byoa_providers?.openai?.apiKey
            ),
          },
          opencode: {
            ...current.byoa_providers.opencode,
            ...parsed.byoa_providers?.opencode,
            apiKey: mergeSecret(
              current.byoa_providers.opencode.apiKey,
              parsed.byoa_providers?.opencode?.apiKey
            ),
          },
          ollama: {
            ...current.byoa_providers.ollama,
            ...parsed.byoa_providers?.ollama,
            apiKey: mergeSecret(
              current.byoa_providers.ollama.apiKey,
              parsed.byoa_providers?.ollama?.apiKey
            ),
          },
        },
        subagents: parsed.subagents ?? current.subagents,
        content_plugins: parsed.content_plugins
          ? parsed.content_plugins.map((incoming) => {
              const existing = (current.content_plugins ?? []).find(
                (p) => p.id === incoming.id
              );
              return {
                ...existing,
                ...incoming,
                apiKey: mergeSecret(existing?.apiKey ?? '', incoming.apiKey),
              };
            })
          : current.content_plugins,
        telegram: {
          ...current.telegram,
          ...parsed.telegram,
          botToken: mergeSecret(current.telegram.botToken, parsed.telegram?.botToken),
        },
        connectors: {
          googleDrive: {
            ...current.connectors.googleDrive,
            ...parsed.connectors?.googleDrive,
          },
          youtube: {
            ...current.connectors.youtube,
            ...parsed.connectors?.youtube,
          },
          watchFolder: {
            ...current.connectors.watchFolder,
            ...parsed.connectors?.watchFolder,
          },
          webhookUrl:
            parsed.connectors?.webhookUrl !== undefined
              ? parsed.connectors.webhookUrl
              : current.connectors.webhookUrl,
          pexelsApiKey: mergeSecret(
            current.connectors.pexelsApiKey ?? '',
            parsed.connectors?.pexelsApiKey
          ),
          mcpServers:
            parsed.connectors?.mcpServers !== undefined
              ? parsed.connectors.mcpServers
              : current.connectors.mcpServers,
        },
      };

      const now = new Date().toISOString();
      const upsert = deps.db.prepare(
        `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
      );

      const tx = deps.db.transaction(() => {
        for (const [key, value] of Object.entries(nextSettings)) {
          upsert.run(key, JSON.stringify(value), now);
        }
      });
      tx();

      if (parsed.telegram !== undefined) {
        void deps.telegram?.syncFromSettings();
      }
      if (parsed.connectors?.watchFolder !== undefined) {
        deps.watchFolder?.syncFromSettings();
      }

      const publicSettings = toPublicSettings(nextSettings);
      deps.events.emit('settings:updated', publicSettings);
      res.json(publicSettings);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
