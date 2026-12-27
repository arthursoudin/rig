export type EngineId = 'editor' | 'creator';
export type ThemeId = 'dark' | 'paper';
export type AccentId = 'signal-orange' | 'tech-green' | 'cobalt-blue' | 'amber' | 'studio-red';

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
  engines: Record<
    EngineId,
    {
      id: EngineId;
      label: string;
      submodes: Array<{ id: string; label: string }>;
      categories: Array<{ id: string; label: string }>;
    }
  >;
}

export interface RigSettings {
  theme: ThemeId;
  accent: AccentId;
  active_engine: EngineId;
  default_model: string;
  byoa_providers: Record<
    'anthropic' | 'gemini' | 'openai' | 'ollama',
    { enabled: boolean; apiKey: string; model: string; baseUrl?: string; configured?: boolean }
  >;
  subagents: Array<{
    id: string;
    name: string;
    description: string;
    enabled: boolean;
    capabilities: string[];
  }>;
  telegram: {
    enabled: boolean;
    botToken: string;
    botUsername: string;
    autoSendPreview: boolean;
    allowSlashWorkflows: boolean;
    configured?: boolean;
  };
  connectors: {
    googleDrive: { enabled: boolean; folder: string };
    youtube: { enabled: boolean; uploadAsDraft: boolean };
    watchFolder: { enabled: boolean; path: string };
    webhookUrl: string;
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

export interface Preference {
  id: string;
  conversation_id: string | null;
  engine: EngineId;
  key: string;
  value: string;
  updated_at: string;
}

export interface Workflow {
  id: string;
  engine: EngineId;
  name: string;
  slash_command: string;
  description: string;
  steps: Array<{ label: string; tool?: string }>;
  run_count: number;
  avg_duration_sec: number | null;
}

export interface RenderJob {
  id: string;
  conversation_id: string | null;
  engine: EngineId;
  title: string;
  status: 'queued' | 'processing' | 'completed' | 'failed' | 'cancelled';
  review_status: 'pending' | 'approved' | 'needs_revision';
  progress: number;
  input_path: string | null;
  output_path: string | null;
  output_url: string | null;
  params: Record<string, unknown>;
  error_message: string | null;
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
  getSettings: () => requestJson<RigSettings>('/api/settings'),
  patchSettings: (patch: Partial<RigSettings>) =>
    requestJson<RigSettings>('/api/settings', {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  listConversations: (engine?: EngineId) =>
    requestJson<{ items: Conversation[] }>(
      engine ? `/api/conversations?engine=${encodeURIComponent(engine)}` : '/api/conversations'
    ),
  createConversation: (payload: { engine: EngineId; title?: string; submode?: string }) =>
    requestJson<Conversation>('/api/conversations', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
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
    return requestJson<{
      items: LibraryItem[];
      total: number;
      limit: number;
      offset: number;
      hasMore: boolean;
    }>(`/api/library?${qs.toString()}`);
  },
  uploadLibraryFile: (formData: FormData) =>
    requestJson<LibraryItem>('/api/library/upload', {
      method: 'POST',
      body: formData,
    }),
  listPreferences: (engine: EngineId, conversationId?: string) => {
    const qs = new URLSearchParams({ engine });
    if (conversationId) qs.set('conversationId', conversationId);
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
  listWorkflows: (engine?: EngineId) =>
    requestJson<{ items: Workflow[] }>(
      engine ? `/api/workflows?engine=${encodeURIComponent(engine)}` : '/api/workflows'
    ),
  listQueue: (conversationId?: string) =>
    requestJson<{
      items: RenderJob[];
      summary: {
        total: number;
        queued: number;
        processing: number;
        completed: number;
        failed: number;
        cancelled: number;
      };
    }>(
      conversationId
        ? `/api/queue?conversationId=${encodeURIComponent(conversationId)}`
        : '/api/queue'
    ),
};
