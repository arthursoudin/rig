import { useEffect, useRef, useState } from 'react';
import { ChevronDown, Menu, PanelRight, Sun } from 'lucide-react';
import {
  ACCENT_OPTIONS,
  type AccentId,
  type EngineId,
  type PageId,
  type ThemeId,
  type UiMode,
} from '../api/client';

interface TopBarProps {
  activePage: PageId;
  activeEngine: EngineId;
  theme: ThemeId;
  accent: AccentId;
  uiMode: UiMode;
  apiOnline: boolean;
  onSelectPage: (page: PageId) => void;
  onSelectEngine: (engine: EngineId) => void;
  onChangeTheme: (theme: ThemeId) => void;
  onChangeAccent: (accent: AccentId) => void;
  onChangeUiMode: (mode: UiMode) => void;
  onToggleLeftDrawer: () => void;
  onToggleRightDrawer: () => void;
}

const DESKTOP_TABS: Array<{ id: PageId; label: string }> = [
  { id: 'workbench', label: 'Workbench' },
  { id: 'fluxos', label: 'Fluxos' },
  { id: 'automacoes', label: 'Automações' },
  { id: 'agentes', label: 'Agentes & Motor' },
];

const MOBILE_TABS: Array<{ id: PageId; label: string }> = [
  { id: 'workbench', label: 'Workbench' },
  { id: 'fluxos', label: 'Fluxos' },
  { id: 'automacoes', label: 'Bots' },
  { id: 'agentes', label: 'Motor' },
];

export function TopBar({
  activePage,
  activeEngine,
  theme,
  accent,
  uiMode,
  apiOnline,
  onSelectPage,
  onSelectEngine,
  onChangeTheme,
  onChangeAccent,
  onChangeUiMode,
  onToggleLeftDrawer,
  onToggleRightDrawer,
}: TopBarProps) {
  const [engineOpen, setEngineOpen] = useState(false);
  const [themeOpen, setThemeOpen] = useState(false);
  const engineRef = useRef<HTMLDivElement>(null);
  const themeRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handleOutside(event: MouseEvent) {
      const target = event.target as Node;
      if (engineRef.current && !engineRef.current.contains(target)) {
        setEngineOpen(false);
      }
      if (themeRef.current && !themeRef.current.contains(target)) {
        setThemeOpen(false);
      }
    }
    function handleEscape(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setEngineOpen(false);
        setThemeOpen(false);
      }
    }
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEscape);
    };
  }, []);

  const currentAccent = ACCENT_OPTIONS.find((opt) => opt.id === accent) ?? ACCENT_OPTIONS[0];

  return (
    <>
      <header className="h-12 border-b border-subtle bg-panel flex items-center justify-between px-3 sm:px-4 shrink-0 z-30">
        {/* Left: Mobile drawer + RIG wordmark + Primary Engine Selector */}
        <div className="flex items-center gap-2 sm:gap-3 min-w-0">
          {activePage === 'workbench' && (
            <button
              type="button"
              onClick={onToggleLeftDrawer}
              className="lg:hidden btn-tactile !p-1.5"
              title="Bibliotecas e Conversas"
              aria-label="Abrir bibliotecas e conversas"
            >
              <Menu size={15} />
            </button>
          )}

          <button
            type="button"
            onClick={() => onSelectPage('workbench')}
            className="flex items-center gap-2 cursor-pointer shrink-0 bg-transparent border-0 p-0"
          >
            <div className="w-6 h-6 rounded-[4px] bg-accent flex items-center justify-center shrink-0 font-mono-tech font-bold text-xs text-white">
              R
            </div>
            <span className="font-mono-tech font-semibold text-sm tracking-wider text-main hidden sm:inline">
              RIG
            </span>
          </button>

          <span className="text-mut hidden sm:inline">/</span>

          <div ref={engineRef} className="relative">
            <button
              type="button"
              onClick={() => {
                setEngineOpen((prev) => !prev);
                setThemeOpen(false);
              }}
              className="btn-tactile !py-1 !px-2.5 font-medium whitespace-nowrap"
              aria-haspopup="menu"
              aria-expanded={engineOpen}
            >
              <span className="w-2 h-2 rounded-[2px] bg-accent shrink-0" />
              <span>{activeEngine === 'editor' ? 'Modo Editor' : 'Modo Criador'}</span>
              <ChevronDown size={13} className="text-sec" />
            </button>

            {engineOpen && (
              <div
                role="menu"
                className="absolute left-0 mt-1.5 w-60 rounded-[6px] border border-subtle bg-panel p-1.5 z-50"
                style={{ boxShadow: 'var(--shadow-popover)' }}
              >
                <div className="text-[10px] font-mono-tech uppercase text-mut px-2 py-1">
                  Selecionar Motor
                </div>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    onSelectEngine('editor');
                    setEngineOpen(false);
                  }}
                  className="w-full text-left px-2.5 py-2 rounded-[4px] hover-elevated flex items-center justify-between text-xs cursor-pointer"
                >
                  <div>
                    <div className="font-semibold text-main">Modo Editor</div>
                    <div className="text-[11px] text-sec">Clipador, Shorts e Longo</div>
                  </div>
                  {activeEngine === 'editor' && (
                    <span className="text-accent font-mono-tech text-xs">●</span>
                  )}
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    onSelectEngine('creator');
                    setEngineOpen(false);
                  }}
                  className="w-full text-left px-2.5 py-2 rounded-[4px] hover-elevated flex items-center justify-between text-xs mt-0.5 cursor-pointer"
                >
                  <div>
                    <div className="font-semibold text-main">Modo Criador</div>
                    <div className="text-[11px] text-sec">Roblox, 2D e Storytelling</div>
                  </div>
                  {activeEngine === 'creator' && (
                    <span className="text-accent font-mono-tech text-xs">●</span>
                  )}
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Center: Clean Navigation Tabs */}
        <nav className="hidden md:flex items-center gap-1 h-full" aria-label="Navegação principal">
          {DESKTOP_TABS.map((tab) => {
            const active = activePage === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => onSelectPage(tab.id)}
                className={`relative h-full px-3 flex items-center text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  active ? 'text-accent' : 'text-sec hover:text-main'
                }`}
              >
                {tab.label}
                {active && (
                  <span className="absolute bottom-0 left-2 right-2 h-[2px] bg-accent rounded-t" />
                )}
              </button>
            );
          })}
        </nav>

        {/* Right: Simples/Pro toggle, Theme/Accent, API shortcut, discreet PC Local status, mobile drawer */}
        <div className="flex items-center gap-2 shrink-0">
          <div
            className="inline-flex rounded-[5px] border border-subtle bg-base p-0.5 shrink-0"
            role="group"
            aria-label="Modo de interface"
            title="Alternar entre interface limpa (Simples) e controles técnicos completos (Pro)"
          >
            <button
              type="button"
              onClick={() => onChangeUiMode('simple')}
              className={`px-2 py-0.5 rounded-[3px] text-[11px] font-medium cursor-pointer transition-colors ${
                uiMode === 'simple'
                  ? 'bg-accent text-white'
                  : 'text-sec hover:text-main'
              }`}
            >
              Simples
            </button>
            <button
              type="button"
              onClick={() => onChangeUiMode('pro')}
              className={`px-2 py-0.5 rounded-[3px] text-[11px] font-mono-tech font-medium cursor-pointer transition-colors ${
                uiMode === 'pro'
                  ? 'bg-elevated text-main border border-subtle'
                  : 'text-sec hover:text-main'
              }`}
            >
              Pro
            </button>
          </div>

          <div ref={themeRef} className="relative">
            <button
              type="button"
              onClick={() => {
                setThemeOpen((prev) => !prev);
                setEngineOpen(false);
              }}
              className="btn-tactile !p-1.5"
              title="Aparência e Cores"
              aria-label="Aparência e cores"
            >
              <Sun size={14} />
            </button>

            {themeOpen && (
              <div
                className="absolute right-0 mt-1.5 w-64 rounded-[6px] border border-subtle bg-panel p-3 z-50"
                style={{ boxShadow: 'var(--shadow-popover)' }}
              >
                <div className="text-[10px] font-mono-tech uppercase text-mut mb-2">
                  Superfície
                </div>
                <div className="grid grid-cols-2 gap-1.5 mb-3">
                  <button
                    type="button"
                    onClick={() => onChangeTheme('dark')}
                    className={`px-2 py-2 rounded-[5px] border text-[11px] font-medium flex items-center gap-1.5 cursor-pointer ${
                      theme === 'dark'
                        ? 'border-accent bg-elevated text-main'
                        : 'border-subtle hover-elevated text-sec'
                    }`}
                  >
                    <span className="w-3 h-3 rounded-[2px] bg-[#0D0E10] border border-[#3A404A] shrink-0" />
                    <span className="truncate">Estúdio</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onChangeTheme('paper')}
                    className={`px-2 py-2 rounded-[5px] border text-[11px] font-medium flex items-center gap-1.5 cursor-pointer ${
                      theme === 'paper'
                        ? 'border-accent bg-elevated text-main'
                        : 'border-subtle hover-elevated text-sec'
                    }`}
                  >
                    <span className="w-3 h-3 rounded-[2px] bg-[#F4F3EE] border border-[#C5C2B7] shrink-0" />
                    <span className="truncate">Papel Quente</span>
                  </button>
                </div>

                <div className="text-[10px] font-mono-tech uppercase text-mut mb-2">
                  Cor de Acento
                </div>
                <div className="grid grid-cols-5 gap-2">
                  {ACCENT_OPTIONS.map((opt) => {
                    const active = opt.id === accent;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        title={opt.label}
                        aria-label={`Acento ${opt.label}`}
                        onClick={() => onChangeAccent(opt.id)}
                        className="h-7 rounded-[4px] border cursor-pointer transition-transform"
                        style={{
                          backgroundColor: opt.hex,
                          borderColor: active ? 'var(--text-primary)' : 'transparent',
                          transform: active ? 'scale(1.08)' : 'scale(1)',
                        }}
                      />
                    );
                  })}
                </div>
                <div className="mt-2 text-[11px] font-mono-tech text-sec text-center">
                  {currentAccent.label} ({currentAccent.hex})
                </div>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => onSelectPage('agentes')}
            className="hidden sm:inline-flex btn-tactile !py-1 !px-2 font-mono-tech text-[11px]"
            title="Chaves BYOA e configurações do motor"
          >
            API
          </button>

          <button
            type="button"
            onClick={() => onSelectPage('agentes')}
            className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[5px] border border-subtle bg-elevated hover-elevated text-[11px] font-mono-tech text-sec cursor-pointer"
            title={apiOnline ? 'Motor Local Online' : 'Sem conexão com a API'}
          >
            <span
              className={`w-2 h-2 rounded-full ${apiOnline ? 'pulse-dot' : ''}`}
              style={{
                backgroundColor: apiOnline ? 'var(--status-ok)' : 'var(--status-err)',
              }}
            />
            <span>PC Local</span>
          </button>

          {activePage === 'workbench' && (
            <button
              type="button"
              onClick={onToggleRightDrawer}
              className="lg:hidden btn-tactile !p-1.5"
              title="Preferências e Preview"
              aria-label="Abrir preferências e preview"
            >
              <PanelRight size={15} />
            </button>
          )}
        </div>
      </header>

      {/* Mobile Navigation Strip */}
      <nav
        className="md:hidden border-b border-subtle bg-panel flex items-center justify-around px-1 py-1 shrink-0 z-20"
        aria-label="Navegação mobile"
      >
        {MOBILE_TABS.map((tab) => {
          const active = activePage === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => onSelectPage(tab.id)}
              className={`px-2.5 py-1 rounded-[4px] text-[11px] font-medium cursor-pointer ${
                active ? 'bg-accent-soft text-accent' : 'text-sec'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </nav>
    </>
  );
}
