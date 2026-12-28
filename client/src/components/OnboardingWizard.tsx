import { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Loader2,
  Play,
  RefreshCw,
  Terminal,
  X,
} from 'lucide-react';
import {
  rigApi,
  type ByoaAuthMode,
  type LibraryItem,
  type RigSettings,
  type SettingsPatch,
  type SystemStatusResponse,
  type SystemTelemetryResponse,
} from '../api/client';
import { RigStudioLogo } from './RigStudioLogo';

interface OnboardingWizardProps {
  open: boolean;
  settings: RigSettings;
  onPatchSettings: (patch: SettingsPatch) => Promise<RigSettings>;
  onRefreshStatus: () => Promise<void>;
  onComplete: (options: {
    demoItem?: LibraryItem;
    suggestedPrompt?: string;
  }) => void;
  onClose: () => void;
  onToast: (message: string, kind?: 'info' | 'success' | 'error') => void;
}

type WizardStep = 0 | 1;

type DetectedCli = {
  provider: 'anthropic' | 'gemini' | 'openai' | 'opencode';
  label: string;
  command: string;
  authMode: ByoaAuthMode;
  defaultModel: string;
  version: string | null;
};

function fmtGb(bytes: number | null | undefined): string {
  if (!bytes || !Number.isFinite(bytes)) return '—';
  return `${(bytes / 1_073_741_824).toFixed(1).replace('.', ',')} GB`;
}

export function OnboardingWizard({
  open,
  settings,
  onPatchSettings,
  onRefreshStatus,
  onComplete,
  onClose,
  onToast,
}: OnboardingWizardProps) {
  const [step, setStep] = useState<WizardStep>(0);
  const [checking, setChecking] = useState(false);
  const [status, setStatus] = useState<SystemStatusResponse | null>(null);
  const [telemetry, setTelemetry] = useState<SystemTelemetryResponse | null>(null);
  const [showDetails, setShowDetails] = useState(false);

  // AI connection choice (committed consistently on selection/finish)
  const [selectedCli, setSelectedCli] = useState<string | null>(null);
  const [useLocalOnly, setUseLocalOnly] = useState(false);
  const [showApiForm, setShowApiForm] = useState(false);
  const [apiProvider, setApiProvider] = useState<'anthropic' | 'gemini' | 'openai'>('gemini');
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [testingKey, setTestingKey] = useState(false);
  const [keyTestResult, setKeyTestResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [keySaved, setKeySaved] = useState(false);

  const [finishing, setFinishing] = useState(false);

  async function runCheckup() {
    setChecking(true);
    try {
      const [s, t] = await Promise.all([
        rigApi.systemStatus(),
        rigApi.systemTelemetry().catch(() => null),
      ]);
      setStatus(s);
      setTelemetry(t);
    } catch {
      onToast('Não foi possível verificar seu computador agora.', 'error');
    } finally {
      setChecking(false);
    }
  }

  useEffect(() => {
    if (!open) return;
    setStep(0);
    setShowDetails(false);
    setShowApiForm(false);
    setKeyTestResult(null);
    setKeySaved(false);
    void runCheckup();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        void handleSkip();
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  if (!open) return null;

  const detectedClis: DetectedCli[] = [];
  if (status?.hardware.clis?.claude?.available) {
    detectedClis.push({
      provider: 'anthropic',
      label: 'Claude',
      command: 'claude',
      authMode: 'account',
      defaultModel: 'anthropic:claude-3-7-sonnet',
      version: status.hardware.clis.claude.version,
    });
  }
  if (status?.hardware.clis?.gemini?.available) {
    detectedClis.push({
      provider: 'gemini',
      label: 'Gemini',
      command: 'gemini',
      authMode: 'account',
      defaultModel: 'gemini:gemini-2.5-flash',
      version: status.hardware.clis.gemini.version,
    });
  }
  if (status?.hardware.clis?.codex?.available) {
    detectedClis.push({
      provider: 'openai',
      label: 'Codex / ChatGPT',
      command: 'codex',
      authMode: 'account',
      defaultModel: 'openai:gpt-4o-mini',
      version: status.hardware.clis.codex.version,
    });
  }
  if (status?.hardware.clis?.opencode?.available) {
    detectedClis.push({
      provider: 'opencode',
      label: 'OpenCode',
      command: 'opencode',
      authMode: 'cli',
      defaultModel: 'opencode:default',
      version: status.hardware.clis.opencode.version,
    });
  }

  const hasConfiguredKey =
    (settings.byoa_providers.anthropic.enabled && Boolean(settings.byoa_providers.anthropic.configured)) ||
    (settings.byoa_providers.gemini.enabled && Boolean(settings.byoa_providers.gemini.configured)) ||
    (settings.byoa_providers.openai.enabled && Boolean(settings.byoa_providers.openai.configured)) ||
    (settings.byoa_providers.opencode.enabled && Boolean(settings.byoa_providers.opencode.configured)) ||
    (settings.byoa_providers.ollama.enabled && Boolean(settings.byoa_providers.ollama.configured));

  const ffmpegOk = Boolean(status?.hardware.ffmpeg?.available);
  const whisperOk = Boolean(status?.hardware.whisper?.available);
  const ramFree = fmtGb(telemetry?.pc.ram.freeBytes);
  const diskFree = fmtGb(telemetry?.pc.storage.diskFreeBytes);

  function handleSelectCli(cli: DetectedCli) {
    setSelectedCli(cli.provider);
    setUseLocalOnly(false);
    setKeySaved(false);
    setShowApiForm(false);
  }

  function handleSelectLocal() {
    setUseLocalOnly(true);
    setSelectedCli(null);
    setShowApiForm(false);
  }

  async function handleTestAndSaveKey() {
    if (!apiKeyInput.trim()) return;
    setTestingKey(true);
    setKeyTestResult(null);
    try {
      const res = await rigApi.testByoaProvider({
        provider: apiProvider,
        authMode: 'api_key',
        apiKey: apiKeyInput.trim(),
      });
      setKeyTestResult({ ok: res.ok, message: res.message });
      if (res.ok) {
        const defaultModelMap = {
          anthropic: 'anthropic:claude-3-7-sonnet',
          gemini: 'gemini:gemini-2.5-flash',
          openai: 'openai:gpt-4o-mini',
        };
        await onPatchSettings({
          default_model: defaultModelMap[apiProvider],
          byoa_providers: {
            [apiProvider]: {
              enabled: true,
              authMode: 'api_key',
              apiKey: apiKeyInput.trim(),
            },
          },
        });
        setUseLocalOnly(false);
        setSelectedCli(null);
        setKeySaved(true);
        onToast('Chave conectada e salva.', 'success');
      }
    } catch (err) {
      setKeyTestResult({
        ok: false,
        message: err instanceof Error ? err.message : 'Não foi possível validar a chave.',
      });
    } finally {
      setTestingKey(false);
    }
  }

  async function handleSkip() {
    try {
      await onPatchSettings({ onboarding_completed: true });
    } catch {
      // ignore
    }
    onClose();
  }

  async function handleFinish(withDemo: boolean) {
    setFinishing(true);
    try {
      const chosenCli = selectedCli
        ? detectedClis.find((c) => c.provider === selectedCli) ?? null
        : null;

      const patch: SettingsPatch = {
        onboarding_completed: true,
        ...(withDemo ? { active_engine: 'editor' } : {}),
        ...(useLocalOnly ? { token_economy: 'ultra_eco' } : {}),
      };

      if (chosenCli && !useLocalOnly) {
        patch.default_model = chosenCli.defaultModel;
        patch.byoa_providers = {
          [chosenCli.provider]: {
            enabled: true,
            authMode: chosenCli.authMode,
            cliCommand: chosenCli.command,
          },
        };
      }

      await onPatchSettings(patch);
      await onRefreshStatus().catch(() => null);

      let demoItem: LibraryItem | undefined;
      let suggestedPrompt: string | undefined;
      if (withDemo) {
        const seeded = await rigApi.seedDemoVideo();
        demoItem = seeded.item;
        suggestedPrompt = `Tira os silêncios de @${seeded.item.handle} e transforma em 1 Short 9:16 limpo.`;
      }

      onComplete({ demoItem, suggestedPrompt });
    } catch (err) {
      onToast(
        err instanceof Error ? err.message : 'Erro ao finalizar configuração.',
        'error'
      );
    } finally {
      setFinishing(false);
    }
  }

  const aiSummaryLabel = useLocalOnly
    ? 'Modo local (grátis, 0 tokens)'
    : selectedCli
      ? detectedClis.find((c) => c.provider === selectedCli)?.label ?? selectedCli
      : keySaved
        ? 'Chave de API conectada'
        : hasConfiguredKey
          ? 'IA já conectada'
          : 'Modo local (você pode conectar IA depois)';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-[2px] p-3 sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-label="Configuração inicial do RIG Studio"
    >
      <div
        className="w-full max-w-lg rounded-2xl border border-subtle bg-panel overflow-hidden flex flex-col max-h-[90vh]"
        style={{ boxShadow: 'var(--shadow-popover)' }}
      >
        {/* Top bar */}
        <div className="px-5 py-4 border-b border-subtle flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <RigStudioLogo size={28} withWordmark />
            <span className="text-[11px] font-mono-tech text-mut">
              Passo {step + 1} de 2
            </span>
          </div>

          <button
            type="button"
            onClick={() => void handleSkip()}
            className="inline-flex items-center gap-1 text-xs text-sec hover:text-main cursor-pointer bg-transparent border-0 p-1 rounded-lg"
            aria-label="Pular configuração inicial"
            title="Você pode reabrir em Ajustes"
          >
            <span>Pular</span>
            <X size={14} />
          </button>
        </div>

        {/* Minimal Progress Line */}
        <div className="h-1 bg-elevated shrink-0">
          <div
            className="h-full bg-accent transition-all duration-300"
            style={{ width: step === 0 ? '50%' : '100%' }}
          />
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto flex-1 space-y-4">
          {step === 0 && (
            <div className="space-y-4">
              <div className="space-y-1">
                <h2 className="text-lg font-bold text-main m-0">
                  Pronto para editar
                </h2>
                <p className="text-xs text-sec m-0 leading-relaxed">
                  Escolha se quer conectar uma conta de IA agora ou começar grátis direto no seu PC.
                </p>
              </div>

              {/* Single Honest Status Pill */}
              <div className="rounded-xl border border-subtle bg-elevated/60 overflow-hidden">
                <div className="px-3.5 py-2.5 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    {checking ? (
                      <Loader2 size={15} className="text-mut animate-spin shrink-0" />
                    ) : ffmpegOk ? (
                      <CheckCircle2 size={15} className="shrink-0" style={{ color: 'var(--status-ok)' }} />
                    ) : (
                      <AlertCircle size={15} className="shrink-0" style={{ color: 'var(--comp-warm)' }} />
                    )}
                    <span className="text-xs font-medium text-main">
                      {checking
                        ? 'Verificando seu computador...'
                        : ffmpegOk
                          ? 'Tudo certo no seu PC para cortar e exportar vídeos'
                          : 'Falta o FFmpeg no PC para renderizar vídeos'}
                    </span>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => void runCheckup()}
                      disabled={checking}
                      className="p-1 rounded-lg text-mut hover:text-main hover-elevated cursor-pointer bg-transparent border-0"
                      title="Verificar novamente"
                      aria-label="Verificar novamente"
                    >
                      <RefreshCw size={12} className={checking ? 'animate-spin' : ''} />
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowDetails((prev) => !prev)}
                      className="inline-flex items-center gap-0.5 px-1.5 py-1 rounded-lg text-[11px] text-sec hover:text-main hover-elevated cursor-pointer bg-transparent border-0"
                    >
                      <span>Detalhes</span>
                      {showDetails ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                    </button>
                  </div>
                </div>

                {!checking && !ffmpegOk && (
                  <div className="px-3.5 pb-2.5 text-[11px] text-sec leading-relaxed">
                    Instale o FFmpeg no seu sistema (ex.: <span className="font-mono-tech text-main">winget install ffmpeg</span> ou <span className="font-mono-tech text-main">brew install ffmpeg</span>) e clique no botão de atualizar acima.
                  </div>
                )}

                {showDetails && !checking && (
                  <div className="px-3.5 py-2.5 border-t border-subtle/80 text-[11px] text-sec space-y-1">
                    <div>
                      Motor de vídeo: <strong className="text-main">{ffmpegOk ? 'Pronto' : 'Não encontrado'}</strong>
                    </div>
                    <div>
                      Legendas por palavra: <strong className="text-main">{whisperOk ? 'Ativo no PC' : 'Opcional (usa corte por pausas)'}</strong>
                    </div>
                    <div>
                      Memória e disco: <strong className="text-main">{ramFree} RAM livre · {diskFree} livres</strong>
                    </div>
                  </div>
                )}
              </div>

              {/* Clean AI Choice */}
              <div className="space-y-2">
                {detectedClis.length > 0 && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {detectedClis.map((cli) => {
                      const active = selectedCli === cli.provider && !useLocalOnly;
                      return (
                        <button
                          key={cli.provider}
                          type="button"
                          onClick={() => handleSelectCli(cli)}
                          className={`p-3 rounded-xl border text-left cursor-pointer transition-colors ${
                            active
                              ? 'border-accent bg-accent-soft'
                              : 'border-subtle bg-panel hover:border-strong'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-2 text-xs font-semibold text-main">
                              <Terminal size={13} className="text-accent shrink-0" />
                              {cli.label}
                            </span>
                            {active && <CheckCircle2 size={14} className="text-accent shrink-0" />}
                          </div>
                          <div className="text-[11px] text-sec mt-1">
                            Já instalado neste PC
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}

                <button
                  type="button"
                  onClick={handleSelectLocal}
                  className={`w-full p-3.5 rounded-xl border text-left cursor-pointer transition-colors flex items-center justify-between gap-3 ${
                    useLocalOnly || (!selectedCli && !keySaved && !hasConfiguredKey)
                      ? 'border-accent bg-accent-soft'
                      : 'border-subtle bg-panel hover:border-strong'
                  }`}
                >
                  <div>
                    <div className="text-xs font-semibold text-main">
                      Começar grátis no modo local
                    </div>
                    <div className="text-[11px] text-sec mt-0.5">
                      Corta silêncios e exporta 9:16 direto no seu PC, sem gastar nada.
                    </div>
                  </div>
                  {(useLocalOnly || (!selectedCli && !keySaved && !hasConfiguredKey)) && (
                    <CheckCircle2 size={16} className="text-accent shrink-0" />
                  )}
                </button>

                {/* Collapsible API Key Option */}
                <div className="rounded-xl border border-subtle bg-panel overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setShowApiForm((prev) => !prev)}
                    className="w-full px-3.5 py-2.5 flex items-center justify-between text-left text-xs font-medium text-sec hover:text-main cursor-pointer bg-transparent border-0"
                  >
                    <span>
                      {keySaved ? 'Chave de API conectada ✓' : 'Prefiro colar uma chave de API'}
                    </span>
                    {showApiForm ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                  </button>

                  {showApiForm && (
                    <div className="px-3.5 pb-3.5 pt-1 border-t border-subtle/70 space-y-2.5">
                      <div className="flex flex-wrap gap-1.5">
                        {(['gemini', 'anthropic', 'openai'] as const).map((prov) => (
                          <button
                            key={prov}
                            type="button"
                            onClick={() => {
                              setApiProvider(prov);
                              setKeyTestResult(null);
                            }}
                            className={`px-2.5 py-1 rounded-lg text-[11px] font-medium cursor-pointer border ${
                              apiProvider === prov
                                ? 'border-accent bg-accent-soft text-accent'
                                : 'border-subtle bg-elevated text-sec hover:text-main'
                            }`}
                          >
                            {prov === 'gemini' ? 'Gemini' : prov === 'anthropic' ? 'Claude' : 'ChatGPT'}
                          </button>
                        ))}
                      </div>
                      <div className="flex gap-2">
                        <input
                          type="password"
                          value={apiKeyInput}
                          onChange={(e) => setApiKeyInput(e.target.value)}
                          placeholder={
                            apiProvider === 'gemini'
                              ? 'AIzaSy...'
                              : apiProvider === 'anthropic'
                                ? 'sk-ant-...'
                                : 'sk-proj-...'
                          }
                          className="rig-input flex-1 min-w-0 font-mono-tech text-xs"
                        />
                        <button
                          type="button"
                          disabled={testingKey || !apiKeyInput.trim()}
                          onClick={() => void handleTestAndSaveKey()}
                          className="btn-accent shrink-0 text-xs"
                        >
                          {testingKey ? <Loader2 size={13} className="animate-spin" /> : null}
                          <span>Validar e salvar</span>
                        </button>
                      </div>
                      {keyTestResult && (
                        <div
                          className="text-[11px] flex items-center gap-1.5"
                          style={{
                            color: keyTestResult.ok ? 'var(--status-ok)' : 'var(--status-err)',
                          }}
                        >
                          {keyTestResult.ok ? <CheckCircle2 size={13} /> : <AlertCircle size={13} />}
                          <span>{keyTestResult.message}</span>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {step === 1 && (
            <div className="space-y-4">
              <div className="flex flex-col items-center text-center gap-2 py-2">
                <div className="w-12 h-12 rounded-2xl bg-accent-soft border border-accent/25 flex items-center justify-center">
                  <CheckCircle2 size={24} className="text-accent" />
                </div>
                <h2 className="text-lg font-bold text-main m-0">
                  Tudo pronto para começar
                </h2>
                <p className="text-xs text-sec max-w-sm m-0 leading-relaxed">
                  Você já pode testar agora com um clipe de exemplo ou ir direto e jogar seu próprio vídeo.
                </p>
              </div>

              <div className="rounded-xl border border-subtle bg-elevated/60 px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs">
                <span className="text-sec">IA selecionada</span>
                <span className="font-semibold text-main truncate">{aiSummaryLabel}</span>
              </div>

              <div className="space-y-2">
                <button
                  type="button"
                  disabled={finishing}
                  onClick={() => void handleFinish(true)}
                  className="btn-accent w-full !py-3 justify-center text-sm"
                >
                  {finishing ? <Loader2 size={15} className="animate-spin" /> : <Play size={15} />}
                  <span>Testar com vídeo de exemplo</span>
                </button>
                <button
                  type="button"
                  disabled={finishing}
                  onClick={() => void handleFinish(false)}
                  className="btn-tactile w-full !py-2.5 justify-center text-xs"
                >
                  <span>Ir direto e enviar meu vídeo</span>
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Footer — single clear action, no duplicate Concluir */}
        <div className="px-5 py-3.5 border-t border-subtle bg-elevated/30 flex items-center justify-between shrink-0">
          {step === 1 ? (
            <button
              type="button"
              onClick={() => setStep(0)}
              className="btn-tactile !py-1.5 !px-3 text-xs"
            >
              <ArrowLeft size={13} />
              <span>Voltar</span>
            </button>
          ) : (
            <span className="text-[11px] text-mut">
              Você pode mudar tudo depois em Ajustes
            </span>
          )}

          {step === 0 && (
            <button
              type="button"
              onClick={() => setStep(1)}
              className="btn-accent !py-1.5 !px-4 text-xs"
            >
              <span>Continuar</span>
              <ArrowRight size={13} />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
