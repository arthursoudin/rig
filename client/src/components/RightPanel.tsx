import { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  AtSign,
  Brain,
  Check,
  ChevronDown,
  ChevronRight,
  Download,
  Film,
  Layers,
  Pencil,
  Pin,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  isAudioItem,
  isImageItem,
  rigApi,
  type CameraMove,
  type EngineId,
  type FlowAssetKind,
  type FlowTransition,
  type LibraryItem,
  type LiveRenderPayload,
  type MemoryCategory,
  type MemoryItem,
  type MemoryScope,
  type MessageTask,
  type Preference,
  type PreviewMedia,
  type QueueSummary,
  type RenderJob,
  type UiMode,
} from '../api/client';
import { LiveEditMonitor } from './LiveEditMonitor';

interface RightPanelProps {
  activeEngine: EngineId;
  uiMode?: UiMode;
  preferences: Preference[];
  memories: MemoryItem[];
  libraryItems: LibraryItem[];
  previewMedia: PreviewMedia | null;
  liveRender: LiveRenderPayload | null;
  streamingTasks: MessageTask[] | null;
  queueItems: RenderJob[];
  queueSummary: QueueSummary;
  onAddPreference: (key: string, value: string) => Promise<void>;
  onUpdatePreference: (id: string, value: string) => Promise<void>;
  onDeletePreference: (id: string) => Promise<void>;
  onAddMemory: (payload: {
    engine: MemoryScope;
    category: MemoryCategory;
    key: string;
    content: string;
    pinned?: boolean;
  }) => Promise<void>;
  onUpdateMemory: (
    id: string,
    patch: { pinned?: boolean; content?: string }
  ) => Promise<void>;
  onDeleteMemory: (id: string) => Promise<void>;
  onCreateFlowAsset: (payload: {
    kind: FlowAssetKind;
    prompt: string;
    title?: string;
    aspect?: '9:16' | '16:9' | '1:1';
  }) => Promise<void>;
  onInsertHandle: (item: LibraryItem) => void;
  onReviewJob: (jobId: string, reviewStatus: 'approved' | 'needs_revision') => Promise<void>;
  onUpdateJobCamera: (jobId: string, cameraMove: CameraMove) => Promise<void>;
  onCaptureLastFrame: (jobId: string) => Promise<void>;
  onOpenTranscriptCutter?: () => void;
  onStitchSceneBuilder: (payload: {
    jobIds: string[];
    transition: FlowTransition;
    format: '9:16' | '16:9' | '1:1';
  }) => Promise<void>;
  onRetryJob: (jobId: string) => Promise<void>;
  onDeleteJob: (jobId: string) => Promise<void>;
  onSelectPreview: (media: PreviewMedia) => void;
  onOpenLibraryModal: () => void;
  onCloseMobile: () => void;
  onCloseDesktopRight?: () => void;
  onRequestFormat?: (format: '9:16' | '16:9') => void;
  onToast: (message: string, kind?: 'info' | 'success' | 'error') => void;
}

const JOB_STATUS_LABELS: Record<RenderJob['status'], { label: string; color: string }> = {
  queued: { label: 'Na fila', color: 'var(--text-secondary)' },
  processing: { label: 'Renderizando', color: 'var(--accent)' },
  completed: { label: 'Concluído', color: 'var(--status-ok)' },
  failed: { label: 'Erro', color: 'var(--status-err)' },
  cancelled: { label: 'Cancelado', color: 'var(--text-muted)' },
};

const MEMORY_CATEGORY_LABELS: Record<MemoryCategory, string> = {
  style: 'Estilo',
  brand: 'Marca',
  audience: 'Público',
  preference: 'Preferência',
  fact: 'Fato',
  feedback: 'Feedback',
};

const CAMERA_OPTIONS: Array<{ value: CameraMove; label: string }> = [
  { value: 'static', label: 'Estático' },
  { value: 'dolly_in', label: 'Dolly In' },
  { value: 'pan_left', label: 'Pan ←' },
  { value: 'pan_right', label: 'Pan →' },
  { value: 'handheld', label: 'Handheld' },
  { value: 'tilt_3d', label: 'Tilt 3D' },
  { value: 'orbit_3d', label: 'Orbit 3D' },
  { value: 'zoom_click', label: 'Zoom Clique' },
];

export function RightPanel({
  activeEngine,
  uiMode = 'simple',
  preferences,
  memories,
  libraryItems,
  previewMedia,
  liveRender,
  streamingTasks,
  queueItems,
  queueSummary,
  onAddPreference,
  onUpdatePreference,
  onDeletePreference,
  onAddMemory,
  onUpdateMemory,
  onDeleteMemory,
  onCreateFlowAsset,
  onInsertHandle,
  onReviewJob,
  onUpdateJobCamera,
  onCaptureLastFrame,
  onOpenTranscriptCutter,
  onStitchSceneBuilder,
  onRetryJob,
  onDeleteJob,
  onSelectPreview,
  onOpenLibraryModal,
  onCloseMobile,
  onCloseDesktopRight,
  onRequestFormat,
  onToast,
}: RightPanelProps) {
  const [sectionTab, setSectionTab] = useState<'session' | 'memory' | 'ingredients'>('session');
  const [simplePrefsOpen, setSimplePrefsOpen] = useState(false);
  const effectiveTab = uiMode === 'simple' ? 'session' : sectionTab;
  const [cameraDirtyIds, setCameraDirtyIds] = useState<Set<string>>(new Set());
  const [showAddPref, setShowAddPref] = useState(false);
  const [prefKey, setPrefKey] = useState('');
  const [prefValue, setPrefValue] = useState('');
  const [editingPrefId, setEditingPrefId] = useState<string | null>(null);
  const [editingPrefValue, setEditingPrefValue] = useState('');

  const [showAddMem, setShowAddMem] = useState(false);
  const [memKey, setMemKey] = useState('');
  const [memCategory, setMemCategory] = useState<MemoryCategory>('style');
  const [memScope, setMemScope] = useState<MemoryScope>('global');
  const [memContent, setMemContent] = useState('');
  const [memPinned, setMemPinned] = useState(true);

  const [showFlowForm, setShowFlowForm] = useState(false);
  const [flowKind, setFlowKind] = useState<FlowAssetKind>('storyboard_frame');
  const [flowTitle, setFlowTitle] = useState('');
  const [flowPrompt, setFlowPrompt] = useState('');
  const [flowAspect, setFlowAspect] = useState<'9:16' | '16:9' | '1:1'>('9:16');
  const [creatingAsset, setCreatingAsset] = useState(false);

  const [capturingFrame, setCapturingFrame] = useState(false);
  const [sceneOrderIds, setSceneOrderIds] = useState<string[]>([]);
  const [stitchTransition, setStitchTransition] = useState<FlowTransition>('cut');
  const [stitching, setStitching] = useState(false);

  const ingredients = useMemo(
    () =>
      libraryItems.filter(
        (item) =>
          item.metadata.isIngredient === true ||
          isImageItem(item) ||
          isAudioItem(item) ||
          item.category === 'voices'
      ),
    [libraryItems]
  );

  // Maintain user-reordered Sequence Order synced with queueItems
  const orderedJobs = useMemo(() => {
    if (sceneOrderIds.length === 0) return queueItems;
    const rank = new Map(sceneOrderIds.map((id, idx) => [id, idx]));
    return [...queueItems].sort((a, b) => {
      const ra = rank.has(a.id) ? rank.get(a.id)! : 9999;
      const rb = rank.has(b.id) ? rank.get(b.id)! : 9999;
      return ra - rb;
    });
  }, [queueItems, sceneOrderIds]);

  const completedOrderedJobs = useMemo(
    () => orderedJobs.filter((j) => j.status === 'completed' && j.output_url),
    [orderedJobs]
  );

  const matchedPreviewJob = useMemo(() => {
    if (!previewMedia?.url) return null;
    return queueItems.find((j) => j.output_url === previewMedia.url) ?? null;
  }, [queueItems, previewMedia?.url]);

  const originalPreviewUrl = useMemo(() => {
    if (
      matchedPreviewJob &&
      typeof matchedPreviewJob.params.originalUrl === 'string' &&
      matchedPreviewJob.params.originalUrl
    ) {
      return matchedPreviewJob.params.originalUrl;
    }
    if (
      liveRender &&
      liveRender.outputUrl === previewMedia?.url &&
      liveRender.originalUrl
    ) {
      return liveRender.originalUrl;
    }
    return null;
  }, [matchedPreviewJob, liveRender, previewMedia?.url]);

  function moveJob(jobId: string, dir: -1 | 1) {
    const ids = orderedJobs.map((j) => j.id);
    const idx = ids.indexOf(jobId);
    const target = idx + dir;
    if (idx < 0 || target < 0 || target >= ids.length) return;
    const next = [...ids];
    [next[idx], next[target]] = [next[target], next[idx]];
    setSceneOrderIds(next);
  }

  async function submitNewPref(event: React.FormEvent) {
    event.preventDefault();
    if (!prefKey.trim() || !prefValue.trim()) return;
    await onAddPreference(prefKey.trim(), prefValue.trim());
    setPrefKey('');
    setPrefValue('');
    setShowAddPref(false);
  }

  async function submitNewMemory(event: React.FormEvent) {
    event.preventDefault();
    if (!memKey.trim() || !memContent.trim()) return;
    await onAddMemory({
      engine: memScope,
      category: memCategory,
      key: memKey.trim(),
      content: memContent.trim(),
      pinned: memPinned,
    });
    setMemKey('');
    setMemContent('');
    setShowAddMem(false);
  }

  async function submitFlowAsset(event: React.FormEvent) {
    event.preventDefault();
    if (!flowPrompt.trim()) return;
    setCreatingAsset(true);
    try {
      await onCreateFlowAsset({
        kind: flowKind,
        prompt: flowPrompt.trim(),
        title: flowTitle.trim() || undefined,
        aspect: flowAspect,
      });
      setFlowTitle('');
      setFlowPrompt('');
      setShowFlowForm(false);
    } finally {
      setCreatingAsset(false);
    }
  }

  async function handleCapture(jobId: string) {
    setCapturingFrame(true);
    try {
      await onCaptureLastFrame(jobId);
      setSectionTab('ingredients');
    } finally {
      setCapturingFrame(false);
    }
  }

  async function handleStitch() {
    if (completedOrderedJobs.length < 2) return;
    setStitching(true);
    try {
      const fmtRaw = completedOrderedJobs[0]?.params.format;
      const fmt: '9:16' | '16:9' | '1:1' =
        fmtRaw === '16:9' || fmtRaw === '1:1' ? fmtRaw : '9:16';
      await onStitchSceneBuilder({
        jobIds: completedOrderedJobs.map((j) => j.id),
        transition: stitchTransition,
        format: fmt,
      });
    } finally {
      setStitching(false);
    }
  }

  const isSimple = uiMode === 'simple';
  const activeQueueCount =
    queueSummary.queued + queueSummary.processing + queueSummary.failed;
  const showPrefsSection = !isSimple || preferences.length > 0;

  return (
    <div className="flex flex-col h-full">
      {/* Mobile Header */}
      <div className="lg:hidden px-3 py-2.5 border-b border-subtle flex items-center justify-between shrink-0">
        <span className="font-mono-tech text-[11px] uppercase text-sec">
          {isSimple ? 'Monitor de Vídeo' : 'Painel do Motor // Flow'}
        </span>
        <button
          type="button"
          onClick={onCloseMobile}
          className="btn-tactile !p-1.5"
          aria-label="Fechar painel direito"
        >
          <X size={14} />
        </button>
      </div>

      {/* Scrollable Sections — Simple puts Monitor first and hides empty boxes */}
      <div className="flex-1 overflow-y-auto flex flex-col divide-y divide-[var(--border-subtle)]">
        {/* 1. PREFERÊNCIAS, MEMÓRIA & INGREDIENTES (FLOW) */}
        {showPrefsSection && (
        <section className={`p-3.5 space-y-2.5 ${isSimple ? 'order-4' : 'order-1'}`}>
          <div className="flex items-center justify-between gap-2">
            {isSimple ? (
              <button
                type="button"
                onClick={() => setSimplePrefsOpen((prev) => !prev)}
                className="flex-1 flex items-center gap-1.5 text-left min-w-0 cursor-pointer bg-transparent border-0 p-0"
              >
                {simplePrefsOpen ? (
                  <ChevronDown size={13} className="text-sec shrink-0" />
                ) : (
                  <ChevronRight size={13} className="text-sec shrink-0" />
                )}
                <h3 className="text-xs font-semibold text-sec truncate">
                  Preferências salvas ({preferences.length})
                </h3>
              </button>
            ) : (
              <div className="flex items-center gap-1.5 min-w-0">
                {effectiveTab === 'session' ? (
                  <SlidersHorizontal size={12} className="text-accent shrink-0" />
                ) : effectiveTab === 'memory' ? (
                  <Brain size={12} className="text-accent shrink-0" />
                ) : (
                  <Sparkles size={12} className="text-accent shrink-0" />
                )}
                <h3 className="font-mono-tech text-[10px] uppercase tracking-wider text-sec font-semibold truncate">
                  {effectiveTab === 'session'
                    ? 'Preferências Salvas'
                    : effectiveTab === 'memory'
                      ? 'Memória Longa'
                      : 'Ingredientes (Flow)'}
                </h3>
              </div>
            )}
            {(!isSimple || simplePrefsOpen) && (
              <button
                type="button"
                onClick={() => {
                  if (effectiveTab === 'session') setShowAddPref((prev) => !prev);
                  else if (effectiveTab === 'memory') setShowAddMem((prev) => !prev);
                  else setShowFlowForm((prev) => !prev);
                }}
                className="btn-tactile !p-1 shrink-0"
                title="Adicionar item"
                aria-label="Adicionar item"
              >
                {(effectiveTab === 'session'
                  ? showAddPref
                  : effectiveTab === 'memory'
                    ? showAddMem
                    : showFlowForm) ? (
                  <X size={12} />
                ) : (
                  <Plus size={12} />
                )}
              </button>
            )}
          </div>

          {(!isSimple || simplePrefsOpen) && (
            <>

          {uiMode === 'pro' && (
            <div className="grid grid-cols-3 gap-1 p-0.5 rounded-[5px] border border-subtle bg-base">
              <button
                type="button"
                onClick={() => setSectionTab('session')}
                className={`py-1 rounded-[4px] font-mono-tech text-[9px] cursor-pointer transition-colors ${
                  sectionTab === 'session'
                    ? 'bg-elevated text-main border border-subtle'
                    : 'text-mut hover:text-sec'
                }`}
              >
                Sessão ({preferences.length})
              </button>
              <button
                type="button"
                onClick={() => setSectionTab('memory')}
                className={`py-1 rounded-[4px] font-mono-tech text-[9px] cursor-pointer transition-colors ${
                  sectionTab === 'memory'
                    ? 'bg-elevated text-main border border-subtle'
                    : 'text-mut hover:text-sec'
                }`}
              >
                Memória ({memories.length})
              </button>
              <button
                type="button"
                onClick={() => setSectionTab('ingredients')}
                className={`py-1 rounded-[4px] font-mono-tech text-[9px] cursor-pointer transition-colors ${
                  sectionTab === 'ingredients'
                    ? 'bg-elevated text-main border border-subtle'
                    : 'text-mut hover:text-sec'
                }`}
              >
                Flow ({ingredients.length})
              </button>
            </div>
          )}

          {effectiveTab === 'session' && (
            <>
              {showAddPref && (
                <form
                  onSubmit={(e) => void submitNewPref(e)}
                  className="p-2 rounded-[5px] border border-subtle bg-elevated space-y-1.5"
                >
                  <input
                    type="text"
                    required
                    value={prefKey}
                    onChange={(e) => setPrefKey(e.target.value)}
                    placeholder="Chave (ex: formato)"
                    className="rig-input w-full !py-1 font-mono-tech text-[11px]"
                  />
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      required
                      value={prefValue}
                      onChange={(e) => setPrefValue(e.target.value)}
                      placeholder="Valor (ex: 9:16)"
                      className="rig-input flex-1 min-w-0 !py-1 text-[11px]"
                    />
                    <button type="submit" className="btn-accent !py-1 !px-2.5 text-[11px]">
                      Salvar
                    </button>
                  </div>
                </form>
              )}

              {preferences.length === 0 ? (
                <p className="text-[11px] text-mut leading-relaxed">
                  O agente salva suas preferências desta sessão durante a conversa.
                </p>
              ) : (
                <div className="space-y-1.5">
                  {preferences.map((pref) => {
                    const isEditing = editingPrefId === pref.id;
                    return (
                      <div
                        key={pref.id}
                        className="rounded-[4px] border border-subtle bg-elevated px-2.5 py-1.5 text-[11px]"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono-tech text-sec truncate">
                            {pref.key}
                          </span>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => {
                                setEditingPrefId(pref.id);
                                setEditingPrefValue(pref.value);
                              }}
                              className="p-0.5 text-mut hover:text-main cursor-pointer"
                              title="Editar preferência"
                              aria-label={`Editar ${pref.key}`}
                            >
                              <Pencil size={11} />
                            </button>
                            <button
                              type="button"
                              onClick={() => void onDeletePreference(pref.id)}
                              className="p-0.5 text-mut hover:text-[var(--status-err)] cursor-pointer"
                              title="Remover preferência"
                              aria-label={`Remover ${pref.key}`}
                            >
                              <Trash2 size={11} />
                            </button>
                          </div>
                        </div>

                        {isEditing ? (
                          <form
                            onSubmit={async (e) => {
                              e.preventDefault();
                              await onUpdatePreference(pref.id, editingPrefValue);
                              setEditingPrefId(null);
                            }}
                            className="mt-1.5 flex gap-1"
                          >
                            <input
                              type="text"
                              autoFocus
                              value={editingPrefValue}
                              onChange={(e) => setEditingPrefValue(e.target.value)}
                              className="rig-input flex-1 min-w-0 !py-0.5 text-[11px]"
                            />
                            <button type="submit" className="btn-accent !py-0.5 !px-1.5">
                              <Check size={11} />
                            </button>
                          </form>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setEditingPrefId(pref.id);
                              setEditingPrefValue(pref.value);
                            }}
                            className="mt-0.5 font-medium text-main text-left w-full truncate hover:text-accent cursor-pointer bg-transparent border-0 p-0"
                          >
                            {pref.value}
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}

          {effectiveTab === 'memory' && (
            <>
              {showAddMem && (
                <form
                  onSubmit={(e) => void submitNewMemory(e)}
                  className="p-2 rounded-[5px] border border-subtle bg-elevated space-y-1.5"
                >
                  <div className="grid grid-cols-2 gap-1.5">
                    <select
                      value={memCategory}
                      onChange={(e) => setMemCategory(e.target.value as MemoryCategory)}
                      className="rig-input !py-1 font-mono-tech text-[10px]"
                    >
                      {Object.entries(MEMORY_CATEGORY_LABELS).map(([k, label]) => (
                        <option key={k} value={k}>
                          {label}
                        </option>
                      ))}
                    </select>
                    <select
                      value={memScope}
                      onChange={(e) => setMemScope(e.target.value as MemoryScope)}
                      className="rig-input !py-1 font-mono-tech text-[10px]"
                    >
                      <option value="global">Global</option>
                      <option value={activeEngine}>
                        {activeEngine === 'editor' ? 'Só Editor' : 'Só Criador'}
                      </option>
                    </select>
                  </div>
                  <input
                    type="text"
                    required
                    value={memKey}
                    onChange={(e) => setMemKey(e.target.value)}
                    placeholder="Título curto (ex: tom_do_canal)"
                    className="rig-input w-full !py-1 font-mono-tech text-[11px]"
                  />
                  <textarea
                    rows={2}
                    required
                    value={memContent}
                    onChange={(e) => setMemContent(e.target.value)}
                    placeholder="Regra para o agente sempre lembrar..."
                    className="rig-input w-full !py-1 text-[11px] resize-none"
                  />
                  <div className="flex items-center justify-between gap-2">
                    <label className="flex items-center gap-1.5 text-[10px] font-mono-tech text-sec cursor-pointer">
                      <input
                        type="checkbox"
                        checked={memPinned}
                        onChange={(e) => setMemPinned(e.target.checked)}
                      />
                      <span>Fixar sempre</span>
                    </label>
                    <button type="submit" className="btn-accent !py-1 !px-2.5 text-[11px]">
                      Memorizar
                    </button>
                  </div>
                </form>
              )}

              {memories.length === 0 ? (
                <p className="text-[11px] text-mut leading-relaxed">
                  Regras fixadas e hábitos aprendidos entram automaticamente nas conversas.
                </p>
              ) : (
                <div className="space-y-1.5">
                  {memories.map((mem) => (
                    <div
                      key={mem.id}
                      className="rounded-[4px] border border-subtle bg-elevated px-2.5 py-1.5 text-[11px] space-y-1"
                    >
                      <div className="flex items-center justify-between gap-1.5">
                        <div className="flex items-center gap-1 min-w-0">
                          <span className="font-mono-tech text-[9px] px-1 py-0.5 rounded bg-panel border border-subtle text-accent shrink-0">
                            {MEMORY_CATEGORY_LABELS[mem.category] ?? mem.category}
                          </span>
                          <span className="font-mono-tech text-[10px] text-main truncate">
                            {mem.key}
                          </span>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => void onUpdateMemory(mem.id, { pinned: !mem.pinned })}
                            className={`p-0.5 cursor-pointer ${
                              mem.pinned ? 'text-accent' : 'text-mut hover:text-main'
                            }`}
                            title={mem.pinned ? 'Desafixar' : 'Fixar memória'}
                            aria-label={mem.pinned ? 'Desafixar memória' : 'Fixar memória'}
                          >
                            <Pin size={11} />
                          </button>
                          <button
                            type="button"
                            onClick={() => void onDeleteMemory(mem.id)}
                            className="p-0.5 text-mut hover:text-[var(--status-err)] cursor-pointer"
                            title="Remover memória"
                            aria-label={`Remover memória ${mem.key}`}
                          >
                            <Trash2 size={11} />
                          </button>
                        </div>
                      </div>
                      <div className="text-[11px] text-sec leading-snug break-words">
                        {mem.content.replace(/\s*\[preset:\{.*$/s, '')}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}

          {effectiveTab === 'ingredients' && (
            <div className="space-y-2">
              {showFlowForm ? (
                <form
                  onSubmit={(e) => void submitFlowAsset(e)}
                  className="p-2 rounded-[5px] border border-subtle bg-elevated space-y-1.5"
                >
                  <div className="grid grid-cols-2 gap-1.5">
                    <select
                      value={flowKind}
                      onChange={(e) => setFlowKind(e.target.value as FlowAssetKind)}
                      className="rig-input !py-1 font-mono-tech text-[10px]"
                    >
                      <option value="storyboard_frame">Storyboard</option>
                      <option value="title_card">Card de Título</option>
                      <option value="moodboard">Moodboard</option>
                      <option value="ingredient">Ingrediente</option>
                    </select>
                    <select
                      value={flowAspect}
                      onChange={(e) =>
                        setFlowAspect(e.target.value as '9:16' | '16:9' | '1:1')
                      }
                      className="rig-input !py-1 font-mono-tech text-[10px]"
                    >
                      <option value="9:16">9:16</option>
                      <option value="16:9">16:9</option>
                      <option value="1:1">1:1</option>
                    </select>
                  </div>
                  <input
                    type="text"
                    value={flowTitle}
                    onChange={(e) => setFlowTitle(e.target.value)}
                    placeholder="Título (opcional)"
                    className="rig-input w-full !py-1 text-[11px]"
                  />
                  <textarea
                    rows={2}
                    required
                    value={flowPrompt}
                    onChange={(e) => setFlowPrompt(e.target.value)}
                    placeholder="Descreva a cena, capa ou visual (Gemini ou SVG local)..."
                    className="rig-input w-full !py-1 text-[11px] resize-none"
                  />
                  <button
                    type="submit"
                    disabled={creatingAsset}
                    className="btn-accent w-full !py-1 font-mono-tech text-[10px]"
                  >
                    {creatingAsset ? 'Gerando...' : 'Gerar Design / Card (Flow)'}
                  </button>
                </form>
              ) : (
                <button
                  type="button"
                  onClick={() => setShowFlowForm(true)}
                  className="btn-tactile w-full !py-1.5 font-mono-tech text-[10px]"
                >
                  <Sparkles size={11} className="text-accent" />
                  <span>+ Gerar Design / Card (Flow)</span>
                </button>
              )}

              {ingredients.length === 0 ? (
                <p className="text-[11px] text-mut leading-relaxed">
                  Capture o último frame de um clipe ou gere um card/storyboard acima para referenciar com @ no chat.
                </p>
              ) : (
                <div className="space-y-1.5 max-h-48 overflow-y-auto">
                  {ingredients.map((item) => {
                    const thumb =
                      typeof item.metadata.thumbnailUrl === 'string'
                        ? item.metadata.thumbnailUrl
                        : null;
                    return (
                      <div
                        key={item.id}
                        className="rounded-[4px] border border-subtle bg-elevated p-1.5 flex items-center justify-between gap-2"
                      >
                        <button
                          type="button"
                          onClick={() => {
                            if (thumb || item.file_url) {
                              onSelectPreview({
                                title: item.name,
                                url: thumb || item.file_url!,
                                handle: `@${item.handle}`,
                                subtitle: 'Ingrediente Flow',
                              });
                            }
                          }}
                          className="flex items-center gap-2 min-w-0 text-left cursor-pointer bg-transparent border-0 p-0"
                        >
                          {thumb ? (
                            <img
                              src={thumb}
                              alt={item.name}
                              className="w-8 h-8 rounded-[3px] border border-subtle object-cover bg-black shrink-0"
                            />
                          ) : (
                            <div className="w-8 h-8 rounded-[3px] border border-subtle bg-panel flex items-center justify-center shrink-0">
                              <Sparkles size={12} className="text-accent" />
                            </div>
                          )}
                          <div className="min-w-0">
                            <div className="text-[11px] font-medium text-main truncate">
                              {item.name}
                            </div>
                            <div className="font-mono-tech text-[9px] text-mut truncate">
                              @{item.handle}
                            </div>
                          </div>
                        </button>
                        <button
                          type="button"
                          onClick={() => onInsertHandle(item)}
                          className="btn-tactile !p-1 shrink-0"
                          title={`Inserir @${item.handle} no chat`}
                          aria-label={`Inserir @${item.handle}`}
                        >
                          <AtSign size={11} />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
            </>
          )}
        </section>
        )}

        {/* 2. PREVIEW DO VÍDEO (Hero first in Simple mode, matching RIG Studio prototype) */}
        <section className={`p-4 space-y-3.5 ${isSimple ? 'order-1' : 'order-2'}`}>
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                {!isSimple && <Film size={12} className="text-accent shrink-0" />}
                <h3
                  className={
                    isSimple
                      ? 'text-sm font-semibold text-main truncate'
                      : 'font-mono-tech text-[10px] uppercase tracking-wider text-sec font-semibold'
                  }
                >
                  {isSimple ? 'Preview do vídeo' : 'Monitor ao Vivo'}
                </h3>
              </div>
              {isSimple && (
                <p className="text-[11px] text-sec truncate mt-0.5">
                  {matchedPreviewJob
                    ? matchedPreviewJob.title
                    : previewMedia?.subtitle || 'Versão mais recente'}
                </p>
              )}
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {isSimple && completedOrderedJobs.length > 0 && (
                <div className="inline-flex items-center p-0.5 rounded-xl bg-elevated border border-subtle">
                  {completedOrderedJobs.slice(0, 3).map((verJob, vIdx) => {
                    const selected = matchedPreviewJob?.id === verJob.id;
                    return (
                      <button
                        key={verJob.id}
                        type="button"
                        onClick={() =>
                          verJob.output_url &&
                          onSelectPreview({
                            title: verJob.title,
                            url: verJob.output_url,
                            subtitle: `Versão v${vIdx + 1} (${String(verJob.params.format ?? '9:16')})`,
                          })
                        }
                        className={`px-2 py-0.5 rounded-[8px] font-mono-tech text-[11px] font-medium cursor-pointer border-0 transition-colors ${
                          selected
                            ? 'bg-panel text-accent studio-card'
                            : 'bg-transparent text-sec hover:text-main'
                        }`}
                        title={verJob.title}
                      >
                        v{vIdx + 1}
                      </button>
                    );
                  })}
                </div>
              )}

              {!isSimple && (
                <button
                  type="button"
                  onClick={onOpenLibraryModal}
                  className="font-mono-tech text-[10px] text-sec hover:text-accent cursor-pointer bg-transparent border-0"
                >
                  Trocar
                </button>
              )}

              {isSimple && onCloseDesktopRight && (
                <button
                  type="button"
                  onClick={onCloseDesktopRight}
                  className="hidden lg:inline-flex p-1.5 rounded-lg text-mut hover:text-main hover-elevated cursor-pointer bg-transparent border-0"
                  title="Fechar preview"
                  aria-label="Ocultar monitor"
                >
                  <X size={14} />
                </button>
              )}
            </div>
          </div>

          <LiveEditMonitor
            uiMode={uiMode}
            liveRender={liveRender}
            streamingTasks={streamingTasks}
            previewMedia={previewMedia}
            originalUrl={originalPreviewUrl}
            activeJobId={matchedPreviewJob?.id ?? null}
            exportFcpxmlUrl={
              queueItems.length > 0 ? rigApi.getQueueExportUrl(activeEngine, 'fcpxml') : null
            }
            capturingFrame={capturingFrame}
            onCaptureLastFrame={handleCapture}
            onOpenTranscriptCutter={onOpenTranscriptCutter}
            onOpenLibraryModal={onOpenLibraryModal}
            onToast={onToast}
          />

          {/* Controles rápidos (RIG Studio card in Simples mode) */}
          {isSimple && (
            <div className="rounded-2xl bg-elevated/70 border border-subtle p-3.5 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-main">Controles rápidos</span>
                <button
                  type="button"
                  onClick={onOpenLibraryModal}
                  className="text-[11px] font-medium text-accent hover:underline cursor-pointer bg-transparent border-0 p-0"
                >
                  Trocar mídia
                </button>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs text-sec">Formato alvo</span>
                <div className="inline-flex p-0.5 rounded-xl bg-panel border border-subtle">
                  {(['9:16', '16:9'] as const).map((fmt) => {
                    const currentFmt = String(matchedPreviewJob?.params.format ?? '9:16');
                    const active = currentFmt === fmt;
                    return (
                      <button
                        key={fmt}
                        type="button"
                        onClick={() => {
                          if (onRequestFormat) {
                            onRequestFormat(fmt);
                          } else {
                            onToast(
                              `Formato ${fmt} selecionado. Peça no chat para re-exportar se quiser ajustar.`,
                              'info'
                            );
                          }
                        }}
                        className={`font-mono-tech px-2.5 py-1 rounded-lg text-[11px] font-medium cursor-pointer border-0 ${
                          active
                            ? 'bg-accent-soft text-accent font-semibold'
                            : 'bg-transparent text-sec hover:text-main'
                        }`}
                      >
                        {fmt}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </section>

        {/* 3. CLIPES PRONTOS (hidden when empty in Simple) / SCENEBUILDER (Pro) */}
        {(!isSimple || orderedJobs.length > 0) && (
        <section className={`p-3.5 space-y-2.5 ${isSimple ? 'order-2' : 'order-3'}`}>
          <div className="flex items-center justify-between gap-2">
            <h3
              className={
                isSimple
                  ? 'text-xs font-semibold text-main'
                  : 'font-mono-tech text-[10px] uppercase tracking-wider text-sec font-semibold'
              }
            >
              {uiMode === 'pro' ? 'SceneBuilder / Clipes & Cenas' : 'Clipes prontos'}
            </h3>
            <span className="font-mono-tech text-[10px] text-mut">
              {orderedJobs.length}
            </span>
          </div>

          {orderedJobs.length === 0 ? (
            <p className="text-[11px] text-mut leading-relaxed">
              {uiMode === 'pro'
                ? 'Aprove um plano no chat para dirigir câmera, ordenar cenas e costurar a sequência.'
                : 'Aprove um plano no chat para ver seus clipes prontos aqui.'}
            </p>
          ) : (
            <div className="space-y-2">
              {uiMode === 'pro' && completedOrderedJobs.length >= 2 && (
                <div className="p-2 rounded-[5px] border border-subtle bg-base flex flex-wrap items-center justify-between gap-1.5">
                  <div className="inline-flex rounded-[4px] border border-subtle bg-panel p-0.5">
                    <button
                      type="button"
                      onClick={() => setStitchTransition('cut')}
                      className={`px-1.5 py-0.5 rounded-[3px] font-mono-tech text-[9px] cursor-pointer ${
                        stitchTransition === 'cut' ? 'bg-accent-soft text-accent' : 'text-sec'
                      }`}
                    >
                      Corte
                    </button>
                    <button
                      type="button"
                      onClick={() => setStitchTransition('fade')}
                      className={`px-1.5 py-0.5 rounded-[3px] font-mono-tech text-[9px] cursor-pointer ${
                        stitchTransition === 'fade' ? 'bg-accent-soft text-accent' : 'text-sec'
                      }`}
                    >
                      Fade
                    </button>
                  </div>
                  <button
                    type="button"
                    disabled={stitching}
                    onClick={() => void handleStitch()}
                    className="btn-accent !py-1 !px-2 font-mono-tech text-[10px]"
                  >
                    {stitching
                      ? 'Costurando...'
                      : `Costurar Sequência (${completedOrderedJobs.length})`}
                  </button>
                </div>
              )}

              {orderedJobs.map((job, idx) => {
                const start = typeof job.params.start === 'string' ? job.params.start : null;
                const end = typeof job.params.end === 'string' ? job.params.end : null;
                const format = typeof job.params.format === 'string' ? job.params.format : null;
                const thumbnailUrl =
                  typeof job.params.thumbnailUrl === 'string' ? job.params.thumbnailUrl : null;
                const cameraMove: CameraMove =
                  typeof job.params.cameraMove === 'string' &&
                  CAMERA_OPTIONS.some((c) => c.value === job.params.cameraMove)
                    ? (job.params.cameraMove as CameraMove)
                    : 'static';
                const isApproved = job.review_status === 'approved';
                const needsRevision = job.review_status === 'needs_revision';
                const cameraDirty = cameraDirtyIds.has(job.id);

                return (
                  <div
                    key={job.id}
                    className="rounded-[5px] border border-subtle bg-elevated p-2.5 space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        {thumbnailUrl && (
                          <img
                            src={thumbnailUrl}
                            alt={job.title}
                            className="w-10 h-14 object-cover rounded-[3px] border border-subtle bg-black shrink-0"
                          />
                        )}
                        <div className="min-w-0">
                          <div className="text-xs font-medium text-main truncate">
                            {idx + 1}. {job.title}
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5 mt-0.5 font-mono-tech text-[10px] text-sec">
                            {start && end && (
                              <span>
                                {start}–{end}
                              </span>
                            )}
                            {format && <span className="text-accent">{format}</span>}
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-0.5 shrink-0">
                        {uiMode === 'pro' && orderedJobs.length > 1 && (
                          <>
                            <button
                              type="button"
                              disabled={idx === 0}
                              onClick={() => moveJob(job.id, -1)}
                              className="p-0.5 text-mut hover:text-main disabled:opacity-30 cursor-pointer"
                              title="Mover cena para cima"
                              aria-label="Mover para cima"
                            >
                              <ArrowUp size={11} />
                            </button>
                            <button
                              type="button"
                              disabled={idx === orderedJobs.length - 1}
                              onClick={() => moveJob(job.id, 1)}
                              className="p-0.5 text-mut hover:text-main disabled:opacity-30 cursor-pointer"
                              title="Mover cena para baixo"
                              aria-label="Mover para baixo"
                            >
                              <ArrowDown size={11} />
                            </button>
                          </>
                        )}
                        {job.output_url && (
                          <button
                            type="button"
                            onClick={() =>
                              onSelectPreview({
                                title: job.title,
                                url: job.output_url!,
                                subtitle: `Saída renderizada • ${format ?? 'MP4'}`,
                              })
                            }
                            className="btn-tactile !py-0.5 !px-1.5 text-[10px] font-mono-tech ml-1"
                          >
                            Play
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Flow Camera Move Pills (Pro mode) */}
                    {uiMode === 'pro' && (
                      <div className="flex flex-wrap items-center gap-1">
                        {CAMERA_OPTIONS.map((cam) => (
                          <button
                            key={cam.value}
                            type="button"
                            onClick={() => {
                              void onUpdateJobCamera(job.id, cam.value);
                              if (job.status === 'completed') {
                                setCameraDirtyIds((prev) => new Set(prev).add(job.id));
                              }
                            }}
                            className={`px-1.5 py-0.5 rounded-[3px] border font-mono-tech text-[9px] cursor-pointer ${
                              cameraMove === cam.value
                                ? 'border-accent bg-accent-soft text-accent'
                                : 'border-subtle bg-panel text-mut hover:text-main'
                            }`}
                          >
                            {cam.label}
                          </button>
                        ))}
                        {job.status === 'completed' && cameraDirty && (
                          <button
                            type="button"
                            onClick={() => {
                              setCameraDirtyIds((prev) => {
                                const next = new Set(prev);
                                next.delete(job.id);
                                return next;
                              });
                              void onRetryJob(job.id);
                            }}
                            className="px-1.5 py-0.5 rounded-[3px] border border-accent bg-accent text-white font-mono-tech text-[9px] font-semibold cursor-pointer"
                            title="Re-renderizar imediatamente com o novo movimento de câmera"
                          >
                            Re-renderizar
                          </button>
                        )}
                      </div>
                    )}

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => void onReviewJob(job.id, 'approved')}
                        className={`flex-1 py-1 px-2 rounded-[4px] border text-[11px] font-medium flex items-center justify-center gap-1 cursor-pointer ${
                          isApproved
                            ? 'border-[var(--status-ok)] text-[var(--status-ok)] bg-panel'
                            : 'border-subtle bg-panel text-sec hover:text-main'
                        }`}
                      >
                        <Check size={11} />
                        <span>Aprovar</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void onReviewJob(job.id, 'needs_revision')}
                        className={`flex-1 py-1 px-2 rounded-[4px] border text-[11px] font-medium flex items-center justify-center gap-1 cursor-pointer ${
                          needsRevision
                            ? 'border-[var(--status-warn)] text-[var(--status-warn)] bg-panel'
                            : 'border-subtle bg-panel text-sec hover:text-main'
                        }`}
                      >
                        <RotateCcw size={11} />
                        <span>Revisar</span>
                      </button>
                      <a
                        href={rigApi.getQueueExportUrl(activeEngine, 'fcpxml', [job.id])}
                        download
                        className="btn-tactile !py-1 !px-2 text-[10px] no-underline shrink-0"
                        title="Baixar corte editável FCPXML (DaVinci Resolve / Premiere)"
                      >
                        <Download size={11} />
                        <span>FCPXML</span>
                      </a>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
        )}

        {/* 4. FILA DE EXPORTAÇÃO EM LOTE (hidden when idle in Simple) */}
        {(!isSimple || activeQueueCount > 0) && (
        <section className={`p-3.5 space-y-2.5 ${isSimple ? 'order-3' : 'order-4'}`}>
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <Layers size={12} className="text-accent" />
              <h3 className={isSimple ? 'text-xs font-semibold text-main' : 'font-mono-tech text-[10px] uppercase tracking-wider text-sec font-semibold'}>
                {isSimple ? 'Renderizando agora' : 'Fila de Exportação em Lote'}
              </h3>
            </div>
            <span className="font-mono-tech text-[10px] px-2 py-0.5 rounded-full border border-subtle bg-elevated text-main">
              {queueSummary.completed}/{queueSummary.total} concluídos
            </span>
          </div>

          {queueItems.length === 0 ? (
            <div className="text-[11px] text-mut py-2">
              Fila vazia. Aprove um plano no chat para renderizar com FFmpeg em segundo plano.
            </div>
          ) : (
            <div className="space-y-2">
              {queueItems.map((job) => {
                const st = JOB_STATUS_LABELS[job.status];
                const liveForThis = liveRender?.jobId === job.id ? liveRender : null;
                return (
                  <div
                    key={job.id}
                    className="rounded-[5px] border border-subtle bg-elevated p-2 space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="font-medium text-main truncate">{job.title}</span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <span className="font-mono-tech text-[10px]" style={{ color: st.color }}>
                          {st.label}
                        </span>
                        <button
                          type="button"
                          onClick={() => void onDeleteJob(job.id)}
                          className="text-mut hover:text-[var(--status-err)] cursor-pointer p-0.5"
                          title="Remover da fila"
                          aria-label={`Remover ${job.title} da fila`}
                        >
                          <Trash2 size={11} />
                        </button>
                      </div>
                    </div>

                    <div className="w-full h-1.5 rounded-sm bg-base border border-subtle overflow-hidden">
                      <div
                        className="h-full transition-all duration-200"
                        style={{
                          width: `${Math.max(0, Math.min(100, job.progress))}%`,
                          backgroundColor:
                            job.status === 'completed'
                              ? 'var(--status-ok)'
                              : job.status === 'failed'
                                ? 'var(--status-err)'
                                : 'var(--accent)',
                        }}
                      />
                    </div>
                    <div className="flex items-center justify-between gap-2 font-mono-tech text-[9px] text-mut">
                      <span>{job.progress}%</span>
                      <span className="truncate">
                        {job.status === 'queued'
                          ? 'Na fila'
                          : job.status === 'processing'
                            ? uiMode === 'pro' && liveForThis
                              ? `${liveForThis.stageLabel}${liveForThis.fps !== null ? ` • ${liveForThis.fps} fps` : ''}`
                              : 'Processando vídeo...'
                            : uiMode === 'pro'
                              ? job.output_path ?? '—'
                              : job.status === 'completed'
                                ? 'Pronto para reproduzir'
                                : '—'}
                      </span>
                    </div>

                    {job.status === 'failed' && job.error_message && (
                      <div
                        className="text-[10px] font-mono-tech leading-snug break-words"
                        style={{ color: 'var(--status-err)' }}
                      >
                        {job.error_message}
                      </div>
                    )}

                    {(job.status === 'failed' || job.status === 'cancelled') && (
                      <button
                        type="button"
                        onClick={() => void onRetryJob(job.id)}
                        className="btn-tactile w-full !py-1 text-[10px] font-mono-tech"
                      >
                        <RotateCcw size={11} />
                        <span>Tentar novamente</span>
                      </button>
                    )}

                    {job.status === 'completed' &&
                      Boolean(job.params.criticReport) &&
                      typeof (job.params.criticReport as { overallScore?: unknown }).overallScore === 'number' && (() => {
                        const report = job.params.criticReport as {
                          overallScore: number;
                          passed: boolean;
                        };
                        return (
                          <div className="flex items-center justify-between text-[10px] font-mono-tech px-1.5 py-0.5 rounded-[3px] border border-subtle bg-panel">
                            <span className="text-mut">CRÍTICO</span>
                            <span
                              style={{
                                color: report.passed
                                  ? 'var(--status-ok)'
                                  : 'var(--status-warn)',
                              }}
                            >
                              {report.overallScore.toFixed(1)}/10{' '}
                              {report.passed ? 'APROVADO' : 'AJUSTAR'}
                            </span>
                          </div>
                        );
                      })()}

                    {job.status === 'completed' && job.output_url && (
                      <button
                        type="button"
                        onClick={() =>
                          onSelectPreview({
                            title: job.title,
                            url: job.output_url!,
                            subtitle: `Exportação FFmpeg (${String(job.params.format ?? '9:16')})`,
                          })
                        }
                        className="btn-accent w-full !py-1 text-[10px] font-mono-tech"
                      >
                        <Film size={11} />
                        <span>Reproduzir exportação</span>
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
        )}
      </div>
    </div>
  );
}
