import { useEffect, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  FileAudio,
  FileCode2,
  Film,
  FolderOpen,
  Image as ImageIcon,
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
  type UiMode,
} from '../api/client';

export interface CategoryBucket {
  items: LibraryItem[];
  total: number;
}

interface SidebarProps {
  activeEngine: EngineId;
  engineMeta: EngineMeta;
  uiMode?: UiMode;
  libraryBuckets: Record<string, CategoryBucket>;
  conversations: Conversation[];
  activeConversationId: string | null;
  onNewConversation: () => void;
  onSelectConversation: (conversationId: string) => void;
  onDeleteConversation: (conversationId: string) => void;
  onOpenLibraryModal: (category: string) => void;
  onInsertHandle: (item: LibraryItem) => void;
  onOpenSettings: () => void;
  onCloseMobile: () => void;
}

function getItemIcon(item: LibraryItem) {
  if (isVideoItem(item)) return <Film size={12} className="text-accent shrink-0" />;
  if (isAudioItem(item)) return <FileAudio size={12} className="text-accent shrink-0" />;
  if (isImageItem(item)) return <ImageIcon size={12} className="text-accent shrink-0" />;
  if (item.category.includes('skill')) return <FileCode2 size={12} className="text-sec shrink-0" />;
  return <Sparkles size={12} className="text-sec shrink-0" />;
}

export function Sidebar({
  activeEngine,
  engineMeta,
  uiMode = 'simple',
  libraryBuckets,
  conversations,
  activeConversationId,
  onNewConversation,
  onSelectConversation,
  onDeleteConversation,
  onOpenLibraryModal,
  onInsertHandle,
  onOpenSettings,
  onCloseMobile,
}: SidebarProps) {
  // Always start collapsed by default and reset on engine switch
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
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

  const submodeLabelMap = new Map(engineMeta.submodes.map((s) => [s.id, s.label]));

  return (
    <div className="flex flex-col h-full">
      {/* Top Action */}
      <div className="p-3 border-b border-subtle flex items-center justify-between gap-2 shrink-0">
        <button
          type="button"
          onClick={() => {
            onNewConversation();
            onCloseMobile();
          }}
          className={`${isSimple ? 'btn-accent' : 'btn-tactile'} w-full justify-center`}
        >
          <Plus size={14} />
          <span>Nova Conversa</span>
        </button>
        <button
          type="button"
          onClick={onCloseMobile}
          className="lg:hidden btn-tactile !p-1.5"
          aria-label="Fechar lateral"
        >
          <X size={14} />
        </button>
      </div>

      {/* Scrollable Middle */}
      <div className="flex-1 overflow-y-auto p-3 space-y-4">
        {/* Engine-exclusive Libraries (collapsed by default, max 5 visible + modal) */}
        <div>
          <div className="flex items-center justify-between mb-2 px-1">
            <span className="text-[10px] font-mono-tech uppercase tracking-wider text-mut">
              {isSimple
                ? 'Arquivos'
                : `BIBLIOTECAS // ${activeEngine === 'editor' ? 'EDITOR' : 'CRIADOR'}`}
            </span>
            {!isSimple && <span className="text-[10px] font-mono-tech text-mut">máx 5</span>}
          </div>

          <div className="space-y-1.5">
            {engineMeta.categories.map((cat) => {
              const bucket = libraryBuckets[cat.id] ?? { items: [], total: 0 };
              const isOpen = expanded.has(cat.id);
              const visibleItems = bucket.items.slice(0, 5);
              const remaining = Math.max(0, bucket.total - 5);

              return (
                <div
                  key={cat.id}
                  className="rounded-[9px] border-[1.5px] border-subtle bg-elevated overflow-hidden"
                >
                  <div className="flex items-center justify-between gap-1 px-2.5 py-1.5 hover-elevated">
                    <button
                      type="button"
                      onClick={() => toggleCategory(cat.id)}
                      className="flex-1 flex items-center gap-1.5 text-left min-w-0 cursor-pointer"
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
                        className="p-0.5 rounded-[5px] text-sec hover:text-accent cursor-pointer"
                        title={`Adicionar ou gerenciar ${cat.label}`}
                        aria-label={`Gerenciar ${cat.label}`}
                      >
                        <Plus size={12} />
                      </button>
                    </div>
                  </div>

                  {isOpen && (
                    <div className="border-t border-subtle bg-panel/60 p-1.5 space-y-0.5">
                      {visibleItems.length === 0 ? (
                        <button
                          type="button"
                          onClick={() => {
                            onOpenLibraryModal(cat.id);
                            onCloseMobile();
                          }}
                          className="w-full px-2 py-1.5 rounded-[7px] text-[11px] text-mut hover:text-main hover-elevated flex items-center justify-center gap-1.5 cursor-pointer"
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
                            className="w-full px-2 py-1.5 rounded-[7px] text-left hover-elevated flex items-center justify-between gap-2 cursor-pointer group"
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
                          className="w-full mt-1 px-2 py-1 rounded-[7px] border border-subtle bg-elevated hover-elevated text-[11px] font-mono-tech text-accent cursor-pointer text-center"
                        >
                          + mais ({remaining})
                        </button>
                      )}

                      {bucket.total > 0 && bucket.total <= 5 && (
                        <button
                          type="button"
                          onClick={() => {
                            onOpenLibraryModal(cat.id);
                            onCloseMobile();
                          }}
                          className="w-full mt-0.5 px-2 py-1 rounded-[7px] text-[10px] font-mono-tech text-mut hover:text-main cursor-pointer text-center"
                        >
                          Gerenciar
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* Engine-exclusive Conversations History */}
        <div className="pt-3 border-t border-subtle">
          <div className="flex items-center justify-between mb-2 px-1">
            <span className="text-[10px] font-mono-tech uppercase tracking-wider text-mut">
              {isSimple ? 'Conversas' : 'CONVERSAS RECENTES'}
            </span>
            <span className="text-[10px] font-mono-tech text-mut">
              {conversations.length}
            </span>
          </div>

          {conversations.length === 0 ? (
            <div className="px-2 py-3 rounded-[9px] border border-dashed border-subtle text-center text-[11px] text-mut">
              Nenhuma conversa ainda.
            </div>
          ) : (
            <div className="space-y-1">
              {conversations.map((conv) => {
                const active = conv.id === activeConversationId;
                return (
                  <div
                    key={conv.id}
                    className={`group rounded-[9px] border-[1.5px] flex items-center justify-between gap-1 px-2.5 py-1.5 transition-colors ${
                      active
                        ? 'border-accent bg-accent-soft'
                        : 'border-transparent hover:border-subtle hover-elevated'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onSelectConversation(conv.id);
                        onCloseMobile();
                      }}
                      className="flex-1 text-left min-w-0 cursor-pointer"
                    >
                      <div className="flex items-center gap-1.5 min-w-0">
                        <MessageSquare
                          size={12}
                          className={active ? 'text-accent shrink-0' : 'text-mut shrink-0'}
                        />
                        <span className="text-xs font-medium text-main truncate">
                          {conv.title}
                        </span>
                      </div>
                      {!isSimple && (
                        <div className="flex items-center gap-1.5 mt-0.5 pl-[18px] text-[10px] font-mono-tech text-sec">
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
                      onClick={() => onDeleteConversation(conv.id)}
                      className="opacity-0 group-hover:opacity-100 focus:opacity-100 p-1 rounded-[6px] text-mut hover:text-[var(--status-err)] cursor-pointer transition-opacity shrink-0"
                      title="Excluir conversa"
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
      </div>

      {/* Footer */}
      <div className="p-2.5 border-t border-subtle flex items-center justify-between text-[11px] text-sec shrink-0">
        <span className="font-mono-tech text-[10px] text-mut truncate">
          {isSimple ? 'Local • BYOA' : 'RIG v0.1 • BYOA'}
        </span>
        <button
          type="button"
          onClick={onOpenSettings}
          className="hover:text-main text-[11px] font-medium cursor-pointer"
        >
          Ajustes
        </button>
      </div>
    </div>
  );
}
