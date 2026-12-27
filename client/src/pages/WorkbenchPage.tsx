import { useCallback, useEffect, useRef, useState } from 'react';
import {
  isVideoItem,
  rigApi,
  type Conversation,
  type EditPlanItem,
  type EngineId,
  type EngineMeta,
  type LibraryItem,
  type Message,
  type MessageTask,
  type Preference,
  type PreviewMedia,
  type QueueSummary,
  type RenderJob,
  type Workflow,
} from '../api/client';
import { ChatWorkspace } from '../components/ChatWorkspace';
import { LibraryModal } from '../components/LibraryModal';
import { MobileDrawer, MobileDrawerBackdrop } from '../components/MobileDrawer';
import { RightPanel } from '../components/RightPanel';
import { Sidebar, type CategoryBucket } from '../components/Sidebar';

interface WorkbenchPageProps {
  activeEngine: EngineId;
  engineMeta: EngineMeta;
  selectedModel: string;
  refreshTick: number;
  leftDrawerOpen: boolean;
  rightDrawerOpen: boolean;
  pendingSlashCommand: string | null;
  onConsumePendingSlash: () => void;
  onCloseDrawers: () => void;
  onChangeModel: (modelId: string) => void;
  onOpenSettings: () => void;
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
  refreshTick,
  leftDrawerOpen,
  rightDrawerOpen,
  pendingSlashCommand,
  onConsumePendingSlash,
  onCloseDrawers,
  onChangeModel,
  onOpenSettings,
  onToast,
}: WorkbenchPageProps) {
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [libraryBuckets, setLibraryBuckets] = useState<Record<string, CategoryBucket>>({});
  const [allEngineLibrary, setAllEngineLibrary] = useState<LibraryItem[]>([]);
  const [workflows, setWorkflows] = useState<Workflow[]>([]);
  const [preferences, setPreferences] = useState<Preference[]>([]);
  const [queueItems, setQueueItems] = useState<RenderJob[]>([]);
  const [queueSummary, setQueueSummary] = useState<QueueSummary>(EMPTY_SUMMARY);
  const [previewMedia, setPreviewMedia] = useState<PreviewMedia | null>(null);
  const [draftText, setDraftText] = useState('');
  const [sending, setSending] = useState(false);
  const [libraryModalOpen, setLibraryModalOpen] = useState(false);
  const [libraryModalCategory, setLibraryModalCategory] = useState('all');

  const abortRef = useRef<AbortController | null>(null);
  const activeConvRef = useRef<string | null>(null);
  activeConvRef.current = activeConversationId;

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

  const loadQueue = useCallback(async () => {
    try {
      const res = await rigApi.listQueue({ engine: activeEngine });
      setQueueItems(res.items);
      setQueueSummary(res.summary);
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
    setLibraryModalOpen(false);

    void (async () => {
      const [convItems] = await Promise.all([
        loadConversations(),
        loadLibrary(),
        loadWorkflows(),
        loadQueue(),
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
    void loadPreferences(activeConvRef.current);
    if (activeConvRef.current) {
      void loadConversationDetail(activeConvRef.current);
    }
  }, [refreshTick]);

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

  function buildAgentReply(
    prompt: string,
    conv: Conversation
  ): { content: string; tasks: MessageTask[] | null; plan: unknown | null; matchedWorkflow: Workflow | null } {
    const trimmed = prompt.trim();
    const matchedWorkflow = trimmed.startsWith('/')
      ? workflows.find(
          (wf) =>
            trimmed === wf.slash_command ||
            trimmed.startsWith(`${wf.slash_command} `)
        ) ?? null
      : null;

    if (matchedWorkflow) {
      const tasks: MessageTask[] = matchedWorkflow.steps.map((step, idx) => ({
        id: `wf-step-${idx + 1}`,
        label: step.tool ? `${step.tool} — ${step.label}` : step.label,
        status: idx === 0 ? 'completed' : 'pending',
        detail: idx === 0 ? 'pronto' : 'Fase 3',
      }));

      const planItems: EditPlanItem[] = matchedWorkflow.steps
        .filter((step) => step.label.trim().length > 0)
        .map((step) => ({
          title: step.label,
          format: conv.engine === 'editor' ? '9:16' : '1080p',
          notes: step.tool ? `Ferramenta: ${step.tool}` : 'Etapa configurada no fluxo',
        }));

      return {
        matchedWorkflow,
        tasks,
        plan: {
          summary: `Fluxo ${matchedWorkflow.slash_command} carregado para aprovação antes de enviar à fila.`,
          items: planItems.length > 0 ? planItems : [{ title: matchedWorkflow.name, format: '9:16' }],
        },
        content: `Fluxo ${matchedWorkflow.slash_command} (${matchedWorkflow.name}) preparado no ${engineMeta.label}.\n\nRevise o plano abaixo e clique em "Aprovar e Renderizar" para enfileirar as etapas no SQLite. A execução automática por LLM (BYOA) e FFmpeg/Whisper será ativada na Fase 3.`,
      };
    }

    const handles = Array.from(trimmed.matchAll(/@([a-zA-Z0-9_-]+)/g)).map(
      (m) => `@${m[1]}`
    );
    const wantsPlan = /(plano|cortes?|shorts?|roteiro|cenas?|editar|criar|gerar)/i.test(
      trimmed
    );

    const tasks: MessageTask[] = [
      { id: 't-ctx', label: 'ler_contexto_e_preferencias', status: 'completed', detail: 'OK' },
      ...(handles.length > 0
        ? [
            {
              id: 't-lib',
              label: `referenciar_biblioteca (${handles.join(', ')})`,
              status: 'completed' as const,
              detail: `${handles.length} item(s)`,
            },
          ]
        : []),
      {
        id: 't-byoa',
        label: 'aguardar_motor_byoa_ffmpeg',
        status: 'pending',
        detail: 'Fase 3',
      },
    ];

    const plan = wantsPlan
      ? {
          summary:
            'Esboço estrutural da sessão (exemplo de aprovação da Fase 2). Ao aprovar, os itens vão para a fila real no SQLite.',
          items:
            conv.engine === 'editor'
              ? [
                  {
                    title: 'Corte #1 — Gancho principal',
                    start: '00:00:15',
                    end: '00:01:02',
                    format: '9:16',
                    notes: handles.length > 0 ? `Baseado em ${handles[0]}` : 'Legenda dinâmica',
                  },
                  {
                    title: 'Corte #2 — Desenvolvimento',
                    start: '00:04:10',
                    end: '00:04:58',
                    format: '9:16',
                    notes: 'Remoção de silêncios (-32dB)',
                  },
                ]
              : [
                  {
                    title: 'Cena #1 — Abertura e Gancho',
                    start: '00:00:00',
                    end: '00:00:12',
                    format: '9:16',
                    notes: handles.length > 0 ? `Asset ${handles[0]}` : 'Narração inicial',
                  },
                  {
                    title: 'Cena #2 — Clímax da História',
                    start: '00:00:12',
                    end: '00:00:48',
                    format: '9:16',
                    notes: 'Legenda sincronizada',
                  },
                ],
        }
      : null;

    const handleNote =
      handles.length > 0 ? ` Referências vinculadas: ${handles.join(', ')}.` : '';

    return {
      matchedWorkflow: null,
      tasks,
      plan,
      content: `Solicitação registrada no ${engineMeta.label}.${handleNote}\n\nNesta Fase 2, o chat, o bloco de tarefas, o plano de aprovação e a fila já estão persistindo em tempo real no SQLite. A conexão ao vivo com seu provedor BYOA, Whisper e FFmpeg entra na Fase 3.`,
    };
  }

  async function handleSendMessage(rawContent: string) {
    const controller = new AbortController();
    abortRef.current = controller;
    setSending(true);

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
      } else if (
        (conv.title === 'Nova Sessão de Edição' ||
          conv.title === 'Nova Sessão Criadora') &&
        messages.length === 0
      ) {
        conv = await rigApi.updateConversation(conv.id, {
          title: rawContent.slice(0, 48).trim(),
        });
      }

      const userMsg = await rigApi.createMessage(
        conv.id,
        { role: 'user', content: rawContent },
        controller.signal
      );
      setMessages((prev) => [...prev, userMsg]);
      setDraftText('');

      const reply = buildAgentReply(rawContent, conv);
      if (reply.matchedWorkflow) {
        await rigApi.updateWorkflow(reply.matchedWorkflow.id, {
          run_count: reply.matchedWorkflow.run_count + 1,
        });
        void loadWorkflows();
      }

      const agentMsg = await rigApi.createMessage(
        conv.id,
        {
          role: 'agent',
          content: reply.content,
          tasks: reply.tasks,
          plan: reply.plan,
          plan_status: reply.plan ? 'pending' : null,
        },
        controller.signal
      );
      setMessages((prev) => [...prev, agentMsg]);
      void loadConversations();
    } catch (err) {
      if ((err as Error).name === 'AbortError') {
        onToast('Envio interrompido.', 'info');
      } else {
        onToast(
          err instanceof Error ? err.message : 'Erro ao enviar mensagem.',
          'error'
        );
      }
    } finally {
      abortRef.current = null;
      setSending(false);
    }
  }

  function handleStopGenerating() {
    abortRef.current?.abort();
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
    const prompt = prevUser?.content ?? activeConversation.title;
    const reply = buildAgentReply(prompt, activeConversation);
    try {
      const updated = await rigApi.updateMessage(activeConversation.id, message.id, {
        content: reply.content,
        tasks: reply.tasks,
        plan: reply.plan,
        plan_status: reply.plan ? 'pending' : null,
      });
      setMessages((prev) => prev.map((m) => (m.id === message.id ? updated : m)));
      onToast('Resposta refeita.', 'info');
    } catch (err) {
      onToast(
        err instanceof Error ? err.message : 'Erro ao refazer resposta.',
        'error'
      );
    }
  }

  async function handleApprovePlan(message: Message, items: EditPlanItem[]) {
    if (!activeConversation) return;
    try {
      const updatedMsg = await rigApi.updateMessage(activeConversation.id, message.id, {
        plan_status: 'approved',
      });
      setMessages((prev) => prev.map((m) => (m.id === message.id ? updatedMsg : m)));

      await Promise.all(
        items.map((item) =>
          rigApi.createQueueJob({
            conversation_id: activeConversation.id,
            engine: activeEngine,
            title: item.title,
            params: {
              ...(item.start ? { start: item.start } : {}),
              ...(item.end ? { end: item.end } : {}),
              ...(item.format ? { format: item.format } : {}),
              ...(item.notes ? { notes: item.notes } : {}),
            },
          })
        )
      );
      await loadQueue();
      onToast(`${items.length} item(s) enviado(s) para a fila de exportação.`, 'success');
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

  return (
    <section className="h-full flex relative overflow-hidden">
      <MobileDrawerBackdrop
        open={leftDrawerOpen || rightDrawerOpen}
        onClose={onCloseDrawers}
      />

      {/* Left Sidebar (strict mode libraries collapsed by default + conversations) */}
      <MobileDrawer side="left" open={leftDrawerOpen} onClose={onCloseDrawers}>
        <Sidebar
          activeEngine={activeEngine}
          engineMeta={engineMeta}
          libraryBuckets={libraryBuckets}
          conversations={conversations}
          activeConversationId={activeConversationId}
          onNewConversation={() => void startNewConversation()}
          onSelectConversation={(id) => void selectConversation(id)}
          onDeleteConversation={(id) => void deleteConversation(id)}
          onOpenLibraryModal={(catId) => {
            setLibraryModalCategory(catId);
            setLibraryModalOpen(true);
          }}
          onInsertHandle={handleInsertHandle}
          onOpenSettings={onOpenSettings}
          onCloseMobile={onCloseDrawers}
        />
      </MobileDrawer>

      {/* Center Column (Pure Full-Height Chat) */}
      <ChatWorkspace
        activeEngine={activeEngine}
        engineMeta={engineMeta}
        conversation={activeConversation}
        messages={messages}
        libraryItems={allEngineLibrary}
        workflows={workflows}
        selectedModel={selectedModel}
        draftText={draftText}
        sending={sending}
        onDraftChange={setDraftText}
        onSendMessage={handleSendMessage}
        onStopGenerating={handleStopGenerating}
        onChangeModel={onChangeModel}
        onChangeSubmode={(sub) => void handleChangeSubmode(sub)}
        onCycleSubmode={handleCycleSubmode}
        onRenameConversation={handleRenameConversation}
        onSaveConversationAsWorkflow={handleSaveConversationAsWorkflow}
        onUpdateMessageContent={handleUpdateMessageContent}
        onDeleteMessage={handleDeleteMessage}
        onRegenerateMessage={handleRegenerateMessage}
        onApprovePlan={handleApprovePlan}
        onRevisePlan={handleRevisePlan}
        onUploadAttachment={handleUploadAttachment}
        onToast={onToast}
      />

      {/* Right Panel (Fixed 4-Section Order) */}
      <MobileDrawer side="right" open={rightDrawerOpen} onClose={onCloseDrawers}>
        <RightPanel
          preferences={preferences}
          previewMedia={previewMedia}
          queueItems={queueItems}
          queueSummary={queueSummary}
          onAddPreference={handleAddPreference}
          onUpdatePreference={handleUpdatePreference}
          onDeletePreference={handleDeletePreference}
          onReviewJob={handleReviewJob}
          onDeleteJob={handleDeleteJob}
          onSelectPreview={setPreviewMedia}
          onOpenLibraryModal={() => {
            setLibraryModalCategory(
              activeEngine === 'editor' ? 'raw_videos' : 'assets_gameplays'
            );
            setLibraryModalOpen(true);
          }}
          onCloseMobile={onCloseDrawers}
        />
      </MobileDrawer>

      {/* Library Pop-up Modal (+ mais / Upload / Preview / @handle insert) */}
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
    </section>
  );
}
