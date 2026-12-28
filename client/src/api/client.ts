export type EngineId = 'editor' | 'creator';
export type ThemeId = 'dark' | 'paper';
export type AccentId =
  | 'signal-orange'
  | 'tech-green'
  | 'cobalt-blue'
  | 'amber'
  | 'studio-red';

export type PageId = 'workbench' | 'fluxos' | 'automacoes' | 'agentes';
export type MessageRole = 'user' | 'agent' | 'system';
export type PlanStatus = 'pending' | 'approved' | 'rejected' | 'revised';
export type RenderStatus =
  | 'queued'
  | 'processing'
  | 'completed'
  | 'failed'
  | 'cancelled';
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
export interface UiClickEvent {
  timeSec: number;
  x: number;
  y: number;
  label?: string;
  zoom?: number;
}
export type FlowTransition = 'cut' | 'fade';
export type FlowAssetKind =
  | 'storyboard_frame'
  | 'ingredient'
  | 'title_card'
  | 'moodboard';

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
  suggestedPreset: Record<string, unknown>;
  suggestedPrompt: string;
  materializedSkillHandle?: string;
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

export interface EngineOption {
  id: string;
  label: string;
}

export interface EngineMeta {
  id: EngineId;
  label: string;
  submodes: EngineOption[];
  categories: EngineOption[];
}

export const ENGINE_FALLBACK_META: Record<EngineId, EngineMeta> = {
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

export const ACCENT_OPTIONS: ReadonlyArray<{
  id: AccentId;
  label: string;
  hex: string;
}> = [
  { id: 'cobalt-blue', label: 'Azul Studio', hex: '#2563EB' },
  { id: 'signal-orange', label: 'Laranja Estúdio', hex: '#EA580C' },
  { id: 'tech-green', label: 'Verde Técnico', hex: '#22C55E' },
  { id: 'amber', label: 'Âmbar', hex: '#F59E0B' },
  { id: 'studio-red', label: 'Vermelho Estúdio', hex: '#EF4444' },
];

export type ByoaAuthMode = 'api_key' | 'account' | 'server' | 'cli';

export const MODEL_OPTIONS: ReadonlyArray<{ id: string; label: string }> = [
  { id: 'anthropic:claude-3-7-sonnet', label: 'Claude' },
  { id: 'gemini:gemini-2.5-pro', label: 'Gemini' },
  { id: 'openai:gpt-4.1', label: 'ChatGPT (OpenAI)' },
  { id: 'opencode:default', label: 'OpenCode' },
  { id: 'ollama:qwen2.5', label: 'Local (Ollama)' },
];

export interface HealthResponse {
  ok: boolean;
  service: string;
  version: string;
  db: string;
  timestamp: string;
}

export interface SystemStatusResponse {
  ok: boolean;
  host: string;
  port: number;
  lanIps: string[];
  lanUrls: string[];
  sseClients: number;
  hardware: {
    ffmpeg: { available: boolean; version: string | null };
    whisper: { available: boolean; version: string | null; backend: string | null };
    clis?: {
      claude: { available: boolean; version: string | null };
      gemini: { available: boolean; version: string | null };
      codex: { available: boolean; version: string | null };
      opencode: { available: boolean; version: string | null };
    };
    nodeVersion: string;
    platform: string;
    arch: string;
  };
  counts: {
    conversations: number;
    messages: number;
    library_items: number;
    workflows: number;
    render_queue: number;
  };
  engines: Record<EngineId, EngineMeta>;
}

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

export interface TelegramActivityEntry {
  id: string;
  direction: 'in' | 'out';
  chatId: number;
  text: string;
  timestamp: string;
}

export interface TelegramBotStatus {
  active: boolean;
  configured: boolean;
  enabled: boolean;
  botUsername: string;
  lastError: string | null;
  recentActivity: TelegramActivityEntry[];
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

export interface McpDiscoverResponse {
  ok: boolean;
  serverInfo?: { name?: string; version?: string };
  tools: Array<{ name: string; description: string }>;
  latencyMs: number;
  message: string;
}

export interface McpConfigResponse {
  httpUrl: string;
  lanHttpUrl: string;
  stdioPath: string;
  httpSnippet: string;
  stdioSnippet: string;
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

export interface SettingsPatch {
  theme?: ThemeId;
  accent?: AccentId;
  active_engine?: EngineId;
  default_model?: string;
  token_economy?: TokenEconomyMode;
  render_quality?: RenderQualityPreset;
  ui_mode?: UiMode;
  onboarding_completed?: boolean;
  user_profile?: Partial<UserProfileSetting>;
  quota_limits?: Partial<QuotaLimitsSetting>;
  byoa_providers?: {
    anthropic?: Partial<ByoaProviderSetting>;
    gemini?: Partial<ByoaProviderSetting>;
    openai?: Partial<ByoaProviderSetting>;
    opencode?: Partial<ByoaProviderSetting>;
    ollama?: Partial<ByoaProviderSetting>;
  };
  subagents?: SubagentSetting[];
  content_plugins?: ContentPluginSetting[];
  telegram?: Partial<TelegramSetting>;
  connectors?: {
    googleDrive?: Partial<ConnectorsSetting['googleDrive']>;
    youtube?: Partial<ConnectorsSetting['youtube']>;
    watchFolder?: Partial<ConnectorsSetting['watchFolder']>;
    webhookUrl?: string;
    pexelsApiKey?: string;
    mcpServers?: McpServerEntry[];
  };
}

export interface Conversation {
  id: string;
  engine: EngineId;
  title: string;
  submode: string;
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

export interface EditPlanItem {
  title: string;
  start?: string;
  end?: string;
  format?: string;
  notes?: string;
  handle?: string;
  library_item_id?: string;
  input_path?: string;
  transcript_id?: string;
  removeSilences?: boolean;
  normalizeAudio?: boolean;
  voiceEnhance?: boolean;
  autoReframe?: boolean;
  overlayEngine?: 'auto' | 'ass' | 'commercial_png';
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

export interface EditPlan {
  summary?: string;
  items: EditPlanItem[];
}

export interface Message {
  id: string;
  conversation_id: string;
  role: MessageRole;
  content: string;
  tasks: MessageTask[] | null;
  plan: EditPlan | Record<string, unknown> | null;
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
  category: string;
  name: string;
  handle: string;
  file_path: string | null;
  file_url: string | null;
  metadata: Record<string, unknown>;
  created_at: string;
}

export interface LibraryListResponse {
  items: LibraryItem[];
  total: number;
  limit: number;
  offset: number;
  hasMore: boolean;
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
  created_at?: string;
  updated_at?: string;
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
  created_at?: string;
  updated_at?: string;
}

export interface QueueSummary {
  total: number;
  queued: number;
  processing: number;
  completed: number;
  failed: number;
  cancelled: number;
}

export interface ConversationDetailResponse {
  conversation: Conversation;
  messages: Message[];
  preferences: Preference[];
  queue: RenderJob[];
}

export interface PreviewMedia {
  title: string;
  url: string;
  subtitle?: string;
  handle?: string;
  mimeType?: string;
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    ...init,
    headers: {
      ...(init?.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
      ...init?.headers,
    },
  });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(body?.error || `Erro HTTP ${response.status}`);
  }
  return response.json() as Promise<T>;
}

export const rigApi = {
  health: () => requestJson<HealthResponse>('/api/health'),
  systemStatus: () => requestJson<SystemStatusResponse>('/api/system/status'),
  systemTelemetry: () => requestJson<SystemTelemetryResponse>('/api/system/telemetry'),
  cleanTempStorage: () =>
    requestJson<{ ok: boolean; freedBytes: number; removedCount: number }>(
      '/api/system/storage/clean-temp',
      { method: 'POST' }
    ),
  seedDemoVideo: () =>
    requestJson<{ ok: boolean; item: LibraryItem; created: boolean }>(
      '/api/system/seed-demo',
      { method: 'POST' }
    ),

  getSettings: () => requestJson<RigSettings>('/api/settings'),
  patchSettings: (patch: SettingsPatch) =>
    requestJson<RigSettings>('/api/settings', {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  listConversations: (engine?: EngineId) =>
    requestJson<{ items: Conversation[] }>(
      engine
        ? `/api/conversations?engine=${encodeURIComponent(engine)}`
        : '/api/conversations'
    ),
  createConversation: (payload: { engine: EngineId; title?: string; submode?: string }) =>
    requestJson<Conversation>('/api/conversations', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getConversation: (id: string) =>
    requestJson<ConversationDetailResponse>(
      `/api/conversations/${encodeURIComponent(id)}`
    ),
  updateConversation: (id: string, patch: { title?: string; submode?: string }) =>
    requestJson<Conversation>(`/api/conversations/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  deleteConversation: (id: string) =>
    requestJson<{ ok: boolean; id: string }>(
      `/api/conversations/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),

  listMessages: (conversationId: string) =>
    requestJson<{ items: Message[] }>(
      `/api/conversations/${encodeURIComponent(conversationId)}/messages`
    ),
  createMessage: (
    conversationId: string,
    payload: {
      role: MessageRole;
      content: string;
      tasks?: MessageTask[] | null;
      plan?: unknown | null;
      plan_status?: PlanStatus | null;
    },
    signal?: AbortSignal
  ) =>
    requestJson<Message>(
      `/api/conversations/${encodeURIComponent(conversationId)}/messages`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
        signal,
      }
    ),
  updateMessage: (
    conversationId: string,
    messageId: string,
    patch: {
      content?: string;
      tasks?: MessageTask[] | null;
      plan?: unknown | null;
      plan_status?: PlanStatus | null;
    }
  ) =>
    requestJson<Message>(
      `/api/conversations/${encodeURIComponent(conversationId)}/messages/${encodeURIComponent(messageId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(patch),
      }
    ),
  deleteMessage: (conversationId: string, messageId: string) =>
    requestJson<{ ok: boolean; id: string }>(
      `/api/conversations/${encodeURIComponent(conversationId)}/messages/${encodeURIComponent(messageId)}`,
      { method: 'DELETE' }
    ),

  listLibrary: (params: {
    engine?: EngineId;
    category?: string;
    q?: string;
    limit?: number;
    offset?: number;
  }) => {
    const qs = new URLSearchParams();
    if (params.engine) qs.set('engine', params.engine);
    if (params.category) qs.set('category', params.category);
    if (params.q) qs.set('q', params.q);
    if (params.limit !== undefined) qs.set('limit', String(params.limit));
    if (params.offset !== undefined) qs.set('offset', String(params.offset));
    return requestJson<LibraryListResponse>(`/api/library?${qs.toString()}`);
  },
  createLibraryItem: (payload: {
    engine: EngineId;
    category: string;
    name: string;
    handle?: string;
    metadata?: Record<string, unknown>;
  }) =>
    requestJson<LibraryItem>('/api/library', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  uploadLibraryFile: (formData: FormData) =>
    requestJson<LibraryItem>('/api/library/upload', {
      method: 'POST',
      body: formData,
    }),
  updateLibraryItem: (
    id: string,
    patch: { name?: string; handle?: string; metadata?: Record<string, unknown> }
  ) =>
    requestJson<LibraryItem>(`/api/library/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  deleteLibraryItem: (id: string) =>
    requestJson<{ ok: boolean; id: string }>(
      `/api/library/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),

  listPreferences: (
    engine: EngineId,
    conversationId?: string,
    scope?: 'merged' | 'global' | 'conversation' | 'all'
  ) => {
    const qs = new URLSearchParams({ engine });
    if (conversationId) qs.set('conversationId', conversationId);
    if (scope) qs.set('scope', scope);
    return requestJson<{ items: Preference[] }>(`/api/preferences?${qs.toString()}`);
  },
  putPreferences: (payload: {
    engine: EngineId;
    conversation_id?: string | null;
    preferences: Record<string, string>;
  }) =>
    requestJson<{ items: Preference[] }>('/api/preferences', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  patchPreference: (id: string, value: string) =>
    requestJson<Preference>(`/api/preferences/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ value }),
    }),
  deletePreference: (id: string) =>
    requestJson<{ ok: boolean; id: string }>(
      `/api/preferences/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),

  listWorkflows: (engine?: EngineId, q?: string) => {
    const qs = new URLSearchParams();
    if (engine) qs.set('engine', engine);
    if (q) qs.set('q', q);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return requestJson<{ items: Workflow[] }>(`/api/workflows${suffix}`);
  },
  createWorkflow: (payload: {
    engine: EngineId;
    name: string;
    slash_command: string;
    description?: string;
    steps: WorkflowStep[];
    avg_duration_sec?: number | null;
  }) =>
    requestJson<Workflow>('/api/workflows', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  createWorkflowFromConversation: (
    conversationId: string,
    payload?: { name?: string; slash_command?: string; description?: string }
  ) =>
    requestJson<Workflow>(
      `/api/workflows/from-conversation/${encodeURIComponent(conversationId)}`,
      {
        method: 'POST',
        body: JSON.stringify(payload ?? {}),
      }
    ),
  updateWorkflow: (
    id: string,
    patch: {
      name?: string;
      slash_command?: string;
      description?: string;
      steps?: WorkflowStep[];
      run_count?: number;
      avg_duration_sec?: number | null;
    }
  ) =>
    requestJson<Workflow>(`/api/workflows/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  deleteWorkflow: (id: string) =>
    requestJson<{ ok: boolean; id: string }>(
      `/api/workflows/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),

  listQueue: (params?: {
    conversationId?: string;
    engine?: EngineId;
    status?: RenderStatus;
  }) => {
    const qs = new URLSearchParams();
    if (params?.conversationId) qs.set('conversationId', params.conversationId);
    if (params?.engine) qs.set('engine', params.engine);
    if (params?.status) qs.set('status', params.status);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return requestJson<{ items: RenderJob[]; summary: QueueSummary }>(
      `/api/queue${suffix}`
    );
  },
  createQueueJob: (payload: {
    conversation_id?: string | null;
    engine?: EngineId;
    title: string;
    input_path?: string | null;
    params?: Record<string, unknown>;
  }) =>
    requestJson<RenderJob>('/api/queue', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateQueueJob: (
    id: string,
    patch: {
      title?: string;
      status?: RenderStatus;
      review_status?: ReviewStatus;
      progress?: number;
      output_path?: string | null;
      params?: Record<string, unknown>;
      error_message?: string | null;
    }
  ) =>
    requestJson<RenderJob>(`/api/queue/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  deleteQueueJob: (id: string) =>
    requestJson<{ ok: boolean; id: string }>(
      `/api/queue/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),

  sendAgentChat: (
    conversationId: string,
    payload: { content: string; model?: string },
    signal?: AbortSignal
  ) =>
    requestJson<{
      userMessage: Message;
      agentMessage: Message;
      providerUsed: string;
    }>(`/api/conversations/${encodeURIComponent(conversationId)}/chat`, {
      method: 'POST',
      body: JSON.stringify(payload),
      signal,
    }),

  abortAgentChat: (conversationId: string) =>
    requestJson<{ ok: boolean; aborted: boolean }>(
      `/api/conversations/${encodeURIComponent(conversationId)}/abort`,
      { method: 'POST' }
    ),

  approvePlan: (conversationId: string, messageId: string) =>
    requestJson<{ message: Message; jobs: RenderJob[] }>(
      `/api/conversations/${encodeURIComponent(conversationId)}/messages/${encodeURIComponent(messageId)}/approve-plan`,
      { method: 'POST' }
    ),

  testByoaProvider: (payload: {
    provider: 'anthropic' | 'gemini' | 'openai' | 'opencode' | 'ollama';
    authMode?: ByoaAuthMode;
    apiKey?: string;
    baseUrl?: string;
    cliCommand?: string;
    model?: string;
  }) =>
    requestJson<{
      ok: boolean;
      status: number;
      latencyMs: number;
      message: string;
      models?: string[];
    }>('/api/agents/test-provider', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getMobileQr: (url?: string) =>
    requestJson<{
      ok: boolean;
      url: string;
      lanUrls: string[];
      svg: string;
      dataUrl: string;
    }>(url ? `/api/system/qr?url=${encodeURIComponent(url)}` : '/api/system/qr'),

  runWorkflow: (
    id: string,
    payload?: { conversationId?: string; args?: string; model?: string }
  ) =>
    requestJson<{
      conversation: Conversation;
      userMessage: Message;
      agentMessage: Message;
      workflow: Workflow;
    }>(`/api/workflows/${encodeURIComponent(id)}/run`, {
      method: 'POST',
      body: JSON.stringify(payload ?? {}),
    }),

  getTelegramStatus: () =>
    requestJson<TelegramBotStatus>('/api/integrations/telegram/status'),

  testTelegramBot: (botToken?: string) =>
    requestJson<{
      ok: boolean;
      username?: string;
      firstName?: string;
      message: string;
    }>('/api/integrations/telegram/test', {
      method: 'POST',
      body: JSON.stringify(botToken ? { botToken } : {}),
    }),

  testWebhook: (webhookUrl?: string) =>
    requestJson<{
      ok: boolean;
      status: number;
      latencyMs: number;
      message: string;
    }>('/api/integrations/webhook/test', {
      method: 'POST',
      body: JSON.stringify(webhookUrl ? { webhookUrl } : {}),
    }),

  seedStarterSkills: () =>
    requestJson<{ ok: boolean; inserted: number }>('/api/library/seed-skills', {
      method: 'POST',
    }),

  learnVideoStyle: (payload: {
    engine: EngineId;
    file_id?: string;
    style_name?: string;
    save_as_skill?: boolean;
  }) =>
    requestJson<{
      ok: boolean;
      blueprint: LearnedStyleBlueprint;
      memory: MemoryItem;
      skill: LibraryItem | null;
    }>('/api/library/learn-video', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  forgeSkill: (payload: {
    engine: EngineId;
    name: string;
    handle?: string;
    description?: string;
    source_memory_key?: string;
    prompt?: string;
    preset?: Record<string, unknown>;
    conversation_id?: string;
  }) =>
    requestJson<{ ok: boolean; item: LibraryItem; reused?: boolean }>(
      '/api/library/forge-skill',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  listMemories: (engine?: MemoryScope, category?: MemoryCategory, q?: string) => {
    const qs = new URLSearchParams();
    if (engine) qs.set('engine', engine);
    if (category) qs.set('category', category);
    if (q) qs.set('q', q);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return requestJson<{ memories: MemoryItem[] }>(`/api/memories${suffix}`);
  },
  createMemory: (payload: {
    engine: MemoryScope;
    category: MemoryCategory;
    key: string;
    content: string;
    pinned?: boolean;
  }) =>
    requestJson<MemoryItem>('/api/memories', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateMemory: (
    id: string,
    patch: {
      engine?: MemoryScope;
      category?: MemoryCategory;
      key?: string;
      content?: string;
      pinned?: boolean;
    }
  ) =>
    requestJson<MemoryItem>(`/api/memories/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  deleteMemory: (id: string) =>
    requestJson<{ ok: boolean; id: string }>(
      `/api/memories/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    ),

  listTimelines: (conversationId?: string, engine?: EngineId) => {
    const qs = new URLSearchParams();
    if (conversationId) qs.set('conversationId', conversationId);
    if (engine) qs.set('engine', engine);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return requestJson<{ timelines: TimelineRecord[] }>(`/api/timelines${suffix}`);
  },
  restoreTimeline: (id: string) =>
    requestJson<TimelineRecord>(`/api/timelines/${encodeURIComponent(id)}/restore`, {
      method: 'POST',
    }),

  discoverMcpServer: (payload: {
    serverId?: string;
    name?: string;
    url?: string;
    headers?: Record<string, string>;
  }) =>
    requestJson<McpDiscoverResponse>('/api/integrations/mcp/discover', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getMcpConfig: () => requestJson<McpConfigResponse>('/api/integrations/mcp/config'),

  stitchQueue: (payload: {
    engine: EngineId;
    jobIds?: string[];
    title?: string;
    format?: '9:16' | '16:9' | '1:1';
    transition?: FlowTransition;
  }) =>
    requestJson<{
      ok: boolean;
      job: RenderJob;
      outputUrl: string | null;
      clipCount: number;
      durationSec: number;
    }>('/api/queue/stitch', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  captureLastFrame: (jobId: string) =>
    requestJson<{ ok: boolean; item: LibraryItem; frameUrl: string }>(
      `/api/queue/${encodeURIComponent(jobId)}/capture-frame`,
      { method: 'POST' }
    ),

  createFlowAsset: (payload: {
    engine: EngineId;
    kind: FlowAssetKind;
    prompt: string;
    title?: string;
    aspect?: '9:16' | '16:9' | '1:1';
    accentHex?: string;
  }) =>
    requestJson<{
      ok: boolean;
      item: LibraryItem;
      fileUrl: string;
      source: 'gemini' | 'local-svg';
    }>('/api/library/flow-asset', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getTranscript: (libraryItemId: string) =>
    requestJson<{ transcript: TranscriptResponse | null }>(
      `/api/transcripts?libraryItemId=${encodeURIComponent(libraryItemId)}`
    ),

  generateTranscript: (payload: {
    libraryItemId: string;
    language?: string;
    allowFallback?: boolean;
    force?: boolean;
  }) =>
    requestJson<{
      transcript: TranscriptResponse;
      usedFallback?: boolean;
      reused?: boolean;
    }>('/api/transcripts/generate', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  applyTranscriptCuts: (
    transcriptId: string,
    payload: {
      cutSegmentIds: string[];
      engine?: EngineId;
      format?: '9:16' | '16:9' | '1:1';
      voiceEnhance?: boolean;
      autoReframe?: boolean;
      normalizeAudio?: boolean;
    }
  ) =>
    requestJson<{
      ok: boolean;
      job: RenderJob;
      keptCount: number;
      cutCount: number;
      keptDurationSec: number;
    }>(`/api/transcripts/${encodeURIComponent(transcriptId)}/apply-cuts`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getQueueExportUrl: (
    engine: EngineId,
    format: 'fcpxml' | 'otio' = 'fcpxml',
    jobIds?: string[]
  ) => {
    const params = new URLSearchParams({ engine, format });
    if (jobIds && jobIds.length > 0) params.set('jobIds', jobIds.join(','));
    return `/api/queue/export-timeline?${params.toString()}`;
  },

  searchBroll: (payload: {
    engine: EngineId;
    query: string;
    orientation?: 'portrait' | 'landscape' | 'square';
    limit?: number;
  }) =>
    requestJson<{ candidates: BrollCandidate[]; pexelsEnabled: boolean }>(
      '/api/library/broll-search',
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  importBroll: (payload: {
    engine: EngineId;
    title: string;
    downloadUrl: string;
    sourceId?: string;
  }) =>
    requestJson<{ ok: boolean; item: LibraryItem }>('/api/library/broll-import', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
};

export interface AnnotatedTranscriptSegment {
  id: string;
  index: number;
  startSec: number;
  endSec: number;
  text: string;
  isFiller: boolean;
  isBadTake: boolean;
  badTakeOfIndex?: number;
  suggestedCut: boolean;
  reason?: 'filler' | 'bad_take';
}

export interface TranscriptResponse {
  id: string;
  library_item_id: string | null;
  language: string | null;
  backend: string;
  full_text: string;
  segments: AnnotatedTranscriptSegment[];
  summary: {
    segmentCount: number;
    badTakeCount: number;
    fillerCount: number;
    suggestedCutCount: number;
    totalDurationSec: number;
  };
  created_at: string;
}

export interface BrollCandidate {
  id: string;
  source: 'local' | 'pexels';
  title: string;
  durationSec: number;
  previewUrl: string;
  downloadUrl: string;
  thumbnailUrl?: string;
  width?: number;
  height?: number;
  handle?: string;
}

export interface AgentStreamPayload {
  conversationId: string;
  phase: 'started' | 'task' | 'delta' | 'done' | 'error';
  tasks: MessageTask[];
  content?: string;
  plan?: EditPlan | Record<string, unknown> | null;
  message?: Message;
  error?: string;
}

export interface RigEventHandlers {
  onSettingsUpdated?: (payload: RigSettings) => void;
  onConversationUpdated?: (payload: unknown) => void;
  onLibraryUpdated?: (payload: unknown) => void;
  onPreferencesUpdated?: (payload: unknown) => void;
  onMemoriesUpdated?: (payload: unknown) => void;
  onTimelineUpdated?: (payload: unknown) => void;
  onQueueUpdated?: (payload: unknown) => void;
  onRenderLive?: (payload: LiveRenderPayload) => void;
  onAgentStream?: (payload: AgentStreamPayload) => void;
  onConnectionChange?: (connected: boolean) => void;
}

export function subscribeEvents(handlers: RigEventHandlers): () => void {
  const source = new EventSource('/api/events');

  source.addEventListener('connected', () => {
    handlers.onConnectionChange?.(true);
  });

  source.addEventListener('settings:updated', (event) => {
    try {
      const data = JSON.parse((event as MessageEvent).data) as RigSettings;
      handlers.onSettingsUpdated?.(data);
    } catch {
      // Ignore malformed event payload
    }
  });

  source.addEventListener('conversation:updated', (event) => {
    try {
      handlers.onConversationUpdated?.(JSON.parse((event as MessageEvent).data));
    } catch {
      handlers.onConversationUpdated?.(null);
    }
  });

  source.addEventListener('library:updated', (event) => {
    try {
      handlers.onLibraryUpdated?.(JSON.parse((event as MessageEvent).data));
    } catch {
      handlers.onLibraryUpdated?.(null);
    }
  });

  source.addEventListener('preferences:updated', (event) => {
    try {
      handlers.onPreferencesUpdated?.(JSON.parse((event as MessageEvent).data));
    } catch {
      handlers.onPreferencesUpdated?.(null);
    }
  });

  source.addEventListener('memories:updated', (event) => {
    try {
      handlers.onMemoriesUpdated?.(JSON.parse((event as MessageEvent).data));
    } catch {
      handlers.onMemoriesUpdated?.(null);
    }
  });

  source.addEventListener('timeline:updated', (event) => {
    try {
      handlers.onTimelineUpdated?.(JSON.parse((event as MessageEvent).data));
    } catch {
      handlers.onTimelineUpdated?.(null);
    }
  });

  source.addEventListener('queue:updated', (event) => {
    try {
      handlers.onQueueUpdated?.(JSON.parse((event as MessageEvent).data));
    } catch {
      handlers.onQueueUpdated?.(null);
    }
  });

  source.addEventListener('render:live', (event) => {
    try {
      const data = JSON.parse((event as MessageEvent).data) as LiveRenderPayload;
      handlers.onRenderLive?.(data);
    } catch {
      // Ignore malformed live render payload
    }
  });

  source.addEventListener('agent:stream', (event) => {
    try {
      const data = JSON.parse((event as MessageEvent).data) as AgentStreamPayload;
      handlers.onAgentStream?.(data);
    } catch {
      // Ignore malformed stream payload
    }
  });

  source.onerror = () => {
    handlers.onConnectionChange?.(false);
  };

  return () => {
    source.close();
  };
}

export function formatBytes(bytes: unknown): string {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes <= 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function formatDuration(seconds: number | null | undefined): string {
  if (seconds == null || !Number.isFinite(seconds) || seconds <= 0) return '—';
  if (seconds < 60) return `${Math.round(seconds)}s`;
  const mins = Math.floor(seconds / 60);
  const secs = Math.round(seconds % 60);
  return secs > 0 ? `${mins}m ${secs}s` : `${mins}m`;
}

export function isVideoItem(item: LibraryItem): boolean {
  const mime = typeof item.metadata.mimeType === 'string' ? item.metadata.mimeType : '';
  const pathStr = (item.file_path || '').toLowerCase();
  return (
    mime.startsWith('video/') ||
    /\.(mp4|webm|mov|mkv|avi)$/.test(pathStr)
  );
}

export function isAudioItem(item: LibraryItem): boolean {
  const mime = typeof item.metadata.mimeType === 'string' ? item.metadata.mimeType : '';
  const pathStr = (item.file_path || '').toLowerCase();
  return (
    mime.startsWith('audio/') ||
    /\.(mp3|wav|ogg|m4a|flac)$/.test(pathStr)
  );
}

export function isImageItem(item: LibraryItem): boolean {
  const mime = typeof item.metadata.mimeType === 'string' ? item.metadata.mimeType : '';
  const pathStr = (item.file_path || '').toLowerCase();
  return (
    mime.startsWith('image/') ||
    /\.(png|jpg|jpeg|webp|gif|svg)$/.test(pathStr)
  );
}
