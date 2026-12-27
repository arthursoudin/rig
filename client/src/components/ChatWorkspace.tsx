import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  BookmarkPlus,
  Check,
  CheckCircle2,
  Circle,
  Copy,
  Edit3,
  Paperclip,
  RotateCcw,
  Send,
  SlidersHorizontal,
  Square,
  Trash2,
  Upload,
  X,
  XCircle,
} from 'lucide-react';
import {
  MODEL_OPTIONS,
  type CaptionSize,
  type Conversation,
  type EditPlan,
  type EditPlanItem,
  type EngineId,
  type EngineMeta,
  type LearnedStyleBlueprint,
  type LibraryItem,
  type Message,
  type MessageTask,
  type MessageUsage,
  type MotionTheme,
  type CaptionStyle,
  type ColorGradePreset,
  type EditLevel,
  type TokenEconomyMode,
  type UiMode,
  type Workflow,
} from '../api/client';
import {
  PreferencesModeCard,
  type PreferencesBatchPayload,
} from './PreferencesModeCard';

interface ChatWorkspaceProps {
  activeEngine: EngineId;
  engineMeta: EngineMeta;
  conversation: Conversation | null;
  messages: Message[];
  libraryItems: LibraryItem[];
  workflows: Workflow[];
  selectedModel: string;
  tokenEconomy: TokenEconomyMode;
  uiMode?: UiMode;
  exportFcpxmlUrl?: string | null;
  draftText: string;
  sending: boolean;
  streamingTasks?: MessageTask[] | null;
  onDraftChange: (text: string) => void;
  onSendMessage: (content: string) => Promise<void>;
  onStopGenerating: () => void;
  onChangeModel: (modelId: string) => void;
  onChangeTokenEconomy: (mode: TokenEconomyMode) => void;
  onChangeSubmode: (submodeId: string) => void;
  onCycleSubmode: () => void;
  onRenameConversation: (title: string) => Promise<void>;
  onSaveConversationAsWorkflow: (payload: {
    name: string;
    slash_command: string;
    description: string;
  }) => Promise<void>;
  onSavePreferencesBatch: (prefs: PreferencesBatchPayload) => Promise<void>;
  onLearnVideoStyle: (payload: {
    file_id?: string;
    style_name?: string;
  }) => Promise<{ blueprint: LearnedStyleBlueprint } | null>;
  onForgeSkill: (payload: {
    name: string;
    source_memory_key?: string;
    preset?: Record<string, unknown>;
    description?: string;
  }) => Promise<LibraryItem | null>;
  onUpdateMessageContent: (messageId: string, content: string) => Promise<void>;
  onDeleteMessage: (messageId: string) => Promise<void>;
  onRegenerateMessage: (message: Message) => Promise<void>;
  onUpdatePlan: (message: Message, items: EditPlanItem[]) => Promise<void>;
  onApprovePlan: (message: Message, items: EditPlanItem[]) => Promise<void>;
  onRevisePlan: (message: Message) => Promise<void>;
  onUploadAttachment: (file: File) => Promise<void>;
  onToast: (message: string, kind?: 'info' | 'success' | 'error') => void;
}

const EDIT_LEVEL_LABELS: Record<EditLevel, string> = {
  minimal: 'Pouca Edição',
  moderate: 'Moderada',
  editorial: 'Editorial',
  dynamic: 'Dinâmica',
};

const MOTION_THEME_ORDER: MotionTheme[] = [
  'none',
  'kinetic_type',
  'cinema_hairline',
  'highlight_slash',
  'broadcast_lower',
];

const MOTION_THEME_LABELS: Record<MotionTheme, string> = {
  none: 'Sem Motion',
  kinetic_type: 'Tipografia',
  cinema_hairline: 'Cinema',
  highlight_slash: 'Highlight Slash',
  broadcast_lower: 'Broadcast',
};

const COLOR_GRADE_ORDER: ColorGradePreset[] = [
  'natural',
  'clean_punch',
  'film_warm',
  'moody_cinema',
];

const COLOR_GRADE_LABELS: Record<ColorGradePreset, string> = {
  natural: 'Natural',
  clean_punch: 'Clean',
  film_warm: 'Filme',
  moody_cinema: 'Moody',
};

function formatUsagePill(usage: MessageUsage): string {
  const secs = (Math.max(0, usage.durationMs) / 1000).toFixed(1);
  if (usage.zeroTokenFastPath || (usage.totalTokens === 0 && usage.llmCalls === 0)) {
    return `0 tok local • ${secs}s`;
  }
  const approx = usage.estimated ? '~' : '';
  if (usage.cachedTokens > 0) {
    const base =
      usage.inputTokens >= usage.cachedTokens
        ? usage.inputTokens
        : usage.inputTokens + usage.cachedTokens;
    const pct = Math.min(99, Math.round((usage.cachedTokens / Math.max(1, base)) * 100));
    return `${approx}${usage.totalTokens} tok (cache ${pct}%) • ${secs}s`;
  }
  return `${approx}${usage.totalTokens} tok • ${secs}s`;
}

function parsePlan(plan: Message['plan']): { summary?: string; items: EditPlanItem[] } | null {
  if (!plan || typeof plan !== 'object') return null;
  const candidate = plan as Partial<EditPlan> & {
    clips?: EditPlanItem[];
    scenes?: EditPlanItem[];
  };
  const items = Array.isArray(candidate.items)
    ? candidate.items
    : Array.isArray(candidate.clips)
      ? candidate.clips
      : Array.isArray(candidate.scenes)
        ? candidate.scenes
        : [];
  if (items.length === 0) return null;
  return {
    summary: typeof candidate.summary === 'string' ? candidate.summary : undefined,
    items,
  };
}

function TaskStatusGlyph({ status }: { status: MessageTask['status'] }) {
  if (status === 'completed') {
    return <CheckCircle2 size={13} style={{ color: 'var(--status-ok)' }} className="shrink-0" />;
  }
  if (status === 'running') {
    return (
      <span
        className="w-2.5 h-2.5 rounded-full pulse-dot inline-block shrink-0"
        style={{ backgroundColor: 'var(--accent)' }}
      />
    );
  }
  if (status === 'failed') {
    return <XCircle size={13} style={{ color: 'var(--status-err)' }} className="shrink-0" />;
  }
  return <Circle size={12} className="text-mut shrink-0" />;
}

const PLAN_STATUS_LABELS: Record<string, { label: string; color: string }> = {
  pending: { label: 'Aguardando aprovação', color: 'var(--status-warn)' },
  approved: { label: 'Aprovado e enfileirado', color: 'var(--status-ok)' },
  revised: { label: 'Ajuste solicitado', color: 'var(--accent)' },
  rejected: { label: 'Rejeitado', color: 'var(--status-err)' },
};

const QUICK_PROMPTS: Record<EngineId, string[]> = {
  editor: [
    'Analisar vídeo bruto e propor 3 Shorts 9:16 com legenda dinâmica',
    '/podcast-shorts',
    '/corte-limpo',
  ],
  creator: [
    'Criar roteiro viral de 60s com voz TTS e gameplay Roblox',
    '/roblox-story',
  ],
};

export function ChatWorkspace({
  activeEngine,
  engineMeta,
  conversation,
  messages,
  libraryItems,
  workflows,
  selectedModel,
  tokenEconomy,
  uiMode = 'simple',
  exportFcpxmlUrl,
  draftText,
  sending,
  streamingTasks,
  onDraftChange,
  onSendMessage,
  onStopGenerating,
  onChangeModel,
  onChangeTokenEconomy,
  onChangeSubmode,
  onCycleSubmode,
  onRenameConversation,
  onSaveConversationAsWorkflow,
  onSavePreferencesBatch,
  onLearnVideoStyle,
  onForgeSkill,
  onUpdateMessageContent,
  onDeleteMessage,
  onRegenerateMessage,
  onUpdatePlan,
  onApprovePlan,
  onRevisePlan,
  onUploadAttachment,
  onToast,
}: ChatWorkspaceProps) {
  const feedEndRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const attachInputRef = useRef<HTMLInputElement>(null);

  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState('');
  const [editingMsgId, setEditingMsgId] = useState<string | null>(null);
  const [editingMsgDraft, setEditingMsgDraft] = useState('');
  const [showSaveFlow, setShowSaveFlow] = useState(false);
  const [showPrefsBar, setShowPrefsBar] = useState(false);
  const [expandedAdvancedPlanIds, setExpandedAdvancedPlanIds] = useState<Record<string, boolean>>({});
  const [flowName, setFlowName] = useState('');
  const [flowSlash, setFlowSlash] = useState('');
  const [flowDesc, setFlowDesc] = useState('');
  const [savingFlow, setSavingFlow] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [activeSuggestionIdx, setActiveSuggestionIdx] = useState(0);
  const [autocompleteDismissed, setAutocompleteDismissed] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const dragDepthRef = useRef(0);

  const skillRecipes = useMemo(() => {
    const rank = (item: LibraryItem): number => {
      if (item.handle === 'edicao_invisivel') return 0;
      if (item.handle === 'highlight_cirurgico') return 1;
      if (item.handle === 'vlog_cinema') return 2;
      const lvl = item.metadata.editLevel;
      if (lvl === 'minimal') return 3;
      if (lvl === 'moderate') return 4;
      if (lvl === 'editorial') return 5;
      if (lvl === 'dynamic') return 6;
      return 7;
    };
    return libraryItems
      .filter(
        (item) =>
          item.category === 'cut_skills' ||
          item.category === 'creation_skills' ||
          item.category === 'styles'
      )
      .sort((a, b) => rank(a) - rank(b));
  }, [libraryItems]);

  useEffect(() => {
    feedEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, conversation?.id]);

  useEffect(() => {
    if (conversation) {
      setTitleDraft(conversation.title);
    }
    setEditingTitle(false);
    setShowSaveFlow(false);
  }, [conversation?.id, conversation?.title]);

  const activeSubmode =
    conversation?.submode ?? engineMeta.submodes[0]?.id ?? '';

  // Detect @ or / trigger at the end of draftText
  const autocomplete = useMemo(() => {
    if (autocompleteDismissed) return null;

    if (draftText.startsWith('/') && !draftText.includes(' ') && !draftText.includes('\n')) {
      const q = draftText.slice(1).toLowerCase();
      const sorted = [...workflows].sort((a, b) => {
        if (a.engine === activeEngine && b.engine !== activeEngine) return -1;
        if (a.engine !== activeEngine && b.engine === activeEngine) return 1;
        return a.slash_command.localeCompare(b.slash_command);
      });
      const filtered = sorted.filter(
        (wf) =>
          wf.slash_command.toLowerCase().includes(q) ||
          wf.name.toLowerCase().includes(q)
      );
      return {
        kind: 'workflow' as const,
        title: 'Fluxos salvos (/)',
        items: filtered.slice(0, 8),
      };
    }

    const atMatch = /(^|\s)@([a-zA-Z0-9_-]*)$/.exec(draftText);
    if (atMatch) {
      const q = atMatch[2].toLowerCase();
      const filtered = libraryItems.filter(
        (item) =>
          item.handle.toLowerCase().includes(q) ||
          item.name.toLowerCase().includes(q)
      );
      return {
        kind: 'library' as const,
        title: `Biblioteca ${activeEngine === 'editor' ? 'Editor' : 'Criador'} (@)`,
        items: filtered.slice(0, 8),
      };
    }

    return null;
  }, [draftText, workflows, libraryItems, activeEngine, autocompleteDismissed]);

  useEffect(() => {
    setActiveSuggestionIdx(0);
  }, [autocomplete?.kind, autocomplete?.items.length]);

  function applySuggestion(idx: number) {
    if (!autocomplete || autocomplete.items.length === 0) return;
    const clamped = Math.max(0, Math.min(idx, autocomplete.items.length - 1));
    if (autocomplete.kind === 'workflow') {
      const wf = autocomplete.items[clamped] as Workflow;
      onDraftChange(`${wf.slash_command} `);
    } else {
      const item = autocomplete.items[clamped] as LibraryItem;
      onDraftChange(
        draftText.replace(/(^|\s)@([a-zA-Z0-9_-]*)$/, `$1@${item.handle} `)
      );
    }
    textareaRef.current?.focus();
  }

  async function submitDraft() {
    const trimmed = draftText.trim();
    if (!trimmed || sending) return;
    setAutocompleteDismissed(false);
    await onSendMessage(trimmed);
  }

  function handleKeyDown(event: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (autocomplete && autocomplete.items.length > 0) {
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        setActiveSuggestionIdx((prev) => (prev + 1) % autocomplete.items.length);
        return;
      }
      if (event.key === 'ArrowUp') {
        event.preventDefault();
        setActiveSuggestionIdx(
          (prev) => (prev - 1 + autocomplete.items.length) % autocomplete.items.length
        );
        return;
      }
      if (event.key === 'Tab' || (event.key === 'Enter' && !event.shiftKey)) {
        event.preventDefault();
        applySuggestion(activeSuggestionIdx);
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        setAutocompleteDismissed(true);
        return;
      }
    }

    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      void submitDraft();
    }
  }

  async function handleCopy(message: Message) {
    try {
      await navigator.clipboard.writeText(message.content);
      setCopiedId(message.id);
      onToast('Texto copiado.', 'info');
      setTimeout(() => setCopiedId((prev) => (prev === message.id ? null : prev)), 1500);
    } catch {
      onToast('Não foi possível copiar.', 'error');
    }
  }

  async function handleTitleSubmit(event: React.FormEvent) {
    event.preventDefault();
    const next = titleDraft.trim();
    if (!next) {
      setEditingTitle(false);
      return;
    }
    await onRenameConversation(next);
    setEditingTitle(false);
  }

  async function handleSaveFlowSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!flowName.trim() || !flowSlash.trim()) return;
    setSavingFlow(true);
    try {
      await onSaveConversationAsWorkflow({
        name: flowName.trim(),
        slash_command: flowSlash.trim(),
        description: flowDesc.trim(),
      });
      setShowSaveFlow(false);
      setFlowName('');
      setFlowSlash('');
      setFlowDesc('');
    } finally {
      setSavingFlow(false);
    }
  }

  async function handleAttachChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    await onUploadAttachment(file);
  }

  const submodeLabel =
    engineMeta.submodes.find((s) => s.id === activeSubmode)?.label ?? activeSubmode;

  return (
    <div
      className="flex-1 flex flex-col min-w-0 bg-base h-full relative overflow-hidden"
      onDragEnter={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return;
        e.preventDefault();
        dragDepthRef.current += 1;
        setDragActive(true);
      }}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return;
        e.preventDefault();
      }}
      onDragLeave={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return;
        e.preventDefault();
        dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
        if (dragDepthRef.current === 0) setDragActive(false);
      }}
      onDrop={(e) => {
        if (!e.dataTransfer.files || e.dataTransfer.files.length === 0) return;
        e.preventDefault();
        dragDepthRef.current = 0;
        setDragActive(false);
        const file = e.dataTransfer.files[0];
        if (file) void onUploadAttachment(file);
      }}
    >
      {dragActive && (
        <div className="absolute inset-3 z-40 rounded-[6px] border-2 border-dashed border-accent bg-base/90 flex flex-col items-center justify-center gap-2 pointer-events-none">
          <Upload size={26} className="text-accent" />
          <div className="font-mono-tech text-xs font-semibold uppercase tracking-wide text-main">
            Solte seu vídeo aqui para importar
          </div>
          <div className="text-[11px] text-sec">
            Ele será salvo na biblioteca e referenciado automaticamente no chat com @
          </div>
        </div>
      )}

      {/* Compact Session Strip */}
      <div className="h-10 px-3 sm:px-6 border-b border-subtle bg-panel/60 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          {conversation && editingTitle ? (
            <form onSubmit={(e) => void handleTitleSubmit(e)} className="flex items-center gap-1.5">
              <input
                type="text"
                autoFocus
                value={titleDraft}
                onChange={(e) => setTitleDraft(e.target.value)}
                onBlur={() => void handleTitleSubmit({ preventDefault() {} } as React.FormEvent)}
                className="rig-input !py-0.5 !px-2 text-xs w-44 sm:w-64"
              />
            </form>
          ) : (
            <button
              type="button"
              disabled={!conversation}
              onClick={() => conversation && setEditingTitle(true)}
              className="text-xs font-medium text-main truncate hover:text-accent cursor-pointer disabled:cursor-default bg-transparent border-0 p-0"
              title={conversation ? 'Clique para renomear a conversa' : undefined}
            >
              {conversation
                ? conversation.title
                : `Nova Sessão — ${engineMeta.label}`}
            </button>
          )}
          <span className="hidden sm:inline-flex font-mono-tech text-[10px] px-1.5 py-0.5 rounded border border-subtle bg-elevated text-sec shrink-0">
            {submodeLabel}
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setShowPrefsBar((prev) => !prev)}
            className={`btn-tactile !py-1 !px-2 font-mono-tech text-[10px] shrink-0 ${
              showPrefsBar ? '!border-accent !text-accent !bg-accent-soft' : ''
            }`}
            title="Abrir Modo Preferências rápido"
          >
            <SlidersHorizontal size={12} />
            <span className="hidden sm:inline">Preferências</span>
          </button>

          {conversation && (
            <button
              type="button"
              onClick={() => {
                setFlowName(conversation.title);
                setFlowSlash(
                  `/${conversation.title
                    .normalize('NFD')
                    .replace(/[\u0300-\u036f]/g, '')
                    .toLowerCase()
                    .replace(/[^a-z0-9]+/g, '-')
                    .replace(/^-+|-+$/g, '')
                    .slice(0, 32) || 'meu-fluxo'}`
                );
                setShowSaveFlow((prev) => !prev);
              }}
              className="btn-tactile !py-1 !px-2 font-mono-tech text-[10px] shrink-0"
              title="Salvar esta conversa como fluxo reutilizável (/)"
            >
              <BookmarkPlus size={12} />
              <span className="hidden sm:inline">Salvar como Fluxo</span>
            </button>
          )}
        </div>
      </div>

      {/* Collapsible Fast Preferences Mode Bar */}
      {showPrefsBar && (
        <div className="px-3 sm:px-6 py-2.5 border-b border-subtle bg-elevated/80 shrink-0">
          <PreferencesModeCard
            activeEngine={activeEngine}
            libraryItems={libraryItems}
            compact
            onSavePreferencesBatch={async (prefs) => {
              await onSavePreferencesBatch(prefs);
              setShowPrefsBar(false);
            }}
            onStartPreferencesChat={() => {
              setShowPrefsBar(false);
              void onSendMessage('/preferencias');
            }}
            onLearnVideoStyle={onLearnVideoStyle}
            onForgeSkill={onForgeSkill}
            onUseHandle={(handle) => {
              onDraftChange(`@${handle} `);
              setShowPrefsBar(false);
              textareaRef.current?.focus();
            }}
          />
        </div>
      )}

      {/* Inline Save-as-Workflow Bar */}
      {showSaveFlow && conversation && (
        <form
          onSubmit={(e) => void handleSaveFlowSubmit(e)}
          className="px-3 sm:px-6 py-2.5 border-b border-subtle bg-elevated flex flex-wrap items-center gap-2 shrink-0"
        >
          <input
            type="text"
            required
            value={flowName}
            onChange={(e) => setFlowName(e.target.value)}
            placeholder="Nome do fluxo"
            className="rig-input flex-1 min-w-[140px]"
          />
          <input
            type="text"
            required
            value={flowSlash}
            onChange={(e) => setFlowSlash(e.target.value)}
            placeholder="/atalho"
            className="rig-input font-mono-tech w-36"
          />
          <input
            type="text"
            value={flowDesc}
            onChange={(e) => setFlowDesc(e.target.value)}
            placeholder="Descrição (opcional)"
            className="rig-input flex-1 min-w-[160px]"
          />
          <button type="submit" disabled={savingFlow} className="btn-accent !py-1.5">
            {savingFlow ? 'Salvando...' : 'Salvar Fluxo'}
          </button>
          <button
            type="button"
            onClick={() => setShowSaveFlow(false)}
            className="btn-tactile !p-1.5"
            aria-label="Cancelar"
          >
            <X size={13} />
          </button>
        </form>
      )}

      {/* Messages Feed */}
      <div className="flex-1 overflow-y-auto px-3 sm:px-6 py-5 space-y-5">
        {messages.length === 0 ? (
          <div className="max-w-3xl mx-auto py-6 sm:py-8 space-y-5">
            <div className="space-y-1.5">
              <div className="font-mono-tech text-[11px] uppercase tracking-wider text-accent">
                {engineMeta.label} // Pronto
              </div>
              <h2 className="text-lg font-semibold text-main tracking-tight">
                {activeEngine === 'editor'
                  ? 'Qual vídeo vamos cortar ou lapidar hoje?'
                  : 'Qual vídeo vamos criar do zero hoje?'}
              </h2>
              <p className="text-xs text-sec leading-relaxed">
                Arraste um vídeo aqui, configure seu jeito no Modo Preferências ou use{' '}
                <span className="font-mono-tech px-1 py-0.5 rounded bg-elevated border border-subtle text-main">@</span> e{' '}
                <span className="font-mono-tech px-1 py-0.5 rounded bg-elevated border border-subtle text-main">/</span>. Todo plano passa pela sua aprovação antes de renderizar.
              </p>
            </div>

            {/* New Cards: Modo Preferências & Aprender com Vídeo (Sub-Agentes) */}
            <PreferencesModeCard
              activeEngine={activeEngine}
              libraryItems={libraryItems}
              onSavePreferencesBatch={onSavePreferencesBatch}
              onStartPreferencesChat={() => void onSendMessage('/preferencias')}
              onLearnVideoStyle={onLearnVideoStyle}
              onForgeSkill={onForgeSkill}
              onUseHandle={(handle) => {
                onDraftChange(`Aplique @${handle} neste vídeo e monte o plano.`);
                textareaRef.current?.focus();
              }}
            />

            {/* 3-step layperson guide */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <div className="rounded-[5px] border border-subtle bg-panel p-2.5 space-y-0.5">
                <div className="font-mono-tech text-[10px] text-accent font-semibold">
                  1. SOLTE UM VÍDEO
                </div>
                <div className="text-[11px] text-sec">
                  Arraste direto no chat ou clique no clipe abaixo.
                </div>
              </div>
              <div className="rounded-[5px] border border-subtle bg-panel p-2.5 space-y-0.5">
                <div className="font-mono-tech text-[10px] text-accent font-semibold">
                  2. ESCOLHA UMA RECEITA
                </div>
                <div className="text-[11px] text-sec">
                  Aplica cortes, legendas e motion com 1 clique.
                </div>
              </div>
              <div className="rounded-[5px] border border-subtle bg-panel p-2.5 space-y-0.5">
                <div className="font-mono-tech text-[10px] text-accent font-semibold">
                  3. APROVE E BAIXE
                </div>
                <div className="text-[11px] text-sec">
                  Ajuste os botões do plano e gere o MP4 final.
                </div>
              </div>
            </div>

            {/* One-click Skill Recipe Cards */}
            {skillRecipes.length > 0 && (
              <div className="space-y-2">
                <div className="font-mono-tech text-[10px] uppercase text-mut">
                  Receitas prontas (1 clique)
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {skillRecipes.slice(0, 8).map((skill) => {
                    const label =
                      typeof skill.metadata.beginnerLabel === 'string' && skill.metadata.beginnerLabel
                        ? skill.metadata.beginnerLabel
                        : skill.name;
                    const desc =
                      typeof skill.metadata.description === 'string'
                        ? skill.metadata.description
                        : '';
                    const editLevel =
                      typeof skill.metadata.editLevel === 'string' &&
                      skill.metadata.editLevel in EDIT_LEVEL_LABELS
                        ? (skill.metadata.editLevel as EditLevel)
                        : null;
                    const preset =
                      skill.metadata.preset && typeof skill.metadata.preset === 'object'
                        ? (skill.metadata.preset as Record<string, unknown>)
                        : null;
                    const motionTheme =
                      typeof preset?.motionTheme === 'string' ? preset.motionTheme : undefined;
                    const badges: string[] = [];
                    if (editLevel) badges.push(EDIT_LEVEL_LABELS[editLevel]);
                    if (motionTheme === 'none') badges.push('Natural');
                    if (motionTheme === 'kinetic_type') badges.push('Sem Caixas');
                    if (motionTheme === 'cinema_hairline') badges.push('Hairline');
                    if (motionTheme === 'highlight_slash') badges.push('Slash');
                    if (motionTheme === 'broadcast_lower') badges.push('Broadcast');
                    if (preset?.punchInCuts) badges.push('Punch-in');
                    if (preset?.removeSilences) badges.push('Jump Cuts');
                    if (preset?.dynamicCaptions) badges.push('Legendas');
                    if (preset?.colorGrade === 'film_warm') badges.push('Filme');
                    if (preset?.colorGrade === 'moody_cinema') badges.push('Moody');
                    return (
                      <button
                        key={skill.id}
                        type="button"
                        onClick={() => {
                          onDraftChange(
                            draftText.trim()
                              ? `${draftText.trim()} @${skill.handle} `
                              : `Aplique @${skill.handle} neste vídeo e monte o plano.`
                          );
                          textareaRef.current?.focus();
                        }}
                        className="text-left p-3 rounded-[5px] border border-subtle bg-panel hover-elevated hover:border-strong cursor-pointer transition-colors space-y-1.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-main truncate">
                            {label}
                          </span>
                          <span className="font-mono-tech text-[10px] text-accent shrink-0">
                            @{skill.handle}
                          </span>
                        </div>
                        {desc && (
                          <p className="text-[11px] text-sec leading-snug line-clamp-2">
                            {desc}
                          </p>
                        )}
                        {badges.length > 0 && (
                          <div className="flex flex-wrap gap-1 pt-0.5">
                            {badges.slice(0, 5).map((b, bIdx) => (
                              <span
                                key={b}
                                className={`font-mono-tech text-[9px] px-1.5 py-0.5 rounded border ${
                                  bIdx === 0 && editLevel
                                    ? 'bg-accent-soft border-accent/40 text-accent'
                                    : 'bg-elevated border-subtle text-sec'
                                }`}
                              >
                                {b}
                              </span>
                            ))}
                          </div>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="space-y-2">
              <div className="font-mono-tech text-[10px] uppercase text-mut">
                Sugestões rápidas
              </div>
              <div className="flex flex-wrap gap-1.5">
                {QUICK_PROMPTS[activeEngine].map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    onClick={() => {
                      onDraftChange(prompt);
                      textareaRef.current?.focus();
                    }}
                    className="text-left px-3 py-1.5 rounded-[5px] border border-subtle bg-panel hover-elevated text-xs text-main cursor-pointer transition-colors"
                  >
                    <span className={prompt.startsWith('/') ? 'font-mono-tech text-accent' : ''}>
                      {prompt}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : (
          messages.map((message) => {
            const isUser = message.role === 'user';
            const parsedPlan = parsePlan(message.plan);
            const planBadge =
              message.plan_status && PLAN_STATUS_LABELS[message.plan_status]
                ? PLAN_STATUS_LABELS[message.plan_status]
                : null;
            const isEditing = editingMsgId === message.id;

            return (
              <article
                key={message.id}
                className={`group flex flex-col gap-1.5 max-w-3xl ${
                  isUser ? 'ml-auto items-end' : 'mr-auto items-start w-full'
                }`}
              >
                {/* Header — Strictly generic "Você" / "Agente" (no model brand) */}
                <div className="flex items-center gap-2 px-0.5">
                  <span
                    className={`font-mono-tech text-[10px] uppercase font-semibold tracking-wider ${
                      isUser ? 'text-accent' : 'text-sec'
                    }`}
                  >
                    {isUser ? 'Você' : message.role === 'system' ? 'Sistema' : 'Agente'}
                  </span>
                  <span className="font-mono-tech text-[10px] text-mut">
                    {new Date(message.created_at).toLocaleTimeString('pt-BR', {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </span>
                  {!isUser && message.usage && (
                    <span
                      className="font-mono-tech text-[10px] px-1.5 py-0.5 rounded border border-subtle bg-elevated text-sec"
                      title={
                        message.usage.zeroTokenFastPath
                          ? 'Executado localmente sem chamar LLM (0 tokens)'
                          : `Entrada: ${message.usage.inputTokens} • Saída: ${message.usage.outputTokens} • Cache: ${message.usage.cachedTokens} • Chamadas: ${message.usage.llmCalls}`
                      }
                    >
                      {formatUsagePill(message.usage)}
                    </span>
                  )}
                </div>

                {/* Bubble / Block */}
                <div
                  className={`rounded-[6px] border px-3.5 py-2.5 text-sm leading-relaxed ${
                    isUser
                      ? 'border-accent/40 bg-accent-soft text-main max-w-[92%] sm:max-w-[82%]'
                      : 'border-subtle bg-panel text-main w-full'
                  }`}
                >
                  {/* Inline Tasks Block (inside Agent messages) */}
                  {!isUser && message.tasks && message.tasks.length > 0 && (
                    <div className="mb-3 rounded-[5px] border border-subtle bg-base/70 p-2.5 space-y-1.5">
                      <div className="font-mono-tech text-[10px] uppercase text-mut">
                        Etapas do fluxo / sub-agentes
                      </div>
                      {message.tasks.map((task) => (
                        <div
                          key={task.id}
                          className="flex items-center justify-between gap-2 text-xs font-mono-tech"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <TaskStatusGlyph status={task.status} />
                            <span
                              className={
                                task.status === 'completed'
                                  ? 'text-main truncate'
                                  : task.status === 'running'
                                    ? 'text-accent truncate'
                                    : 'text-sec truncate'
                              }
                            >
                              {task.label}
                            </span>
                          </div>
                          {task.detail && (
                            <span className="text-[10px] text-mut shrink-0">
                              {task.detail}
                            </span>
                          )}
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Message Body or Inline Editor */}
                  {isEditing ? (
                    <div className="space-y-2">
                      <textarea
                        rows={3}
                        value={editingMsgDraft}
                        onChange={(e) => setEditingMsgDraft(e.target.value)}
                        className="rig-input w-full resize-y"
                        autoFocus
                      />
                      <div className="flex items-center gap-2 justify-end">
                        <button
                          type="button"
                          onClick={() => setEditingMsgId(null)}
                          className="btn-tactile !py-1"
                        >
                          Cancelar
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            await onUpdateMessageContent(message.id, editingMsgDraft);
                            setEditingMsgId(null);
                          }}
                          className="btn-accent !py-1"
                        >
                          Salvar edição
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="whitespace-pre-wrap break-words text-[13px]">
                      {message.content}
                    </div>
                  )}

                  {/* Plan Approval Card */}
                  {!isUser && parsedPlan && (
                    <div className="mt-3 rounded-[5px] border border-strong bg-elevated overflow-hidden">
                      <div className="px-3 py-2 border-b border-subtle flex items-center justify-between gap-2">
                        <span className="font-mono-tech text-[10px] uppercase font-semibold text-main">
                          Plano antes de renderizar
                        </span>
                        {planBadge && (
                          <span
                            className="font-mono-tech text-[10px] px-1.5 py-0.5 rounded border border-subtle bg-panel"
                            style={{ color: planBadge.color }}
                          >
                            {planBadge.label}
                          </span>
                        )}
                      </div>

                      {parsedPlan.summary && (
                        <div className="px-3 pt-2 text-[11px] text-sec">
                          {parsedPlan.summary}
                        </div>
                      )}

                      <div className="p-2.5 space-y-1.5">
                        {parsedPlan.items.map((item, idx) => (
                          <div
                            key={`${item.title}-${idx}`}
                            className="px-2.5 py-2 rounded-[4px] border border-subtle bg-panel flex flex-wrap items-center justify-between gap-2 text-xs"
                          >
                            <div className="min-w-0">
                              <div className="font-medium text-main truncate">
                                {idx + 1}. {item.title}
                              </div>
                              {item.notes && (
                                <div className="text-[11px] text-sec mt-0.5">
                                  {item.notes}
                                </div>
                              )}
                            </div>
                            <div className="flex items-center gap-1.5 font-mono-tech text-[10px] text-sec shrink-0">
                              {item.start && item.end && (
                                <span className="px-1.5 py-0.5 rounded bg-elevated border border-subtle">
                                  {item.start} - {item.end}
                                </span>
                              )}
                              {item.format && (
                                <span className="px-1.5 py-0.5 rounded bg-elevated border border-subtle text-accent">
                                  {item.format}
                                </span>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>

                      {/* Production Option Chips (editable while pending) */}
                      {(() => {
                        const first = parsedPlan.items[0] ?? ({} as EditPlanItem);
                        const hasMotion = parsedPlan.items.some(
                          (it) => Array.isArray(it.overlays) && it.overlays.length > 0
                        );
                        const currentMotion: MotionTheme =
                          first.motionTheme ?? (hasMotion ? 'kinetic_type' : 'none');
                        const nextMotion =
                          MOTION_THEME_ORDER[
                            (MOTION_THEME_ORDER.indexOf(currentMotion) + 1) %
                              MOTION_THEME_ORDER.length
                          ];

                        const currentGrade: ColorGradePreset = first.colorGrade ?? 'natural';
                        const nextGrade =
                          COLOR_GRADE_ORDER[
                            (COLOR_GRADE_ORDER.indexOf(currentGrade) + 1) %
                              COLOR_GRADE_ORDER.length
                          ];

                        const captionsMode: 'off' | 'clean' | 'highlight' = !first.dynamicCaptions
                          ? 'off'
                          : first.captionStyle === 'kinetic_highlight' ||
                              first.captionStyle === 'pop_yellow'
                            ? 'highlight'
                            : 'clean';

                        const captionsLabel =
                          captionsMode === 'off'
                            ? 'Legendas: Off'
                            : captionsMode === 'clean'
                              ? 'Legendas: Limpa'
                              : 'Legendas: Destaque';

                        const isDraft = first.renderQuality === 'draft';

                        const basicChips: Array<{
                          key: string;
                          label: string;
                          active: boolean;
                          onClick: () => EditPlanItem[];
                        }> = [
                          {
                            key: 'jump-cuts',
                            label: 'Cortar Silêncios',
                            active: Boolean(first.removeSilences),
                            onClick: () =>
                              parsedPlan.items.map((it) => ({
                                ...it,
                                removeSilences: !first.removeSilences,
                              })),
                          },
                          {
                            key: 'voice-enhance',
                            label: 'Voz de Estúdio',
                            active: Boolean(first.voiceEnhance),
                            onClick: () =>
                              parsedPlan.items.map((it) => ({
                                ...it,
                                voiceEnhance: !first.voiceEnhance,
                              })),
                          },
                          {
                            key: 'auto-reframe',
                            label: 'Auto-Enquadrar 9:16',
                            active: Boolean(first.autoReframe),
                            onClick: () =>
                              parsedPlan.items.map((it) => ({
                                ...it,
                                autoReframe: !first.autoReframe,
                              })),
                          },
                          {
                            key: 'captions',
                            label: captionsLabel,
                            active: captionsMode !== 'off',
                            onClick: () => {
                              if (captionsMode === 'off') {
                                const nextStyle: CaptionStyle = 'whisper_clean';
                                return parsedPlan.items.map((it) => ({
                                  ...it,
                                  dynamicCaptions: true,
                                  captionStyle: nextStyle,
                                }));
                              }
                              if (captionsMode === 'clean') {
                                const nextStyle: CaptionStyle = 'kinetic_highlight';
                                return parsedPlan.items.map((it) => ({
                                  ...it,
                                  dynamicCaptions: true,
                                  captionStyle: nextStyle,
                                }));
                              }
                              return parsedPlan.items.map((it) => ({
                                ...it,
                                dynamicCaptions: false,
                              }));
                            },
                          },
                        ];

                        const proChips: Array<{
                          key: string;
                          label: string;
                          active: boolean;
                          onClick: () => EditPlanItem[];
                        }> = [
                          {
                            key: 'punch-in',
                            label: 'Punch-in',
                            active: Boolean(first.punchInCuts),
                            onClick: () =>
                              parsedPlan.items.map((it) => ({
                                ...it,
                                punchInCuts: !first.punchInCuts,
                              })),
                          },
                          {
                            key: 'motion-theme',
                            label: `Motion: ${MOTION_THEME_LABELS[currentMotion]}`,
                            active: currentMotion !== 'none',
                            onClick: () =>
                              parsedPlan.items.map((it) => ({
                                ...it,
                                motionTheme: nextMotion,
                                overlays:
                                  nextMotion === 'none'
                                    ? undefined
                                    : it.overlays && it.overlays.length > 0
                                      ? it.overlays
                                      : [
                                          {
                                            type:
                                              nextMotion === 'highlight_slash'
                                                ? 'callout_badge'
                                                : 'hook_banner',
                                            text: it.title.slice(0, 32),
                                            startSec: 0,
                                            endSec: 2.4,
                                          },
                                        ],
                              })),
                          },
                          ...(captionsMode !== 'off'
                            ? [
                                {
                                  key: 'caption-size',
                                  label: `Tam: ${
                                    first.captionSize === 'sm'
                                      ? 'P'
                                      : first.captionSize === 'lg'
                                        ? 'G'
                                        : 'M'
                                  }`,
                                  active: true,
                                  onClick: () => {
                                    const cur: CaptionSize = first.captionSize ?? 'md';
                                    const next: CaptionSize =
                                      cur === 'sm' ? 'md' : cur === 'md' ? 'lg' : 'sm';
                                    return parsedPlan.items.map((it) => ({
                                      ...it,
                                      captionSize: next,
                                    }));
                                  },
                                },
                              ]
                            : []),
                          {
                            key: 'color-grade',
                            label: `Look: ${COLOR_GRADE_LABELS[currentGrade]}`,
                            active: currentGrade !== 'natural',
                            onClick: () =>
                              parsedPlan.items.map((it) => ({
                                ...it,
                                colorGrade: nextGrade,
                              })),
                          },
                          {
                            key: 'loudnorm',
                            label: 'Áudio -14 LUFS',
                            active: Boolean(first.normalizeAudio),
                            onClick: () =>
                              parsedPlan.items.map((it) => ({
                                ...it,
                                normalizeAudio: !first.normalizeAudio,
                              })),
                          },
                          {
                            key: 'draft-720p',
                            label: 'Rascunho 720p',
                            active: isDraft,
                            onClick: () =>
                              parsedPlan.items.map((it) => ({
                                ...it,
                                renderQuality: isDraft ? 'standard' : 'draft',
                              })),
                          },
                        ];

                        const showPro =
                          uiMode === 'pro' || Boolean(expandedAdvancedPlanIds[message.id]);
                        const visibleChips = showPro ? [...basicChips, ...proChips] : basicChips;

                        return (
                          <div className="px-2.5 pb-2.5 flex flex-wrap items-center gap-1.5">
                            {visibleChips.map((t) =>
                              message.plan_status === 'pending' ? (
                                <button
                                  key={t.key}
                                  type="button"
                                  onClick={() => void onUpdatePlan(message, t.onClick())}
                                  className={`px-2 py-1 rounded-[4px] border font-mono-tech text-[10px] cursor-pointer transition-colors ${
                                    t.active
                                      ? 'border-accent bg-accent-soft text-accent'
                                      : 'border-subtle bg-panel text-sec hover:text-main'
                                  }`}
                                >
                                  {t.active ? '✓ ' : '+ '}
                                  {t.label}
                                </button>
                              ) : t.active ? (
                                <span
                                  key={t.key}
                                  className="px-2 py-0.5 rounded-[4px] border border-subtle bg-panel font-mono-tech text-[9px] text-sec"
                                >
                                  ✓ {t.label}
                                </span>
                              ) : null
                            )}
                            {uiMode === 'simple' && message.plan_status === 'pending' && (
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedAdvancedPlanIds((prev) => ({
                                    ...prev,
                                    [message.id]: !prev[message.id],
                                  }))
                                }
                                className="px-2 py-1 rounded-[4px] text-[10px] font-mono-tech text-mut hover:text-main cursor-pointer bg-transparent border-0"
                              >
                                {showPro ? 'Ocultar avançados' : '⚙ Ajustes avançados'}
                              </button>
                            )}
                          </div>
                        );
                      })()}

                      {message.plan_status === 'pending' && (
                        <div className="px-3 py-2 border-t border-subtle flex flex-wrap items-center gap-2 bg-panel/60">
                          <button
                            type="button"
                            onClick={() => void onApprovePlan(message, parsedPlan.items)}
                            className="btn-accent !py-1.5"
                          >
                            <Check size={13} />
                            <span>Aprovar e Renderizar</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => void onRevisePlan(message)}
                            className="btn-tactile !py-1.5"
                          >
                            <span>Pedir Ajuste</span>
                          </button>
                          {exportFcpxmlUrl && (
                            <a
                              href={exportFcpxmlUrl}
                              download
                              className="btn-tactile !py-1.5 text-[11px] no-underline ml-auto"
                              title="Baixar corte editável para DaVinci Resolve / Premiere"
                            >
                              <span>Exportar FCPXML</span>
                            </a>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* Micro-buttons (Copiar, Editar, Refazer, Excluir) */}
                {!isEditing && (
                  <div className="flex items-center gap-1 opacity-75 sm:opacity-0 sm:group-hover:opacity-100 focus-within:opacity-100 transition-opacity px-0.5">
                    <button
                      type="button"
                      onClick={() => void handleCopy(message)}
                      className="p-1 rounded text-mut hover:text-main hover-elevated cursor-pointer"
                      title="Copiar"
                      aria-label="Copiar mensagem"
                    >
                      {copiedId === message.id ? <Check size={12} /> : <Copy size={12} />}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingMsgId(message.id);
                        setEditingMsgDraft(message.content);
                      }}
                      className="p-1 rounded text-mut hover:text-main hover-elevated cursor-pointer"
                      title="Editar"
                      aria-label="Editar mensagem"
                    >
                      <Edit3 size={12} />
                    </button>
                    {!isUser && (
                      <button
                        type="button"
                        onClick={() => void onRegenerateMessage(message)}
                        className="p-1 rounded text-mut hover:text-main hover-elevated cursor-pointer"
                        title="Refazer"
                        aria-label="Refazer resposta"
                      >
                        <RotateCcw size={12} />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void onDeleteMessage(message.id)}
                      className="p-1 rounded text-mut hover:text-[var(--status-err)] hover-elevated cursor-pointer"
                      title="Excluir"
                      aria-label="Excluir mensagem"
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                )}
              </article>
            );
          })
        )}
        {sending && (
          <article className="flex flex-col gap-1.5 max-w-3xl mr-auto items-start w-full">
            <div className="flex items-center gap-2 px-0.5">
              <span className="font-mono-tech text-[10px] uppercase font-semibold tracking-wider text-sec">
                Agente
              </span>
              <span className="font-mono-tech text-[10px] text-accent">
                executando...
              </span>
            </div>
            <div className="rounded-[6px] border border-subtle bg-panel px-3.5 py-2.5 w-full space-y-2">
              {streamingTasks && streamingTasks.length > 0 ? (
                <div className="rounded-[5px] border border-subtle bg-base/70 p-2.5 space-y-1.5">
                  <div className="font-mono-tech text-[10px] uppercase text-mut">
                    Sub-agentes em execução
                  </div>
                  {streamingTasks.map((task) => (
                    <div
                      key={task.id}
                      className="flex items-center justify-between gap-2 text-xs font-mono-tech"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <TaskStatusGlyph status={task.status} />
                        <span
                          className={
                            task.status === 'completed'
                              ? 'text-main truncate'
                              : task.status === 'running'
                                ? 'text-accent truncate'
                                : 'text-sec truncate'
                          }
                        >
                          {task.label}
                        </span>
                      </div>
                      {task.detail && (
                        <span className="text-[10px] text-mut shrink-0">
                          {task.detail}
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              ) : (
                <div className="flex items-center gap-2 text-xs font-mono-tech text-sec">
                  <span className="w-2 h-2 rounded-full bg-accent pulse-dot" />
                  <span>Orquestrando ferramentas e sub-agentes...</span>
                </div>
              )}
            </div>
          </article>
        )}
        <div ref={feedEndRef} />
      </div>

      {/* Bottom Composer — Pure Chat Focus (No audio bar/timeline) */}
      <div className="px-3 sm:px-6 pb-3 sm:pb-4 pt-2 border-t border-subtle bg-base shrink-0 relative">
        {/* Autocomplete Popup (@ or /) */}
        {autocomplete && (
          <div
            className="absolute bottom-full left-3 sm:left-6 right-3 sm:right-6 mb-2 max-h-56 overflow-y-auto rounded-[6px] border border-strong bg-panel p-1.5 z-30"
            style={{ boxShadow: 'var(--shadow-popover)' }}
          >
            <div className="text-[10px] font-mono-tech uppercase text-mut px-2 py-1">
              {autocomplete.title}
            </div>
            {autocomplete.items.length === 0 ? (
              <div className="px-2 py-2 text-xs text-mut">
                {autocomplete.kind === 'workflow'
                  ? 'Nenhum fluxo correspondente.'
                  : 'Nenhum item na biblioteca deste motor.'}
              </div>
            ) : (
              <div className="space-y-0.5">
                {autocomplete.items.map((entry, idx) => {
                  const selected = idx === activeSuggestionIdx;
                  if (autocomplete.kind === 'workflow') {
                    const wf = entry as Workflow;
                    return (
                      <button
                        key={wf.id}
                        type="button"
                        onMouseDown={(e) => {
                          e.preventDefault();
                          applySuggestion(idx);
                        }}
                        className={`w-full text-left px-2.5 py-1.5 rounded-[4px] flex items-center justify-between gap-2 text-xs cursor-pointer ${
                          selected ? 'bg-accent-soft text-accent' : 'hover-elevated text-main'
                        }`}
                      >
                        <div className="min-w-0 truncate">
                          <span className="font-mono-tech font-semibold text-accent mr-2">
                            {wf.slash_command}
                          </span>
                          <span className="text-main">{wf.name}</span>
                        </div>
                        <span className="font-mono-tech text-[10px] text-mut shrink-0">
                          {wf.engine === 'editor' ? 'Editor' : 'Criador'}
                        </span>
                      </button>
                    );
                  }
                  const item = entry as LibraryItem;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onMouseDown={(e) => {
                        e.preventDefault();
                        applySuggestion(idx);
                      }}
                      className={`w-full text-left px-2.5 py-1.5 rounded-[4px] flex items-center justify-between gap-2 text-xs cursor-pointer ${
                        selected ? 'bg-accent-soft text-accent' : 'hover-elevated text-main'
                      }`}
                    >
                      <div className="min-w-0 truncate">
                        <span className="font-mono-tech font-semibold text-accent mr-2">
                          @{item.handle}
                        </span>
                        <span className="text-main">{item.name}</span>
                      </div>
                      <span className="font-mono-tech text-[10px] text-mut shrink-0">
                        {item.category}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Composer Card */}
        <div className="rounded-[6px] border border-strong bg-panel focus-within:border-accent transition-colors">
          <textarea
            ref={textareaRef}
            rows={2}
            value={draftText}
            onChange={(e) => {
              setAutocompleteDismissed(false);
              onDraftChange(e.target.value);
            }}
            onKeyDown={handleKeyDown}
            placeholder="Descreva o que deseja editar ou criar... Use @ para biblioteca ou / para fluxos"
            className="w-full bg-transparent px-3 pt-2.5 pb-1.5 text-sm text-main placeholder:text-[var(--text-muted)] focus:outline-none resize-none"
          />

          {/* Bottom Control Strip */}
          <div className="px-2.5 py-2 border-t border-subtle flex flex-wrap items-center justify-between gap-2">
            {/* Left Controls: Attach, Model, Submode */}
            <div className="flex flex-wrap items-center gap-1.5">
              <input
                ref={attachInputRef}
                type="file"
                onChange={(e) => void handleAttachChange(e)}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => attachInputRef.current?.click()}
                className="btn-tactile !p-1.5"
                title="Anexar vídeo ou arquivo na biblioteca"
                aria-label="Anexar arquivo"
              >
                <Paperclip size={13} />
              </button>

              <select
                value={selectedModel}
                onChange={(e) => onChangeModel(e.target.value)}
                aria-label="Selecionar modelo"
                className="btn-tactile !py-1 !px-2 font-mono-tech text-[11px] focus:outline-none"
              >
                {MODEL_OPTIONS.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    Modelo: {opt.label}
                  </option>
                ))}
              </select>

              <select
                value={activeSubmode}
                onChange={(e) => onChangeSubmode(e.target.value)}
                aria-label="Selecionar submodo"
                className="btn-tactile !py-1 !px-2 font-mono-tech text-[11px] focus:outline-none"
              >
                {engineMeta.submodes.map((sub) => (
                  <option key={sub.id} value={sub.id}>
                    Modo: {sub.label}
                  </option>
                ))}
              </select>

              {uiMode === 'pro' && (
                <select
                  value={tokenEconomy}
                  onChange={(e) => onChangeTokenEconomy(e.target.value as TokenEconomyMode)}
                  aria-label="Modo de economia de tokens"
                  title="Controla economia de tokens, cache de prompt e atalho local 0-token"
                  className="btn-tactile !py-1 !px-2 font-mono-tech text-[11px] focus:outline-none"
                >
                  <option value="ultra_eco">Eco ⚡</option>
                  <option value="balanced">Equilibrado</option>
                  <option value="quality">Qualidade</option>
                </select>
              )}
            </div>

            {/* Right Controls: Quick Submode Cycle (⇄) + ENVIAR / PARAR */}
            <div className="flex items-center gap-1.5 ml-auto">
              <button
                type="button"
                onClick={onCycleSubmode}
                className="btn-tactile !px-2 !py-1.5 font-mono-tech"
                title="Alternar submodo rápido (⇄)"
                aria-label="Alternar submodo"
              >
                <ArrowLeftRight size={13} />
              </button>

              {sending ? (
                <button
                  type="button"
                  onClick={onStopGenerating}
                  className="btn-tactile !py-1.5 !px-3 font-mono-tech text-[11px] !border-[var(--status-err)] !text-[var(--status-err)]"
                >
                  <Square size={11} />
                  <span>PARAR</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={!draftText.trim()}
                  onClick={() => void submitDraft()}
                  className="btn-accent !py-1.5 !px-3 font-mono-tech text-[11px]"
                >
                  <Send size={12} />
                  <span>ENVIAR</span>
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
