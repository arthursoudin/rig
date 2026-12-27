import type { RigSettings } from '../types.js';

export const SCHEMA_VERSION = 2;

export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS schema_migrations (
  version INTEGER PRIMARY KEY,
  applied_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS conversations (
  id TEXT PRIMARY KEY,
  engine TEXT NOT NULL CHECK(engine IN ('editor', 'creator')),
  title TEXT NOT NULL,
  submode TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK(role IN ('user', 'agent', 'system')),
  content TEXT NOT NULL,
  tasks_json TEXT,
  plan_json TEXT,
  plan_status TEXT CHECK(plan_status IS NULL OR plan_status IN ('pending', 'approved', 'rejected', 'revised')),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS preferences (
  id TEXT PRIMARY KEY,
  conversation_id TEXT REFERENCES conversations(id) ON DELETE CASCADE,
  engine TEXT NOT NULL CHECK(engine IN ('editor', 'creator')),
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_preferences_global_unique
  ON preferences(engine, key)
  WHERE conversation_id IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_preferences_conv_unique
  ON preferences(engine, conversation_id, key)
  WHERE conversation_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS library_items (
  id TEXT PRIMARY KEY,
  engine TEXT NOT NULL CHECK(engine IN ('editor', 'creator')),
  category TEXT NOT NULL,
  name TEXT NOT NULL,
  handle TEXT NOT NULL,
  file_path TEXT,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  UNIQUE(engine, handle)
);

CREATE TABLE IF NOT EXISTS transcripts (
  id TEXT PRIMARY KEY,
  library_item_id TEXT REFERENCES library_items(id) ON DELETE CASCADE,
  language TEXT,
  backend TEXT NOT NULL,
  full_text TEXT NOT NULL,
  segments_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS workflows (
  id TEXT PRIMARY KEY,
  engine TEXT NOT NULL CHECK(engine IN ('editor', 'creator')),
  name TEXT NOT NULL,
  slash_command TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL DEFAULT '',
  steps_json TEXT NOT NULL DEFAULT '[]',
  run_count INTEGER NOT NULL DEFAULT 0,
  avg_duration_sec INTEGER,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS render_queue (
  id TEXT PRIMARY KEY,
  conversation_id TEXT REFERENCES conversations(id) ON DELETE SET NULL,
  engine TEXT NOT NULL DEFAULT 'editor' CHECK(engine IN ('editor', 'creator')),
  title TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued' CHECK(status IN ('queued', 'processing', 'completed', 'failed', 'cancelled')),
  review_status TEXT NOT NULL DEFAULT 'pending' CHECK(review_status IN ('pending', 'approved', 'needs_revision')),
  progress INTEGER NOT NULL DEFAULT 0 CHECK(progress >= 0 AND progress <= 100),
  input_path TEXT,
  output_path TEXT,
  params_json TEXT NOT NULL DEFAULT '{}',
  error_message TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_conversations_engine_updated
  ON conversations(engine, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_messages_conversation_created
  ON messages(conversation_id, created_at ASC);

CREATE INDEX IF NOT EXISTS idx_library_engine_category_created
  ON library_items(engine, category, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_transcripts_library_created
  ON transcripts(library_item_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_render_queue_conversation_created
  ON render_queue(conversation_id, created_at DESC);
`;

export const DEFAULT_SETTINGS: RigSettings = {
  theme: 'dark',
  accent: 'signal-orange',
  active_engine: 'editor',
  default_model: 'anthropic:claude-3-7-sonnet',
  byoa_providers: {
    anthropic: {
      enabled: false,
      authMode: 'api_key',
      apiKey: '',
      model: 'claude-3-7-sonnet',
      cliCommand: 'claude',
    },
    gemini: {
      enabled: false,
      authMode: 'api_key',
      apiKey: '',
      model: 'gemini-2.5-flash',
      cliCommand: 'gemini',
    },
    openai: {
      enabled: false,
      authMode: 'api_key',
      apiKey: '',
      model: 'gpt-4o-mini',
      cliCommand: 'codex',
    },
    opencode: {
      enabled: false,
      authMode: 'cli',
      apiKey: '',
      model: '',
      baseUrl: 'http://127.0.0.1:4096',
      cliCommand: 'opencode',
    },
    ollama: {
      enabled: false,
      authMode: 'server',
      apiKey: '',
      model: 'llama3.2',
      baseUrl: 'http://localhost:11434',
    },
  },
  subagents: [
    {
      id: 'cut-rhythm',
      name: 'Agente de Corte & Ritmo',
      description: 'FFmpeg + Silêncio',
      enabled: true,
      capabilities: [
        'Detecção de silêncio e pausas',
        'Face tracking automático 9:16',
        'Ajuste de ritmo e ganchos',
      ],
    },
    {
      id: 'captions-retention',
      name: 'Agente de Legendas & Retenção',
      description: 'Whisper + Estilo',
      enabled: true,
      capabilities: [
        'Transcrição de áudio via Whisper',
        'Legendas dinâmicas com ênfase',
        'Destaque visual de palavras-chave',
      ],
    },
    {
      id: 'script-2d',
      name: 'Agente de Roteiro & 2D',
      description: 'Storyboard + Canvas',
      enabled: true,
      capabilities: [
        'Roteirização de narrativas IA',
        'Composição de cenas e storyboards',
        'Animação 2D e assets visuais',
      ],
    },
  ],
  telegram: {
    enabled: false,
    botToken: '',
    botUsername: '',
    autoSendPreview: true,
    allowSlashWorkflows: true,
  },
  connectors: {
    googleDrive: { enabled: false, folder: '/Brutos' },
    youtube: { enabled: false, uploadAsDraft: true },
    watchFolder: { enabled: true, path: '/storage/uploads' },
    webhookUrl: '',
  },
};

export interface StarterWorkflowSeed {
  id: string;
  engine: 'editor' | 'creator';
  name: string;
  slash_command: string;
  description: string;
  steps: Array<{ label: string; tool?: string }>;
  avg_duration_sec: number;
}

export const STARTER_WORKFLOWS: StarterWorkflowSeed[] = [
  {
    id: 'wf-podcast-shorts',
    engine: 'editor',
    name: 'Podcast -> Shorts 9:16',
    slash_command: '/podcast-shorts',
    description:
      'Corta ganchos de podcast e gera shorts em formato 9:16 com legenda dinâmica enviados ao Telegram.',
    steps: [
      { label: 'Vídeo Bruto', tool: 'list_library' },
      { label: 'Whisper + Ganchos', tool: 'transcribe_video' },
      { label: '3x Shorts 9:16', tool: 'enqueue_render' },
      { label: 'Enviar Telegram' },
    ],
    avg_duration_sec: 105,
  },
  {
    id: 'wf-roblox-story',
    engine: 'creator',
    name: 'Roblox Story TTS',
    slash_command: '/roblox-story',
    description:
      'Gera história com IA e narração de voz TTS sincronizada sobre gameplay de Roblox parkour.',
    steps: [
      { label: 'Roteiro', tool: 'propose_edit_plan' },
      { label: 'Voz TTS' },
      { label: 'Gameplay @obby_01', tool: 'list_library' },
      { label: 'Legenda Dinâmica', tool: 'enqueue_render' },
    ],
    avg_duration_sec: 130,
  },
  {
    id: 'wf-corte-limpo',
    engine: 'editor',
    name: 'Corte Limpo 1080p',
    slash_command: '/corte-limpo',
    description:
      'Remove pausas mortas do vídeo, gera capítulos automáticos e exporta em 1080p.',
    steps: [
      { label: 'Remover Silêncio (-32dB)', tool: 'detect_silence_and_hooks' },
      { label: 'Capítulos', tool: 'propose_edit_plan' },
      { label: 'Exportar 1080p', tool: 'enqueue_render' },
    ],
    avg_duration_sec: 45,
  },
];
