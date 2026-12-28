import { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Cpu,
  Film,
  Loader2,
  Play,
  RefreshCw,
  Smartphone,
  Sparkles,
  Terminal,
  X,
} from 'lucide-react';
import {
  rigApi,
  type ByoaAuthMode,
  type EngineId,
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

type WizardStep = 0 | 1 | 2 | 3;

const STEP_LABELS = ['Checkup', 'Conectar IA', 'Seu estilo', 'Começar'];

const FOCUS_OPTIONS = [
  {
    id: 'shorts',
    label: 'Shorts & Reels',
    desc: 'Cortes verticais 9:16 com ritmo ágil',
    engine: 'editor' as EngineId,
  },
  {
    id: 'podcast',
    label: 'Podcasts & Lives',
    desc: 'Extrair melhores trechos e limpar pausas',
    engine: 'editor' as EngineId,
  },
  {
    id: 'showcase3d',
    label: 'Produto & Motion 3D',
    desc: 'Telas em 3D com cursor animado e zoom',
    engine: 'creator' as EngineId,
  },
  {
    id: 'youtube',
    label: 'YouTube Longo',
    desc: 'Edição limpa em 16:9 com áudio nivelado',
    engine: 'editor' as EngineId,
  },
];

const PACE_OPTIONS = [
  { id: 'limpo', label: 'Limpo e natural', desc: 'Sem exageros, foco na fala' },
  { id: 'agil', label: 'Ágil com legendas', desc: 'Jump cuts e legenda dinâmica' },
  { id: 'cinema', label: 'Cinematográfico', desc: 'Respiro maior e cor suave' },
];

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

  // Step 2 — AI connection
  const [selectedCli, setSelectedCli] = useState<string | null>(null);
  const [useLocalOnly, setUseLocalOnly] = useState(false);
  const [apiProvider, setApiProvider] = useState<'anthropic' | 'gemini' | 'openai'>('gemini');
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [testingKey, setTestingKey] = useState(false);
  const [keyTestResult, setKeyTestResult] = useState<{ ok: boolean; message: string } | null>(null);

  // Step 3 — Short interview
  const [userName, setUserName] = useState(settings.user_profile?.name ?? '');
  const [focus, setFocus] = useState(settings.user_profile?.focus ?? 'shorts');
  const [pace, setPace] = useState(settings.user_profile?.pace ?? 'limpo');

  // Step 4 — Finishing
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
      onToast('Não foi possível executar o checkup local.', 'error');
    } finally {
      setChecking(false);
    }
  }

  useEffect(() => {
    if (!open) return;
    setStep(0);
    setUserName(settings.user_profile?.name ?? '');
    setFocus(settings.user_profile?.focus ?? 'shorts');
    setPace(settings.user_profile?.pace ?? 'limpo');
    setKeyTestResult(null);
    void runCheckup();
  }, [open]);

  if (!open) return null;

  const detectedClis: DetectedCli[] = [];
  if (status?.hardware.clis?.claude?.available) {
    detectedClis.push({
      provider: 'anthropic',
      label: 'Claude (CLI)',
      command: 'claude',
      authMode: 'account',
      defaultModel: 'anthropic:claude-3-7-sonnet',
      version: status.hardware.clis.claude.version,
    });
  }
  if (status?.hardware.clis?.gemini?.available) {
    detectedClis.push({
      provider: 'gemini',
      label: 'Gemini (CLI)',
      command: 'gemini',
      authMode: 'account',
      defaultModel: 'gemini:gemini-2.5-flash',
      version: status.hardware.clis.gemini.version,
    });
  }
  if (status?.hardware.clis?.codex?.available) {
    detectedClis.push({
      provider: 'openai',
      label: 'Codex / ChatGPT (CLI)',
      command: 'codex',
      authMode: 'account',
      defaultModel: 'openai:gpt-4o-mini',
      version: status.hardware.clis.codex.version,
    });
  }
  if (status?.hardware.clis?.opencode?.available) {
    detectedClis.push({
      provider: 'opencode',
      label: 'OpenCode (CLI)',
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

  async function handleSelectCli(cli: DetectedCli) {
    setSelectedCli(cli.provider);
    setUseLocalOnly(false);
    try {
      await onPatchSettings({
        default_model: cli.defaultModel,
        byoa_providers: {
          [cli.provider]: {
            enabled: true,
            authMode: cli.authMode,
            cliCommand: cli.command,
          },
        },
      });
      onToast(`${cli.label} selecionado como cérebro padrão.`, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Falha ao ativar CLI.', 'error');
    }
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
        onToast('Chave conectada e salva com segurança.', 'success');
      }
    } catch (err) {
      setKeyTestResult({
        ok: false,
        message: err instanceof Error ? err.message : 'Falha ao validar a chave.',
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
      const chosenFocus = FOCUS_OPTIONS.find((f) => f.id === focus) ?? FOCUS_OPTIONS[0];
      const chosenPace = PACE_OPTIONS.find((p) => p.id === pace) ?? PACE_OPTIONS[0];
      const targetEngine: EngineId = withDemo ? 'editor' : chosenFocus.engine;

      await onPatchSettings({
        onboarding_completed: true,
        active_engine: targetEngine,
        user_profile: {
          name: userName.trim(),
          focus,
          pace,
        },
        ...(useLocalOnly ? { token_economy: 'ultra_eco' } : {}),
      });

      // Save compact profile to long-term Memory + session Preferences
      const profileLines = [
        userName.trim() ? `Nome: ${userName.trim()}` : null,
        `Foco principal: ${chosenFocus.label}`,
        `Ritmo preferido: ${chosenPace.label}`,
      ]
        .filter(Boolean)
        .join(' • ');

      await Promise.all([
        rigApi
          .createMemory({
            engine: 'global',
            category: 'preference',
            key: 'perfil_criador',
            content: profileLines,
            pinned: true,
          })
          .catch(() => null),
        rigApi
          .putPreferences({
            engine: targetEngine,
            preferences: {
              foco: chosenFocus.label,
              ritmo: chosenPace.label,
            },
          })
          .catch(() => null),
        onRefreshStatus().catch(() => null),
      ]);

      let demoItem: LibraryItem | undefined;
      let suggestedPrompt: string | undefined;
      if (withDemo) {
        const seeded = await rigApi.seedDemoVideo();
        demoItem = seeded.item;
        suggestedPrompt =
          focus === 'showcase3d'
            ? `Aplique @demo_rig para montar um showcase 3D suave com zoom.`
            : `Tira os silêncios de @${seeded.item.handle} e transforma em 1 Short 9:16 limpo.`;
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

  const ffmpegOk = Boolean(status?.hardware.ffmpeg?.available);
  const whisperOk = Boolean(status?.hardware.whisper?.available);
  const lanUrl = status?.lanUrls?.[0] ?? null;
  const ramFree = fmtGb(telemetry?.pc.ram.freeBytes);
  const diskFree = fmtGb(telemetry?.pc.storage.diskFreeBytes);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-[2px] p-3 sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-label="Configuração inicial do RIG Studio"
    >
      <div
        className="w-full max-w-xl rounded-2xl border border-subtle bg-panel overflow-hidden flex flex-col max-h-[90vh]"
        style={{ boxShadow: 'var(--shadow-popover)' }}
      >
        {/* Top bar: Logo + Stepper + Skip */}
        <div className="px-5 py-4 border-b border-subtle flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <RigStudioLogo size={30} withWordmark />
            <div className="hidden sm:flex items-center gap-1.5 text-[11px]">
              {STEP_LABELS.map((label, idx) => {
                const active = step === idx;
                const done = step > idx;
                return (
                  <button
                    key={label}
                    type="button"
                    onClick={() => setStep(idx as WizardStep)}
                    className={`px-2 py-0.5 rounded-full border-0 cursor-pointer transition-colors ${
                      active
                        ? 'bg-accent-soft text-accent font-semibold'
                        : done
                          ? 'bg-transparent text-main'
                          : 'bg-transparent text-mut'
                    }`}
                  >
                    {done ? '✓ ' : ''}
                    {label}
                  </button>
                );
              })}
            </div>
          </div>

          <button
            type="button"
            onClick={() => void handleSkip()}
            className="inline-flex items-center gap-1 text-xs text-sec hover:text-main cursor-pointer bg-transparent border-0 p-1 rounded-lg"
            aria-label="Pular configuração inicial"
          >
            <span>Pular</span>
            <X size={14} />
          </button>
        </div>

        {/* Step Progress Bar */}
        <div className="h-1 bg-elevated shrink-0">
          <div
            className="h-full bg-accent transition-all duration-300"
            style={{ width: `${((step + 1) / 4) * 100}%` }}
          />
        </div>

        {/* Content Body */}
        <div className="p-5 overflow-y-auto flex-1 space-y-4">
          {step === 0 && (
            <div className="space-y-4">
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-lg font-bold text-main m-0">
                    Checkup rápido do seu PC
                  </h2>
                  <button
                    type="button"
                    onClick={() => void runCheckup()}
                    disabled={checking}
                    className="btn-tactile !py-1 !px-2 text-[11px]"
                  >
                    <RefreshCw size={12} className={checking ? 'animate-spin' : ''} />
                    <span>Re-checar</span>
                  </button>
                </div>
                <p className="text-xs text-sec m-0">
                  Verificando se sua máquina está pronta para editar vídeos localmente antes de começar.
                </p>
              </div>

              <div className="space-y-2">
                <CheckRow
                  icon={<Film size={15} className="text-accent" />}
                  title="Motor de vídeo (FFmpeg)"
                  detail={
                    checking
                      ? 'Verificando...'
                      : ffmpegOk
                        ? 'Pronto para cortar, legendar e exportar em MP4'
                        : 'Não encontrado no PATH — instale FFmpeg para renderizar'
                  }
                  state={checking ? 'loading' : ffmpegOk ? 'ok' : 'warn'}
                />

                <CheckRow
                  icon={<Sparkles size={15} className="text-comp" />}
                  title="Transcrição local (Whisper)"
                  detail={
                    checking
                      ? 'Verificando...'
                      : whisperOk
                        ? `Detectado (${status?.hardware.whisper.backend})`
                        : 'Opcional — sem Whisper, usa modo de corte por pausas (0 tokens)'
                  }
                  state={checking ? 'loading' : whisperOk ? 'ok' : 'info'}
                />

                <CheckRow
                  icon={<Cpu size={15} className="text-accent" />}
                  title="Memória RAM & Espaço livre"
                  detail={
                    checking
                      ? 'Medindo...'
                      : `${ramFree} de RAM livre • ${diskFree} livres no disco`
                  }
                  state={checking ? 'loading' : 'ok'}
                />

                <CheckRow
                  icon={<Smartphone size={15} className="text-accent" />}
                  title="Rede local / Celular"
                  detail={
                    checking
                      ? 'Buscando endereço...'
                      : lanUrl
                        ? `Disponível em ${lanUrl}`
                        : 'Acesso local via localhost'
                  }
                  state={checking ? 'loading' : 'ok'}
                />

                <CheckRow
                  icon={<Terminal size={15} className="text-accent" />}
                  title="Contas de IA detectadas neste PC"
                  detail={
                    checking
                      ? 'Procurando CLIs...'
                      : detectedClis.length > 0
                        ? detectedClis.map((c) => c.label.replace(' (CLI)', '')).join(', ')
                        : hasConfiguredKey
                          ? 'Chave de API já configurada'
                          : 'Nenhuma detectada — você pode conectar ou usar modo local no próximo passo'
                  }
                  state={
                    checking
                      ? 'loading'
                      : detectedClis.length > 0 || hasConfiguredKey
                        ? 'ok'
                        : 'info'
                  }
                />
              </div>
            </div>
          )}

          {step === 1 && (
            <div className="space-y-4">
              <div className="space-y-1">
                <h2 className="text-lg font-bold text-main m-0">
                  Qual cérebro o RIG vai usar?
                </h2>
                <p className="text-xs text-sec m-0">
                  Você pode usar uma conta já instalada no PC, colar uma chave ou começar no modo local gratuito.
                </p>
              </div>

              {detectedClis.length > 0 && (
                <div className="space-y-2">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-mut">
                    Detectados no seu PC
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {detectedClis.map((cli) => {
                      const active = selectedCli === cli.provider && !useLocalOnly;
                      return (
                        <button
                          key={cli.provider}
                          type="button"
                          onClick={() => void handleSelectCli(cli)}
                          className={`p-3 rounded-xl border text-left cursor-pointer transition-colors ${
                            active
                              ? 'border-accent bg-accent-soft'
                              : 'border-subtle bg-elevated hover:border-strong'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-semibold text-main">{cli.label}</span>
                            {active && <CheckCircle2 size={14} className="text-accent shrink-0" />}
                          </div>
                          <div className="text-[10px] font-mono-tech text-mut mt-0.5 truncate">
                            {cli.version ? cli.version.slice(0, 32) : `Usar comando ${cli.command}`}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Quick API Key */}
              <div className="rounded-xl border border-subtle bg-elevated/60 p-3.5 space-y-2.5">
                <div className="text-xs font-semibold text-main">
                  Conectar com chave de API
                </div>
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
                          : 'border-subtle bg-panel text-sec hover:text-main'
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
                    className="btn-accent shrink-0"
                  >
                    {testingKey ? <Loader2 size={13} className="animate-spin" /> : null}
                    <span>Testar</span>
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

              {/* Zero-cost Local Mode Option */}
              <button
                type="button"
                onClick={() => {
                  setUseLocalOnly(true);
                  setSelectedCli(null);
                  onToast('Modo local gratuito selecionado (0 tokens).', 'info');
                }}
                className={`w-full p-3 rounded-xl border text-left cursor-pointer transition-colors flex items-center justify-between gap-3 ${
                  useLocalOnly
                    ? 'border-accent bg-accent-soft'
                    : 'border-subtle bg-panel hover:border-strong'
                }`}
              >
                <div>
                  <div className="text-xs font-semibold text-main">
                    Começar no modo local (sem IA paga)
                  </div>
                  <div className="text-[11px] text-sec mt-0.5">
                    Corta silêncios, gera 9:16 e exporta FCPXML direto no seu PC com 0 tokens.
                  </div>
                </div>
                {useLocalOnly && <CheckCircle2 size={16} className="text-accent shrink-0" />}
              </button>
            </div>
          )}

          {step === 2 && (
            <div className="space-y-4">
              <div className="space-y-1">
                <h2 className="text-lg font-bold text-main m-0">
                  3 perguntas rápidas
                </h2>
                <p className="text-xs text-sec m-0">
                  O agente salva essas respostas na sua memória para já começar no seu estilo.
                </p>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-main block" htmlFor="onb-name">
                  Como posso te chamar? <span className="text-mut font-normal">(opcional)</span>
                </label>
                <input
                  id="onb-name"
                  type="text"
                  value={userName}
                  onChange={(e) => setUserName(e.target.value)}
                  placeholder="Ex: Arthur"
                  className="rig-input w-full"
                />
              </div>

              <div className="space-y-2">
                <div className="text-xs font-semibold text-main">
                  O que você mais cria?
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {FOCUS_OPTIONS.map((opt) => {
                    const active = focus === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setFocus(opt.id)}
                        className={`p-3 rounded-xl border text-left cursor-pointer transition-colors ${
                          active
                            ? 'border-accent bg-accent-soft'
                            : 'border-subtle bg-elevated hover:border-strong'
                        }`}
                      >
                        <div className="text-xs font-semibold text-main flex items-center justify-between">
                          <span>{opt.label}</span>
                          {active && <Check size={13} className="text-accent" />}
                        </div>
                        <div className="text-[11px] text-sec mt-0.5">{opt.desc}</div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-2">
                <div className="text-xs font-semibold text-main">
                  Qual ritmo de edição você prefere?
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {PACE_OPTIONS.map((opt) => {
                    const active = pace === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setPace(opt.id)}
                        className={`p-2.5 rounded-xl border text-left cursor-pointer transition-colors ${
                          active
                            ? 'border-accent bg-accent-soft'
                            : 'border-subtle bg-elevated hover:border-strong'
                        }`}
                      >
                        <div className="text-xs font-semibold text-main">{opt.label}</div>
                        <div className="text-[10px] text-sec mt-0.5">{opt.desc}</div>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {step === 3 && (
            <div className="space-y-4">
              <div className="flex flex-col items-center text-center gap-2 py-2">
                <div className="w-11 h-11 rounded-2xl bg-accent-soft border border-accent/25 flex items-center justify-center">
                  <CheckCircle2 size={22} className="text-accent" />
                </div>
                <h2 className="text-lg font-bold text-main m-0">
                  {userName.trim() ? `Tudo pronto, ${userName.trim()}!` : 'Tudo pronto para começar!'}
                </h2>
                <p className="text-xs text-sec max-w-sm m-0">
                  Seu ambiente está calibrado. Você já pode enviar um vídeo real ou testar agora com um clipe de demonstração local.
                </p>
              </div>

              <div className="rounded-xl border border-subtle bg-elevated/70 p-3.5 text-xs space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-sec">Foco</span>
                  <span className="font-semibold text-main">
                    {FOCUS_OPTIONS.find((f) => f.id === focus)?.label}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-sec">Ritmo</span>
                  <span className="font-semibold text-main">
                    {PACE_OPTIONS.find((p) => p.id === pace)?.label}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-sec">Motor de IA</span>
                  <span className="font-semibold text-main">
                    {useLocalOnly
                      ? 'Local (0 tokens)'
                      : selectedCli
                        ? detectedClis.find((c) => c.provider === selectedCli)?.label ?? selectedCli
                        : keyTestResult?.ok
                          ? 'Chave de API conectada'
                          : hasConfiguredKey
                            ? 'Configurado'
                            : 'Configurar depois'}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <button
                  type="button"
                  disabled={finishing}
                  onClick={() => void handleFinish(true)}
                  className="btn-accent !py-2.5 justify-center"
                >
                  {finishing ? <Loader2 size={14} className="animate-spin" /> : <Play size={14} />}
                  <span>Testar com vídeo de exemplo</span>
                </button>
                <button
                  type="button"
                  disabled={finishing}
                  onClick={() => void handleFinish(false)}
                  className="btn-tactile !py-2.5 justify-center"
                >
                  <span>Ir direto para o RIG</span>
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Footer navigation */}
        <div className="px-5 py-3.5 border-t border-subtle bg-elevated/30 flex items-center justify-between shrink-0">
          <button
            type="button"
            disabled={step === 0}
            onClick={() => setStep((s) => Math.max(0, s - 1) as WizardStep)}
            className="btn-tactile !py-1.5 !px-3 text-xs disabled:opacity-40"
          >
            <ArrowLeft size={13} />
            <span>Voltar</span>
          </button>

          <span className="text-[11px] font-mono-tech text-mut">
            {step + 1} / 4
          </span>

          {step < 3 ? (
            <button
              type="button"
              onClick={() => setStep((s) => Math.min(3, s + 1) as WizardStep)}
              className="btn-accent !py-1.5 !px-3.5 text-xs"
            >
              <span>Continuar</span>
              <ArrowRight size={13} />
            </button>
          ) : (
            <button
              type="button"
              disabled={finishing}
              onClick={() => void handleFinish(false)}
              className="btn-accent !py-1.5 !px-3.5 text-xs"
            >
              <span>Concluir</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function CheckRow({
  icon,
  title,
  detail,
  state,
}: {
  icon: React.ReactNode;
  title: string;
  detail: string;
  state: 'loading' | 'ok' | 'warn' | 'info';
}) {
  return (
    <div className="rounded-xl border border-subtle bg-elevated/60 px-3.5 py-2.5 flex items-center justify-between gap-3">
      <div className="flex items-center gap-2.5 min-w-0">
        <div className="w-8 h-8 rounded-lg bg-panel border border-subtle flex items-center justify-center shrink-0">
          {icon}
        </div>
        <div className="min-w-0">
          <div className="text-xs font-semibold text-main truncate">{title}</div>
          <div className="text-[11px] text-sec truncate">{detail}</div>
        </div>
      </div>
      <div className="shrink-0">
        {state === 'loading' ? (
          <Loader2 size={15} className="text-mut animate-spin" />
        ) : state === 'ok' ? (
          <CheckCircle2 size={16} style={{ color: 'var(--status-ok)' }} />
        ) : state === 'warn' ? (
          <AlertCircle size={16} style={{ color: 'var(--comp-warm)' }} />
        ) : (
          <span className="text-[10px] font-mono-tech px-2 py-0.5 rounded-full bg-panel border border-subtle text-sec">
            Opcional
          </span>
        )}
      </div>
    </div>
  );
}
