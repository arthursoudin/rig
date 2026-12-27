import { useEffect, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  Info,
  QrCode,
  RefreshCw,
  Save,
  Smartphone,
  XCircle,
} from 'lucide-react';
import {
  rigApi,
  type RigSettings,
  type SettingsPatch,
  type SystemStatusResponse,
} from '../api/client';

interface AgentsEnginePageProps {
  settings: RigSettings;
  systemStatus: SystemStatusResponse | null;
  onPatchSettings: (patch: SettingsPatch) => Promise<RigSettings>;
  onRefreshStatus: () => Promise<void>;
  onToast: (message: string, kind?: 'info' | 'success' | 'error') => void;
}

type ProviderKey = 'anthropic' | 'gemini' | 'openai' | 'ollama';

const PROVIDER_META: Array<{
  id: ProviderKey;
  label: string;
  subtitle?: string;
  placeholder: string;
  isLocal?: boolean;
}> = [
  { id: 'anthropic', label: 'Anthropic (Claude)', placeholder: 'sk-ant-...' },
  { id: 'gemini', label: 'Google (Gemini)', placeholder: 'AIzaSy...' },
  { id: 'openai', label: 'OpenAI', placeholder: 'sk-proj-...' },
  {
    id: 'ollama',
    label: 'Ollama / Local',
    subtitle: 'Servidor na mesma máquina ou LAN',
    placeholder: 'http://localhost:11434',
    isLocal: true,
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

  useEffect(() => {
    setProviders(settings.byoa_providers);
  }, [settings.byoa_providers]);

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
      const result = await rigApi.testByoaProvider({
        provider: id,
        apiKey: id === 'ollama' ? undefined : cfg.apiKey,
        baseUrl: id === 'ollama' ? cfg.baseUrl : undefined,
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

  const primaryLanUrl =
    systemStatus?.lanUrls?.[0] ??
    `http://localhost:${systemStatus?.port ?? 4080}`;

  return (
    <div className="h-full overflow-y-auto bg-base">
      <div className="max-w-7xl mx-auto p-4 sm:p-6 grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* COLUMN 1: BYOA CONNECTORS */}
        <section className="space-y-4">
          <div>
            <h1 className="font-mono-tech text-sm font-semibold uppercase tracking-wide text-main">
              Conectores BYOA
            </h1>
            <p className="text-xs text-sec mt-1">
              Conecte seus próprios modelos via chave de API ou local
            </p>
          </div>

          <div className="space-y-3">
            {PROVIDER_META.map((meta) => {
              const cfg = providers[meta.id];
              const testRes = testResults[meta.id];
              const isTesting = testingProvider === meta.id;
              const isConfigured = meta.isLocal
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

                  {meta.isLocal ? (
                    <input
                      type="url"
                      value={cfg.baseUrl ?? ''}
                      onChange={(e) =>
                        updateProvider(meta.id, { baseUrl: e.target.value })
                      }
                      placeholder={meta.placeholder}
                      className="rig-input w-full font-mono-tech text-[11px]"
                    />
                  ) : (
                    <input
                      type="password"
                      value={cfg.apiKey}
                      onChange={(e) =>
                        updateProvider(meta.id, { apiKey: e.target.value })
                      }
                      placeholder={meta.placeholder}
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
                      placeholder="Nome do modelo"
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

        {/* COLUMN 3: LOCAL ENGINE & MOBILE PAIRING */}
        <section className="space-y-4">
          <div>
            <h2 className="font-mono-tech text-sm font-semibold uppercase tracking-wide text-main">
              Motor Local &amp; Celular
            </h2>
            <p className="text-xs text-sec mt-1">
              Diagnóstico real do servidor e acesso na rede LAN
            </p>
          </div>

          {/* Hardware Status */}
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
                    : 'Não instalado (usa API OpenAI)'}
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

            <div className="pt-2 border-t border-subtle font-mono-tech text-[10px] text-mut">
              Porta ativa: {systemStatus?.port ?? 4080} • Bind: {systemStatus?.host ?? '0.0.0.0'} • Node {systemStatus?.hardware.nodeVersion ?? '—'}
            </div>
          </div>

          {/* Mobile Pairing */}
          <div className="rounded-[6px] border border-subtle bg-panel p-4 space-y-3">
            <div className="flex items-center gap-2">
              <Smartphone size={14} className="text-accent" />
              <span className="text-xs font-semibold text-main">
                Pareamento Mobile
              </span>
            </div>
            <p className="text-[11px] text-sec">
              Abra o endereço abaixo no celular conectado à mesma rede Wi-Fi.
            </p>

            <div className="rounded-[5px] border border-dashed border-strong bg-elevated/60 py-6 px-4 flex flex-col items-center justify-center gap-2 text-center">
              <QrCode size={44} className="text-mut" />
              <span className="font-mono-tech text-[10px] text-sec">
                QR Code real será gerado na Fase 4
              </span>
            </div>

            <div className="space-y-1.5">
              {(systemStatus?.lanUrls && systemStatus.lanUrls.length > 0
                ? systemStatus.lanUrls
                : [primaryLanUrl]
              ).map((url) => (
                <div
                  key={url}
                  className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-[4px] border border-subtle bg-base"
                >
                  <span className="font-mono-tech text-[11px] text-main truncate">
                    {url}
                  </span>
                  <button
                    type="button"
                    onClick={() => void copyUrl(url)}
                    className="btn-tactile !p-1 shrink-0"
                    title="Copiar URL"
                    aria-label={`Copiar ${url}`}
                  >
                    {copiedUrl === url ? <Check size={12} /> : <Copy size={12} />}
                  </button>
                </div>
              ))}
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
