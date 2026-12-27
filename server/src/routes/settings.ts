import type Database from 'better-sqlite3';
import { Router } from 'express';
import { z } from 'zod';
import { DEFAULT_SETTINGS } from '../db/schema.js';
import {
  ACCENT_IDS,
  ENGINE_IDS,
  THEME_IDS,
  type ByoaProviderSetting,
  type RigSettings,
  type TelegramSetting,
} from '../types.js';
import { safeJsonParse, type RouteDeps } from './context.js';

const MASK_PREFIX = '••••';

const providerPatchSchema = z
  .object({
    enabled: z.boolean().optional(),
    apiKey: z.string().max(500).optional(),
    model: z.string().trim().max(160).optional(),
    baseUrl: z.string().trim().max(300).optional(),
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
  byoa_providers: z
    .object({
      anthropic: providerPatchSchema,
      gemini: providerPatchSchema,
      openai: providerPatchSchema,
      ollama: providerPatchSchema,
    })
    .optional(),
  subagents: z.array(subagentSchema).optional(),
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
    })
    .optional(),
});

function isMaskedValue(val: string | undefined): boolean {
  if (!val) return false;
  return val.startsWith(MASK_PREFIX) || val.startsWith('***');
}

function maskSecret(raw: string): string {
  if (!raw) return '';
  if (raw.length <= 8) return `${MASK_PREFIX}${raw.slice(-2)}`;
  return `${MASK_PREFIX}${raw.slice(-4)}`;
}

function readRawSettings(db: Database.Database): RigSettings {
  const rows = db.prepare(`SELECT key, value FROM settings`).all() as Array<{
    key: string;
    value: string;
  }>;

  const map = new Map<string, string>();
  for (const row of rows) {
    map.set(row.key, row.value);
  }

  const storedProviders = safeJsonParse<Partial<RigSettings['byoa_providers']>>(
    map.get('byoa_providers'),
    {}
  );
  const storedTelegram = safeJsonParse<Partial<TelegramSetting>>(map.get('telegram'), {});
  const storedConnectors = safeJsonParse<Partial<RigSettings['connectors']>>(
    map.get('connectors'),
    {}
  );

  return {
    theme: safeJsonParse(map.get('theme'), DEFAULT_SETTINGS.theme),
    accent: safeJsonParse(map.get('accent'), DEFAULT_SETTINGS.accent),
    active_engine: safeJsonParse(map.get('active_engine'), DEFAULT_SETTINGS.active_engine),
    default_model: safeJsonParse(map.get('default_model'), DEFAULT_SETTINGS.default_model),
    byoa_providers: {
      anthropic: { ...DEFAULT_SETTINGS.byoa_providers.anthropic, ...storedProviders.anthropic },
      gemini: { ...DEFAULT_SETTINGS.byoa_providers.gemini, ...storedProviders.gemini },
      openai: { ...DEFAULT_SETTINGS.byoa_providers.openai, ...storedProviders.openai },
      ollama: { ...DEFAULT_SETTINGS.byoa_providers.ollama, ...storedProviders.ollama },
    },
    subagents: safeJsonParse(map.get('subagents'), DEFAULT_SETTINGS.subagents),
    telegram: { ...DEFAULT_SETTINGS.telegram, ...storedTelegram },
    connectors: {
      googleDrive: {
        ...DEFAULT_SETTINGS.connectors.googleDrive,
        ...storedConnectors.googleDrive,
      },
      youtube: {
        ...DEFAULT_SETTINGS.connectors.youtube,
        ...storedConnectors.youtube,
      },
      watchFolder: {
        ...DEFAULT_SETTINGS.connectors.watchFolder,
        ...storedConnectors.watchFolder,
      },
      webhookUrl:
        typeof storedConnectors.webhookUrl === 'string'
          ? storedConnectors.webhookUrl
          : DEFAULT_SETTINGS.connectors.webhookUrl,
    },
  };
}

function maskProvider(p: ByoaProviderSetting): ByoaProviderSetting {
  return {
    ...p,
    apiKey: p.apiKey ? maskSecret(p.apiKey) : '',
    configured: Boolean(p.apiKey),
  };
}

function toPublicSettings(raw: RigSettings): RigSettings {
  return {
    ...raw,
    byoa_providers: {
      anthropic: maskProvider(raw.byoa_providers.anthropic),
      gemini: maskProvider(raw.byoa_providers.gemini),
      openai: maskProvider(raw.byoa_providers.openai),
      ollama: maskProvider(raw.byoa_providers.ollama),
    },
    telegram: {
      ...raw.telegram,
      botToken: raw.telegram.botToken ? maskSecret(raw.telegram.botToken) : '',
      configured: Boolean(raw.telegram.botToken),
    },
  };
}

function mergeSecret(existing: string, incoming: string | undefined): string {
  if (incoming === undefined || isMaskedValue(incoming)) {
    return existing;
  }
  return incoming;
}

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

      const publicSettings = toPublicSettings(nextSettings);
      deps.events.emit('settings:updated', publicSettings);
      res.json(publicSettings);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
