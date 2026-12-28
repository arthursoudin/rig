import { useCallback, useEffect, useState } from 'react';
import {
  ENGINE_FALLBACK_META,
  rigApi,
  subscribeEvents,
  type AccentId,
  type AgentStreamPayload,
  type EngineId,
  type LiveRenderPayload,
  type PageId,
  type QuotaLimitsSetting,
  type RigSettings,
  type SettingsPatch,
  type SystemStatusResponse,
  type SystemTelemetryResponse,
  type ThemeId,
  type TokenEconomyMode,
  type UiMode,
  type Workflow,
} from './api/client';
import { OnboardingWizard } from './components/OnboardingWizard';
import { ToastStack, type ToastItem } from './components/Toast';
import { TopBar } from './components/TopBar';
import { AgentsEnginePage } from './pages/AgentsEnginePage';
import { AutomationsPage } from './pages/AutomationsPage';
import { WorkbenchPage } from './pages/WorkbenchPage';
import { WorkflowsPage } from './pages/WorkflowsPage';

export function App() {
  const [activePage, setActivePage] = useState<PageId>('workbench');
  const [settings, setSettings] = useState<RigSettings | null>(null);
  const [systemStatus, setSystemStatus] = useState<SystemStatusResponse | null>(null);
  const [telemetry, setTelemetry] = useState<SystemTelemetryResponse | null>(null);
  const [apiOnline, setApiOnline] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);
  const [agentStream, setAgentStream] = useState<AgentStreamPayload | null>(null);
  const [liveRender, setLiveRender] = useState<LiveRenderPayload | null>(null);
  const [leftDrawerOpen, setLeftDrawerOpen] = useState(false);
  const [rightDrawerOpen, setRightDrawerOpen] = useState(false);
  const [leftSidebarCollapsed, setLeftSidebarCollapsed] = useState(false);
  const [manualRightPanel, setManualRightPanel] = useState<boolean | null>(null);
  const [rightPanelHasActivity, setRightPanelHasActivity] = useState(false);
  const [pendingSlashCommand, setPendingSlashCommand] = useState<string | null>(null);
  const [onboardingOpen, setOnboardingOpen] = useState(false);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const pushToast = useCallback(
    (message: string, kind: 'info' | 'success' | 'error' = 'info') => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setToasts((prev) => [...prev.slice(-3), { id, message, kind }]);
      setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 3200);
    },
    []
  );

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const refreshStatus = useCallback(async () => {
    try {
      const [h, s] = await Promise.all([rigApi.health(), rigApi.systemStatus()]);
      setApiOnline(Boolean(h.ok));
      setSystemStatus(s);
    } catch {
      setApiOnline(false);
    }
  }, []);

  const refreshTelemetry = useCallback(async () => {
    try {
      const data = await rigApi.systemTelemetry();
      setTelemetry(data);
    } catch {
      // Ignore transient telemetry fetch failure
    }
  }, []);

  useEffect(() => {
    void refreshTelemetry();
    const timer = setInterval(() => void refreshTelemetry(), 15_000);
    return () => clearInterval(timer);
  }, [refreshTelemetry, refreshTick]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const [h, s, cfg] = await Promise.all([
          rigApi.health(),
          rigApi.systemStatus(),
          rigApi.getSettings(),
        ]);
        if (cancelled) return;
        setApiOnline(Boolean(h.ok));
        setSystemStatus(s);
        setSettings(cfg);
        if (cfg.onboarding_completed === false) {
          setOnboardingOpen(true);
        }
        document.documentElement.dataset.theme = cfg.theme;
        document.documentElement.dataset.accent = cfg.accent;
      } catch (err) {
        if (!cancelled) {
          setApiOnline(false);
          setLoadError(
            err instanceof Error
              ? err.message
              : 'Não foi possível conectar ao servidor RIG.'
          );
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  // Subscribe to real-time SSE updates from server
  useEffect(() => {
    const bump = () => setRefreshTick((tick) => tick + 1);
    return subscribeEvents({
      onConnectionChange: (connected) => {
        if (connected) setApiOnline(true);
      },
      onSettingsUpdated: (next) => {
        setSettings(next);
        document.documentElement.dataset.theme = next.theme;
        document.documentElement.dataset.accent = next.accent;
      },
      onConversationUpdated: bump,
      onLibraryUpdated: bump,
      onPreferencesUpdated: bump,
      onMemoriesUpdated: bump,
      onTimelineUpdated: bump,
      onQueueUpdated: bump,
      onRenderLive: (payload) => {
        setLiveRender(payload);
      },
      onAgentStream: (payload) => {
        setAgentStream(payload);
      },
    });
  }, []);

  const patchSettings = useCallback(async (patch: SettingsPatch): Promise<RigSettings> => {
    if (patch.theme) document.documentElement.dataset.theme = patch.theme;
    if (patch.accent) document.documentElement.dataset.accent = patch.accent;
    const updated = await rigApi.patchSettings(patch);
    setSettings(updated);
    document.documentElement.dataset.theme = updated.theme;
    document.documentElement.dataset.accent = updated.accent;
    return updated;
  }, []);

  async function handleSelectEngine(engine: EngineId) {
    if (!settings || settings.active_engine === engine) return;
    setLeftDrawerOpen(false);
    setRightDrawerOpen(false);
    try {
      await patchSettings({ active_engine: engine });
      pushToast(
        engine === 'editor' ? 'Motor: Modo Editor ativo.' : 'Motor: Modo Criador ativo.',
        'info'
      );
    } catch (err) {
      pushToast(
        err instanceof Error ? err.message : 'Erro ao alternar motor.',
        'error'
      );
    }
  }

  async function handleChangeTheme(theme: ThemeId) {
    try {
      await patchSettings({ theme });
      pushToast(theme === 'paper' ? 'Tema: Papel Studio' : 'Tema: Estúdio Noturno', 'info');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Erro ao salvar tema.', 'error');
    }
  }

  async function handleChangeAccent(accent: AccentId) {
    try {
      await patchSettings({ accent });
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Erro ao salvar acento.', 'error');
    }
  }

  async function handleChangeModel(modelId: string) {
    try {
      await patchSettings({ default_model: modelId });
      pushToast('Modelo padrão atualizado.', 'info');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Erro ao alterar modelo.', 'error');
    }
  }

  async function handleChangeTokenEconomy(mode: TokenEconomyMode) {
    try {
      await patchSettings({ token_economy: mode });
      const label =
        mode === 'ultra_eco'
          ? 'Eco ⚡'
          : mode === 'quality'
            ? 'Qualidade'
            : 'Equilibrado';
      pushToast(`Economia de tokens: ${label}`, 'info');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Erro ao alterar economia.', 'error');
    }
  }

  async function handleChangeUiMode(uiMode: UiMode) {
    try {
      await patchSettings({ ui_mode: uiMode });
      pushToast(
        uiMode === 'simple'
          ? 'HUD Simples ativado (só o essencial).'
          : 'HUD Pro ativado (controles completos).',
        'info'
      );
    } catch (err) {
      pushToast(
        err instanceof Error ? err.message : 'Erro ao alternar modo da interface.',
        'error'
      );
    }
  }

  async function handleRunWorkflowInChat(workflow: Workflow) {
    if (settings && settings.active_engine !== workflow.engine) {
      try {
        await patchSettings({ active_engine: workflow.engine });
      } catch (err) {
        pushToast(
          err instanceof Error ? err.message : 'Erro ao trocar motor.',
          'error'
        );
        return;
      }
    }
    setPendingSlashCommand(workflow.slash_command);
    setActivePage('workbench');
    pushToast(`Atalho ${workflow.slash_command} carregado no chat.`, 'info');
  }

  if (loadError && !settings) {
    return (
      <div className="h-screen flex items-center justify-center bg-base p-6">
        <div className="max-w-md w-full rounded-[6px] border border-strong bg-panel p-5 space-y-3">
          <div className="font-mono-tech text-xs uppercase text-[var(--status-err)]">
            Erro de Conexão // RIG
          </div>
          <p className="text-sm text-main">{loadError}</p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="btn-accent"
          >
            Tentar novamente
          </button>
        </div>
      </div>
    );
  }

  if (!settings) {
    return (
      <div className="h-screen flex items-center justify-center bg-base">
        <div className="flex items-center gap-2.5 font-mono-tech text-xs text-sec">
          <span className="w-2.5 h-2.5 rounded-[2px] bg-accent pulse-dot" />
          <span>Iniciando RIG...</span>
        </div>
      </div>
    );
  }

  const activeEngine = settings.active_engine;
  const engineMeta =
    systemStatus?.engines?.[activeEngine] ?? ENGINE_FALLBACK_META[activeEngine];

  const uiMode: UiMode = settings.ui_mode ?? 'simple';
  const rightPanelVisible =
    uiMode === 'pro' ? true : (manualRightPanel ?? rightPanelHasActivity);

  async function handleUpdateQuotaPreset(preset: QuotaLimitsSetting) {
    try {
      await patchSettings({ quota_limits: preset });
      await refreshTelemetry();
      pushToast(`Limite de IA ajustado: ${preset.planLabel}.`, 'success');
    } catch (err) {
      pushToast(
        err instanceof Error ? err.message : 'Erro ao atualizar limite de IA.',
        'error'
      );
    }
  }

  async function handleCleanTemp() {
    try {
      const res = await rigApi.cleanTempStorage();
      await refreshTelemetry();
      const mb = (res.freedBytes / 1_048_576).toFixed(1).replace('.', ',');
      pushToast(
        res.removedCount > 0
          ? `Limpeza concluída: ${mb} MB liberados (${res.removedCount} itens).`
          : 'Nenhum arquivo temporário para limpar.',
        'success'
      );
    } catch (err) {
      pushToast(
        err instanceof Error ? err.message : 'Erro ao limpar arquivos temporários.',
        'error'
      );
    }
  }

  return (
    <div className="h-screen flex flex-col overflow-hidden bg-base text-main">
      <TopBar
        activePage={activePage}
        activeEngine={activeEngine}
        theme={settings.theme}
        accent={settings.accent}
        uiMode={uiMode}
        apiOnline={apiOnline}
        telemetry={telemetry}
        rightPanelVisible={rightPanelVisible}
        rightPanelHasActivity={rightPanelHasActivity}
        leftSidebarCollapsed={leftSidebarCollapsed}
        onSelectPage={(page) => {
          setActivePage(page);
          setLeftDrawerOpen(false);
          setRightDrawerOpen(false);
        }}
        onSelectEngine={(engine) => void handleSelectEngine(engine)}
        onChangeTheme={(theme) => void handleChangeTheme(theme)}
        onChangeAccent={(accent) => void handleChangeAccent(accent)}
        onChangeUiMode={(mode) => {
          setManualRightPanel(null);
          void handleChangeUiMode(mode);
        }}
        onToggleLeftDrawer={() => {
          setRightDrawerOpen(false);
          setLeftDrawerOpen((prev) => !prev);
        }}
        onToggleRightDrawer={() => {
          setLeftDrawerOpen(false);
          setRightDrawerOpen((prev) => !prev);
        }}
        onToggleDesktopLeft={() => setLeftSidebarCollapsed((prev) => !prev)}
        onToggleDesktopRight={() => setManualRightPanel(!rightPanelVisible)}
        onOpenOnboarding={() => setOnboardingOpen(true)}
      />

      <main className="flex-1 overflow-hidden relative">
        {activePage === 'workbench' && (
          <WorkbenchPage
            activeEngine={activeEngine}
            engineMeta={engineMeta}
            selectedModel={settings.default_model}
            tokenEconomy={settings.token_economy}
            uiMode={uiMode}
            refreshTick={refreshTick}
            agentStream={agentStream}
            liveRender={liveRender}
            telemetry={telemetry}
            onUpdateQuotaPreset={handleUpdateQuotaPreset}
            onCleanTemp={handleCleanTemp}
            leftDrawerOpen={leftDrawerOpen}
            rightDrawerOpen={rightDrawerOpen}
            leftSidebarCollapsed={leftSidebarCollapsed}
            desktopRightOpen={rightPanelVisible}
            onRightPanelActivityChange={setRightPanelHasActivity}
            onSetDesktopRightOpen={(open) => setManualRightPanel(open)}
            pendingSlashCommand={pendingSlashCommand}
            onConsumePendingSlash={() => setPendingSlashCommand(null)}
            onCloseDrawers={() => {
              setLeftDrawerOpen(false);
              setRightDrawerOpen(false);
            }}
            onChangeModel={(modelId) => void handleChangeModel(modelId)}
            onChangeTokenEconomy={(mode) => void handleChangeTokenEconomy(mode)}
            onOpenSettings={() => setActivePage('agentes')}
            aiConnected={Object.values(settings.byoa_providers).some(
              (p) => p.enabled && Boolean(p.configured)
            )}
            onOpenOnboarding={() => setOnboardingOpen(true)}
            onToast={pushToast}
          />
        )}

        {activePage === 'fluxos' && (
          <WorkflowsPage
            activeEngine={activeEngine}
            onRunInChat={(wf) => void handleRunWorkflowInChat(wf)}
            onToast={pushToast}
          />
        )}

        {activePage === 'automacoes' && (
          <AutomationsPage
            settings={settings}
            onPatchSettings={patchSettings}
            onToast={pushToast}
          />
        )}

        {activePage === 'agentes' && (
          <AgentsEnginePage
            settings={settings}
            systemStatus={systemStatus}
            onPatchSettings={patchSettings}
            onRefreshStatus={refreshStatus}
            onToast={pushToast}
          />
        )}
      </main>

      <OnboardingWizard
        open={onboardingOpen}
        settings={settings}
        onPatchSettings={patchSettings}
        onRefreshStatus={refreshStatus}
        onComplete={({ demoItem, suggestedPrompt }) => {
          setOnboardingOpen(false);
          setActivePage('workbench');
          setRefreshTick((t) => t + 1);
          if (suggestedPrompt) {
            setPendingSlashCommand(suggestedPrompt);
          }
          if (demoItem) {
            pushToast(`Vídeo de exemplo pronto (@${demoItem.handle}).`, 'success');
          } else {
            pushToast('Configuração concluída!', 'success');
          }
        }}
        onClose={() => setOnboardingOpen(false)}
        onToast={pushToast}
      />

      <ToastStack toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
