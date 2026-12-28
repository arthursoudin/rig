import type {
  CaptionSize,
  CaptionStyle,
  ColorGradePreset,
  EditLevel,
  MotionTheme,
  RigSettings,
} from '../types.js';

export const SCHEMA_VERSION = 4;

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
  usage_json TEXT,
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
  accent: 'cobalt-blue',
  active_engine: 'editor',
  default_model: 'anthropic:claude-3-7-sonnet',
  token_economy: 'balanced',
  render_quality: 'standard',
  ui_mode: 'simple',
  onboarding_completed: false,
  user_profile: {
    name: '',
    focus: 'shorts',
    pace: 'limpo',
  },
  quota_limits: {
    window5hTokens: 250_000,
    weeklyTokens: 2_500_000,
    planLabel: 'Padrão',
  },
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
    {
      id: 'cut-learner',
      name: 'Aprendiz de Cortes & Ritmo',
      description: 'FFmpeg scene + silêncio',
      enabled: true,
      capabilities: [
        'Cadência de cortes/min e duração média de planos',
        'Detecção de pausas e silêncios reais',
        'Inferência de proporção e nível de edição',
      ],
    },
    {
      id: 'effects-learner',
      name: 'Aprendiz de Efeitos & Visual',
      description: 'signalstats + cor',
      enabled: true,
      capabilities: [
        'Leitura de luminância, saturação e temperatura',
        'Inferência de color grade sem exageros',
        'Sugestão de tema motion anti-slop',
      ],
    },
    {
      id: 'skill-forge',
      name: 'Construtor de Skills (Sob Demanda)',
      description: 'Lazy Forge',
      enabled: true,
      capabilities: [
        'Salva hábitos leves na memória de longo prazo',
        'Materializa @skill apenas quando chamada',
        'Converte preferências rápidas em receitas',
      ],
    },
  ],
  content_plugins: [
    {
      id: 'higgsfield',
      name: 'Higgsfield',
      vendor: 'Higgsfield AI',
      category: 'video_gen',
      description: 'Geração de vídeo, cenas cinematográficas e motion por IA.',
      enabled: false,
      apiKey: '',
      endpoint: 'https://api.higgsfield.ai',
    },
    {
      id: 'google-family',
      name: 'Família Google (Veo / Imagen / Flow)',
      vendor: 'Google',
      category: 'media_suite',
      description: 'Geração de vídeo (Veo), imagens (Imagen) e direção visual (Flow).',
      enabled: false,
      apiKey: '',
      endpoint: 'https://generativelanguage.googleapis.com',
    },
    {
      id: 'gemini-agent',
      name: 'Gemini (Agente Criativo)',
      vendor: 'Google',
      category: 'ai_agent',
      description: 'Agente multimodal para visão de vídeo, roteiro e direção criativa.',
      enabled: true,
      apiKey: '',
    },
    {
      id: 'claude-agent',
      name: 'Claude (Agente & Código Motion)',
      vendor: 'Anthropic',
      category: 'ai_agent',
      description: 'Agente para roteiro, cortes e composições HTML/CSS 3D (HyperFrames).',
      enabled: true,
      apiKey: '',
    },
    {
      id: 'hyperframes',
      name: 'HyperFrames',
      vendor: 'HeyGen (Apache 2.0)',
      category: 'composition',
      description: 'Composição multi-faixa HTML/CSS 3D e render determinístico para MP4.',
      enabled: true,
      endpoint: '',
    },
    {
      id: 'openai-media',
      name: 'OpenAI (Agente / Imagem / TTS)',
      vendor: 'OpenAI',
      category: 'media_suite',
      description: 'Agente criativo, narração TTS e geração de assets visuais.',
      enabled: false,
      apiKey: '',
    },
    {
      id: 'pexels-broll',
      name: 'Pexels (B-Roll & Imagens)',
      vendor: 'Pexels',
      category: 'stock_media',
      description: 'Banco gratuito de vídeos e imagens de apoio para o Pesquisador.',
      enabled: false,
      apiKey: '',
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
    pexelsApiKey: '',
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
  {
    id: 'wf-launch-3d',
    engine: 'creator',
    name: 'Lançamento 3D do App',
    slash_command: '/launch-3d',
    description:
      'Transforma gravações ou prints da interface em um motion 3D com cursor animado, cliques e zoom suave.',
    steps: [
      { label: 'Captura da UI', tool: 'list_library' },
      { label: 'Cenas 3D + Cursor', tool: 'render_3d_ui_showcase' },
      { label: 'Aprovar Plano', tool: 'propose_edit_plan' },
      { label: 'Renderizar MP4', tool: 'enqueue_render' },
    ],
    avg_duration_sec: 60,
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
    editLevel: EditLevel;
    prompt: string;
    preset: {
      format?: '9:16' | '16:9' | '1:1';
      keepOriginalAspect?: boolean;
      removeSilences: boolean;
      minSilenceSec?: number;
      speechPadSec?: number;
      normalizeAudio: boolean;
      progressBar: boolean;
      dynamicCaptions: boolean;
      motionTheme: MotionTheme;
      captionStyle: CaptionStyle;
      captionSize?: CaptionSize;
      colorGrade: ColorGradePreset;
      punchInCuts?: boolean;
      cameraMove?: 'static' | 'dolly_in' | 'pan_left' | 'pan_right' | 'handheld' | 'tilt_3d' | 'orbit_3d' | 'zoom_click';
      showcase3d?: boolean;
      studioTheme?: 'dark' | 'light';
      fadeInOut?: boolean;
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
  // ======================== MODO EDITOR (7 skills) ========================
  {
    id: 'skill-edicao-invisivel',
    engine: 'editor',
    category: 'cut_skills',
    name: 'Edição Invisível (Natural)',
    handle: 'edicao_invisivel',
    metadata: {
      description:
        'Mantém a proporção original, sem caixas, sem legendas e sem exageros — só áudio equilibrado e fade suave.',
      beginnerLabel: 'Pouca Edição (Natural)',
      editLevel: 'minimal',
      prompt:
        'Edição invisível e respeitosa: mantenha proporção original (keepOriginalAspect=true), sem overlays ou legendas (motionTheme=none), áudio -14 LUFS e fade suave.',
      preset: {
        keepOriginalAspect: true,
        removeSilences: false,
        normalizeAudio: true,
        progressBar: false,
        dynamicCaptions: false,
        motionTheme: 'none',
        captionStyle: 'whisper_clean',
        colorGrade: 'natural',
        punchInCuts: false,
        fadeInOut: true,
        accentHex: '#E85D2A',
      },
    },
  },
  {
    id: 'skill-highlight-cirurgico',
    engine: 'editor',
    category: 'cut_skills',
    name: 'Highlight Cirúrgico',
    handle: 'highlight_cirurgico',
    metadata: {
      description:
        'Extrai o clímax com corte chanfrado diagonal, zoom alternado sutil (punch-in) e legenda editorial precisa.',
      beginnerLabel: 'Highlight (Clímax)',
      editLevel: 'dynamic',
      prompt:
        'Foque no momento de maior energia/impacto. Use motionTheme=highlight_slash (fita chanfrada diagonal, sem bloco reto), jump cuts com respiro curto, punch-in alternado e legendas kinetic_highlight.',
      preset: {
        format: '9:16',
        removeSilences: true,
        minSilenceSec: 0.4,
        speechPadSec: 0.07,
        normalizeAudio: true,
        progressBar: false,
        dynamicCaptions: true,
        motionTheme: 'highlight_slash',
        captionStyle: 'kinetic_highlight',
        colorGrade: 'clean_punch',
        punchInCuts: true,
        fadeInOut: false,
        accentHex: '#E85D2A',
        overlays: [
          {
            type: 'callout_badge',
            text: '{{TITLE}}',
            startSec: 0.1,
            endSec: 2.3,
          },
        ],
      },
    },
  },
  {
    id: 'skill-vlog-cinema',
    engine: 'editor',
    category: 'cut_skills',
    name: 'Vlog / Cinema Natural',
    handle: 'vlog_cinema',
    metadata: {
      description:
        'Preserva o respiro natural da fala, aplica tom quente sutil e tipografia serifada com fio fino.',
      beginnerLabel: 'Vlog / Cinema',
      editLevel: 'minimal',
      prompt:
        'Ritmo calmo e autêntico em 16:9: corte apenas pausas maiores que 0.9s preservando respiro (speechPadSec=0.14), colorGrade=film_warm, motionTheme=cinema_hairline e fade suave.',
      preset: {
        format: '16:9',
        removeSilences: true,
        minSilenceSec: 0.9,
        speechPadSec: 0.14,
        normalizeAudio: true,
        progressBar: false,
        dynamicCaptions: false,
        motionTheme: 'cinema_hairline',
        captionStyle: 'whisper_clean',
        colorGrade: 'film_warm',
        punchInCuts: false,
        fadeInOut: true,
        accentHex: '#E85D2A',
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
      description:
        'Remove silêncios mortos com micro-fade sem estalo, punch-in sutil e contraste limpo em tela horizontal.',
      beginnerLabel: 'Limpar Vídeo (YouTube)',
      editLevel: 'moderate',
      prompt:
        'Mantenha 16:9, remova silêncios acima de 0.55s com respiro natural (speechPadSec=0.10), aplique punch-in alternado discreto, motionTheme=cinema_hairline e áudio -14 LUFS.',
      preset: {
        format: '16:9',
        removeSilences: true,
        minSilenceSec: 0.55,
        speechPadSec: 0.1,
        normalizeAudio: true,
        progressBar: false,
        dynamicCaptions: false,
        motionTheme: 'cinema_hairline',
        captionStyle: 'whisper_clean',
        colorGrade: 'clean_punch',
        punchInCuts: true,
        fadeInOut: true,
        accentHex: '#E85D2A',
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
      description:
        'Extrai trechos com identificação editorial limpa (sem bloco pesado), legenda discreta e voz equilibrada.',
      beginnerLabel: 'Cortar Podcast',
      editLevel: 'moderate',
      prompt:
        'Extraia falas marcantes preservando naturalidade (minSilenceSec=0.50, speechPadSec=0.09), use motionTheme=broadcast_lower flutuante sem caixas, captionStyle=whisper_clean e -14 LUFS.',
      preset: {
        format: '9:16',
        removeSilences: true,
        minSilenceSec: 0.5,
        speechPadSec: 0.09,
        normalizeAudio: true,
        progressBar: false,
        dynamicCaptions: true,
        motionTheme: 'broadcast_lower',
        captionStyle: 'whisper_clean',
        colorGrade: 'natural',
        punchInCuts: false,
        fadeInOut: false,
        accentHex: '#E85D2A',
      },
    },
  },
  {
    id: 'skill-motion-editorial',
    engine: 'editor',
    category: 'cut_skills',
    name: 'Editorial Tipográfico',
    handle: 'motion_editorial',
    metadata: {
      description:
        'Tipografia cinética direta sobre o vídeo (sem caixas/bordas), linha de destaque animada e contraste calibrado.',
      beginnerLabel: 'Editorial Tipográfico',
      editLevel: 'editorial',
      prompt:
        'Estética editorial limpa: motionTheme=kinetic_type (sem blocos retos nem bordas), jump cuts com micro-fade, punch-in sutil, legenda kinetic_highlight e barra fina de progresso.',
      preset: {
        format: '9:16',
        removeSilences: true,
        minSilenceSec: 0.45,
        speechPadSec: 0.08,
        normalizeAudio: true,
        progressBar: true,
        dynamicCaptions: true,
        motionTheme: 'kinetic_type',
        captionStyle: 'kinetic_highlight',
        colorGrade: 'clean_punch',
        punchInCuts: true,
        fadeInOut: false,
        accentHex: '#E85D2A',
      },
    },
  },
  {
    id: 'skill-viral-shorts-916',
    engine: 'editor',
    category: 'cut_skills',
    name: 'Shorts Ritmo Rápido',
    handle: 'viral_shorts_916',
    metadata: {
      description:
        'Cortes ágeis com respiro de 70ms, título tipográfico animado com o nome real do clipe e legenda rítmica.',
      beginnerLabel: 'Shorts Ritmo Rápido',
      editLevel: 'dynamic',
      prompt:
        'Ritmo ágil em 9:16 com jump cuts (minSilenceSec=0.40), punch-in alternado, motionTheme=kinetic_type usando o título real do corte (proibido clichês), barra fina e -14 LUFS.',
      preset: {
        format: '9:16',
        removeSilences: true,
        minSilenceSec: 0.4,
        speechPadSec: 0.07,
        normalizeAudio: true,
        progressBar: true,
        dynamicCaptions: true,
        motionTheme: 'kinetic_type',
        captionStyle: 'kinetic_highlight',
        colorGrade: 'clean_punch',
        punchInCuts: true,
        fadeInOut: false,
        accentHex: '#E85D2A',
        overlays: [
          {
            type: 'hook_banner',
            text: '{{TITLE}}',
            startSec: 0,
            endSec: 2.4,
          },
        ],
      },
    },
  },

  // ======================== MODO CRIADOR (5 skills) ========================
  {
    id: 'skill-storytelling-dark',
    engine: 'creator',
    category: 'creation_skills',
    name: 'Storytelling Cinema',
    handle: 'storytelling_dark',
    metadata: {
      description:
        'Narrativa envolvente com grading moody, títulos serifados com fio fino e legendas discretas.',
      beginnerLabel: 'Storytelling Cinema',
      editLevel: 'editorial',
      prompt:
        'Atmosfera cinematográfica com motionTheme=cinema_hairline, colorGrade=moody_cinema, legendas whisper_clean e transições suaves fadeInOut.',
      preset: {
        format: '9:16',
        removeSilences: false,
        normalizeAudio: true,
        progressBar: false,
        dynamicCaptions: true,
        motionTheme: 'cinema_hairline',
        captionStyle: 'whisper_clean',
        colorGrade: 'moody_cinema',
        fadeInOut: true,
        accentHex: '#E85D2A',
      },
    },
  },
  {
    id: 'skill-explicador-2d',
    engine: 'creator',
    category: 'creation_skills',
    name: 'Explicador Tipográfico',
    handle: 'explicador_2d',
    metadata: {
      description:
        'Roteiro didático em cenas claras com tipografia cinética sem caixas e barra de leitura fina.',
      beginnerLabel: 'Explicador Tipográfico',
      editLevel: 'editorial',
      prompt:
        'Estruture em 3–4 cenas objetivas usando motionTheme=kinetic_type, colorGrade=clean_punch, captionStyle=kinetic_highlight e títulos específicos do tema.',
      preset: {
        format: '9:16',
        removeSilences: false,
        normalizeAudio: true,
        progressBar: true,
        dynamicCaptions: true,
        motionTheme: 'kinetic_type',
        captionStyle: 'kinetic_highlight',
        colorGrade: 'clean_punch',
        accentHex: '#3B82F6',
      },
    },
  },
  {
    id: 'skill-roblox-story-viral',
    engine: 'creator',
    category: 'creation_skills',
    name: 'Gameplay Story',
    handle: 'roblox_story_viral',
    metadata: {
      description:
        'História narrada sobre gameplay com rótulo chanfrado diagonal e legenda de alto contraste limpa.',
      beginnerLabel: 'Gameplay Story',
      editLevel: 'dynamic',
      prompt:
        'Abertura direta nos primeiros 2s sem clichês, cenas curtas em 9:16 com narração TTS, motionTheme=highlight_slash e legendas kinetic_highlight.',
      preset: {
        format: '9:16',
        removeSilences: false,
        normalizeAudio: true,
        progressBar: false,
        dynamicCaptions: true,
        motionTheme: 'highlight_slash',
        captionStyle: 'kinetic_highlight',
        colorGrade: 'clean_punch',
        accentHex: '#E85D2A',
      },
    },
  },
  {
    id: 'style-editorial-escuro',
    engine: 'creator',
    category: 'styles',
    name: 'Visual Cinema Minimal',
    handle: 'estilo_editorial_escuro',
    metadata: {
      description:
        'Tipografia serifada com fio fino, grading filme quente e zero blocos pesados.',
      beginnerLabel: 'Visual Cinema Minimal',
      editLevel: 'minimal',
      prompt:
        'Use estética cinema minimal: motionTheme=cinema_hairline, colorGrade=film_warm e legendas whisper_clean.',
      preset: {
        format: '9:16',
        removeSilences: false,
        normalizeAudio: true,
        progressBar: false,
        dynamicCaptions: true,
        motionTheme: 'cinema_hairline',
        captionStyle: 'whisper_clean',
        colorGrade: 'film_warm',
        accentHex: '#E85D2A',
      },
    },
  },
  {
    id: 'style-pop-amarelo',
    engine: 'creator',
    category: 'styles',
    name: 'Visual Highlight Âmbar',
    handle: 'estilo_pop_amarelo',
    metadata: {
      description:
        'Fita diagonal chanfrada com destaque âmbar #F59E0B e legenda rítmica sem poluição visual.',
      beginnerLabel: 'Visual Highlight Âmbar',
      editLevel: 'dynamic',
      prompt:
        'Aplique motionTheme=highlight_slash com acento âmbar #F59E0B e captionStyle=kinetic_highlight.',
      preset: {
        format: '9:16',
        removeSilences: false,
        normalizeAudio: true,
        progressBar: false,
        dynamicCaptions: true,
        motionTheme: 'highlight_slash',
        captionStyle: 'kinetic_highlight',
        colorGrade: 'clean_punch',
        accentHex: '#F59E0B',
      },
    },
  },
  // ======================== 3D & UI SHOWCASE (4 skills) ========================
  {
    id: 'skill-showcase-produto-3d',
    engine: 'editor',
    category: 'cut_skills',
    name: 'Showcase de Produto 3D',
    handle: 'showcase_produto_3d',
    metadata: {
      description:
        'Apresenta a tela do app ou site flutuando em perspectiva 3D suave, com brilho de vidro e iluminação Azul Studio.',
      beginnerLabel: 'Showcase 3D de Produto',
      editLevel: 'editorial',
      prompt:
        'Aplique apresentação 3D elegante (showcase3d=true, cameraMove=tilt_3d, format=16:9, studioTheme=light, accentHex=#2563EB) destacando o fluxo principal.',
      preset: {
        format: '16:9',
        removeSilences: false,
        normalizeAudio: true,
        progressBar: false,
        dynamicCaptions: false,
        motionTheme: 'none',
        captionStyle: 'whisper_clean',
        colorGrade: 'natural',
        cameraMove: 'tilt_3d',
        showcase3d: true,
        studioTheme: 'light',
        fadeInOut: true,
        accentHex: '#2563EB',
      },
    },
  },
  {
    id: 'skill-demo-tela-cursor',
    engine: 'editor',
    category: 'cut_skills',
    name: 'Demo de Tela com Cursor',
    handle: 'demo_tela_cursor',
    metadata: {
      description:
        'Cursor vetorial desliza até o botão certo, anima o clique com ondas em Azul/Âmbar e aplica zoom de mola suave.',
      beginnerLabel: 'Demo com Cursor + Zoom',
      editLevel: 'dynamic',
      prompt:
        'Monte uma demo guiada de tela (showcase3d=true, cameraMove=zoom_click, format=16:9) com cursor animado clicando na ação principal e zoom suave.',
      preset: {
        format: '16:9',
        removeSilences: false,
        normalizeAudio: true,
        progressBar: false,
        dynamicCaptions: false,
        motionTheme: 'none',
        captionStyle: 'whisper_clean',
        colorGrade: 'clean_punch',
        cameraMove: 'zoom_click',
        showcase3d: true,
        studioTheme: 'light',
        fadeInOut: true,
        accentHex: '#2563EB',
      },
    },
  },
  {
    id: 'skill-launch-motion-3d',
    engine: 'creator',
    category: 'creation_skills',
    name: 'Launch Motion 3D (Órbita)',
    handle: 'launch_motion_3d',
    metadata: {
      description:
        'Órbita cinematográfica em 3D para vídeos de lançamento de SaaS, apps e ferramentas com estética limpa de estúdio.',
      beginnerLabel: 'Lançamento 3D (Órbita)',
      editLevel: 'editorial',
      prompt:
        'Crie uma sequência de lançamento 3D (showcase3d=true, cameraMove=orbit_3d, studioTheme=dark, format=16:9) com títulos curtos e ritmo fluido.',
      preset: {
        format: '16:9',
        removeSilences: false,
        normalizeAudio: true,
        progressBar: false,
        dynamicCaptions: false,
        motionTheme: 'none',
        captionStyle: 'whisper_clean',
        colorGrade: 'clean_punch',
        cameraMove: 'orbit_3d',
        showcase3d: true,
        studioTheme: 'dark',
        fadeInOut: true,
        accentHex: '#2563EB',
      },
    },
  },
  {
    id: 'skill-ui-story-vertical',
    engine: 'creator',
    category: 'creation_skills',
    name: 'UI Story 3D (Reels/Shorts)',
    handle: 'ui_story_vertical',
    metadata: {
      description:
        'Adapta telas de app para vertical 9:16 com inclinação 3D, cliques animados e zoom direto no ponto de ação.',
      beginnerLabel: 'UI Story 3D Vertical',
      editLevel: 'dynamic',
      prompt:
        'Transforme a captura da interface em Reels/Shorts 9:16 com motion 3D (showcase3d=true, cameraMove=zoom_click, studioTheme=light).',
      preset: {
        format: '9:16',
        removeSilences: false,
        normalizeAudio: true,
        progressBar: false,
        dynamicCaptions: false,
        motionTheme: 'none',
        captionStyle: 'whisper_clean',
        colorGrade: 'clean_punch',
        cameraMove: 'zoom_click',
        showcase3d: true,
        studioTheme: 'light',
        fadeInOut: true,
        accentHex: '#2563EB',
      },
    },
  },
  {
    id: 'skill-hf-broll-pesquisa',
    engine: 'editor',
    category: 'cut_skills',
    name: 'Edição com B-Roll & Pesquisa',
    handle: 'broll_pesquisa_auto',
    metadata: {
      description:
        'Analisa o vídeo, busca imagens/B-roll de apoio e posiciona overlays no trecho certo antes da revisão do Crítico.',
      beginnerLabel: 'Edição com B-Roll',
      editLevel: 'moderate',
      prompt:
        'Antes de propor o plano, execute analyze_video_dossier no vídeo. Use search_broll para achar apoio visual e aplique overlayImagePath/overlayAssetId no trecho exato. Após renderizar, avalie com critique_render (mín. 7 por critério e 8 geral).',
      preset: {
        format: '9:16',
        removeSilences: true,
        normalizeAudio: true,
        progressBar: false,
        dynamicCaptions: true,
        motionTheme: 'cinema_hairline',
        captionStyle: 'whisper_clean',
        colorGrade: 'clean_punch',
        punchInCuts: true,
        fadeInOut: true,
        accentHex: '#2563EB',
      },
    },
  },
  {
    id: 'skill-hf-critico-qa',
    engine: 'editor',
    category: 'cut_skills',
    name: 'Revisão Rigorosa (Crítico 7/8)',
    handle: 'revisao_critico_qa',
    metadata: {
      description:
        'Inspeciona o corte com o Analisador e exige nota mínima 7 em cada critério e 8 na média geral antes de aprovar.',
      beginnerLabel: 'Revisão de Qualidade',
      editLevel: 'editorial',
      prompt:
        'Use analyze_video_dossier para mapear silêncios e enquadramento. Após o render, chame critique_render e liste claramente cada nota (integridade, resolução, áudio, ritmo, duração). Se algum critério < 7 ou geral < 8, proponha 1 ajuste objetivo.',
      preset: {
        removeSilences: true,
        normalizeAudio: true,
        progressBar: false,
        dynamicCaptions: true,
        motionTheme: 'kinetic_type',
        captionStyle: 'editorial',
        colorGrade: 'natural',
        fadeInOut: false,
        accentHex: '#2563EB',
      },
    },
  },
  {
    id: 'skill-hf-composicao-html',
    engine: 'creator',
    category: 'creation_skills',
    name: 'Composição HTML / HyperFrames',
    handle: 'composicao_html_hf',
    metadata: {
      description:
        'Monta cenas multi-faixa determinísticas em HTML/CSS 3D (cards em ângulo, quadrados, textos e mídia) compatíveis com HyperFrames.',
      beginnerLabel: 'Composição HTML 3D',
      editLevel: 'dynamic',
      prompt:
        'Use build_hyperframes_composition para montar uma cena multi-faixa em HTML/CSS 3D com data-start/data-end/data-layer, formas geométricas, cards inclinados (rotateX/rotateY), texto principal e timing determinístico.',
      preset: {
        format: '16:9',
        removeSilences: false,
        normalizeAudio: true,
        progressBar: false,
        dynamicCaptions: false,
        motionTheme: 'none',
        captionStyle: 'whisper_clean',
        colorGrade: 'clean_punch',
        fadeInOut: true,
        accentHex: '#2563EB',
      },
    },
  },
  {
    id: 'skill-hf-explicador-codigo',
    engine: 'creator',
    category: 'creation_skills',
    name: 'Explicador Motion por Código',
    handle: 'explicador_hyperframes',
    metadata: {
      description:
        'Cria vídeos explicativos estilo After Effects leve usando camadas HTML/CSS 3D, blocos geométricos e zooms suaves por código.',
      beginnerLabel: 'Explicador por Código',
      editLevel: 'editorial',
      prompt:
        'Planeje o roteiro em cenas curtas e gere a composição via build_hyperframes_composition (9:16 ou 16:9) combinando shape, image, text e caption com transições de scale/opacity e perspectiva CSS 3D.',
      preset: {
        format: '9:16',
        removeSilences: false,
        normalizeAudio: true,
        progressBar: true,
        dynamicCaptions: true,
        motionTheme: 'kinetic_type',
        captionStyle: 'editorial',
        colorGrade: 'clean_punch',
        fadeInOut: true,
        accentHex: '#2563EB',
      },
    },
  },
];
