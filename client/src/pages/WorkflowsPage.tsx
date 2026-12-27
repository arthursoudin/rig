import { useEffect, useState } from 'react';
import {
  ArrowRight,
  Check,
  Edit3,
  Play,
  Plus,
  Search,
  Trash2,
  Workflow as WorkflowIcon,
  X,
} from 'lucide-react';
import {
  formatDuration,
  rigApi,
  type EngineId,
  type Workflow,
  type WorkflowStep,
} from '../api/client';

interface WorkflowsPageProps {
  activeEngine: EngineId;
  onRunInChat: (workflow: Workflow) => void;
  onToast: (message: string, kind?: 'info' | 'success' | 'error') => void;
}

export function WorkflowsPage({
  activeEngine,
  onRunInChat,
  onToast,
}: WorkflowsPageProps) {
  const [workflows, setWorkflows] = useState<Workflow[]>([]);
  const [filterEngine, setFilterEngine] = useState<'all' | EngineId>('all');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Workflow | null>(null);

  const [formEngine, setFormEngine] = useState<EngineId>(activeEngine);
  const [formName, setFormName] = useState('');
  const [formSlash, setFormSlash] = useState('');
  const [formDesc, setFormDesc] = useState('');
  const [formSteps, setFormSteps] = useState<WorkflowStep[]>([
    { label: 'Vídeo Bruto', tool: 'list_library' },
  ]);
  const [saving, setSaving] = useState(false);

  async function loadWorkflows() {
    setLoading(true);
    try {
      const res = await rigApi.listWorkflows(
        filterEngine === 'all' ? undefined : filterEngine,
        search.trim() || undefined
      );
      setWorkflows(res.items);
    } catch (err) {
      onToast(
        err instanceof Error ? err.message : 'Erro ao carregar fluxos.',
        'error'
      );
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    const timer = setTimeout(() => void loadWorkflows(), 120);
    return () => clearTimeout(timer);
  }, [filterEngine, search]);

  function openCreateModal() {
    setEditing(null);
    setFormEngine(activeEngine);
    setFormName('');
    setFormSlash('/');
    setFormDesc('');
    setFormSteps([{ label: 'Entrada', tool: 'list_library' }]);
    setModalOpen(true);
  }

  function openEditModal(wf: Workflow) {
    setEditing(wf);
    setFormEngine(wf.engine);
    setFormName(wf.name);
    setFormSlash(wf.slash_command);
    setFormDesc(wf.description);
    setFormSteps(
      wf.steps.length > 0 ? wf.steps.map((s) => ({ ...s })) : [{ label: 'Etapa 1' }]
    );
    setModalOpen(true);
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    const cleanedSteps = formSteps
      .map((s) => ({
        label: s.label.trim(),
        ...(s.tool?.trim() ? { tool: s.tool.trim() } : {}),
      }))
      .filter((s) => s.label.length > 0);

    if (!formName.trim() || !formSlash.trim()) return;
    setSaving(true);
    try {
      if (editing) {
        await rigApi.updateWorkflow(editing.id, {
          name: formName.trim(),
          slash_command: formSlash.trim(),
          description: formDesc.trim(),
          steps: cleanedSteps,
        });
        onToast(`Fluxo ${formSlash.trim()} atualizado.`, 'success');
      } else {
        await rigApi.createWorkflow({
          engine: formEngine,
          name: formName.trim(),
          slash_command: formSlash.trim(),
          description: formDesc.trim(),
          steps: cleanedSteps,
        });
        onToast(`Fluxo ${formSlash.trim()} criado.`, 'success');
      }
      setModalOpen(false);
      await loadWorkflows();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Erro ao salvar fluxo.', 'error');
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(wf: Workflow) {
    try {
      await rigApi.deleteWorkflow(wf.id);
      await loadWorkflows();
      onToast(`Fluxo ${wf.slash_command} removido.`, 'info');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Erro ao remover fluxo.', 'error');
    }
  }

  return (
    <div className="h-full overflow-y-auto bg-base">
      <div className="max-w-7xl mx-auto p-4 sm:p-6 space-y-5">
        {/* Header matching docs/refs/fluxos-de-trabalho.jpg */}
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-xl font-bold tracking-tight uppercase text-main">
              Fluxos de Trabalho
            </h1>
            <p className="text-xs sm:text-sm text-sec mt-1">
              Receitas reutilizáveis salvas a partir de conversas. Dispare no chat usando{' '}
              <span className="font-mono-tech px-1.5 py-0.5 rounded bg-elevated border border-subtle text-main text-xs">
                /
              </span>
            </p>
          </div>
          <button type="button" onClick={openCreateModal} className="btn-accent">
            <Plus size={14} />
            <span>Novo Fluxo</span>
          </button>
        </div>

        {/* Filters */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1.5">
            {(
              [
                { id: 'all', label: 'Todos' },
                { id: 'editor', label: 'Modo Editor' },
                { id: 'creator', label: 'Modo Criador' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilterEngine(tab.id)}
                className={`px-3 py-1.5 rounded-[5px] border text-xs font-medium cursor-pointer ${
                  filterEngine === tab.id
                    ? 'border-accent bg-accent-soft text-accent'
                    : 'border-subtle bg-panel text-sec hover:text-main'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="relative w-full sm:w-64">
            <Search
              size={13}
              className="absolute left-2.5 top-1/2 -translate-y-1/2 text-mut"
            />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar fluxo ou /atalho..."
              className="rig-input w-full !pl-8"
            />
          </div>
        </div>

        {/* Cards Grid */}
        {loading ? (
          <div className="py-12 text-center font-mono-tech text-xs text-mut">
            Carregando fluxos...
          </div>
        ) : workflows.length === 0 ? (
          <div className="py-14 rounded-[6px] border border-dashed border-strong bg-panel text-center space-y-2">
            <WorkflowIcon size={22} className="mx-auto text-mut" />
            <p className="text-sm text-sec">Nenhum fluxo encontrado.</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {workflows.map((wf) => (
              <article
                key={wf.id}
                className="rounded-[6px] border border-subtle bg-panel p-4 flex flex-col gap-3.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h2 className="font-mono-tech text-base font-semibold text-main truncate">
                      {wf.slash_command}
                    </h2>
                    <div className="text-[11px] font-mono-tech text-sec mt-0.5 truncate">
                      Atalho: {wf.slash_command} • {wf.steps.length} passos • {wf.run_count} execuções
                    </div>
                  </div>
                  <span
                    className={`shrink-0 px-2 py-0.5 rounded-[4px] border text-[10px] font-mono-tech font-medium ${
                      wf.engine === 'editor'
                        ? 'border-accent/50 bg-accent-soft text-accent'
                        : 'border-strong bg-elevated text-sec'
                    }`}
                  >
                    {wf.engine === 'editor' ? 'Modo Editor' : 'Modo Criador'}
                  </span>
                </div>

                {/* Horizontal Step Pipeline */}
                <div className="rounded-[5px] border border-subtle bg-base/70 p-2.5 overflow-x-auto">
                  <div className="flex items-center gap-1.5 min-w-max">
                    {wf.steps.map((step, idx) => (
                      <div key={`${step.label}-${idx}`} className="flex items-center gap-1.5">
                        <div className="px-2.5 py-2 rounded-[4px] border border-subtle bg-elevated min-w-[74px] text-center">
                          <div className="text-[11px] text-main font-medium leading-tight max-w-[100px] truncate">
                            {step.label}
                          </div>
                          {step.tool && (
                            <div className="font-mono-tech text-[9px] text-mut mt-0.5 truncate">
                              {step.tool}
                            </div>
                          )}
                        </div>
                        {idx < wf.steps.length - 1 && (
                          <ArrowRight size={12} className="text-mut shrink-0" />
                        )}
                      </div>
                    ))}
                  </div>
                </div>

                <p className="text-xs text-sec leading-relaxed flex-1">
                  {wf.description || wf.name}
                </p>

                {/* Card Footer */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-subtle">
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => onRunInChat(wf)}
                      className="btn-accent !py-1.5 !px-3"
                    >
                      <Play size={12} />
                      <span>Executar no Chat</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => openEditModal(wf)}
                      className="btn-tactile !py-1.5"
                    >
                      <Edit3 size={12} />
                      <span>Editar</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDelete(wf)}
                      className="btn-tactile !p-1.5 hover:!border-[var(--status-err)] hover:!text-[var(--status-err)]"
                      title="Excluir fluxo"
                      aria-label={`Excluir ${wf.slash_command}`}
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>

                  <span className="font-mono-tech text-[10px] text-sec flex items-center gap-1">
                    <Check size={11} style={{ color: 'var(--status-ok)' }} />
                    <span>Tempo médio: {formatDuration(wf.avg_duration_sec)}</span>
                  </span>
                </div>
              </article>
            ))}
          </div>
        )}
      </div>

      {/* Create / Edit Workflow Modal */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget) setModalOpen(false);
          }}
        >
          <form
            onSubmit={(e) => void handleSubmit(e)}
            className="w-full max-w-xl max-h-[88vh] flex flex-col rounded-[6px] border border-strong bg-panel overflow-hidden"
            style={{ boxShadow: 'var(--shadow-popover)' }}
          >
            <div className="px-4 py-3 border-b border-subtle flex items-center justify-between">
              <h2 className="font-mono-tech text-xs uppercase font-semibold text-main">
                {editing ? `Editar ${editing.slash_command}` : 'Novo Fluxo de Trabalho'}
              </h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="btn-tactile !p-1.5"
                aria-label="Fechar"
              >
                <X size={14} />
              </button>
            </div>

            <div className="p-4 space-y-3 overflow-y-auto flex-1">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block space-y-1">
                  <span className="text-[11px] font-mono-tech text-sec">Nome</span>
                  <input
                    type="text"
                    required
                    value={formName}
                    onChange={(e) => setFormName(e.target.value)}
                    placeholder="Podcast -> 3 Shorts"
                    className="rig-input w-full"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="text-[11px] font-mono-tech text-sec">Atalho (/)</span>
                  <input
                    type="text"
                    required
                    value={formSlash}
                    onChange={(e) => setFormSlash(e.target.value)}
                    placeholder="/podcast-shorts"
                    className="rig-input w-full font-mono-tech"
                  />
                </label>
              </div>

              {!editing && (
                <label className="block space-y-1">
                  <span className="text-[11px] font-mono-tech text-sec">Motor</span>
                  <select
                    value={formEngine}
                    onChange={(e) => setFormEngine(e.target.value as EngineId)}
                    className="rig-input w-full font-mono-tech"
                  >
                    <option value="editor">Modo Editor</option>
                    <option value="creator">Modo Criador</option>
                  </select>
                </label>
              )}

              <label className="block space-y-1">
                <span className="text-[11px] font-mono-tech text-sec">Descrição</span>
                <textarea
                  rows={2}
                  value={formDesc}
                  onChange={(e) => setFormDesc(e.target.value)}
                  placeholder="Explique o que este fluxo automatiza..."
                  className="rig-input w-full resize-y"
                />
              </label>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-mono-tech text-sec">Passos</span>
                  <button
                    type="button"
                    onClick={() =>
                      setFormSteps((prev) => [...prev, { label: '', tool: '' }])
                    }
                    className="btn-tactile !py-1 !px-2 text-[11px]"
                  >
                    <Plus size={12} />
                    <span>Adicionar Passo</span>
                  </button>
                </div>

                <div className="space-y-1.5">
                  {formSteps.map((step, idx) => (
                    <div key={idx} className="flex items-center gap-2">
                      <span className="font-mono-tech text-[10px] text-mut w-4">
                        {idx + 1}
                      </span>
                      <input
                        type="text"
                        value={step.label}
                        onChange={(e) => {
                          const val = e.target.value;
                          setFormSteps((prev) =>
                            prev.map((s, i) => (i === idx ? { ...s, label: val } : s))
                          );
                        }}
                        placeholder="Nome do passo"
                        className="rig-input flex-1 min-w-0"
                      />
                      <input
                        type="text"
                        value={step.tool ?? ''}
                        onChange={(e) => {
                          const val = e.target.value;
                          setFormSteps((prev) =>
                            prev.map((s, i) => (i === idx ? { ...s, tool: val } : s))
                          );
                        }}
                        placeholder="tool (opcional)"
                        className="rig-input font-mono-tech w-36"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          setFormSteps((prev) => prev.filter((_, i) => i !== idx))
                        }
                        className="btn-tactile !p-1.5"
                        aria-label="Remover passo"
                      >
                        <X size={12} />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <div className="px-4 py-3 border-t border-subtle flex justify-end gap-2 bg-elevated/40">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="btn-tactile"
              >
                Cancelar
              </button>
              <button type="submit" disabled={saving} className="btn-accent">
                {saving ? 'Salvando...' : editing ? 'Salvar Alterações' : 'Criar Fluxo'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
