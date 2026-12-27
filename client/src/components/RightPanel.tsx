import { useState } from 'react';
import {
  Check,
  Film,
  FolderOpen,
  Layers,
  Pencil,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import type {
  Preference,
  PreviewMedia,
  QueueSummary,
  RenderJob,
} from '../api/client';

interface RightPanelProps {
  preferences: Preference[];
  previewMedia: PreviewMedia | null;
  queueItems: RenderJob[];
  queueSummary: QueueSummary;
  onAddPreference: (key: string, value: string) => Promise<void>;
  onUpdatePreference: (id: string, value: string) => Promise<void>;
  onDeletePreference: (id: string) => Promise<void>;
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

export function RightPanel({
  preferences,
  previewMedia,
  queueItems,
  queueSummary,
  onAddPreference,
  onUpdatePreference,
  onDeletePreference,
  onReviewJob,
  onRetryJob,
  onDeleteJob,
  onSelectPreview,
  onOpenLibraryModal,
  onCloseMobile,
}: RightPanelProps) {
  const [showAddPref, setShowAddPref] = useState(false);
  const [prefKey, setPrefKey] = useState('');
  const [prefValue, setPrefValue] = useState('');
  const [editingPrefId, setEditingPrefId] = useState<string | null>(null);
  const [editingPrefValue, setEditingPrefValue] = useState('');

  async function submitNewPref(event: React.FormEvent) {
    event.preventDefault();
    if (!prefKey.trim() || !prefValue.trim()) return;
    await onAddPreference(prefKey.trim(), prefValue.trim());
    setPrefKey('');
    setPrefValue('');
    setShowAddPref(false);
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
        {/* 1. PREFERÊNCIAS SALVAS */}
        <section className="p-3.5 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <SlidersHorizontal size={12} className="text-accent" />
              <h3 className="font-mono-tech text-[10px] uppercase tracking-wider text-sec font-semibold">
                Preferências Salvas
              </h3>
            </div>
            <button
              type="button"
              onClick={() => setShowAddPref((prev) => !prev)}
              className="btn-tactile !p-1"
              title="Adicionar preferência"
              aria-label="Adicionar preferência"
            >
              {showAddPref ? <X size={12} /> : <Plus size={12} />}
            </button>
          </div>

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
              O agente salva suas preferências durante a conversa. Você também pode adicionar manualmente acima.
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
                const isApproved = job.review_status === 'approved';
                const needsRevision = job.review_status === 'needs_revision';

                return (
                  <div
                    key={job.id}
                    className="rounded-[5px] border border-subtle bg-elevated p-2.5 space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2">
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
