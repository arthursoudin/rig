import { useEffect, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Download,
  FileAudio,
  FileCode2,
  Film,
  FolderOpen,
  Image as ImageIcon,
  LayoutGrid,
  MessageSquare,
  Plus,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  isAudioItem,
  isImageItem,
  isVideoItem,
  type Conversation,
  type EngineId,
  type EngineMeta,
  type LibraryItem,
  type QuotaLimitsSetting,
  type SystemTelemetryResponse,
  type UiMode,
} from '../api/client';
import { RigStudioLogo } from './RigStudioLogo';
import { SystemTelemetryDock } from './SystemTelemetryDock';

export interface CategoryBucket {
  items: LibraryItem[];
  total: number;
}

interface SidebarProps {
  activeEngine: EngineId;
  engineMeta: EngineMeta;
  uiMode?: UiMode;
  libraryBuckets: Record<string, CategoryBucket>;
  libraryTotal?: number;
  queueTotal?: number;
  telemetry?: SystemTelemetryResponse | null;
  onUpdateQuotaPreset?: (preset: QuotaLimitsSetting) => Promise<void>;
  onCleanTemp?: () => Promise<void>;
  conversations: Conversation[];
  activeConversationId: string | null;
  onResetHome?: () => void;
  onNewConversation: () => void;
  onSelectConversation: (conversationId: string) => void;
  onDeleteConversation: (conversationId: string) => void;
  onOpenLibraryModal: (category: string) => void;
  onOpenQueue?: () => void;
  onInsertHandle: (item: LibraryItem) => void;
  onOpenSettings: () => void;
  onCloseMobile: () => void;
}

function getItemIcon(item: LibraryItem) {
  if (isVideoItem(item)) return <Film size={12} className="text-accent shrink-0" />;
  if (isAudioItem(item)) return <FileAudio size={12} className="text-comp shrink-0" />;
  if (isImageItem(item)) return <ImageIcon size={12} className="text-accent shrink-0" />;
  if (item.category.includes('skill')) return <FileCode2 size={12} className="text-sec shrink-0" />;
  return <Sparkles size={12} className="text-comp shrink-0" />;
}

export function Sidebar({
  activeEngine,
  engineMeta,
  uiMode = 'simple',
  libraryBuckets,
  libraryTotal,
  queueTotal = 0,
  telemetry = null,
  onUpdateQuotaPreset,
  onCleanTemp,
  conversations,
  activeConversationId,
  onResetHome,
  onNewConversation,
  onSelectConversation,
  onDeleteConversation,
  onOpenLibraryModal,
  onOpenQueue,
  onInsertHandle,
  onOpenSettings,
  onCloseMobile,
}: SidebarProps) {
  // Always start collapsed by default and reset on engine switch
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [libsSectionOpen, setLibsSectionOpen] = useState(false);
  const isSimple = uiMode === 'simple';

  useEffect(() => {
    setExpanded(new Set());
  }, [activeEngine]);

  function toggleCategory(categoryId: string) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(categoryId)) {
        next.delete(categoryId);
      } else {
        next.add(categoryId);
      }
      return next;
    });
  }

  const computedLibTotal =
    libraryTotal ??
    Object.values(libraryBuckets).reduce((acc, b) => acc + (b?.total ?? 0), 0);
  const submodeLabelMap = new Map(engineMeta.submodes.map((s) => [s.id, s.label]));
  const defaultLibCat =
    activeEngine === 'editor' ? 'raw_videos' : 'assets_gameplays';

  return (
    <div className="flex flex-col justify-between h-full bg-sidebar select-none">
      {/* Top & Scrollable Content */}
      <div className="p-3.5 flex flex-col gap-3 min-h-0 flex-1 overflow-y-auto">
        {/* Studio Brand Row (mobile drawer only — desktop shows single logo in TopBar) */}
        <div className="lg:hidden flex items-center justify-between px-1 shrink-0">
          <button
            type="button"
            onClick={() => {
              if (onResetHome) onResetHome();
              else onNewConversation();
              onCloseMobile();
            }}
            className="flex items-center gap-2.5 text-left cursor-pointer bg-transparent border-0 p-0 group focus:outline-none"
            title="Voltar para o início"
          >
            <RigStudioLogo size={32} withWordmark />
          </button>

          <button
            type="button"
            onClick={onCloseMobile}
            className="p-1.5 rounded-lg text-mut hover:text-main hover-elevated transition-colors cursor-pointer bg-transparent border-0"
            aria-label="Fechar lateral"
          >
            <X size={15} />
          </button>
        </div>

        {/* + Novo projeto */}
        <button
          type="button"
          onClick={() => {
            onNewConversation();
            onCloseMobile();
          }}
          className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl bg-panel border border-subtle hover:border-strong text-sm font-medium text-main transition-all cursor-pointer studio-card shrink-0"
        >
          <Plus size={16} className="text-accent shrink-0" />
          <span>{isSimple ? 'Novo projeto' : 'Nova Conversa'}</span>
        </button>

        {/* Projetos Recentes */}
        <div className="mt-0.5 space-y-1">
          <div className="px-2.5 mb-1.5 flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-mut">
              {isSimple ? 'Projetos recentes' : 'CONVERSAS RECENTES'}
            </span>
            {!isSimple && (
              <span className="font-mono-tech text-[10px] text-mut">
                {conversations.length}
              </span>
            )}
          </div>

          {conversations.length === 0 ? (
            <div className="px-2.5 py-3 rounded-xl border border-dashed border-subtle text-center text-[11px] text-mut">
              Nenhum projeto ainda.
            </div>
          ) : (
            <div className="flex flex-col gap-0.5">
              {conversations.map((conv) => {
                const active = conv.id === activeConversationId;
                return (
                  <div
                    key={conv.id}
                    className={`group rounded-xl flex items-center justify-between gap-1 px-2.5 py-2 transition-colors ${
                      active
                        ? 'bg-panel border border-subtle studio-card'
                        : 'border border-transparent hover-elevated'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onSelectConversation(conv.id);
                        onCloseMobile();
                      }}
                      className="flex-1 text-left min-w-0 cursor-pointer bg-transparent border-0 p-0"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <MessageSquare
                          size={13}
                          className={active ? 'text-accent shrink-0' : 'text-mut shrink-0'}
                        />
                        <span
                          className={`text-[13px] truncate ${
                            active ? 'font-semibold text-main' : 'font-medium text-sec group-hover:text-main'
                          }`}
                        >
                          {conv.title}
                        </span>
                      </div>
                      {!isSimple && (
                        <div className="flex items-center gap-1.5 mt-0.5 pl-[21px] text-[10px] font-mono-tech text-mut">
                          <span className="truncate">
                            {submodeLabelMap.get(conv.submode) ?? conv.submode}
                          </span>
                          <span>•</span>
                          <span>{conv.message_count ?? 0} msg</span>
                        </div>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        if (window.confirm(`Excluir o projeto "${conv.title}"? Essa ação não pode ser desfeita.`)) {
                          onDeleteConversation(conv.id);
                        }
                      }}
                      className="opacity-70 sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100 p-1 rounded-lg text-mut hover:text-[var(--status-err)] cursor-pointer transition-opacity shrink-0"
                      title="Excluir projeto"
                      aria-label={`Excluir conversa ${conv.title}`}
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Engine-exclusive Libraries (collapsed by default; compact toggle in Simple, full list in Pro) */}
        <div className="pt-2 border-t border-subtle/80">
          {isSimple ? (
            <button
              type="button"
              onClick={() => setLibsSectionOpen((prev) => !prev)}
              className="w-full px-2.5 py-1.5 mb-1 flex items-center justify-between text-left cursor-pointer rounded-lg hover-elevated bg-transparent border-0"
              aria-expanded={libsSectionOpen}
            >
              <span className="text-[11px] font-semibold uppercase tracking-wider text-mut">
                Arquivos do motor
              </span>
              {libsSectionOpen ? (
                <ChevronDown size={13} className="text-mut" />
              ) : (
                <ChevronRight size={13} className="text-mut" />
              )}
            </button>
          ) : (
            <div className="flex items-center justify-between mb-2 px-2">
              <span className="text-[10px] font-mono-tech uppercase tracking-wider text-mut">
                BIBLIOTECAS // {activeEngine === 'editor' ? 'EDITOR' : 'CRIADOR'}
              </span>
              <span className="text-[10px] font-mono-tech text-mut">máx 5</span>
            </div>
          )}

          {(!isSimple || libsSectionOpen) && (
            <div className="space-y-1">
              {engineMeta.categories.map((cat) => {
                const bucket = libraryBuckets[cat.id] ?? { items: [], total: 0 };
                const isOpen = expanded.has(cat.id);
                const visibleItems = bucket.items.slice(0, 5);
                const remaining = Math.max(0, bucket.total - 5);

                return (
                  <div
                    key={cat.id}
                    className="rounded-xl border border-subtle bg-panel overflow-hidden"
                  >
                    <div className="flex items-center justify-between gap-1 px-2.5 py-1.5 hover-elevated">
                      <button
                        type="button"
                        onClick={() => toggleCategory(cat.id)}
                        className="flex-1 flex items-center gap-1.5 text-left min-w-0 cursor-pointer bg-transparent border-0 p-0"
                        aria-expanded={isOpen}
                      >
                        {isOpen ? (
                          <ChevronDown size={13} className="text-sec shrink-0" />
                        ) : (
                          <ChevronRight size={13} className="text-sec shrink-0" />
                        )}
                        <span className="text-xs font-medium text-main truncate">
                          {cat.label}
                        </span>
                      </button>

                      <div className="flex items-center gap-1 shrink-0">
                        <span className="font-mono-tech text-[10px] text-mut px-1">
                          {bucket.total}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            onOpenLibraryModal(cat.id);
                            onCloseMobile();
                          }}
                          className="p-0.5 rounded-md text-sec hover:text-accent cursor-pointer bg-transparent border-0"
                          title={`Adicionar ou gerenciar ${cat.label}`}
                          aria-label={`Gerenciar ${cat.label}`}
                        >
                          <Plus size={12} />
                        </button>
                      </div>
                    </div>

                    {isOpen && (
                      <div className="border-t border-subtle bg-base/40 p-1.5 space-y-0.5">
                        {visibleItems.length === 0 ? (
                          <button
                            type="button"
                            onClick={() => {
                              onOpenLibraryModal(cat.id);
                              onCloseMobile();
                            }}
                            className="w-full px-2 py-1.5 rounded-lg text-[11px] text-mut hover:text-main hover-elevated flex items-center justify-center gap-1.5 cursor-pointer bg-transparent border-0"
                          >
                            <FolderOpen size={12} />
                            <span>Vazio — enviar item</span>
                          </button>
                        ) : (
                          visibleItems.map((item) => (
                            <button
                              key={item.id}
                              type="button"
                              onClick={() => {
                                onInsertHandle(item);
                                onCloseMobile();
                              }}
                              className="w-full px-2 py-1.5 rounded-lg text-left hover-elevated flex items-center justify-between gap-2 cursor-pointer group bg-transparent border-0"
                              title={`Inserir @${item.handle} no chat`}
                            >
                              <div className="flex items-center gap-1.5 min-w-0">
                                {getItemIcon(item)}
                                <span className="text-[11px] text-main truncate">
                                  {item.name}
                                </span>
                              </div>
                              {!isSimple && (
                                <span className="font-mono-tech text-[10px] text-mut group-hover:text-accent shrink-0 truncate max-w-[82px]">
                                  @{item.handle}
                                </span>
                              )}
                            </button>
                          ))
                        )}

                        {bucket.total > 5 && (
                          <button
                            type="button"
                            onClick={() => {
                              onOpenLibraryModal(cat.id);
                              onCloseMobile();
                            }}
                            className="w-full mt-1 px-2 py-1 rounded-lg border border-subtle bg-elevated hover-elevated text-[11px] font-mono-tech text-accent cursor-pointer text-center"
                          >
                            + mais ({remaining})
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Footer matching RIG Studio prototype + expandable telemetry dock */}
      <div className="p-3 border-t border-subtle space-y-2 shrink-0">
        <SystemTelemetryDock
          telemetry={telemetry}
          onUpdateQuotaPreset={onUpdateQuotaPreset}
          onCleanTemp={onCleanTemp}
        />

        <div className="pt-1 border-t border-subtle/60 space-y-1">
          <button
            type="button"
            onClick={() => {
              onOpenLibraryModal(defaultLibCat);
              onCloseMobile();
            }}
            className="w-full flex items-center justify-between px-3 py-2 rounded-xl text-[13px] font-medium text-sec hover:text-main hover-elevated transition-colors cursor-pointer bg-transparent border-0"
          >
            <span className="flex items-center gap-2.5">
              <LayoutGrid size={15} className="shrink-0" />
              <span>Estilos &amp; Biblioteca</span>
            </span>
            <span className="font-mono-tech text-[11px] text-mut">
              {computedLibTotal}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              if (onOpenQueue) onOpenQueue();
              else onOpenSettings();
              onCloseMobile();
            }}
            className="w-full flex items-center justify-between px-3 py-2 rounded-xl text-[13px] font-medium text-sec hover:text-main hover-elevated transition-colors cursor-pointer bg-transparent border-0"
          >
            <span className="flex items-center gap-2.5">
              <Download size={15} className="shrink-0" />
              <span>Fila de Exportação</span>
            </span>
            <span className="font-mono-tech px-2 py-0.5 rounded-full text-[11px] font-medium bg-elevated text-main border border-subtle">
              {queueTotal}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
