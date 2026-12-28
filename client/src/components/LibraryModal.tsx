import { useEffect, useRef, useState } from 'react';
import {
  AtSign,
  Eye,
  FileAudio,
  FileCode2,
  Film,
  Image as ImageIcon,
  Plus,
  Search,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  formatBytes,
  isAudioItem,
  isImageItem,
  isVideoItem,
  rigApi,
  type EngineId,
  type EngineMeta,
  type LibraryItem,
  type PreviewMedia,
} from '../api/client';

interface LibraryModalProps {
  open: boolean;
  initialCategory: string;
  activeEngine: EngineId;
  engineMeta: EngineMeta;
  onClose: () => void;
  onInsertHandle: (item: LibraryItem) => void;
  onPreviewMedia: (media: PreviewMedia) => void;
  onLibraryChanged: () => void;
  onToast: (message: string, kind?: 'info' | 'success' | 'error') => void;
}

export function LibraryModal({
  open,
  initialCategory,
  activeEngine,
  engineMeta,
  onClose,
  onInsertHandle,
  onPreviewMedia,
  onLibraryChanged,
  onToast,
}: LibraryModalProps) {
  const [category, setCategory] = useState<string>(initialCategory || 'all');
  const [search, setSearch] = useState('');
  const [items, setItems] = useState<LibraryItem[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [newName, setNewName] = useState('');
  const [newHandle, setNewHandle] = useState('');
  const [newDescription, setNewDescription] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setCategory(initialCategory || 'all');
      setSearch('');
      setShowCreateForm(false);
    }
  }, [open, initialCategory, activeEngine]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const res = await rigApi.listLibrary({
          engine: activeEngine,
          category: category === 'all' ? undefined : category,
          q: search.trim() || undefined,
          limit: 100,
          offset: 0,
        });
        if (!cancelled) {
          setItems(res.items);
          setTotal(res.total);
          setSelectedId((prev) =>
            prev && res.items.some((item) => item.id === prev)
              ? prev
              : res.items[0]?.id ?? null
          );
        }
      } catch (err) {
        if (!cancelled) {
          onToast(
            err instanceof Error ? err.message : 'Erro ao listar biblioteca.',
            'error'
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 150);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [open, activeEngine, category, search]);

  useEffect(() => {
    if (!open) return;
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape') onClose();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const selectedItem = items.find((item) => item.id === selectedId) ?? null;
  const targetCategory =
    category !== 'all' ? category : engineMeta.categories[0]?.id ?? '';

  async function refreshCurrent() {
    const res = await rigApi.listLibrary({
      engine: activeEngine,
      category: category === 'all' ? undefined : category,
      q: search.trim() || undefined,
      limit: 100,
      offset: 0,
    });
    setItems(res.items);
    setTotal(res.total);
    return res.items;
  }

  async function handleFileSelected(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    setUploading(true);
    try {
      const formData = new FormData();
      formData.append('engine', activeEngine);
      formData.append('category', targetCategory);
      formData.append('name', file.name.replace(/\.[^.]+$/, '') || file.name);
      formData.append('file', file);
      const created = await rigApi.uploadLibraryFile(formData);
      await refreshCurrent();
      setSelectedId(created.id);
      onLibraryChanged();
      onToast(`Arquivo enviado como @${created.handle}`, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Falha no upload.', 'error');
    } finally {
      setUploading(false);
    }
  }

  async function handleCreatePreset(event: React.FormEvent) {
    event.preventDefault();
    if (!newName.trim()) return;
    try {
      const created = await rigApi.createLibraryItem({
        engine: activeEngine,
        category: targetCategory,
        name: newName.trim(),
        handle: newHandle.trim() || undefined,
        metadata: newDescription.trim() ? { description: newDescription.trim() } : {},
      });
      setNewName('');
      setNewHandle('');
      setNewDescription('');
      setShowCreateForm(false);
      await refreshCurrent();
      setSelectedId(created.id);
      onLibraryChanged();
      onToast(`Item @${created.handle} criado.`, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Erro ao criar item.', 'error');
    }
  }

  async function handleDelete(item: LibraryItem) {
    if (!window.confirm(`Remover "${item.name}" da biblioteca? Essa ação não pode ser desfeita.`)) {
      return;
    }
    try {
      await rigApi.deleteLibraryItem(item.id);
      const remaining = await refreshCurrent();
      setSelectedId(remaining[0]?.id ?? null);
      onLibraryChanged();
      onToast(`@${item.handle} removido.`, 'info');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Erro ao excluir item.', 'error');
    }
  }

  const categoryLabelMap = new Map(engineMeta.categories.map((c) => [c.id, c.label]));

  return (
    <div
      className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-3 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label="Biblioteca"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="w-full max-w-5xl max-h-[88vh] flex flex-col rounded-2xl border border-subtle bg-panel overflow-hidden"
        style={{ boxShadow: 'var(--shadow-popover)' }}
      >
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-subtle flex items-center justify-between gap-3 shrink-0">
          <div>
            <h2 className="text-sm sm:text-base font-semibold text-main">
              Biblioteca — {engineMeta.label}
            </h2>
            <p className="text-[11px] text-sec mt-0.5">
              {total} {total === 1 ? 'item encontrado' : 'itens encontrados'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="btn-tactile !p-1.5"
            aria-label="Fechar modal"
          >
            <X size={15} />
          </button>
        </div>

        {/* Filters + Actions */}
        <div className="px-4 py-3 border-b border-subtle bg-elevated/40 space-y-2.5 shrink-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setCategory('all')}
              className={`px-2.5 py-1 rounded-[4px] border text-[11px] font-medium cursor-pointer ${
                category === 'all'
                  ? 'border-accent bg-accent-soft text-accent'
                  : 'border-subtle bg-elevated text-sec hover:text-main'
              }`}
            >
              Todas
            </button>
            {engineMeta.categories.map((cat) => (
              <button
                key={cat.id}
                type="button"
                onClick={() => setCategory(cat.id)}
                className={`px-2.5 py-1 rounded-[4px] border text-[11px] font-medium cursor-pointer ${
                  category === cat.id
                    ? 'border-accent bg-accent-soft text-accent'
                    : 'border-subtle bg-elevated text-sec hover:text-main'
                }`}
              >
                {cat.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[200px]">
              <Search
                size={13}
                className="absolute left-2.5 top-1/2 -translate-y-1/2 text-mut"
              />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar por nome ou @handle..."
                className="rig-input w-full !pl-8"
              />
            </div>

            <input
              ref={fileInputRef}
              type="file"
              onChange={(e) => void handleFileSelected(e)}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={uploading}
              className="btn-accent"
            >
              <Upload size={13} />
              <span>
                {uploading
                  ? 'Enviando...'
                  : `Enviar em ${categoryLabelMap.get(targetCategory) ?? 'Biblioteca'}`}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setShowCreateForm((prev) => !prev)}
              className="btn-tactile"
            >
              <Plus size={13} />
              <span>Novo Item / Skill</span>
            </button>

            <button
              type="button"
              onClick={async () => {
                try {
                  const res = await rigApi.seedStarterSkills();
                  await refreshCurrent();
                  onLibraryChanged();
                  onToast(
                    res.inserted > 0
                      ? `${res.inserted} skill(s) pronta(s) restaurada(s).`
                      : 'Todas as skills prontas já estão instaladas.',
                    'success'
                  );
                } catch (err) {
                  onToast(
                    err instanceof Error ? err.message : 'Erro ao restaurar skills.',
                    'error'
                  );
                }
              }}
              className="btn-tactile"
              title="Restaurar pacote de skills e estilos prontos do RIG"
            >
              <Sparkles size={13} />
              <span>Restaurar Skills Prontas</span>
            </button>
          </div>

          {showCreateForm && (
            <form
              onSubmit={(e) => void handleCreatePreset(e)}
              className="p-3 rounded-[5px] border border-subtle bg-panel grid grid-cols-1 sm:grid-cols-3 gap-2"
            >
              <input
                type="text"
                required
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="Nome (ex: Ritmo Dinâmico)"
                className="rig-input"
              />
              <input
                type="text"
                value={newHandle}
                onChange={(e) => setNewHandle(e.target.value)}
                placeholder="@handle (opcional)"
                className="rig-input font-mono-tech"
              />
              <div className="flex gap-2">
                <input
                  type="text"
                  value={newDescription}
                  onChange={(e) => setNewDescription(e.target.value)}
                  placeholder="Descrição / instruções"
                  className="rig-input flex-1 min-w-0"
                />
                <button type="submit" className="btn-accent shrink-0">
                  Salvar
                </button>
              </div>
            </form>
          )}
        </div>

        {/* Split Body */}
        <div className="flex-1 min-h-[280px] grid grid-cols-1 md:grid-cols-12 overflow-hidden">
          {/* List */}
          <div className="md:col-span-6 lg:col-span-5 border-b md:border-b-0 md:border-r border-subtle overflow-y-auto p-3 space-y-1.5">
            {loading ? (
              <div className="text-xs font-mono-tech text-mut py-8 text-center">
                Carregando itens...
              </div>
            ) : items.length === 0 ? (
              <div className="text-xs text-mut py-10 text-center border border-dashed border-subtle rounded-[5px]">
                Nenhum item encontrado. Envie um arquivo ou crie uma skill acima.
              </div>
            ) : (
              items.map((item) => {
                const selected = item.id === selectedId;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setSelectedId(item.id)}
                    className={`w-full text-left p-2.5 rounded-[5px] border transition-colors cursor-pointer ${
                      selected
                        ? 'border-accent bg-accent-soft'
                        : 'border-subtle bg-elevated hover-elevated'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        {isVideoItem(item) ? (
                          <Film size={14} className="text-accent shrink-0" />
                        ) : isAudioItem(item) ? (
                          <FileAudio size={14} className="text-accent shrink-0" />
                        ) : isImageItem(item) ? (
                          <ImageIcon size={14} className="text-accent shrink-0" />
                        ) : item.category.includes('skill') ? (
                          <FileCode2 size={14} className="text-sec shrink-0" />
                        ) : (
                          <Sparkles size={14} className="text-sec shrink-0" />
                        )}
                        <span className="text-xs font-medium text-main truncate">
                          {item.name}
                        </span>
                      </div>
                      <span className="font-mono-tech text-[10px] text-accent shrink-0">
                        @{item.handle}
                      </span>
                    </div>
                    <div className="mt-1 flex items-center justify-between text-[10px] font-mono-tech text-sec pl-5">
                      <span>{categoryLabelMap.get(item.category) ?? item.category}</span>
                      <span>
                        {item.file_path ? formatBytes(item.metadata.sizeBytes) : 'Preset'}
                      </span>
                    </div>
                  </button>
                );
              })
            )}
          </div>

          {/* Preview & Inspector */}
          <div className="md:col-span-6 lg:col-span-7 overflow-y-auto p-4 flex flex-col gap-3 bg-base/40">
            {!selectedItem ? (
              <div className="flex-1 flex items-center justify-center text-xs text-mut font-mono-tech">
                Selecione um item para inspecionar e inserir no chat.
              </div>
            ) : (
              <>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h3 className="text-sm font-semibold text-main truncate">
                      {selectedItem.name}
                    </h3>
                    <div className="flex flex-wrap items-center gap-2 mt-1 text-[11px] font-mono-tech text-sec">
                      <span className="text-accent">@{selectedItem.handle}</span>
                      <span>•</span>
                      <span>
                        {categoryLabelMap.get(selectedItem.category) ?? selectedItem.category}
                      </span>
                      {selectedItem.file_path && (
                        <>
                          <span>•</span>
                          <span>{formatBytes(selectedItem.metadata.sizeBytes)}</span>
                        </>
                      )}
                    </div>
                  </div>
                </div>

                {/* Real Media Preview */}
                {selectedItem.file_url && isVideoItem(selectedItem) && (
                  <video
                    key={selectedItem.file_url}
                    src={selectedItem.file_url}
                    controls
                    playsInline
                    className="w-full max-h-64 rounded-[5px] border border-subtle bg-black"
                  />
                )}
                {selectedItem.file_url && isAudioItem(selectedItem) && (
                  <div className="p-4 rounded-[5px] border border-subtle bg-elevated">
                    <audio src={selectedItem.file_url} controls className="w-full" />
                  </div>
                )}
                {selectedItem.file_url && isImageItem(selectedItem) && (
                  <img
                    src={selectedItem.file_url}
                    alt={selectedItem.name}
                    className="max-h-64 w-auto object-contain rounded-[5px] border border-subtle bg-black/40"
                  />
                )}

                {/* Metadata Block */}
                <div className="rounded-[5px] border border-subtle bg-panel p-3 space-y-1.5 text-[11px]">
                  <div className="font-mono-tech uppercase text-[10px] text-mut">
                    Metadados
                  </div>
                  {typeof selectedItem.metadata.description === 'string' &&
                    selectedItem.metadata.description && (
                      <p className="text-main leading-relaxed">
                        {selectedItem.metadata.description}
                      </p>
                    )}
                  {selectedItem.file_path && (
                    <div className="font-mono-tech text-sec break-all">
                      Caminho: storage/{selectedItem.file_path}
                    </div>
                  )}
                  <div className="font-mono-tech text-mut">
                    Adicionado em {new Date(selectedItem.created_at).toLocaleString('pt-BR')}
                  </div>
                </div>

                {/* Action Strip */}
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      onInsertHandle(selectedItem);
                      onClose();
                    }}
                    className="btn-accent"
                  >
                    <AtSign size={13} />
                    <span>Inserir @{selectedItem.handle} no chat</span>
                  </button>

                  {selectedItem.file_url && isVideoItem(selectedItem) && (
                    <button
                      type="button"
                      onClick={() => {
                        onPreviewMedia({
                          title: selectedItem.name,
                          url: selectedItem.file_url!,
                          handle: `@${selectedItem.handle}`,
                          subtitle: categoryLabelMap.get(selectedItem.category),
                        });
                        onClose();
                      }}
                      className="btn-tactile"
                    >
                      <Eye size={13} />
                      <span>Ver no Preview</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => void handleDelete(selectedItem)}
                    className="btn-tactile ml-auto hover:!border-[var(--status-err)] hover:!text-[var(--status-err)]"
                  >
                    <Trash2 size={13} />
                    <span>Excluir</span>
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
