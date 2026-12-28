import type { StorageSubdir } from './config.js';

export type EngineId = 'editor' | 'creator';

export type EditorSubmode = 'shorts' | 'clipper' | 'long';
export type CreatorSubmode = 'roblox' | 'animation_2d' | 'storytelling';
export type SubmodeId = EditorSubmode | CreatorSubmode;

export type EditorCategory = 'raw_videos' | 'generated_clips' | 'cut_skills';
export type CreatorCategory = 'assets_gameplays' | 'voices' | 'styles' | 'creation_skills';
export type LibraryCategory = EditorCategory | CreatorCategory;

export type ThemeId = 'dark' | 'paper';
export type AccentId = 'signal-orange' | 'tech-green' | 'cobalt-blue' | 'amber' | 'studio-red';

export type MessageRole = 'user' | 'agent' | 'system';
export type PlanStatus = 'pending' | 'approved' | 'rejected' | 'revised';
export type RenderStatus = 'queued' | 'processing' | 'completed' | 'failed' | 'cancelled';
export type ReviewStatus = 'pending' | 'approved' | 'needs_revision';

export type TokenEconomyMode = 'ultra_eco' | 'balanced' | 'quality';
export type RenderQualityPreset = 'draft' | 'standard' | 'master';
export type UiMode = 'simple' | 'pro';
export type MotionTheme =
  | 'none'
  | 'kinetic_type'
  | 'cinema_hairline'
  | 'highlight_slash'
  | 'broadcast_lower';
export type CaptionStyle =
  | 'whisper_clean'
  | 'editorial'
  | 'kinetic_highlight'
  | 'pop_yellow'
  | 'clean';
export type CaptionSize = 'sm' | 'md' | 'lg';
export type ColorGradePreset = 'natural' | 'clean_punch' | 'film_warm' | 'moody_cinema';
export type EditLevel = 'minimal' | 'moderate' | 'editorial' | 'dynamic';
export type CameraMove =
  | 'static'
  | 'dolly_in'
  | 'pan_left'
  | 'pan_right'
  | 'handheld'
  | 'tilt_3d'
  | 'orbit_3d'
  | 'zoom_click';
export type FlowTransition = 'cut' | 'fade';

export interface UiClickEvent {
  timeSec: number;
  x: number;
  y: number;
  label?: string;
  zoom?: number;
}

export const TOKEN_ECONOMY_MODES = ['ultra_eco', 'balanced', 'quality'] as const;
export const RENDER_QUALITY_PRESETS = ['draft', 'standard', 'master'] as const;
export const UI_MODES = ['simple', 'pro'] as const;
export const CAPTION_SIZES = ['sm', 'md', 'lg'] as const;
export const CAMERA_MOVES = [
  'static',
  'dolly_in',
  'pan_left',
  'pan_right',
  'handheld',
  'tilt_3d',
  'orbit_3d',
  'zoom_click',
] as const;

export type LiveRenderStage =
  | 'preparando'
  | 'cortando_silencios'
  | 'aplicando_camera_cor'
  | 'queimando_motion'
  | 'codificando'
  | 'finalizando'
  | 'concluido'
  | 'erro';

export interface LiveRenderPayload {
  jobId: string;
  engine: EngineId;
  title: string;
  status: RenderStatus;
  stage: LiveRenderStage;
  stageLabel: string;
  progress: number;
  currentTimeSec: number;
  totalDurationSec: number;
  fps: number | null;
  speed: string | null;
  format: string;
  motionTheme?: MotionTheme;
  colorGrade?: ColorGradePreset;
  cameraMove?: CameraMove;
  captionSize?: CaptionSize;
  previewFrames: string[];
  activeFrameIndex: number;
  outputUrl?: string | null;
  originalUrl?: string | null;
  error?: string | null;
}

export interface MessageUsage {
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  totalTokens: number;
  durationMs: number;
  llmCalls: number;
  economyMode: TokenEconomyMode;
  zeroTokenFastPath?: boolean;
  estimated?: boolean;
}

export interface EngineOption<T extends string> {
  id: T;
  label: string;
}

export interface EngineMetadata {
  id: EngineId;
  label: string;
  submodes: ReadonlyArray<EngineOption<SubmodeId>>;
  categories: ReadonlyArray<EngineOption<LibraryCategory>>;
}

export const ENGINE_CONFIG: Record<EngineId, EngineMetadata> = {
  editor: {
    id: 'editor',
    label: 'Modo Editor',
    submodes: [
      { id: 'shorts', label: 'Editor Shorts' },
      { id: 'clipper', label: 'Clipador' },
      { id: 'long', label: 'Editor Longo' },
    ],
    categories: [
      { id: 'raw_videos', label: 'Vídeos Brutos' },
      { id: 'generated_clips', label: 'Clipes Gerados' },
      { id: 'cut_skills', label: 'Skills de Corte' },
    ],
  },
  creator: {
    id: 'creator',
    label: 'Modo Criador',
    submodes: [
      { id: 'roblox', label: 'Roblox / Gameplay' },
      { id: 'animation_2d', label: 'Animação 2D' },
      { id: 'storytelling', label: 'Storytelling' },
    ],
    categories: [
      { id: 'assets_gameplays', label: 'Assets & Gameplays' },
      { id: 'voices', label: 'Vozes' },
      { id: 'styles', label: 'Estilos' },
      { id: 'creation_skills', label: 'Skills de Criação' },
    ],
  },
};

export const CATEGORY_STORAGE_SUBDIR: Record<LibraryCategory, StorageSubdir> = {
  raw_videos: 'uploads',
  generated_clips: 'clips',
  cut_skills: 'assets',
  assets_gameplays: 'assets',
  voices: 'assets',
  styles: 'assets',
  creation_skills: 'assets',
};

export const ACCENT_OPTIONS: ReadonlyArray<{ id: AccentId; label: string; hex: string }> = [
  { id: 'cobalt-blue', label: 'Azul Studio', hex: '#2563EB' },
  { id: 'signal-orange', label: 'Laranja Estúdio', hex: '#EA580C' },
  { id: 'tech-green', label: 'Verde Técnico', hex: '#22C55E' },
  { id: 'amber', label: 'Âmbar', hex: '#F59E0B' },
  { id: 'studio-red', label: 'Vermelho Estúdio', hex: '#EF4444' },
];

export const ENGINE_IDS = ['editor', 'creator'] as const;
export const THEME_IDS = ['dark', 'paper'] as const;
export const ACCENT_IDS = ['signal-orange', 'tech-green', 'cobalt-blue', 'amber', 'studio-red'] as const;

export function isValidSubmodeForEngine(engine: EngineId, submode: string): submode is SubmodeId {
  return ENGINE_CONFIG[engine].submodes.some((s) => s.id === submode);
}

export function isValidCategoryForEngine(engine: EngineId, category: string): category is LibraryCategory {
  return ENGINE_CONFIG[engine].categories.some((c) => c.id === category);
}

export function getDefaultSubmode(engine: EngineId): SubmodeId {
  return ENGINE_CONFIG[engine].submodes[0].id;
}

export interface Conversation {
  id: string;
  engine: EngineId;
  title: string;
  submode: SubmodeId;
  created_at: string;
  updated_at: string;
  message_count?: number;
}

export interface MessageTask {
  id: string;
  label: string;
  status: 'pending' | 'running' | 'completed' | 'failed';
  detail?: string;
}

export interface Message {
  id: string;
  conversation_id: string;
  role: MessageRole;
  content: string;
  tasks: MessageTask[] | null;
  plan: unknown | null;
  plan_status: PlanStatus | null;
  usage?: MessageUsage | null;
  created_at: string;
}

export interface Preference {
  id: string;
  conversation_id: string | null;
  engine: EngineId;
  key: string;
  value: string;
  updated_at: string;
}

export interface LibraryItem {
  id: string;
  engine: EngineId;
  category: LibraryCategory;
  name: string;
  handle: string;
  file_path: string | null;
  file_url: string | null;
  metadata: Record<string, unknown>;
  created_at: string;
}

export interface WorkflowStep {
  id?: string;
  label: string;
  tool?: string;
  params?: Record<string, unknown>;
}

export interface Workflow {
  id: string;
  engine: EngineId;
  name: string;
  slash_command: string;
  description: string;
  steps: WorkflowStep[];
  run_count: number;
  avg_duration_sec: number | null;
  created_at: string;
  updated_at: string;
}

export interface RenderJob {
  id: string;
  conversation_id: string | null;
  engine: EngineId;
  title: string;
  status: RenderStatus;
  review_status: ReviewStatus;
  progress: number;
  input_path: string | null;
  output_path: string | null;
  output_url: string | null;
  params: Record<string, unknown>;
  error_message: string | null;
  created_at: string;
  updated_at: string;
}

export type ByoaAuthMode = 'api_key' | 'account' | 'server' | 'cli';

export interface ByoaProviderSetting {
  enabled: boolean;
  authMode?: ByoaAuthMode;
  apiKey: string;
  model: string;
  baseUrl?: string;
  cliCommand?: string;
  configured?: boolean;
}

export interface SubagentSetting {
  id: string;
  name: string;
  description: string;
  enabled: boolean;
  capabilities: string[];
}

export interface TelegramSetting {
  enabled: boolean;
  botToken: string;
  botUsername: string;
  autoSendPreview: boolean;
  allowSlashWorkflows: boolean;
  configured?: boolean;
}

export interface McpServerEntry {
  id: string;
  name: string;
  url: string;
  enabled: boolean;
  headers?: Record<string, string>;
}

export interface ConnectorsSetting {
  googleDrive: { enabled: boolean; folder: string };
  youtube: { enabled: boolean; uploadAsDraft: boolean };
  watchFolder: { enabled: boolean; path: string };
  webhookUrl: string;
  pexelsApiKey?: string;
  mcpServers: McpServerEntry[];
}

export type MemoryScope = 'editor' | 'creator' | 'global';
export type MemoryCategory =
  | 'style'
  | 'brand'
  | 'audience'
  | 'preference'
  | 'fact'
  | 'feedback';

export interface MemoryItem {
  id: string;
  engine: MemoryScope;
  category: MemoryCategory;
  key: string;
  content: string;
  source: string;
  pinned: boolean;
  created_at: string;
  updated_at: string;
  last_used_at: string | null;
}

export interface TimelineRecord {
  id: string;
  conversation_id: string | null;
  engine: EngineId;
  title: string;
  version: number;
  data: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

export interface MotionGraphicOverlay {
  type: 'hook_banner' | 'lower_third' | 'callout_badge' | 'chapter_card';
  text: string;
  subtitle?: string;
  startSec: number;
  endSec: number;
  accentHex?: string;
}

export interface WordCaptionSegment {
  startSec: number;
  endSec: number;
  text: string;
}

export interface ClipMotionOptions {
  removeSilences?: boolean;
  normalizeAudio?: boolean;
  voiceEnhance?: boolean;
  autoReframe?: boolean;
  reframeAnchorX?: number;
  overlayEngine?: 'auto' | 'ass' | 'commercial_png';
  keepRanges?: Array<{ startSec: number; endSec: number }>;
  progressBar?: boolean;
  dynamicCaptions?: boolean;
  motionTheme?: MotionTheme;
  captionStyle?: CaptionStyle;
  captionSize?: CaptionSize;
  colorGrade?: ColorGradePreset;
  punchInCuts?: boolean;
  cameraMove?: CameraMove;
  showcase3d?: boolean;
  studioTheme?: 'dark' | 'light';
  uiClicks?: UiClickEvent[];
  ingredientHandles?: string[];
  fadeInOut?: boolean;
  keepOriginalAspect?: boolean;
  silenceNoiseDb?: number;
  minSilenceSec?: number;
  speechPadSec?: number;
  renderQuality?: RenderQualityPreset;
  accentHex?: string;
  overlays?: MotionGraphicOverlay[];
  bgMusicPath?: string;
  bgMusicVolume?: number;
  voiceoverPath?: string;
}

export interface LearnedStyleBlueprint {
  styleKey: string;
  name: string;
  engine: EngineId;
  sourceHandle?: string;
  sourceItemId?: string;
  metrics: {
    durationSec: number;
    width: number;
    height: number;
    aspect: '9:16' | '16:9' | '1:1' | 'original';
    shotCutCount: number;
    cutsPerMinute: number;
    avgShotSec: number;
    silenceCount: number;
    silenceRatio: number;
    avgLuma: number;
    avgSaturation: number;
    warmthBias: number;
    meanVolumeDb: number | null;
    maxVolumeDb: number | null;
  };
  subagentFindings: {
    cuts: string;
    effects: string;
    audio: string;
  };
  suggestedPreset: ClipMotionOptions & {
    format?: '9:16' | '16:9' | '1:1';
    editLevel?: EditLevel;
  };
  suggestedPrompt: string;
  materializedSkillHandle?: string;
}

export interface QuotaLimitsSetting {
  window5hTokens: number;
  weeklyTokens: number;
  planLabel: string;
}

export interface QuotaWindowStats {
  windowHours: number;
  usedTokens: number;
  limitTokens: number;
  percentUsed: number;
  cachedTokens: number;
  cacheHitPct: number;
  llmCalls: number;
  zeroTokenTurns: number;
  resetsInMinutes: number | null;
}

export interface SystemTelemetryResponse {
  ok: boolean;
  timestamp: string;
  quota: {
    planLabel: string;
    window5h: QuotaWindowStats;
    weekly: QuotaWindowStats;
    trackedLocally: true;
  };
  pc: {
    ram: {
      totalBytes: number;
      usedBytes: number;
      freeBytes: number;
      usedPct: number;
      rigProcessRssBytes: number;
    };
    storage: {
      diskTotalBytes: number | null;
      diskFreeBytes: number | null;
      diskUsedBytes: number | null;
      diskUsedPct: number | null;
      rigBytes: number;
      uploadsBytes: number;
      clipsBytes: number;
      exportsBytes: number;
      tempBytes: number;
    };
    cpu: {
      cores: number;
      load1m: number;
      status: 'folgado' | 'moderado' | 'alto';
    };
  };
}

export interface UserProfileSetting {
  name: string;
  focus: string;
  pace: string;
}

export type ContentPluginCategory =
  | 'video_gen'
  | 'image_gen'
  | 'ai_agent'
  | 'composition'
  | 'stock_media'
  | 'media_suite';

export interface ContentPluginSetting {
  id: string;
  name: string;
  vendor: string;
  category: ContentPluginCategory;
  description: string;
  enabled: boolean;
  apiKey?: string;
  endpoint?: string;
  configured?: boolean;
}

export interface RigSettings {
  theme: ThemeId;
  accent: AccentId;
  active_engine: EngineId;
  default_model: string;
  token_economy: TokenEconomyMode;
  render_quality: RenderQualityPreset;
  ui_mode: UiMode;
  onboarding_completed?: boolean;
  user_profile?: UserProfileSetting;
  quota_limits?: QuotaLimitsSetting;
  byoa_providers: {
    anthropic: ByoaProviderSetting;
    gemini: ByoaProviderSetting;
    openai: ByoaProviderSetting;
    opencode: ByoaProviderSetting;
    ollama: ByoaProviderSetting;
  };
  subagents: SubagentSetting[];
  content_plugins?: ContentPluginSetting[];
  telegram: TelegramSetting;
  connectors: ConnectorsSetting;
}
