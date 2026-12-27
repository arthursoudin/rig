import { useState } from 'react';
import {
  Brain,
  Check,
  Film,
  FolderOpen,
  Layers,
  Pencil,
  Pin,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import type {
  EngineId,
  MemoryCategory,
  MemoryItem,
  MemoryScope,
  Preference,
  PreviewMedia,
  QueueSummary,
  RenderJob,
} from '../api/client';

interface RightPanelProps {
  activeEngine: EngineId;
  preferences: Preference[];
  memories: MemoryItem[];
  previewMedia: PreviewMedia | null;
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
  onReviewJob: (jobId: string, reviewStatus: 'approved' | 'needs_revision') => Promise<void>;
  onRetryJob: (jobId: string) => Promise<void>;
  onDeleteJob: (jobId: string) => Promise<void>;
  onSelectPreview: (media: PreviewMedia) => void;
  onOpenLibraryModal: () => void;
  onCloseMobile: () => void;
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

export function RightPanel({
  activeEngine,
  preferences,
  memories,
  previewMedia,
  queueItems,
  queueSummary,
  onAddPreference,
  onUpdatePreference,
  onDeletePreference,
  onAddMemory,
  onUpdateMemory,
  onDeleteMemory,
  onReviewJob,
  onRetryJob,
  onDeleteJob,
  onSelectPreview,
  onOpenLibraryModal,
  onCloseMobile,
}: RightPanelProps) {
  const [sectionTab, setSectionTab] = useState<'session' | 'memory'>('session');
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

  return (
    <div className="flex flex-col h-full">
      {/* Mobile Header */}
      <div className="lg:hidden px-3 py-2.5 border-b border-subtle flex items-center justify-between shrink-0">
        <span className="font-mono-tech text-[11px] uppercase text-sec">
          Painel do Motor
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

      {/* Fixed 4-section vertical stack */}
      <div className="flex-1 overflow-y-auto divide-y divide-[var(--border-subtle)]">
        {/* 1. PREFERÊNCIAS & MEMÓRIA */}
        <section className="p-3.5 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              {sectionTab === 'session' ? (
                <SlidersHorizontal size={12} className="text-accent" />
              ) : (
                <Brain size={12} className="text-accent" />
              )}
              <h3 className="font-mono-tech text-[10px] uppercase tracking-wider text-sec font-semibold">
                Preferências &amp; Memória
              </h3>
            </div>
            <button
              type="button"
              onClick={() =>
                sectionTab === 'session'
                  ? setShowAddPref((prev) => !prev)
                  : setShowAddMem((prev) => !prev)
              }
              className="btn-tactile !p-1"
              title={sectionTab === 'session' ? 'Adicionar preferência' : 'Memorizar regra'}
              aria-label={sectionTab === 'session' ? 'Adicionar preferência' : 'Memorizar regra'}
            >
              {(sectionTab === 'session' ? showAddPref : showAddMem) ? (
                <X size={12} />
              ) : (
                <Plus size={12} />
              )}
            </button>
          </div>

          <div className="grid grid-cols-2 gap-1 p-0.5 rounded-[5px] border border-subtle bg-base">
            <button
              type="button"
              onClick={() => setSectionTab('session')}
              className={`py-1 rounded-[4px] font-mono-tech text-[10px] cursor-pointer transition-colors ${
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
              className={`py-1 rounded-[4px] font-mono-tech text-[10px] cursor-pointer transition-colors ${
                sectionTab === 'memory'
                  ? 'bg-elevated text-main border border-subtle'
                  : 'text-mut hover:text-sec'
              }`}
            >
              Memória Longa ({memories.length})
            </button>
          </div>

          {sectionTab === 'session' ? (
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
          ) : (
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
                  Regras fixadas (tom, marca, estilo de legenda) entram automaticamente em todas as conversas.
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
                        {mem.content}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </section>

        {/* 2. PREVIEW DO VÍDEO */}
        <section className="p-3.5 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <Film size={12} className="text-accent" />
              <h3 className="font-mono-tech text-[10px] uppercase tracking-wider text-sec font-semibold">
                Preview do Vídeo
              </h3>
            </div>
            <button
              type="button"
              onClick={onOpenLibraryModal}
              className="font-mono-tech text-[10px] text-sec hover:text-accent cursor-pointer"
            >
              Trocar
            </button>
          </div>

          {previewMedia ? (
            <div className="space-y-1.5">
              <video
                key={previewMedia.url}
                src={previewMedia.url}
                controls
                playsInline
                className="w-full max-h-56 rounded-[5px] border border-subtle bg-black"
              />
              <div className="flex items-center justify-between gap-2 text-[11px]">
                <span className="font-medium text-main truncate">
                  {previewMedia.title}
                </span>
                {previewMedia.handle && (
                  <span className="font-mono-tech text-[10px] text-accent shrink-0">
                    {previewMedia.handle}
                  </span>
                )}
              </div>
              {previewMedia.subtitle && (
                <div className="font-mono-tech text-[10px] text-mut">
                  {previewMedia.subtitle}
                </div>
              )}
            </div>
          ) : (
            <button
              type="button"
              onClick={onOpenLibraryModal}
              className="w-full py-7 px-3 rounded-[5px] border border-dashed border-strong bg-elevated/50 hover-elevated flex flex-col items-center justify-center gap-2 text-center cursor-pointer"
            >
              <FolderOpen size={18} className="text-mut" />
              <div className="text-xs text-sec">
                Nenhum vídeo selecionado
              </div>
              <div className="font-mono-tech text-[10px] text-accent">
                Abrir biblioteca para selecionar
              </div>
            </button>
          )}
        </section>

        {/* 3. CLIPES / CENAS DETECTADAS */}
        <section className="p-3.5 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-mono-tech text-[10px] uppercase tracking-wider text-sec font-semibold">
              Clipes / Cenas Detectadas
            </h3>
            <span className="font-mono-tech text-[10px] text-mut">
              {queueItems.length}
            </span>
          </div>

          {queueItems.length === 0 ? (
            <p className="text-[11px] text-mut leading-relaxed">
              Aprove um plano no chat para enviar clipes ou cenas para revisão e renderização.
            </p>
          ) : (
            <div className="space-y-2">
              {queueItems.map((job) => {
                const start = typeof job.params.start === 'string' ? job.params.start : null;
                const end = typeof job.params.end === 'string' ? job.params.end : null;
                const format = typeof job.params.format === 'string' ? job.params.format : null;
                const thumbnailUrl =
                  typeof job.params.thumbnailUrl === 'string' ? job.params.thumbnailUrl : null;
                const isApproved = job.review_status === 'approved';
                const needsRevision = job.review_status === 'needs_revision';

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
                            {job.title}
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
                          className="btn-tactile !py-0.5 !px-1.5 text-[10px] font-mono-tech shrink-0"
                        >
                          Play
                        </button>
                      )}
                    </div>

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
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* 4. FILA DE EXPORTAÇÃO EM LOTE */}
        <section className="p-3.5 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <Layers size={12} className="text-accent" />
              <h3 className="font-mono-tech text-[10px] uppercase tracking-wider text-sec font-semibold">
                Fila de Exportação em Lote
              </h3>
            </div>
            <span className="font-mono-tech text-[10px] px-1.5 py-0.5 rounded border border-subtle bg-elevated text-main">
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
                          ? 'Aguardando vez na fila...'
                          : job.status === 'processing'
                            ? 'FFmpeg processando...'
                            : job.output_path ?? '—'}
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
      </div>
    </div>
  );
}
