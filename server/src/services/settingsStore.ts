import type Database from 'better-sqlite3';
import { DEFAULT_SETTINGS } from '../db/schema.js';
import type { ByoaProviderSetting, RigSettings, TelegramSetting } from '../types.js';

export const MASK_PREFIX = '••••';

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function isMaskedValue(val: string | undefined): boolean {
  if (!val) return false;
  return val.startsWith(MASK_PREFIX) || val.startsWith('***');
}

export function maskSecret(raw: string): string {
  if (!raw) return '';
  if (raw.length <= 8) return `${MASK_PREFIX}${raw.slice(-2)}`;
  return `${MASK_PREFIX}${raw.slice(-4)}`;
}

export function mergeSecret(existing: string, incoming: string | undefined): string {
  if (incoming === undefined || isMaskedValue(incoming)) {
    return existing;
  }
  return incoming;
}

export function readRawSettings(db: Database.Database): RigSettings {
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
    token_economy: safeJsonParse(map.get('token_economy'), DEFAULT_SETTINGS.token_economy),
    render_quality: safeJsonParse(map.get('render_quality'), DEFAULT_SETTINGS.render_quality),
    ui_mode: safeJsonParse(map.get('ui_mode'), DEFAULT_SETTINGS.ui_mode),
    onboarding_completed: safeJsonParse(
      map.get('onboarding_completed'),
      DEFAULT_SETTINGS.onboarding_completed ?? false
    ),
    user_profile: {
      ...DEFAULT_SETTINGS.user_profile!,
      ...safeJsonParse<Partial<NonNullable<RigSettings['user_profile']>>>(
        map.get('user_profile'),
        {}
      ),
    },
    quota_limits: {
      ...DEFAULT_SETTINGS.quota_limits!,
      ...safeJsonParse<Partial<NonNullable<RigSettings['quota_limits']>>>(
        map.get('quota_limits'),
        {}
      ),
    },
    byoa_providers: {
      anthropic: { ...DEFAULT_SETTINGS.byoa_providers.anthropic, ...storedProviders.anthropic },
      gemini: { ...DEFAULT_SETTINGS.byoa_providers.gemini, ...storedProviders.gemini },
      openai: { ...DEFAULT_SETTINGS.byoa_providers.openai, ...storedProviders.openai },
      opencode: { ...DEFAULT_SETTINGS.byoa_providers.opencode, ...storedProviders.opencode },
      ollama: { ...DEFAULT_SETTINGS.byoa_providers.ollama, ...storedProviders.ollama },
    },
    subagents: (() => {
      const stored = safeJsonParse<RigSettings['subagents']>(
        map.get('subagents'),
        DEFAULT_SETTINGS.subagents
      );
      if (!Array.isArray(stored)) return [...DEFAULT_SETTINGS.subagents];
      const existingIds = new Set(stored.map((s) => s.id));
      const missing = DEFAULT_SETTINGS.subagents.filter((def) => !existingIds.has(def.id));
      return missing.length > 0 ? [...stored, ...missing] : stored;
    })(),
    content_plugins: (() => {
      const defaults = DEFAULT_SETTINGS.content_plugins ?? [];
      const stored = safeJsonParse<RigSettings['content_plugins']>(
        map.get('content_plugins'),
        defaults
      );
      if (!Array.isArray(stored)) return defaults.map((p) => ({ ...p }));
      const existingIds = new Set(stored.map((p) => p.id));
      const missing = defaults.filter((def) => !existingIds.has(def.id));
      return missing.length > 0 ? [...stored, ...missing] : stored;
    })(),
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
      pexelsApiKey:
        typeof storedConnectors.pexelsApiKey === 'string'
          ? storedConnectors.pexelsApiKey
          : DEFAULT_SETTINGS.connectors.pexelsApiKey ?? '',
      mcpServers: Array.isArray(storedConnectors.mcpServers)
        ? storedConnectors.mcpServers
        : DEFAULT_SETTINGS.connectors.mcpServers,
    },
  };
}

function isProviderConfigured(p: ByoaProviderSetting, isOllama = false): boolean {
  if (p.authMode === 'account' || p.authMode === 'cli') {
    return Boolean(p.cliCommand?.trim());
  }
  if (isOllama || p.authMode === 'server') {
    return Boolean(p.baseUrl?.trim());
  }
  return Boolean(p.apiKey?.trim());
}

function maskProvider(p: ByoaProviderSetting, isOllama = false): ByoaProviderSetting {
  return {
    ...p,
    apiKey: p.apiKey ? maskSecret(p.apiKey) : '',
    configured: isProviderConfigured(p, isOllama),
  };
}

export function toPublicSettings(raw: RigSettings): RigSettings {
  return {
    ...raw,
    byoa_providers: {
      anthropic: maskProvider(raw.byoa_providers.anthropic),
      gemini: maskProvider(raw.byoa_providers.gemini),
      openai: maskProvider(raw.byoa_providers.openai),
      opencode: maskProvider(raw.byoa_providers.opencode),
      ollama: maskProvider(raw.byoa_providers.ollama, true),
    },
    content_plugins: (raw.content_plugins ?? []).map((p) => ({
      ...p,
      apiKey: p.apiKey ? maskSecret(p.apiKey) : '',
      configured: Boolean(
        p.apiKey?.trim() ||
          p.endpoint?.trim() ||
          p.id === 'hyperframes' ||
          (p.id === 'gemini-agent' && isProviderConfigured(raw.byoa_providers.gemini)) ||
          (p.id === 'claude-agent' && isProviderConfigured(raw.byoa_providers.anthropic)) ||
          (p.id === 'openai-media' && isProviderConfigured(raw.byoa_providers.openai)) ||
          (p.id === 'pexels-broll' && Boolean(raw.connectors.pexelsApiKey?.trim()))
      ),
    })),
    telegram: {
      ...raw.telegram,
      botToken: raw.telegram.botToken ? maskSecret(raw.telegram.botToken) : '',
      configured: Boolean(raw.telegram.botToken),
    },
    connectors: {
      ...raw.connectors,
      pexelsApiKey: raw.connectors.pexelsApiKey ? maskSecret(raw.connectors.pexelsApiKey) : '',
    },
  };
}
