import { useCallback, useEffect, useRef, useState } from 'react';
import {
  isVideoItem,
  rigApi,
  type AgentStreamPayload,
  type CameraMove,
  type Conversation,
  type EditPlanItem,
  type EngineId,
  type EngineMeta,
  type FlowAssetKind,
  type FlowTransition,
  type LearnedStyleBlueprint,
  type LibraryItem,
  type LiveRenderPayload,
  type MemoryCategory,
  type MemoryItem,
  type MemoryScope,
  type Message,
  type MessageTask,
  type Preference,
  type PreviewMedia,
  type QueueSummary,
  type QuotaLimitsSetting,
  type RenderJob,
  type SystemTelemetryResponse,
  type TokenEconomyMode,
  type UiMode,
  type Workflow,
} from '../api/client';
import { ChatWorkspace } from '../components/ChatWorkspace';
import { LibraryModal } from '../components/LibraryModal';
import { MobileDrawer, MobileDrawerBackdrop } from '../components/MobileDrawer';
import type { PreferencesBatchPayload } from '../components/PreferencesModeCard';
import { RightPanel } from '../components/RightPanel';
import { Sidebar, type CategoryBucket } from '../components/Sidebar';
import { TranscriptCutModal } from '../components/TranscriptCutModal';

interface WorkbenchPageProps {
  activeEngine: EngineId;
  engineMeta: EngineMeta;
  selectedModel: string;
  tokenEconomy: TokenEconomyMode;
  uiMode?: UiMode;
  refreshTick: number;
  agentStream: AgentStreamPayload | null;
  liveRender: LiveRenderPayload | null;
  telemetry?: SystemTelemetryResponse | null;
  onUpdateQuotaPreset?: (preset: QuotaLimitsSetting) => Promise<void>;
  onCleanTemp?: () => Promise<void>;
  leftDrawerOpen: boolean;
  rightDrawerOpen: boolean;
  leftSidebarCollapsed?: boolean;
  desktopRightOpen?: boolean;
  onRightPanelActivityChange?: (hasActivity: boolean) => void;
  onSetDesktopRightOpen?: (open: boolean | null) => void;
  pendingSlashCommand: string | null;
  onConsumePendingSlash: () => void;
  onCloseDrawers: () => void;
  onChangeModel: (modelId: string) => void;
  onChangeTokenEconomy: (mode: TokenEconomyMode) => void;
  onOpenSettings: () => void;
  aiConnected?: boolean;
  onOpenOnboarding?: () => void;
  onToast: (message: string, kind?: 'info' | 'success' | 'error') => void;
}

const EMPTY_SUMMARY: QueueSummary = {
  total: 0,
  queued: 0,
  processing: 0,
  completed: 0,
  failed: 0,
  cancelled: 0,
};

export function WorkbenchPage({
  activeEngine,
  engineMeta,
  selectedModel,
  tokenEconomy,
  uiMode = 'simple',
  refreshTick,
  agentStream,
  liveRender,
  telemetry = null,
  onUpdateQuotaPreset,
  onCleanTemp,
  leftDrawerOpen,
  rightDrawerOpen,
  leftSidebarCollapsed = false,
  desktopRightOpen = true,
  onRightPanelActivityChange,
  onSetDesktopRightOpen,
  pendingSlashCommand,
  onConsumePendingSlash,
  onCloseDrawers,
  onChangeModel,
  onChangeTokenEconomy,
  onOpenSettings,
  aiConnected = false,
  onOpenOnboarding,
  onToast,
}: WorkbenchPageProps) {
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [libraryBuckets, setLibraryBuckets] = useState<Record<string, CategoryBucket>>({});
  const [allEngineLibrary, setAllEngineLibrary] = useState<LibraryItem[]>([]);
  const [workflows, setWorkflows] = useState<Workflow[]>([]);
  const [preferences, setPreferences] = useState<Preference[]>([]);
  const [memories, setMemories] = useState<MemoryItem[]>([]);
  const [queueItems, setQueueItems] = useState<RenderJob[]>([]);
  const [queueSummary, setQueueSummary] = useState<QueueSummary>(EMPTY_SUMMARY);
  const [previewMedia, setPreviewMedia] = useState<PreviewMedia | null>(null);
  const [draftText, setDraftText] = useState('');
  const [sending, setSending] = useState(false);
  const [streamingTasks, setStreamingTasks] = useState<MessageTask[] | null>(null);
  const [libraryModalOpen, setLibraryModalOpen] = useState(false);
  const [libraryModalCategory, setLibraryModalCategory] = useState('all');
  const [transcriptModalOpen, setTranscriptModalOpen] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const activeConvRef = useRef<string | null>(null);
  activeConvRef.current = activeConversationId;
  const previewRef = useRef<PreviewMedia | null>(null);
  previewRef.current = previewMedia;

  const loadLibrary = useCallback(async () => {
    try {
      const [bucketsEntries, fullRes] = await Promise.all([
        Promise.all(
          engineMeta.categories.map(async (cat) => {
            const res = await rigApi.listLibrary({
              engine: activeEngine,
              category: cat.id,
              limit: 5,
              offset: 0,
            });
            return [cat.id, { items: res.items, total: res.total }] as const;
          })
        ),
        rigApi.listLibrary({ engine: activeEngine, limit: 100, offset: 0 }),
      ]);
      const nextBuckets: Record<string, CategoryBucket> = {};
      for (const [key, val] of bucketsEntries) {
        nextBuckets[key] = val;
      }
      setLibraryBuckets(nextBuckets);
      setAllEngineLibrary(fullRes.items);
    } catch (err) {
      onToast(
        err instanceof Error ? err.message : 'Falha ao carregar bibliotecas.',
        'error'
      );
    }
  }, [activeEngine, engineMeta.categories, onToast]);

  const loadConversations = useCallback(async () => {
    try {
      const res = await rigApi.listConversations(activeEngine);
      setConversations(res.items);
      return res.items;
    } catch (err) {
      onToast(
        err instanceof Error ? err.message : 'Falha ao carregar conversas.',
        'error'
      );
      return [];
    }
  }, [activeEngine, onToast]);

  const loadConversationDetail = useCallback(async (conversationId: string) => {
    try {
      const detail = await rigApi.getConversation(conversationId);
      setMessages(detail.messages);
    } catch {
      setMessages([]);
    }
  }, []);

  const loadPreferences = useCallback(
    async (conversationId: string | null) => {
      try {
        const res = await rigApi.listPreferences(
          activeEngine,
          conversationId ?? undefined,
          conversationId ? 'merged' : 'global'
        );
        setPreferences(res.items);
      } catch {
        setPreferences([]);
      }
    },
    [activeEngine]
  );

  const loadMemories = useCallback(async () => {
    try {
      const res = await rigApi.listMemories(activeEngine);
      setMemories(res.memories);
    } catch {
      setMemories([]);
    }
  }, [activeEngine]);

  const loadQueue = useCallback(async () => {
    try {
      const res = await rigApi.listQueue({ engine: activeEngine });
      setQueueItems(res.items);
      setQueueSummary(res.summary);
      // Auto-load first completed rendered video when preview is empty
      if (!previewRef.current) {
        const firstReady = res.items.find(
          (job) => job.status === 'completed' && job.output_url
        );
        if (firstReady?.output_url) {
          setPreviewMedia({
            title: firstReady.title,
            url: firstReady.output_url,
            subtitle: `Exportação FFmpeg (${String(firstReady.params.format ?? '9:16')})`,
          });
        }
      }
    } catch {
      setQueueItems([]);
      setQueueSummary(EMPTY_SUMMARY);
    }
  }, [activeEngine]);

  const loadWorkflows = useCallback(async () => {
    try {
      const res = await rigApi.listWorkflows();
      setWorkflows(res.items);
    } catch {
      setWorkflows([]);
    }
  }, []);

  // Reset active selection strictly when switching engine
  useEffect(() => {
    let cancelled = false;
    setActiveConversationId(null);
    setMessages([]);
    setPreviewMedia(null);
    setStreamingTasks(null);
    setLibraryModalOpen(false);

    void (async () => {
      const [convItems] = await Promise.all([
        loadConversations(),
        loadLibrary(),
        loadWorkflows(),
        loadQueue(),
        loadMemories(),
      ]);
      if (cancelled) return;
      if (convItems.length > 0) {
        setActiveConversationId(convItems[0].id);
        await Promise.all([
          loadConversationDetail(convItems[0].id),
          loadPreferences(convItems[0].id),
        ]);
      } else {
        await loadPreferences(null);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [activeEngine]);

  // Refresh data when SSE emits updates
  useEffect(() => {
    if (refreshTick === 0) return;
    void loadConversations();
    void loadLibrary();
    void loadQueue();
    void loadWorkflows();
    void loadMemories();
    void loadPreferences(activeConvRef.current);
    if (activeConvRef.current) {
      void loadConversationDetail(activeConvRef.current);
    }
  }, [refreshTick]);

  // Update live inline sub-agent tasks from SSE agent:stream
  useEffect(() => {
    if (!agentStream) return;
    if (agentStream.conversationId !== activeConvRef.current) return;
    if (agentStream.phase === 'started' || agentStream.phase === 'task' || agentStream.phase === 'delta') {
      setStreamingTasks(agentStream.tasks);
    } else if (agentStream.phase === 'done' || agentStream.phase === 'error') {
      setStreamingTasks(null);
    }
  }, [agentStream]);

  // Auto-load live rendered output into preview player when a render completes for the active engine
  useEffect(() => {
    if (!liveRender) return;
    if (liveRender.engine !== activeEngine) return;
    if (liveRender.stage === 'concluido' && liveRender.outputUrl) {
      setPreviewMedia({
        title: liveRender.title,
        url: liveRender.outputUrl,
        subtitle: `Renderizado ao vivo (${liveRender.format})`,
      });
    }
  }, [liveRender, activeEngine]);

  // Handle "Executar no Chat" handoff from WorkflowsPage
  useEffect(() => {
    if (!pendingSlashCommand) return;
    setDraftText(`${pendingSlashCommand} `);
    onConsumePendingSlash();
  }, [pendingSlashCommand, onConsumePendingSlash]);

  const activeConversation =
    conversations.find((c) => c.id === activeConversationId) ?? null;

  async function selectConversation(conversationId: string) {
    setActiveConversationId(conversationId);
    setStreamingTasks(null);
    await Promise.all([
      loadConversationDetail(conversationId),
      loadPreferences(conversationId),
    ]);
  }

  async function startNewConversation() {
    try {
      const created = await rigApi.createConversation({
        engine: activeEngine,
        title:
          activeEngine === 'editor'
            ? 'Nova Sessão de Edição'
            : 'Nova Sessão Criadora',
        submode: engineMeta.submodes[0]?.id,
      });
      await loadConversations();
      setActiveConversationId(created.id);
      setMessages([]);
      setStreamingTasks(null);
      await loadPreferences(created.id);
      onToast('Nova conversa criada.', 'info');
    } catch (err) {
      onToast(
        err instanceof Error ? err.message : 'Erro ao criar conversa.',
        'error'
      );
    }
  }

  async function deleteConversation(conversationId: string) {
    try {
      await rigApi.deleteConversation(conversationId);
      const remaining = await loadConversations();
      if (activeConversationId === conversationId) {
        const nextId = remaining[0]?.id ?? null;
        setActiveConversationId(nextId);
        if (nextId) {
          await Promise.all([loadConversationDetail(nextId), loadPreferences(nextId)]);
        } else {
          setMessages([]);
          await loadPreferences(null);
        }
      }
      onToast('Conversa removida.', 'info');
    } catch (err) {
      onToast(
        err instanceof Error ? err.message : 'Erro ao excluir conversa.',
        'error'
      );
    }
  }

  async function handleSendMessage(rawContent: string) {
    const controller = new AbortController();
    abortRef.current = controller;
    setSending(true);
    setStreamingTasks([]);

    try {
      let conv = activeConversation;
      if (!conv) {
        const autoTitle = rawContent.slice(0, 48).trim() || 'Nova Sessão';
        conv = await rigApi.createConversation({
          engine: activeEngine,
          title: autoTitle,
          submode: engineMeta.submodes[0]?.id,
        });
        setActiveConversationId(conv.id);
        activeConvRef.current = conv.id;
      }

      setDraftText('');
      const result = await rigApi.sendAgentChat(
        conv.id,
        { content: rawContent, model: selectedModel },
        controller.signal
      );

      await loadConversationDetail(conv.id);
      void loadConversations();
      void loadPreferences(conv.id);
      void loadWorkflows();

      if (result.providerUsed !== 'local-pipeline') {
        onToast('Resposta concluída.', 'info');
      }
    } catch (err) {
      if ((err as Error).name === 'AbortError') {
        onToast('Execução interrompida.', 'info');
      } else {
        onToast(
          err instanceof Error ? err.message : 'Erro ao enviar mensagem.',
          'error'
        );
      }
      if (activeConvRef.current) {
        void loadConversationDetail(activeConvRef.current);
      }
    } finally {
      abortRef.current = null;
      setSending(false);
      setStreamingTasks(null);
    }
  }

  function handleStopGenerating() {
    abortRef.current?.abort();
    if (activeConvRef.current) {
      void rigApi.abortAgentChat(activeConvRef.current).catch(() => {});
    }
  }

  function handleInsertHandle(item: LibraryItem) {
    setDraftText((prev) => {
      const sep = prev && !/\s$/.test(prev) ? ' ' : '';
      return `${prev}${sep}@${item.handle} `;
    });
    if (item.file_url && isVideoItem(item)) {
      const catLabel = engineMeta.categories.find((c) => c.id === item.category)?.label;
      setPreviewMedia({
        title: item.name,
        url: item.file_url,
        handle: `@${item.handle}`,
        subtitle: catLabel,
      });
    }
    onToast(`@${item.handle} inserido no chat.`, 'info');
  }

  async function handleUploadAttachment(file: File) {
    const targetCategory =
      activeEngine === 'editor' ? 'raw_videos' : 'assets_gameplays';
    try {
      const formData = new FormData();
      formData.append('engine', activeEngine);
      formData.append('category', targetCategory);
      formData.append('name', file.name.replace(/\.[^.]+$/, '') || file.name);
      formData.append('file', file);
      const uploaded = await rigApi.uploadLibraryFile(formData);
      await loadLibrary();
      handleInsertHandle(uploaded);
      onToast(`Arquivo enviado como @${uploaded.handle}`, 'success');
    } catch (err) {
      onToast(
        err instanceof Error ? err.message : 'Erro ao anexar arquivo.',
        'error'
      );
    }
  }

  async function handleChangeSubmode(submodeId: string) {
    if (!activeConversation) {
      try {
        const created = await rigApi.createConversation({
          engine: activeEngine,
          title:
            activeEngine === 'editor'
              ? 'Nova Sessão de Edição'
              : 'Nova Sessão Criadora',
          submode: submodeId,
        });
        await loadConversations();
        setActiveConversationId(created.id);
      } catch (err) {
        onToast(
          err instanceof Error ? err.message : 'Erro ao definir submodo.',
          'error'
        );
      }
      return;
    }
    try {
      await rigApi.updateConversation(activeConversation.id, { submode: submodeId });
      await loadConversations();
    } catch (err) {
      onToast(
        err instanceof Error ? err.message : 'Erro ao alterar submodo.',
        'error'
      );
    }
  }

  function handleCycleSubmode() {
    const list = engineMeta.submodes;
    if (list.length === 0) return;
    const currentId = activeConversation?.submode ?? list[0].id;
    const currentIdx = list.findIndex((s) => s.id === currentId);
    const next = list[(currentIdx + 1) % list.length];
    void handleChangeSubmode(next.id);
    onToast(`Submodo: ${next.label}`, 'info');
  }

  async function handleRenameConversation(title: string) {
    if (!activeConversation) return;
    try {
      await rigApi.updateConversation(activeConversation.id, { title });
      await loadConversations();
    } catch (err) {
      onToast(
        err instanceof Error ? err.message : 'Erro ao renomear conversa.',
        'error'
      );
    }
  }

  async function handleSaveConversationAsWorkflow(payload: {
    name: string;
    slash_command: string;
    description: string;
  }) {
    if (!activeConversation) return;
    try {
      const created = await rigApi.createWorkflowFromConversation(
        activeConversation.id,
        payload
      );
      await loadWorkflows();
      onToast(`Fluxo ${created.slash_command} salvo com sucesso.`, 'success');
    } catch (err) {
      onToast(
        err instanceof Error ? err.message : 'Erro ao salvar fluxo.',
        'error'
      );
    }
  }

  async function handleUpdateMessageContent(messageId: string, content: string) {
    if (!activeConversation) return;
    try {
      const updated = await rigApi.updateMessage(activeConversation.id, messageId, {
        content,
      });
      setMessages((prev) => prev.map((m) => (m.id === messageId ? updated : m)));
      onToast('Mensagem atualizada.', 'success');
    } catch (err) {
      onToast(
        err instanceof Error ? err.message : 'Erro ao editar mensagem.',
        'error'
      );
    }
  }

  async function handleDeleteMessage(messageId: string) {
    if (!activeConversation) return;
    try {
      await rigApi.deleteMessage(activeConversation.id, messageId);
      setMessages((prev) => prev.filter((m) => m.id !== messageId));
      void loadConversations();
    } catch (err) {
      onToast(
        err instanceof Error ? err.message : 'Erro ao excluir mensagem.',
        'error'
      );
    }
  }

  async function handleRegenerateMessage(message: Message) {
    if (!activeConversation) return;
    const idx = messages.findIndex((m) => m.id === message.id);
    const prevUser =
      idx > 0
        ? [...messages.slice(0, idx)].reverse().find((m) => m.role === 'user')
        : null;
    if (!prevUser) {
      onToast('Não há mensagem do usuário anterior para refazer.', 'info');
      return;
    }
    try {
      await rigApi.deleteMessage(activeConversation.id, message.id);
      await handleSendMessage(prevUser.content);
    } catch (err) {
      onToast(
        err instanceof Error ? err.message : 'Erro ao refazer resposta.',
        'error'
      );
    }
  }

  async function handleApprovePlan(message: Message) {
    if (!activeConversation) return;
    try {
      const result = await rigApi.approvePlan(activeConversation.id, message.id);
      setMessages((prev) =>
        prev.map((m) => (m.id === message.id ? result.message : m))
      );
      await loadQueue();
      onToast(
        `${result.jobs.length} item(s) aprovado(s) e iniciado(s) na fila FFmpeg.`,
        'success'
      );
    } catch (err) {
      onToast(
        err instanceof Error ? err.message : 'Erro ao aprovar plano.',
        'error'
      );
    }
  }

  async function handleRevisePlan(message: Message) {
    if (!activeConversation) return;
    try {
      const updatedMsg = await rigApi.updateMessage(activeConversation.id, message.id, {
        plan_status: 'revised',
      });
      setMessages((prev) => prev.map((m) => (m.id === message.id ? updatedMsg : m)));
      onToast('Plano marcado para ajuste. Descreva as mudanças no chat.', 'info');
    } catch (err) {
      onToast(
        err instanceof Error ? err.message : 'Erro ao atualizar plano.',
        'error'
      );
    }
  }

  async function handleAddPreference(key: string, value: string) {
    try {
      await rigApi.putPreferences({
        engine: activeEngine,
        conversation_id: activeConversationId,
        preferences: { [key]: value },
      });
      await loadPreferences(activeConversationId);
      onToast(`Preferência "${key}" salva.`, 'success');
    } catch (err) {
      onToast(
        err instanceof Error ? err.message : 'Erro ao salvar preferência.',
        'error'
      );
    }
  }

  async function handleSavePreferencesBatch(prefs: PreferencesBatchPayload) {
    try {
      await rigApi.putPreferences({
        engine: activeEngine,
        conversation_id: activeConversationId,
        preferences: { ...prefs },
      });
      await rigApi.createMemory({
        engine: activeEngine,
        category: 'preference',
        key: 'jeito_edicao',
        content: `Preferências rápidas: corte=${prefs.tipo_corte}, legenda=${prefs.legenda}, tam=${prefs.tamanho_legenda}, visual=${prefs.efeitos}, formato=${prefs.formato}, lufs=${prefs.audio_lufs}`,
        pinned: true,
      });
      await Promise.all([loadPreferences(activeConversationId), loadMemories()]);
      onToast('Preferências rápidas salvas no painel direito e na Memória Longa.', 'success');
    } catch (err) {
      onToast(
        err instanceof Error ? err.message : 'Erro ao salvar preferências rápidas.',
        'error'
      );
    }
  }

  async function handleLearnVideoStyle(payload: {
    file_id?: string;
    style_name?: string;
  }): Promise<{ blueprint: LearnedStyleBlueprint } | null> {
    try {
      const res = await rigApi.learnVideoStyle({
        engine: activeEngine,
        file_id: payload.file_id,
        style_name: payload.style_name,
        save_as_skill: false,
      });
      await loadMemories();
      onToast(
        `Hábito "${res.blueprint.styleKey}" salvo na Memória Longa (0 tokens).`,
        'success'
      );
      return { blueprint: res.blueprint };
    } catch (err) {
      onToast(
        err instanceof Error ? err.message : 'Erro ao analisar vídeo com sub-agentes.',
        'error'
      );
      return null;
    }
  }

  async function handleForgeSkill(payload: {
    name: string;
    source_memory_key?: string;
    preset?: Record<string, unknown>;
    description?: string;
  }): Promise<LibraryItem | null> {
    try {
      const res = await rigApi.forgeSkill({
        engine: activeEngine,
        name: payload.name,
        source_memory_key: payload.source_memory_key,
        preset: payload.preset,
        description: payload.description,
        conversation_id: activeConversationId ?? undefined,
      });
      await loadLibrary();
      onToast(`Skill @${res.item.handle} criada sob demanda!`, 'success');
      return res.item;
    } catch (err) {
      onToast(
        err instanceof Error ? err.message : 'Erro ao criar skill sob demanda.',
        'error'
      );
      return null;
    }
  }

  async function handleUpdatePreference(id: string, value: string) {
    try {
      await rigApi.patchPreference(id, value);
      await loadPreferences(activeConversationId);
      onToast('Preferência atualizada.', 'success');
    } catch (err) {
      onToast(
        err instanceof Error ? err.message : 'Erro ao atualizar preferência.',
        'error'
      );
    }
  }

  async function handleDeletePreference(id: string) {
    try {
      await rigApi.deletePreference(id);
      await loadPreferences(activeConversationId);
    } catch (err) {
      onToast(
        err instanceof Error ? err.message : 'Erro ao remover preferência.',
        'error'
      );
    }
  }

  async function handleAddMemory(payload: {
    engine: MemoryScope;
    category: MemoryCategory;
    key: string;
    content: string;
    pinned?: boolean;
  }) {
    try {
      await rigApi.createMemory(payload);
      await loadMemories();
      onToast(`Memória "${payload.key}" salva.`, 'success');
    } catch (err) {
      onToast(
        err instanceof Error ? err.message : 'Erro ao salvar memória.',
        'error'
      );
    }
  }

  async function handleUpdateMemory(
    id: string,
    patch: { pinned?: boolean; content?: string }
  ) {
    try {
      await rigApi.updateMemory(id, patch);
      await loadMemories();
    } catch (err) {
      onToast(
        err instanceof Error ? err.message : 'Erro ao atualizar memória.',
        'error'
      );
    }
  }

  async function handleDeleteMemory(id: string) {
    try {
      await rigApi.deleteMemory(id);
      await loadMemories();
    } catch (err) {
      onToast(
        err instanceof Error ? err.message : 'Erro ao remover memória.',
        'error'
      );
    }
  }

  async function handleUpdatePlan(message: Message, items: EditPlanItem[]) {
    if (!activeConversation) return;
    try {
      const existingPlan =
        message.plan && typeof message.plan === 'object' ? message.plan : {};
      const nextPlan = { ...existingPlan, items };
      const updatedMsg = await rigApi.updateMessage(activeConversation.id, message.id, {
        plan: nextPlan,
      });
      setMessages((prev) => prev.map((m) => (m.id === message.id ? updatedMsg : m)));
    } catch (err) {
      onToast(
        err instanceof Error ? err.message : 'Erro ao atualizar opções do plano.',
        'error'
      );
    }
  }

  async function handleReviewJob(
    jobId: string,
    reviewStatus: 'approved' | 'needs_revision'
  ) {
    try {
      await rigApi.updateQueueJob(jobId, { review_status: reviewStatus });
      await loadQueue();
      onToast(
        reviewStatus === 'approved' ? 'Clipe aprovado.' : 'Clipe marcado para revisão.',
        'info'
      );
    } catch (err) {
      onToast(
        err instanceof Error ? err.message : 'Erro ao revisar item.',
        'error'
      );
    }
  }

  async function handleRetryJob(jobId: string) {
    try {
      await rigApi.updateQueueJob(jobId, {
        status: 'queued',
        progress: 0,
        error_message: null,
      });
      await loadQueue();
      onToast('Job reenviado para a fila FFmpeg.', 'info');
    } catch (err) {
      onToast(
        err instanceof Error ? err.message : 'Erro ao reenviar job.',
        'error'
      );
    }
  }

  async function handleDeleteJob(jobId: string) {
    try {
      await rigApi.deleteQueueJob(jobId);
      await loadQueue();
    } catch (err) {
      onToast(
        err instanceof Error ? err.message : 'Erro ao remover job da fila.',
        'error'
      );
    }
  }

  async function handleCreateFlowAsset(payload: {
    kind: FlowAssetKind;
    prompt: string;
    title?: string;
    aspect?: '9:16' | '16:9' | '1:1';
  }) {
    try {
      const res = await rigApi.createFlowAsset({
        engine: activeEngine,
        kind: payload.kind,
        prompt: payload.prompt,
        title: payload.title,
        aspect: payload.aspect,
      });
      await loadLibrary();
      setPreviewMedia({
        title: res.item.name,
        url: res.fileUrl,
        handle: `@${res.item.handle}`,
        subtitle:
          res.source === 'gemini'
            ? 'Flow Studio • Gemini'
            : 'Flow Studio • SVG editorial local',
      });
      onToast(
        `Asset @${res.item.handle} gerado (${res.source === 'gemini' ? 'Gemini' : 'SVG editorial local'}).`,
        'success'
      );
    } catch (err) {
      onToast(
        err instanceof Error ? err.message : 'Erro ao gerar asset no Flow Studio.',
        'error'
      );
    }
  }

  async function handleUpdateJobCamera(jobId: string, cameraMove: CameraMove) {
    try {
      await rigApi.updateQueueJob(jobId, { params: { cameraMove } });
      await loadQueue();
      onToast(`Movimento de câmera atualizado: ${cameraMove}.`, 'info');
    } catch (err) {
      onToast(
        err instanceof Error ? err.message : 'Erro ao atualizar câmera.',
        'error'
      );
    }
  }

  async function handleCaptureLastFrame(jobId: string) {
    try {
      const res = await rigApi.captureLastFrame(jobId);
      await loadLibrary();
      onToast(`Frame capturado como @${res.item.handle}.`, 'success');
    } catch (err) {
      onToast(
        err instanceof Error ? err.message : 'Erro ao capturar último frame.',
        'error'
      );
    }
  }

  async function handleStitchSceneBuilder(payload: {
    jobIds: string[];
    transition: FlowTransition;
    format: '9:16' | '16:9' | '1:1';
  }) {
    try {
      const res = await rigApi.stitchQueue({
        engine: activeEngine,
        jobIds: payload.jobIds,
        transition: payload.transition,
        format: payload.format,
      });
      await Promise.all([loadQueue(), loadLibrary()]);
      if (res.outputUrl) {
        setPreviewMedia({
          title: res.job.title,
          url: res.outputUrl,
          subtitle: `Sequência Flow (${res.clipCount} cenas • ${Math.round(res.durationSec)}s)`,
        });
      }
      onToast(
        `Sequência costurada (${res.clipCount} cenas • ${Math.round(res.durationSec)}s).`,
        'success'
      );
    } catch (err) {
      onToast(
        err instanceof Error ? err.message : 'Erro ao costurar sequência.',
        'error'
      );
    }
  }

  const activeVideoForTranscript =
    allEngineLibrary.find(
      (it) =>
        isVideoItem(it) &&
        ((previewMedia?.handle && `@${it.handle}` === previewMedia.handle) ||
          (previewMedia?.url && it.file_url === previewMedia.url))
    ) ??
    allEngineLibrary.find((it) => isVideoItem(it)) ??
    null;

  const exportFcpxmlUrl =
    queueItems.length > 0 ? rigApi.getQueueExportUrl(activeEngine, 'fcpxml') : null;

  const activeLiveRender =
    liveRender && liveRender.engine === activeEngine ? liveRender : null;
  const hasRightActivity = Boolean(
    previewMedia ||
      activeLiveRender ||
      (streamingTasks && streamingTasks.length > 0) ||
      queueItems.length > 0
  );
  const prevActivityRef = useRef(hasRightActivity);

  useEffect(() => {
    onRightPanelActivityChange?.(hasRightActivity);
    if (!prevActivityRef.current && hasRightActivity) {
      onSetDesktopRightOpen?.(null);
    }
    prevActivityRef.current = hasRightActivity;
  }, [hasRightActivity, onRightPanelActivityChange, onSetDesktopRightOpen]);

  const isSimple = uiMode === 'simple';

  return (
    <section className="h-full flex relative overflow-hidden">
      <MobileDrawerBackdrop
        open={leftDrawerOpen || rightDrawerOpen}
        onClose={onCloseDrawers}
      />

      <MobileDrawer
        side="left"
        open={leftDrawerOpen}
        compact={isSimple}
        desktopHidden={isSimple && leftSidebarCollapsed}
        onClose={onCloseDrawers}
      >
        <Sidebar
          activeEngine={activeEngine}
          engineMeta={engineMeta}
          uiMode={uiMode}
          libraryBuckets={libraryBuckets}
          libraryTotal={allEngineLibrary.length}
          queueTotal={queueSummary.total}
          telemetry={telemetry}
          onUpdateQuotaPreset={onUpdateQuotaPreset}
          onCleanTemp={onCleanTemp}
          conversations={conversations}
          activeConversationId={activeConversationId}
          onResetHome={() => {
            setActiveConversationId(null);
            setMessages([]);
            setStreamingTasks(null);
          }}
          onNewConversation={() => void startNewConversation()}
          onSelectConversation={(id) => void selectConversation(id)}
          onDeleteConversation={(id) => void deleteConversation(id)}
          onOpenLibraryModal={(catId) => {
            setLibraryModalCategory(catId);
            setLibraryModalOpen(true);
          }}
          onOpenQueue={() => {
            onSetDesktopRightOpen?.(true);
          }}
          onInsertHandle={handleInsertHandle}
          onOpenSettings={onOpenSettings}
          onCloseMobile={onCloseDrawers}
        />
      </MobileDrawer>

      <ChatWorkspace
        activeEngine={activeEngine}
        engineMeta={engineMeta}
        conversation={activeConversation}
        messages={messages}
        libraryItems={allEngineLibrary}
        workflows={workflows}
        selectedModel={selectedModel}
        tokenEconomy={tokenEconomy}
        uiMode={uiMode}
        exportFcpxmlUrl={exportFcpxmlUrl}
        draftText={draftText}
        sending={sending}
        streamingTasks={streamingTasks}
        onDraftChange={setDraftText}
        onSendMessage={handleSendMessage}
        onStopGenerating={handleStopGenerating}
        onChangeModel={onChangeModel}
        onChangeTokenEconomy={onChangeTokenEconomy}
        onChangeSubmode={(sub) => void handleChangeSubmode(sub)}
        onCycleSubmode={handleCycleSubmode}
        onRenameConversation={handleRenameConversation}
        onSaveConversationAsWorkflow={handleSaveConversationAsWorkflow}
        onSavePreferencesBatch={handleSavePreferencesBatch}
        onLearnVideoStyle={handleLearnVideoStyle}
        onForgeSkill={handleForgeSkill}
        onUpdateMessageContent={handleUpdateMessageContent}
        onDeleteMessage={handleDeleteMessage}
        onRegenerateMessage={handleRegenerateMessage}
        onUpdatePlan={handleUpdatePlan}
        onApprovePlan={(message) => handleApprovePlan(message)}
        onRevisePlan={handleRevisePlan}
        onUploadAttachment={handleUploadAttachment}
        aiConnected={aiConnected}
        onOpenOnboarding={onOpenOnboarding}
        liveRenderProgress={
          activeLiveRender
            ? {
                progress: activeLiveRender.progress,
                stageLabel: activeLiveRender.stageLabel,
                active:
                  activeLiveRender.status !== 'completed' &&
                  activeLiveRender.status !== 'failed' &&
                  activeLiveRender.stage !== 'concluido' &&
                  activeLiveRender.stage !== 'erro',
              }
            : null
        }
        readyPreviewUrl={previewMedia?.url ?? null}
        onWatchNow={() => {
          onSetDesktopRightOpen?.(true);
        }}
        onToast={onToast}
      />

      <MobileDrawer
        side="right"
        open={rightDrawerOpen}
        compact={isSimple}
        desktopHidden={isSimple && !desktopRightOpen}
        onClose={onCloseDrawers}
      >
        <RightPanel
          activeEngine={activeEngine}
          uiMode={uiMode}
          preferences={preferences}
          memories={memories}
          libraryItems={allEngineLibrary}
          previewMedia={previewMedia}
          liveRender={activeLiveRender}
          streamingTasks={streamingTasks}
          queueItems={queueItems}
          queueSummary={queueSummary}
          onAddPreference={handleAddPreference}
          onUpdatePreference={handleUpdatePreference}
          onDeletePreference={handleDeletePreference}
          onAddMemory={handleAddMemory}
          onUpdateMemory={handleUpdateMemory}
          onDeleteMemory={handleDeleteMemory}
          onCreateFlowAsset={handleCreateFlowAsset}
          onInsertHandle={handleInsertHandle}
          onReviewJob={handleReviewJob}
          onUpdateJobCamera={handleUpdateJobCamera}
          onCaptureLastFrame={handleCaptureLastFrame}
          onOpenTranscriptCutter={() => {
            if (!activeVideoForTranscript) {
              onToast('Envie ou selecione um vídeo primeiro para cortar pelo texto.', 'info');
              setLibraryModalOpen(true);
              return;
            }
            setTranscriptModalOpen(true);
          }}
          onStitchSceneBuilder={handleStitchSceneBuilder}
          onRetryJob={handleRetryJob}
          onDeleteJob={handleDeleteJob}
          onSelectPreview={setPreviewMedia}
          onOpenLibraryModal={() => {
            setLibraryModalCategory(
              activeEngine === 'editor' ? 'raw_videos' : 'assets_gameplays'
            );
            setLibraryModalOpen(true);
          }}
          onCloseMobile={onCloseDrawers}
          onCloseDesktopRight={
            isSimple ? () => onSetDesktopRightOpen?.(false) : undefined
          }
          onRequestFormat={(fmt) => {
            void handleAddPreference('formato', fmt);
            void handleSendMessage(`Re-exportar o vídeo atual no formato ${fmt}.`);
          }}
          onToast={onToast}
        />
      </MobileDrawer>

      <LibraryModal
        open={libraryModalOpen}
        initialCategory={libraryModalCategory}
        activeEngine={activeEngine}
        engineMeta={engineMeta}
        onClose={() => setLibraryModalOpen(false)}
        onInsertHandle={handleInsertHandle}
        onPreviewMedia={setPreviewMedia}
        onLibraryChanged={() => void loadLibrary()}
        onToast={onToast}
      />

      <TranscriptCutModal
        open={transcriptModalOpen}
        activeEngine={activeEngine}
        videoItem={activeVideoForTranscript}
        onClose={() => setTranscriptModalOpen(false)}
        onRenderedJob={async (msg) => {
          await loadQueue();
          onToast(msg, 'success');
        }}
        onToast={onToast}
      />
    </section>
  );
}
