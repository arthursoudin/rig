import type { RigSettings } from '../types.js';

export const SCHEMA_VERSION = 3;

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

CREATE TABLE IF NOT EXISTS memories (
  id TEXT PRIMARY KEY,
  engine TEXT NOT NULL CHECK(engine IN ('editor', 'creator', 'global')),
  category TEXT NOT NULL,
  key TEXT NOT NULL,
  content TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'user',
  pinned INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  last_used_at TEXT
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_memories_engine_key
  ON memories(engine, key);

CREATE INDEX IF NOT EXISTS idx_memories_engine_pinned
  ON memories(engine, pinned DESC, updated_at DESC);

CREATE TABLE IF NOT EXISTS timelines (
  id TEXT PRIMARY KEY,
  conversation_id TEXT REFERENCES conversations(id) ON DELETE CASCADE,
  engine TEXT NOT NULL CHECK(engine IN ('editor', 'creator')),
  title TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  data_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_timelines_conv_version
  ON timelines(conversation_id, version DESC);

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
    mcpServers: [],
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
      { label: 'Voz TTS', tool: 'generate_tts' },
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

export interface StarterSkillSeed {
  id: string;
  engine: 'editor' | 'creator';
  category: 'cut_skills' | 'creation_skills' | 'styles';
  name: string;
  handle: string;
  metadata: {
    description: string;
    beginnerLabel: string;
    prompt: string;
    preset: {
      format: '9:16' | '16:9' | '1:1';
      removeSilences: boolean;
      normalizeAudio: boolean;
      progressBar: boolean;
      dynamicCaptions: boolean;
      captionStyle: 'editorial' | 'pop_yellow' | 'clean';
      accentHex: string;
      overlays?: Array<{
        type: 'hook_banner' | 'lower_third' | 'callout_badge' | 'chapter_card';
        text: string;
        subtitle?: string;
        startSec: number;
        endSec: number;
      }>;
    };
  };
}

export const STARTER_SKILLS: StarterSkillSeed[] = [
  {
    id: 'skill-viral-shorts-916',
    engine: 'editor',
    category: 'cut_skills',
    name: 'Shorts Viral 9:16',
    handle: 'viral_shorts_916',
    metadata: {
      description: 'Corta pausas mortas, põe legenda animada, barra de progresso e título de gancho no topo.',
      beginnerLabel: 'Deixar viral (Shorts)',
      prompt:
        'Aplique ritmo rápido com jump cuts (removeSilences=true), formato 9:16, hook banner no topo nos primeiros 3s, barra de progresso e áudio normalizado em -14 LUFS.',
      preset: {
        format: '9:16',
        removeSilences: true,
        normalizeAudio: true,
        progressBar: true,
        dynamicCaptions: true,
        captionStyle: 'pop_yellow',
        accentHex: '#E85D2A',
        overlays: [
          { type: 'hook_banner', text: 'PRESTA ATENÇÃO NISSO', subtitle: 'Corte de alta retenção', startSec: 0, endSec: 2.8 },
        ],
      },
    },
  },
  {
    id: 'skill-podcast-clipper',
    engine: 'editor',
    category: 'cut_skills',
    name: 'Clipador de Podcast',
    handle: 'podcast_clipper',
    metadata: {
      description: 'Extrai os melhores trechos com barra de identificação do convidado e volume equilibrado.',
      beginnerLabel: 'Cortar Podcast',
      prompt:
        'Identifique ganchos fortes no áudio, aplique lower-third com nome/tópico, removeSilences=true, legendas limpas e normalização de voz -14 LUFS.',
      preset: {
        format: '9:16',
        removeSilences: true,
        normalizeAudio: true,
        progressBar: true,
        dynamicCaptions: true,
        captionStyle: 'editorial',
        accentHex: '#E85D2A',
        overlays: [
          { type: 'lower_third', text: 'Destaque do Episódio', subtitle: 'Podcast Clip', startSec: 0.4, endSec: 4.5 },
        ],
      },
    },
  },
  {
    id: 'skill-corte-limpo-youtube',
    engine: 'editor',
    category: 'cut_skills',
    name: 'Corte Limpo YouTube 16:9',
    handle: 'corte_limpo_youtube',
    metadata: {
      description: 'Remove respirações longas e silêncios mantendo tela horizontal limpa e áudio profissional.',
      beginnerLabel: 'Limpar vídeo (YouTube)',
      prompt:
        'Mantenha 16:9, remova todos os silêncios maiores que 0.45s (jump cuts), adicione cartão de capítulo discreto e normalize o áudio para -14 LUFS.',
      preset: {
        format: '16:9',
        removeSilences: true,
        normalizeAudio: true,
        progressBar: false,
        dynamicCaptions: false,
        captionStyle: 'clean',
        accentHex: '#E85D2A',
        overlays: [
          { type: 'chapter_card', text: 'CAPÍTULO 01', subtitle: 'Início', startSec: 0.2, endSec: 3.0 },
        ],
      },
    },
  },
  {
    id: 'skill-motion-editorial',
    engine: 'editor',
    category: 'cut_skills',
    name: 'Motion Editorial & Callouts',
    handle: 'motion_editorial',
    metadata: {
      description: 'Visual de estúdio com título animado, lower-third e selo de destaque em motion graphics.',
      beginnerLabel: 'Com Motion Graphics',
      prompt:
        'Use motion graphics editoriais: hook banner no início, callout badge destacando dado-chave, lower-third limpo, barra de progresso e legendas editoriais.',
      preset: {
        format: '9:16',
        removeSilences: true,
        normalizeAudio: true,
        progressBar: true,
        dynamicCaptions: true,
        captionStyle: 'editorial',
        accentHex: '#E85D2A',
        overlays: [
          { type: 'hook_banner', text: 'EDIÇÃO PROFISSIONAL', subtitle: 'Motion Graphics', startSec: 0, endSec: 2.5 },
          { type: 'callout_badge', text: 'DESTAQUE', startSec: 1.0, endSec: 3.5 },
        ],
      },
    },
  },
  {
    id: 'skill-reels-dinamico',
    engine: 'editor',
    category: 'cut_skills',
    name: 'Reels Dinâmico com Trilha',
    handle: 'reels_dinamico',
    metadata: {
      description: 'Legenda amarela estilo Reels, cortes ágeis e barra de retenção no topo.',
      beginnerLabel: 'Estilo Reels/TikTok',
      prompt:
        'Ritmo acelerado para TikTok/Reels em 9:16, legendas pop amarelas palavra-a-palavra, barra de progresso, jump cuts e volume -14 LUFS.',
      preset: {
        format: '9:16',
        removeSilences: true,
        normalizeAudio: true,
        progressBar: true,
        dynamicCaptions: true,
        captionStyle: 'pop_yellow',
        accentHex: '#FACC15',
        overlays: [
          { type: 'callout_badge', text: 'ASSISTA ATÉ O FIM', startSec: 0.2, endSec: 2.6 },
        ],
      },
    },
  },
  {
    id: 'skill-roblox-story-viral',
    engine: 'creator',
    category: 'creation_skills',
    name: 'Roblox Parkour Story',
    handle: 'roblox_story_viral',
    metadata: {
      description: 'Roteiro curto de curiosidade/história com narração, legenda pop e título no topo.',
      beginnerLabel: 'História Roblox',
      prompt:
        'Estruture gancho imediato nos 2 primeiros segundos, cenas curtas de alta retenção em 9:16 com narração TTS e legendas pop amarelas.',
      preset: {
        format: '9:16',
        removeSilences: false,
        normalizeAudio: true,
        progressBar: true,
        dynamicCaptions: true,
        captionStyle: 'pop_yellow',
        accentHex: '#E85D2A',
        overlays: [
          { type: 'hook_banner', text: 'VOCÊ NÃO VAI ACREDITAR', startSec: 0, endSec: 2.6 },
        ],
      },
    },
  },
  {
    id: 'skill-storytelling-dark',
    engine: 'creator',
    category: 'creation_skills',
    name: 'Storytelling Cinematográfico',
    handle: 'storytelling_dark',
    metadata: {
      description: 'Narrativa envolvente com visual escuro editorial, títulos grandes e ritmo de suspense.',
      beginnerLabel: 'Storytelling Dark',
      prompt:
        'Use atmosfera editorial escura, aberturas com título de capítulo e frases curtas de impacto sincronizadas com barra de progresso.',
      preset: {
        format: '9:16',
        removeSilences: false,
        normalizeAudio: true,
        progressBar: true,
        dynamicCaptions: true,
        captionStyle: 'editorial',
        accentHex: '#E85D2A',
        overlays: [
          { type: 'chapter_card', text: 'PARTE 01', subtitle: 'A História Real', startSec: 0, endSec: 2.8 },
        ],
      },
    },
  },
  {
    id: 'skill-explicador-2d',
    engine: 'creator',
    category: 'creation_skills',
    name: 'Explicador Motion Graphics',
    handle: 'explicador_2d',
    metadata: {
      description: 'Gera vídeo explicativo em motion graphics com título, selo de passo e barra de progresso.',
      beginnerLabel: 'Vídeo Explicativo 2D',
      prompt:
        'Crie roteiro em 3–4 cenas didáticas com hook banner, callout badges numerados (PASSO 01, PASSO 02...) e lower-third explicativo.',
      preset: {
        format: '9:16',
        removeSilences: false,
        normalizeAudio: true,
        progressBar: true,
        dynamicCaptions: true,
        captionStyle: 'editorial',
        accentHex: '#3B82F6',
        overlays: [
          { type: 'hook_banner', text: 'GUIA RÁPIDO', subtitle: 'Passo a passo', startSec: 0, endSec: 2.6 },
          { type: 'callout_badge', text: 'PASSO 01', startSec: 0.6, endSec: 3.2 },
        ],
      },
    },
  },
  {
    id: 'style-editorial-escuro',
    engine: 'creator',
    category: 'styles',
    name: 'Estilo Industrial Escuro',
    handle: 'estilo_editorial_escuro',
    metadata: {
      description: 'Paleta grafite #0D0E10 com destaque Laranja Sinal #E85D2A e tipografia técnica limpa.',
      beginnerLabel: 'Visual Editorial Escuro',
      prompt: 'Mantenha estética industrial escura (#0D0E10) com destaque laranja (#E85D2A) e legendas limpas.',
      preset: {
        format: '9:16',
        removeSilences: false,
        normalizeAudio: true,
        progressBar: true,
        dynamicCaptions: true,
        captionStyle: 'editorial',
        accentHex: '#E85D2A',
      },
    },
  },
  {
    id: 'style-pop-amarelo',
    engine: 'creator',
    category: 'styles',
    name: 'Estilo Pop Retenção',
    handle: 'estilo_pop_amarelo',
    metadata: {
      description: 'Legendas de alto contraste em amarelo (#FACC15) com leitura instantânea no celular.',
      beginnerLabel: 'Visual Pop Amarelo',
      prompt: 'Aplique legendas pop de alto contraste em amarelo (#FACC15) e barra de progresso.',
      preset: {
        format: '9:16',
        removeSilences: false,
        normalizeAudio: true,
        progressBar: true,
        dynamicCaptions: true,
        captionStyle: 'pop_yellow',
        accentHex: '#FACC15',
      },
    },
  },
];
