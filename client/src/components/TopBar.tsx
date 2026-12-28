import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ChevronDown,
  Menu,
  Moon,
  PanelLeft,
  PanelRight,
  Settings,
  Sun,
} from 'lucide-react';
import {
  ACCENT_OPTIONS,
  type AccentId,
  type EngineId,
  type PageId,
  type SystemTelemetryResponse,
  type ThemeId,
  type UiMode,
} from '../api/client';
import { RigStudioLogo } from './RigStudioLogo';
import { TopBarTelemetryButton } from './SystemTelemetryDock';

interface TopBarProps {
  activePage: PageId;
  activeEngine: EngineId;
  theme: ThemeId;
  accent: AccentId;
  uiMode: UiMode;
  apiOnline: boolean;
  telemetry?: SystemTelemetryResponse | null;
  rightPanelVisible?: boolean;
  rightPanelHasActivity?: boolean;
  leftSidebarCollapsed?: boolean;
  onSelectPage: (page: PageId) => void;
  onSelectEngine: (engine: EngineId) => void;
  onChangeTheme: (theme: ThemeId) => void;
  onChangeAccent: (accent: AccentId) => void;
  onChangeUiMode: (mode: UiMode) => void;
  onToggleLeftDrawer: () => void;
  onToggleRightDrawer: () => void;
  onToggleDesktopLeft?: () => void;
  onToggleDesktopRight?: () => void;
  onOpenOnboarding?: () => void;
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

const SETTINGS_NAV: Array<{ id: PageId; label: string; desc: string }> = [
  { id: 'workbench', label: 'Workbench', desc: 'Projetos e edição' },
  { id: 'fluxos', label: 'Fluxos', desc: 'Atalhos salvos (/)' },
  { id: 'automacoes', label: 'Automações & Bots', desc: 'Telegram e MCP' },
  { id: 'agentes', label: 'Agentes & API', desc: 'Chaves, sub-agentes e QR' },
];

export function TopBar({
  activePage,
  activeEngine,
  theme,
  accent,
  uiMode,
  apiOnline,
  telemetry = null,
  rightPanelVisible = false,
  rightPanelHasActivity = false,
  leftSidebarCollapsed = false,
  onSelectPage,
  onSelectEngine,
  onChangeTheme,
  onChangeAccent,
  onChangeUiMode,
  onToggleLeftDrawer,
  onToggleRightDrawer,
  onToggleDesktopLeft,
  onToggleDesktopRight,
  onOpenOnboarding,
}: TopBarProps) {
  const [engineOpen, setEngineOpen] = useState(false);
  const [themeOpen, setThemeOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const engineRef = useRef<HTMLDivElement>(null);
  const themeRef = useRef<HTMLDivElement>(null);
  const settingsRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handleOutside(event: MouseEvent) {
      const target = event.target as Node;
      if (engineRef.current && !engineRef.current.contains(target)) {
        setEngineOpen(false);
      }
      if (themeRef.current && !themeRef.current.contains(target)) {
        setThemeOpen(false);
      }
      if (settingsRef.current && !settingsRef.current.contains(target)) {
        setSettingsOpen(false);
      }
    }
    function handleEscape(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setEngineOpen(false);
        setThemeOpen(false);
        setSettingsOpen(false);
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
  const isSimple = uiMode === 'simple';

  function renderThemeControls() {
    return (
      <>
        <div className="text-[10px] font-mono-tech uppercase text-mut mb-1.5">
          Superfície
        </div>
        <div className="grid grid-cols-2 gap-1.5 mb-3">
          <button
            type="button"
            onClick={() => onChangeTheme('paper')}
            className={`px-2 py-2 rounded-xl border text-[11px] font-medium flex items-center gap-1.5 cursor-pointer ${
              theme === 'paper'
                ? 'border-accent bg-accent-soft text-main'
                : 'border-subtle hover-elevated text-sec'
            }`}
          >
            <span className="w-3 h-3 rounded-[4px] bg-[#F8FAFC] border border-[#CBD5E1] shrink-0" />
            <span className="truncate">Papel Studio</span>
          </button>
          <button
            type="button"
            onClick={() => onChangeTheme('dark')}
            className={`px-2 py-2 rounded-xl border text-[11px] font-medium flex items-center gap-1.5 cursor-pointer ${
              theme === 'dark'
                ? 'border-accent bg-accent-soft text-main'
                : 'border-subtle hover-elevated text-sec'
            }`}
          >
            <span className="w-3 h-3 rounded-[4px] bg-[#0B0F17] border border-[#32415B] shrink-0" />
            <span className="truncate">Estúdio Noturno</span>
          </button>
        </div>

        <div className="text-[10px] font-mono-tech uppercase text-mut mb-1.5">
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
                className="h-7 rounded-lg border-2 cursor-pointer transition-transform"
                style={{
                  backgroundColor: opt.hex,
                  borderColor: active ? 'var(--text-primary)' : 'transparent',
                  transform: active ? 'scale(1.08)' : 'scale(1)',
                }}
              />
            );
          })}
        </div>
        <div className="mt-2 text-[10px] font-mono-tech text-sec text-center">
          {currentAccent.label}
        </div>
      </>
    );
  }

  return (
    <>
      <header className="h-14 border-b border-subtle/80 bg-base flex items-center justify-between px-2.5 sm:px-5 gap-1.5 shrink-0 z-30">
        {/* Left: Sidebar trigger + Logo + Engine selector */}
        <div className="flex items-center gap-1.5 sm:gap-2.5 min-w-0">
          {activePage === 'workbench' && (
            <>
              <button
                type="button"
                onClick={onToggleLeftDrawer}
                className="lg:hidden btn-tactile !p-1.5 shrink-0"
                title="Abrir barra lateral"
                aria-label="Abrir bibliotecas e conversas"
              >
                <Menu size={15} />
              </button>
              {isSimple && onToggleDesktopLeft && (
                <button
                  type="button"
                  onClick={onToggleDesktopLeft}
                  className={`hidden lg:inline-flex btn-tactile !p-1.5 ${
                    !leftSidebarCollapsed ? '!border-strong !bg-elevated' : ''
                  }`}
                  title={leftSidebarCollapsed ? 'Mostrar barra lateral' : 'Recolher barra lateral'}
                  aria-label={leftSidebarCollapsed ? 'Mostrar lateral' : 'Recolher lateral'}
                >
                  <PanelLeft size={15} />
                </button>
              )}
            </>
          )}

          <button
            type="button"
            onClick={() => onSelectPage('workbench')}
            className="inline-flex items-center cursor-pointer shrink-0 bg-transparent border-0 p-0"
            title="RIG Studio"
          >
            <span className="hidden sm:inline-flex">
              <RigStudioLogo size={30} withWordmark />
            </span>
            <span className="inline-flex sm:hidden">
              <RigStudioLogo size={28} />
            </span>
          </button>

          <div ref={engineRef} className="relative shrink-0">
            <button
              type="button"
              onClick={() => {
                setEngineOpen((prev) => !prev);
                setThemeOpen(false);
                setSettingsOpen(false);
              }}
              className="btn-tactile !py-1.5 !px-2 sm:!px-2.5 !rounded-xl font-medium whitespace-nowrap"
              aria-haspopup="menu"
              aria-expanded={engineOpen}
            >
              <span className="w-2 h-2 rounded-full bg-comp shrink-0" />
              <span className="text-[11px] sm:text-xs font-semibold">
                {isSimple
                  ? activeEngine === 'editor'
                    ? 'Editor'
                    : 'Criador'
                  : activeEngine === 'editor'
                    ? 'Modo Editor'
                    : 'Modo Criador'}
              </span>
              <ChevronDown size={12} className="text-sec" />
            </button>

            {engineOpen && (
              <div
                role="menu"
                className="rig-card absolute left-0 mt-2 w-60 p-1.5 z-50"
                style={{ boxShadow: 'var(--shadow-popover)' }}
              >
                <div className="text-[10px] font-mono-tech uppercase text-mut px-2.5 py-1">
                  Selecionar Motor
                </div>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    onSelectEngine('editor');
                    setEngineOpen(false);
                  }}
                  className="w-full text-left px-2.5 py-2 rounded-xl hover-elevated flex items-center justify-between text-xs cursor-pointer bg-transparent border-0"
                >
                  <div>
                    <div className="font-semibold text-main">Modo Editor</div>
                    <div className="text-[11px] text-sec">Cortes, Shorts e Showcase 3D</div>
                  </div>
                  {activeEngine === 'editor' && (
                    <span className="w-2 h-2 rounded-full bg-comp shrink-0" />
                  )}
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    onSelectEngine('creator');
                    setEngineOpen(false);
                  }}
                  className="w-full text-left px-2.5 py-2 rounded-xl hover-elevated flex items-center justify-between text-xs mt-0.5 cursor-pointer bg-transparent border-0"
                >
                  <div>
                    <div className="font-semibold text-main">Modo Criador</div>
                    <div className="text-[11px] text-sec">Launch 3D, Roblox e Storytelling</div>
                  </div>
                  {activeEngine === 'creator' && (
                    <span className="w-2 h-2 rounded-full bg-comp shrink-0" />
                  )}
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Center: Clean calm header in Simples; full 4 tabs in Pro */}
        {isSimple ? (
          activePage !== 'workbench' ? (
            <button
              type="button"
              onClick={() => onSelectPage('workbench')}
              className="btn-tactile !py-1.5 !px-3 text-xs font-medium"
            >
              <ArrowLeft size={13} className="text-accent" />
              <span className="hidden sm:inline">Voltar ao Workbench</span>
              <span className="sm:hidden">Voltar</span>
            </button>
          ) : (
            <div />
          )
        ) : (
          <nav className="hidden md:flex items-center gap-1 h-full" aria-label="Navegação principal">
            {DESKTOP_TABS.map((tab) => {
              const active = activePage === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => onSelectPage(tab.id)}
                  className={`relative h-full px-3 flex items-center text-xs font-medium transition-colors cursor-pointer whitespace-nowrap bg-transparent border-0 ${
                    active ? 'text-accent font-semibold' : 'text-sec hover:text-main'
                  }`}
                >
                  {tab.label}
                  {active && (
                    <span className="absolute bottom-0 left-2.5 right-2.5 h-[2px] bg-accent rounded-t-full" />
                  )}
                </button>
              );
            })}
          </nav>
        )}

        {/* Right: Contextual telemetry pill (collapsed sidebar) + Abrir preview + 1-click Escuro/Claro + Simples|Pro + Ajustes */}
        <div className="flex items-center gap-2 shrink-0">
          {isSimple && activePage === 'workbench' && leftSidebarCollapsed && onToggleDesktopLeft && (
            <TopBarTelemetryButton telemetry={telemetry} onClick={onToggleDesktopLeft} />
          )}

          {isSimple && activePage === 'workbench' && onToggleDesktopRight && (
            <button
              type="button"
              onClick={onToggleDesktopRight}
              className={`hidden lg:inline-flex btn-tactile !py-1.5 !px-3 text-xs relative ${
                rightPanelVisible ? '!border-accent !bg-accent-soft !text-accent' : ''
              }`}
              title={rightPanelVisible ? 'Fechar preview' : 'Abrir preview'}
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  rightPanelHasActivity && !rightPanelVisible
                    ? 'bg-comp pulse-dot'
                    : 'bg-accent'
                }`}
              />
              <span>{rightPanelVisible ? 'Preview' : 'Abrir preview'}</span>
            </button>
          )}

          {/* 1-click Theme Toggle in Pro mode (in Simples it lives inside Ajustes to avoid duplication) */}
          {!isSimple && (
            <button
              type="button"
              onClick={() => onChangeTheme(theme === 'dark' ? 'paper' : 'dark')}
              className="hidden sm:inline-flex btn-tactile !py-1.5 !px-2.5 text-xs text-sec hover:text-main"
              aria-label="Alternar tema claro e escuro"
              title={theme === 'dark' ? 'Mudar para Papel Studio (claro)' : 'Mudar para Estúdio Noturno (escuro)'}
            >
              {theme === 'dark' ? <Sun size={14} className="text-comp" /> : <Moon size={14} className="text-accent" />}
              <span>{theme === 'dark' ? 'Claro' : 'Escuro'}</span>
            </button>
          )}

          {!isSimple && (
            <div
              className="inline-flex rounded-xl border border-subtle bg-elevated p-0.5 shrink-0"
              role="group"
              aria-label="Modo de interface"
              title="Alternar entre interface limpa (Simples) e controles técnicos completos (Pro)"
            >
              <button
                type="button"
                onClick={() => onChangeUiMode('simple')}
                className="px-2 sm:px-2.5 py-1 rounded-[9px] text-[10px] sm:text-[11px] font-semibold cursor-pointer transition-colors border-0 bg-transparent text-sec hover:text-main"
              >
                Simples
              </button>
              <button
                type="button"
                onClick={() => onChangeUiMode('pro')}
                className="px-2 sm:px-2.5 py-1 rounded-[9px] text-[10px] sm:text-[11px] font-mono-tech font-medium cursor-pointer transition-colors border-0 bg-panel text-main studio-card"
              >
                Pro
              </button>
            </div>
          )}

          {isSimple ? (
            <div ref={settingsRef} className="relative shrink-0">
              <button
                type="button"
                onClick={() => {
                  setSettingsOpen((prev) => !prev);
                  setEngineOpen(false);
                }}
                className={`btn-tactile !py-1.5 !px-1.5 sm:!px-2.5 text-xs ${
                  settingsOpen ? '!border-accent !text-accent' : ''
                }`}
                aria-label="Ajustes e menu"
                title="Menu, páginas, cores e chaves"
              >
                <Settings size={14} />
                <span className="hidden sm:inline">Ajustes</span>
              </button>

              {settingsOpen && (
                <div
                  className="rig-card absolute right-0 mt-2 w-72 p-3 z-50 space-y-3"
                  style={{ boxShadow: 'var(--shadow-popover)' }}
                >
                  <div className="space-y-1">
                    <div className="flex items-center justify-between px-1 pb-1">
                      <span className="text-[10px] font-mono-tech uppercase text-mut">
                        Ir para
                      </span>
                      <span className="inline-flex items-center gap-1.5 text-[10px] font-mono-tech text-sec">
                        <span
                          className={`w-2 h-2 rounded-full ${apiOnline ? 'pulse-dot' : ''}`}
                          style={{
                            backgroundColor: apiOnline ? 'var(--status-ok)' : 'var(--status-err)',
                          }}
                        />
                        {apiOnline ? 'PC Local' : 'Offline'}
                      </span>
                    </div>
                    {SETTINGS_NAV.map((item) => {
                      const active = activePage === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => {
                            onSelectPage(item.id);
                            setSettingsOpen(false);
                          }}
                          className={`w-full text-left px-2.5 py-2 rounded-xl flex items-center justify-between text-xs cursor-pointer transition-colors border-0 ${
                            active
                              ? 'bg-accent-soft text-accent font-semibold'
                              : 'bg-transparent hover-elevated text-main'
                          }`}
                        >
                          <span>{item.label}</span>
                          <span className="text-[10px] text-mut font-normal">{item.desc}</span>
                        </button>
                      );
                    })}
                  </div>

                  {onOpenOnboarding && (
                    <div className="pt-2 border-t border-subtle space-y-1">
                      <button
                        type="button"
                        onClick={() => {
                          onOpenOnboarding();
                          setSettingsOpen(false);
                        }}
                        className="w-full text-left px-2.5 py-2 rounded-xl hover-elevated flex items-center justify-between text-xs cursor-pointer transition-colors border-0 bg-transparent text-main"
                      >
                        <span className="font-medium">Checkup &amp; Setup</span>
                        <span className="text-[10px] text-accent font-mono-tech">Abrir</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onChangeUiMode('pro');
                          setSettingsOpen(false);
                        }}
                        className="w-full text-left px-2.5 py-2 rounded-xl hover-elevated flex items-center justify-between text-xs cursor-pointer transition-colors border-0 bg-transparent text-sec hover:text-main"
                      >
                        <span>Modo avançado (Pro)</span>
                        <span className="text-[10px] font-mono-tech text-mut">Ativar</span>
                      </button>
                    </div>
                  )}

                  <div className="pt-2.5 border-t border-subtle">{renderThemeControls()}</div>
                </div>
              )}
            </div>
          ) : (
            <>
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
                  <Settings size={14} />
                </button>

                {themeOpen && (
                  <div
                    className="rig-card absolute right-0 mt-2 w-64 p-3 z-50"
                    style={{ boxShadow: 'var(--shadow-popover)' }}
                  >
                    {renderThemeControls()}
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={() => onSelectPage('agentes')}
                className="hidden sm:inline-flex btn-tactile !py-1.5 !px-2.5 font-mono-tech text-[11px]"
                title="Chaves BYOA e configurações do motor"
              >
                API
              </button>

              <button
                type="button"
                onClick={() => onSelectPage('agentes')}
                className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border border-subtle bg-panel hover-elevated text-[11px] font-mono-tech text-sec cursor-pointer studio-card"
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
            </>
          )}

          {activePage === 'workbench' && (
            <button
              type="button"
              onClick={onToggleRightDrawer}
              className="lg:hidden btn-tactile !p-1.5 relative"
              title="Abrir preview"
              aria-label="Abrir preferências e preview"
            >
              <PanelRight size={15} />
              {rightPanelHasActivity && (
                <span className="absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full bg-comp" />
              )}
            </button>
          )}
        </div>
      </header>

      {/* Mobile Navigation Strip — Pro mode */}
      {!isSimple && (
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
                className={`px-2.5 py-1 rounded-lg text-[11px] font-medium cursor-pointer border-0 ${
                  active ? 'bg-accent-soft text-accent' : 'bg-transparent text-sec'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </nav>
      )}
    </>
  );
}
