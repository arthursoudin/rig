import { useEffect, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  Info,
  RefreshCw,
  Save,
  Smartphone,
  Terminal,
  XCircle,
  Zap,
} from 'lucide-react';
import {
  rigApi,
  type ByoaAuthMode,
  type RenderQualityPreset,
  type RigSettings,
  type SettingsPatch,
  type SystemStatusResponse,
  type TokenEconomyMode,
} from '../api/client';

interface AgentsEnginePageProps {
  settings: RigSettings;
  systemStatus: SystemStatusResponse | null;
  onPatchSettings: (patch: SettingsPatch) => Promise<RigSettings>;
  onRefreshStatus: () => Promise<void>;
  onToast: (message: string, kind?: 'info' | 'success' | 'error') => void;
}

type ProviderKey = 'anthropic' | 'gemini' | 'openai' | 'opencode' | 'ollama';

const PROVIDER_META: Array<{
  id: ProviderKey;
  label: string;
  subtitle?: string;
  keyPlaceholder?: string;
  urlPlaceholder?: string;
  cliDefault?: string;
  loginHint?: string;
  modes?: Array<{ id: ByoaAuthMode; label: string }>;
}> = [
  {
    id: 'anthropic',
    label: 'Anthropic (Claude)',
    keyPlaceholder: 'sk-ant-...',
    cliDefault: 'claude',
    loginHint: 'claude login',
    modes: [
      { id: 'api_key', label: 'Chave API' },
      { id: 'account', label: 'Conta (CLI)' },
    ],
  },
  {
    id: 'gemini',
    label: 'Google (Gemini)',
    keyPlaceholder: 'AIzaSy...',
    cliDefault: 'gemini',
    loginHint: 'gemini',
    modes: [
      { id: 'api_key', label: 'Chave API' },
      { id: 'account', label: 'Conta (CLI)' },
    ],
  },
  {
    id: 'openai',
    label: 'OpenAI (ChatGPT)',
    keyPlaceholder: 'sk-proj-...',
    cliDefault: 'codex',
    loginHint: 'codex login',
    modes: [
      { id: 'api_key', label: 'Chave API' },
      { id: 'account', label: 'Conta (CLI)' },
    ],
  },
  {
    id: 'opencode',
    label: 'OpenCode',
    subtitle: 'CLI headless ou servidor local (porta 4096)',
    urlPlaceholder: 'http://127.0.0.1:4096',
    cliDefault: 'opencode',
    loginHint: 'opencode auth login',
    modes: [
      { id: 'cli', label: 'CLI (run)' },
      { id: 'server', label: 'Servidor' },
    ],
  },
  {
    id: 'ollama',
    label: 'Ollama / Local',
    subtitle: 'Servidor na mesma máquina ou LAN',
    urlPlaceholder: 'http://localhost:11434',
  },
];

export function AgentsEnginePage({
  settings,
  systemStatus,
  onPatchSettings,
  onRefreshStatus,
  onToast,
}: AgentsEnginePageProps) {
  const [providers, setProviders] = useState(settings.byoa_providers);
  const [savingProviders, setSavingProviders] = useState(false);
  const [testingProvider, setTestingProvider] = useState<ProviderKey | null>(null);
  const [testResults, setTestResults] = useState<
    Partial<Record<ProviderKey, { ok: boolean; message: string }>>
  >({});
  const [refreshing, setRefreshing] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState<string | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [qrUrl, setQrUrl] = useState<string>('');
  const [qrLanUrls, setQrLanUrls] = useState<string[]>([]);

  useEffect(() => {
    setProviders(settings.byoa_providers);
  }, [settings.byoa_providers]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await rigApi.getMobileQr(qrUrl || undefined);
        if (!cancelled) {
          setQrDataUrl(res.dataUrl);
          setQrLanUrls(res.lanUrls);
          if (!qrUrl) setQrUrl(res.url);
        }
      } catch {
        if (!cancelled) setQrDataUrl(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [qrUrl, systemStatus?.port]);

  function updateProvider(
    id: ProviderKey,
    patch: Partial<RigSettings['byoa_providers'][ProviderKey]>
  ) {
    setProviders((prev) => ({
      ...prev,
      [id]: { ...prev[id], ...patch },
    }));
  }

  async function handleSaveProviders() {
    setSavingProviders(true);
    try {
      await onPatchSettings({ byoa_providers: providers });
      onToast('Configurações BYOA salvas no SQLite.', 'success');
    } catch (err) {
      onToast(
        err instanceof Error ? err.message : 'Erro ao salvar provedores.',
        'error'
      );
    } finally {
      setSavingProviders(false);
    }
  }

  async function handleTestProvider(id: ProviderKey, label: string) {
    setTestingProvider(id);
    try {
      const cfg = providers[id];
      const mode: ByoaAuthMode =
        cfg.authMode ?? (id === 'ollama' ? 'server' : id === 'opencode' ? 'cli' : 'api_key');

      const result = await rigApi.testByoaProvider({
        provider: id,
        authMode: mode,
        apiKey: mode === 'api_key' ? cfg.apiKey : undefined,
        baseUrl: mode === 'server' ? cfg.baseUrl : undefined,
        cliCommand: mode === 'account' || mode === 'cli' ? cfg.cliCommand : undefined,
        model: cfg.model,
      });
      setTestResults((prev) => ({
        ...prev,
        [id]: { ok: result.ok, message: result.message },
      }));
      onToast(`${label}: ${result.message}`, result.ok ? 'success' : 'error');
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Falha no teste.';
      setTestResults((prev) => ({ ...prev, [id]: { ok: false, message } }));
      onToast(`${label}: ${message}`, 'error');
    } finally {
      setTestingProvider(null);
    }
  }

  async function handleToggleSubagent(subagentId: string, enabled: boolean) {
    const next = settings.subagents.map((sa) =>
      sa.id === subagentId ? { ...sa, enabled } : sa
    );
    try {
      await onPatchSettings({ subagents: next });
      onToast('Sub-agente atualizado.', 'info');
    } catch (err) {
      onToast(
        err instanceof Error ? err.message : 'Erro ao atualizar sub-agente.',
        'error'
      );
    }
  }

  async function handleRefresh() {
    setRefreshing(true);
    try {
      await onRefreshStatus();
    } finally {
      setRefreshing(false);
    }
  }

  async function copyUrl(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedUrl(url);
      onToast('Endereço copiado.', 'info');
      setTimeout(() => setCopiedUrl((prev) => (prev === url ? null : prev)), 1500);
    } catch {
      onToast('Não foi possível copiar.', 'error');
    }
  }

  const displayUrls =
    qrLanUrls.length > 0
      ? qrLanUrls
      : systemStatus?.lanUrls && systemStatus.lanUrls.length > 0
        ? systemStatus.lanUrls
        : [`http://localhost:${systemStatus?.port ?? 4080}`];

  return (
    <div className="h-full overflow-y-auto bg-base">
      <div className="max-w-7xl mx-auto p-4 sm:p-6 grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* COLUMN 1: BYOA CONNECTORS (API Key + Account CLI + OpenCode + Ollama) */}
        <section className="space-y-4">
          <div>
            <h1 className="font-mono-tech text-sm font-semibold uppercase tracking-wide text-main">
              Conectores BYOA
            </h1>
            <p className="text-xs text-sec mt-1">
              Use chave de API, conta logada (CLI) ou OpenCode local
            </p>
          </div>

          <div className="space-y-3">
            {PROVIDER_META.map((meta) => {
              const cfg = providers[meta.id];
              const testRes = testResults[meta.id];
              const isTesting = testingProvider === meta.id;
              const mode: ByoaAuthMode =
                cfg.authMode ??
                (meta.id === 'ollama' ? 'server' : meta.id === 'opencode' ? 'cli' : 'api_key');

              const isConfigured =
                mode === 'account' || mode === 'cli'
                  ? Boolean(cfg.cliCommand?.trim())
                  : mode === 'server'
                    ? Boolean(cfg.baseUrl?.trim())
                    : Boolean(cfg.configured || (cfg.apiKey && !cfg.apiKey.startsWith('••••')));

              return (
                <div
                  key={meta.id}
                  className="rounded-[6px] border border-subtle bg-panel p-3.5 space-y-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-main truncate">
                        {meta.label}
                      </div>
                      {meta.subtitle && (
                        <div className="text-[10px] font-mono-tech text-mut">
                          {meta.subtitle}
                        </div>
                      )}
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span
                        className="font-mono-tech text-[10px] px-1.5 py-0.5 rounded border border-subtle bg-elevated"
                        style={{
                          color:
                            cfg.enabled && isConfigured
                              ? 'var(--status-ok)'
                              : 'var(--text-secondary)',
                        }}
                      >
                        {cfg.enabled ? 'Ativo' : 'Inativo'}
                      </span>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={cfg.enabled}
                        aria-label={`Ativar ${meta.label}`}
                        onClick={() => updateProvider(meta.id, { enabled: !cfg.enabled })}
                        className={`switch-track ${cfg.enabled ? 'active' : ''}`}
                      >
                        <span className="switch-thumb" />
                      </button>
                    </div>
                  </div>

                  {/* Mode Switcher: Chave API vs Conta (CLI) / CLI vs Servidor */}
                  {meta.modes && (
                    <div className="grid grid-cols-2 gap-1 p-0.5 rounded-[5px] border border-subtle bg-base">
                      {meta.modes.map((opt) => {
                        const selected = mode === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => updateProvider(meta.id, { authMode: opt.id })}
                            className={`py-1 px-2 rounded-[4px] font-mono-tech text-[10px] font-medium cursor-pointer transition-colors ${
                              selected
                                ? 'bg-accent-soft text-accent border border-accent/40'
                                : 'text-sec hover:text-main border border-transparent'
                            }`}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {/* Credential / Endpoint / CLI field */}
                  {mode === 'account' || mode === 'cli' ? (
                    <div className="space-y-1">
                      <div className="relative">
                        <Terminal
                          size={12}
                          className="absolute left-2.5 top-1/2 -translate-y-1/2 text-mut"
                        />
                        <input
                          type="text"
                          value={cfg.cliCommand ?? meta.cliDefault ?? ''}
                          onChange={(e) =>
                            updateProvider(meta.id, { cliCommand: e.target.value })
                          }
                          placeholder={meta.cliDefault}
                          className="rig-input w-full !pl-7 font-mono-tech text-[11px]"
                        />
                      </div>
                      {meta.loginHint && (
                        <div className="font-mono-tech text-[10px] text-mut">
                          Login local no terminal: <span className="text-sec">{meta.loginHint}</span>
                        </div>
                      )}
                    </div>
                  ) : mode === 'server' ? (
                    <input
                      type="url"
                      value={cfg.baseUrl ?? ''}
                      onChange={(e) =>
                        updateProvider(meta.id, { baseUrl: e.target.value })
                      }
                      placeholder={meta.urlPlaceholder}
                      className="rig-input w-full font-mono-tech text-[11px]"
                    />
                  ) : (
                    <input
                      type="password"
                      value={cfg.apiKey}
                      onChange={(e) =>
                        updateProvider(meta.id, { apiKey: e.target.value })
                      }
                      placeholder={meta.keyPlaceholder}
                      className="rig-input w-full font-mono-tech text-[11px]"
                    />
                  )}

                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={cfg.model}
                      onChange={(e) =>
                        updateProvider(meta.id, { model: e.target.value })
                      }
                      placeholder={
                        meta.id === 'opencode'
                          ? 'provider/modelo (opcional)'
                          : 'Nome do modelo'
                      }
                      className="rig-input flex-1 min-w-0 font-mono-tech text-[11px]"
                    />
                    <button
                      type="button"
                      disabled={isTesting}
                      onClick={() => void handleTestProvider(meta.id, meta.label)}
                      className="btn-tactile !py-1.5 !px-2.5 text-[11px] shrink-0"
                    >
                      {isTesting ? 'Testando...' : 'Testar'}
                    </button>
                  </div>

                  {testRes && (
                    <div
                      className="font-mono-tech text-[10px] leading-snug break-words"
                      style={{
                        color: testRes.ok ? 'var(--status-ok)' : 'var(--status-err)',
                      }}
                    >
                      {testRes.message}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          <button
            type="button"
            disabled={savingProviders}
            onClick={() => void handleSaveProviders()}
            className="btn-accent"
          >
            <Save size={13} />
            <span>{savingProviders ? 'Salvando...' : 'Salvar Configurações'}</span>
          </button>
        </section>

        {/* COLUMN 2: INTERNAL SUB-AGENTS */}
        <section className="space-y-4">
          <div>
            <h2 className="font-mono-tech text-sm font-semibold uppercase tracking-wide text-main">
              Sub-Agentes Internos
            </h2>
            <p className="text-xs text-sec mt-1 flex items-center gap-1.5">
              <Info size={12} />
              <span>Rodam por baixo dos panos no bloco de tarefas</span>
            </p>
          </div>

          <div className="space-y-3">
            {settings.subagents.map((sa) => (
              <div
                key={sa.id}
                className="rounded-[6px] border border-subtle bg-panel p-4 space-y-2.5"
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-semibold text-main">{sa.name}</h3>
                    <div className="font-mono-tech text-[10px] text-sec mt-0.5">
                      {sa.description} • {sa.enabled ? 'Ativo' : 'Pausado'}
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={sa.enabled}
                    aria-label={sa.name}
                    onClick={() => void handleToggleSubagent(sa.id, !sa.enabled)}
                    className={`switch-track ${sa.enabled ? 'active' : ''}`}
                  >
                    <span className="switch-thumb" />
                  </button>
                </div>

                <ul className="space-y-1 pl-4 list-disc text-xs text-sec">
                  {sa.capabilities.map((cap) => (
                    <li key={cap}>{cap}</li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </section>

        {/* COLUMN 3: LOCAL ENGINE & REAL MOBILE QR PAIRING */}
        <section className="space-y-4">
          <div>
            <h2 className="font-mono-tech text-sm font-semibold uppercase tracking-wide text-main">
              Motor Local &amp; Celular
            </h2>
            <p className="text-xs text-sec mt-1">
              Diagnóstico real do servidor e pareamento QR na rede LAN
            </p>
          </div>

          {/* Hardware & CLI Status */}
          <div className="rounded-[6px] border border-subtle bg-panel p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono-tech text-[11px] uppercase text-sec">
                Status do Hardware
              </span>
              <button
                type="button"
                onClick={() => void handleRefresh()}
                disabled={refreshing}
                className="btn-tactile !py-1 !px-2 text-[10px] font-mono-tech"
              >
                <RefreshCw size={11} className={refreshing ? 'animate-spin' : ''} />
                <span>Atualizar</span>
              </button>
            </div>

            <div className="space-y-2 text-xs font-mono-tech">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-2 text-main">
                  {systemStatus?.hardware.ffmpeg.available ? (
                    <CheckCircle2 size={14} style={{ color: 'var(--status-ok)' }} />
                  ) : (
                    <XCircle size={14} style={{ color: 'var(--status-warn)' }} />
                  )}
                  <span>FFmpeg</span>
                </span>
                <span className="text-sec">
                  {systemStatus?.hardware.ffmpeg.available ? 'OK' : 'Não instalado'}
                </span>
              </div>

              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-2 text-main">
                  {systemStatus?.hardware.whisper.available ? (
                    <CheckCircle2 size={14} style={{ color: 'var(--status-ok)' }} />
                  ) : (
                    <XCircle size={14} style={{ color: 'var(--status-warn)' }} />
                  )}
                  <span>Whisper Local</span>
                </span>
                <span className="text-sec">
                  {systemStatus?.hardware.whisper.available
                    ? systemStatus.hardware.whisper.backend ?? 'OK'
                    : 'Usa API OpenAI'}
                </span>
              </div>

              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-2 text-main">
                  <CheckCircle2
                    size={14}
                    style={{
                      color: systemStatus?.ok ? 'var(--status-ok)' : 'var(--status-err)',
                    }}
                  />
                  <span>Servidor Rede Local</span>
                </span>
                <span className="text-sec">
                  {systemStatus?.ok ? 'Online' : 'Offline'}
                </span>
              </div>
            </div>

            {systemStatus?.hardware.clis && (
              <div className="pt-2 border-t border-subtle space-y-1.5">
                <div className="font-mono-tech text-[10px] uppercase text-mut">
                  CLIs de Conta Detectadas
                </div>
                <div className="grid grid-cols-2 gap-1.5 font-mono-tech text-[10px]">
                  {(
                    [
                      ['claude', systemStatus.hardware.clis.claude],
                      ['gemini', systemStatus.hardware.clis.gemini],
                      ['codex', systemStatus.hardware.clis.codex],
                      ['opencode', systemStatus.hardware.clis.opencode],
                    ] as const
                  ).map(([name, info]) => (
                    <div
                      key={name}
                      className="px-2 py-1 rounded border border-subtle bg-elevated flex items-center justify-between"
                    >
                      <span className="text-main">{name}</span>
                      <span
                        style={{
                          color: info.available
                            ? 'var(--status-ok)'
                            : 'var(--text-muted)',
                        }}
                      >
                        {info.available ? 'OK' : '—'}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="pt-2 border-t border-subtle font-mono-tech text-[10px] text-mut">
              Porta ativa: {systemStatus?.port ?? 4080} • Bind: {systemStatus?.host ?? '0.0.0.0'} • Node {systemStatus?.hardware.nodeVersion ?? '—'}
            </div>
          </div>

          {/* Real Scannable Mobile Pairing QR */}
          <div className="rounded-[6px] border border-subtle bg-panel p-4 space-y-3">
            <div className="flex items-center gap-2">
              <Smartphone size={14} className="text-accent" />
              <span className="text-xs font-semibold text-main">
                Pareamento Mobile
              </span>
            </div>
            <p className="text-[11px] text-sec">
              Escaneie no celular para controlar o RIG na mesma rede Wi-Fi.
            </p>

            <div className="flex justify-center py-2">
              {qrDataUrl ? (
                <div className="p-2.5 bg-white rounded-[6px] border border-subtle">
                  <img
                    src={qrDataUrl}
                    alt={`QR Code para abrir ${qrUrl}`}
                    className="w-44 h-44 block"
                  />
                </div>
              ) : (
                <div className="w-44 h-44 rounded-[6px] border border-dashed border-strong bg-elevated flex items-center justify-center font-mono-tech text-[10px] text-mut text-center px-3">
                  Gerando QR Code...
                </div>
              )}
            </div>

            {displayUrls.length > 1 && (
              <div className="flex flex-wrap gap-1">
                {displayUrls.map((url) => (
                  <button
                    key={url}
                    type="button"
                    onClick={() => setQrUrl(url)}
                    className={`px-2 py-0.5 rounded font-mono-tech text-[10px] border cursor-pointer ${
                      qrUrl === url
                        ? 'border-accent bg-accent-soft text-accent'
                        : 'border-subtle bg-elevated text-sec'
                    }`}
                  >
                    {url.replace(/^https?:\/\//, '')}
                  </button>
                ))}
              </div>
            )}

            <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-[4px] border border-subtle bg-base">
              <span className="font-mono-tech text-[11px] text-main truncate">
                {qrUrl || displayUrls[0]}
              </span>
              <button
                type="button"
                onClick={() => void copyUrl(qrUrl || displayUrls[0])}
                className="btn-tactile !p-1 shrink-0"
                title="Copiar URL"
                aria-label="Copiar URL LAN"
              >
                {copiedUrl === (qrUrl || displayUrls[0]) ? (
                  <Check size={12} />
                ) : (
                  <Copy size={12} />
                )}
              </button>
            </div>
          </div>
        </section>
      </div>

      {/* TOKEN ECONOMY & RENDER SPEED PANEL */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 pb-8">
        <section className="rounded-[6px] border border-subtle bg-panel p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h2 className="font-mono-tech text-sm font-semibold uppercase tracking-wide text-main flex items-center gap-2">
                <Zap size={14} className="text-accent" />
                <span>Economia de Tokens &amp; Velocidade</span>
              </h2>
              <p className="text-xs text-sec mt-1">
                Reduz custo de API e tempo de render sem perder qualidade editorial
              </p>
            </div>
            <span className="font-mono-tech text-[10px] px-2 py-0.5 rounded border border-subtle bg-elevated text-sec">
              Prompt Cache • Pre-Flight FFmpeg • Stream Copy • Worker Paralelo
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Token Economy Selector */}
            <div className="space-y-2">
              <div className="font-mono-tech text-[10px] uppercase text-mut">
                Modo de Economia de Tokens
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                {(
                  [
                    {
                      id: 'ultra_eco' as TokenEconomyMode,
                      label: 'Eco ⚡',
                      desc: 'Fast-path 0 tok em receitas/fluxos, histórico curto e poda máxima de ferramentas.',
                    },
                    {
                      id: 'balanced' as TokenEconomyMode,
                      label: 'Equilibrado',
                      desc: 'Prompt cache + pre-flight local + poda inteligente sem perder contexto.',
                    },
                    {
                      id: 'quality' as TokenEconomyMode,
                      label: 'Qualidade',
                      desc: 'Mais histórico e orçamento maior de saída para roteiros longos e revisões.',
                    },
                  ] as const
                ).map((opt) => {
                  const active = settings.token_economy === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        void onPatchSettings({ token_economy: opt.id })
                          .then(() =>
                            onToast(`Economia: ${opt.label}`, 'info')
                          )
                          .catch((err) =>
                            onToast(
                              err instanceof Error ? err.message : 'Erro ao salvar modo.',
                              'error'
                            )
                          );
                      }}
                      className={`text-left p-3 rounded-[5px] border cursor-pointer transition-colors space-y-1 ${
                        active
                          ? 'border-accent bg-accent-soft'
                          : 'border-subtle bg-elevated hover:border-strong'
                      }`}
                    >
                      <div
                        className={`font-mono-tech text-xs font-semibold ${
                          active ? 'text-accent' : 'text-main'
                        }`}
                      >
                        {opt.label}
                      </div>
                      <p className="text-[11px] text-sec leading-snug">{opt.desc}</p>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Render Quality Default Selector */}
            <div className="space-y-2">
              <div className="font-mono-tech text-[10px] uppercase text-mut">
                Qualidade Padrão de Renderização (FFmpeg)
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                {(
                  [
                    {
                      id: 'draft' as RenderQualityPreset,
                      label: 'Rascunho 720p',
                      desc: 'Ultrafast CRF 27 • ideal para validar cortes e ritmo rapidamente.',
                    },
                    {
                      id: 'standard' as RenderQualityPreset,
                      label: 'Padrão 1080p',
                      desc: 'Veryfast CRF 22 • stream-copy lossless quando não há filtros.',
                    },
                    {
                      id: 'master' as RenderQualityPreset,
                      label: 'Master 1080p',
                      desc: 'Medium CRF 18 • áudio 192k para entrega final de alta fidelidade.',
                    },
                  ] as const
                ).map((opt) => {
                  const active = settings.render_quality === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        void onPatchSettings({ render_quality: opt.id })
                          .then(() =>
                            onToast(`Qualidade padrão: ${opt.label}`, 'info')
                          )
                          .catch((err) =>
                            onToast(
                              err instanceof Error
                                ? err.message
                                : 'Erro ao salvar qualidade.',
                              'error'
                            )
                          );
                      }}
                      className={`text-left p-3 rounded-[5px] border cursor-pointer transition-colors space-y-1 ${
                        active
                          ? 'border-accent bg-accent-soft'
                          : 'border-subtle bg-elevated hover:border-strong'
                      }`}
                    >
                      <div
                        className={`font-mono-tech text-xs font-semibold ${
                          active ? 'text-accent' : 'text-main'
                        }`}
                      >
                        {opt.label}
                      </div>
                      <p className="text-[11px] text-sec leading-snug">{opt.desc}</p>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="pt-2 border-t border-subtle grid grid-cols-1 sm:grid-cols-4 gap-2 text-[11px] text-sec">
            <div>
              <span className="font-mono-tech text-main">Prompt Cache:</span> prefixo estático + ferramentas em cache efêmero Anthropic.
            </div>
            <div>
              <span className="font-mono-tech text-main">Pre-Flight Local:</span> sonda duração e silêncios no FFmpeg antes de chamar o LLM (0 tokens).
            </div>
            <div>
              <span className="font-mono-tech text-main">Stream Copy:</span> cortes sem filtro/overlay saem sem re-encodar em segundos.
            </div>
            <div>
              <span className="font-mono-tech text-main">Fila Paralela:</span> múltiplos cortes processam em paralelo com cache LRU de silêncio.
            </div>
          </div>
        </section>

        {/* Plugins — somente criação de conteúdo */}
        <section className="rounded-[6px] border border-subtle bg-panel p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-main">
                Plugins de Criação de Conteúdo
              </h2>
              <p className="text-xs text-sec mt-0.5">
                Apenas extensões voltadas para geração de vídeo/imagem, composição e agentes criativos (Higgsfield, Família Google, Gemini, Claude, HyperFrames).
              </p>
            </div>
            <span className="font-mono-tech text-[10px] px-2 py-1 rounded-[4px] border border-subtle bg-elevated text-sec self-start sm:self-auto">
              {(settings.content_plugins ?? []).filter((p) => p.enabled).length}/
              {(settings.content_plugins ?? []).length} ativos
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {(settings.content_plugins ?? []).map((plugin) => {
              const catLabels: Record<string, string> = {
                video_gen: 'Vídeo IA',
                image_gen: 'Imagem IA',
                ai_agent: 'Agente IA',
                composition: 'Composição',
                stock_media: 'Banco Mídia',
                media_suite: 'Suite Mídia',
              };
              return (
                <div
                  key={plugin.id}
                  className={`rounded-[5px] border p-3 space-y-2 transition-colors ${
                    plugin.enabled
                      ? 'border-accent/60 bg-accent-soft/40'
                      : 'border-subtle bg-elevated'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-main truncate">
                        {plugin.name}
                      </div>
                      <div className="font-mono-tech text-[10px] text-mut mt-0.5">
                        {plugin.vendor} • {catLabels[plugin.category] ?? plugin.category}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        const nextList = (settings.content_plugins ?? []).map((item) =>
                          item.id === plugin.id
                            ? { ...item, enabled: !item.enabled }
                            : item
                        );
                        void onPatchSettings({ content_plugins: nextList })
                          .then(() =>
                            onToast(
                              `${plugin.name} ${!plugin.enabled ? 'ativado' : 'desativado'}.`,
                              'success'
                            )
                          )
                          .catch((err) =>
                            onToast(
                              err instanceof Error
                                ? err.message
                                : 'Erro ao atualizar plugin.',
                              'error'
                            )
                          );
                      }}
                      className={`font-mono-tech text-[10px] px-2 py-0.5 rounded-[4px] border cursor-pointer shrink-0 ${
                        plugin.enabled
                          ? 'border-accent bg-accent text-white'
                          : 'border-subtle bg-panel text-sec hover:border-strong'
                      }`}
                    >
                      {plugin.enabled ? 'ATIVO' : 'OFF'}
                    </button>
                  </div>
                  <p className="text-[11px] text-sec leading-snug">
                    {plugin.description}
                  </p>
                  <div className="flex items-center justify-between gap-2 pt-1 border-t border-subtle/60">
                    <span
                      className="font-mono-tech text-[10px]"
                      style={{
                        color: plugin.configured
                          ? 'var(--status-ok)'
                          : 'var(--text-muted)',
                      }}
                    >
                      {plugin.configured ? '● pronto' : '○ opcional'}
                    </span>
                    {plugin.endpoint && (
                      <span className="font-mono-tech text-[10px] text-mut truncate max-w-[160px]">
                        {plugin.endpoint.replace(/^https?:\/\//, '')}
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      </div>
    </div>
  );
}
