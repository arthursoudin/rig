import { useEffect, useState } from 'react';
import {
  Copy,
  ExternalLink,
  Folder,
  MessageCircle,
  Plug,
  Plus,
  Save,
  Sparkles,
  Trash2,
  UploadCloud,
  Webhook,
} from 'lucide-react';
import {
  rigApi,
  type McpConfigResponse,
  type McpDiscoverResponse,
  type McpServerEntry,
  type RigSettings,
  type SettingsPatch,
  type TelegramBotStatus,
} from '../api/client';

interface AutomationsPageProps {
  settings: RigSettings;
  onPatchSettings: (patch: SettingsPatch) => Promise<RigSettings>;
  onToast: (message: string, kind?: 'info' | 'success' | 'error') => void;
}

function ToggleSwitch({
  checked,
  label,
  onChange,
}: {
  checked: boolean;
  label: string;
  onChange: (next: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={`switch-track ${checked ? 'active' : ''}`}
    >
      <span className="switch-thumb" />
    </button>
  );
}

export function AutomationsPage({
  settings,
  onPatchSettings,
  onToast,
}: AutomationsPageProps) {
  const [editingToken, setEditingToken] = useState(false);
  const [tokenInput, setTokenInput] = useState(settings.telegram.botToken);
  const [usernameInput, setUsernameInput] = useState(settings.telegram.botUsername);
  const [webhookInput, setWebhookInput] = useState(settings.connectors.webhookUrl);
  const [saving, setSaving] = useState(false);
  const [testingBot, setTestingBot] = useState(false);
  const [testingWebhook, setTestingWebhook] = useState(false);
  const [botStatus, setBotStatus] = useState<TelegramBotStatus | null>(null);
  const [webhookResult, setWebhookResult] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  const [mcpConfig, setMcpConfig] = useState<McpConfigResponse | null>(null);
  const [showAddMcp, setShowAddMcp] = useState(false);
  const [mcpName, setMcpName] = useState('');
  const [mcpUrl, setMcpUrl] = useState('');
  const [discoveringId, setDiscoveringId] = useState<string | null>(null);
  const [discoveredById, setDiscoveredById] = useState<Record<string, McpDiscoverResponse>>({});

  useEffect(() => {
    setTokenInput(settings.telegram.botToken);
    setUsernameInput(settings.telegram.botUsername);
    setWebhookInput(settings.connectors.webhookUrl);
  }, [settings.telegram.botToken, settings.telegram.botUsername, settings.connectors.webhookUrl]);

  useEffect(() => {
    void rigApi
      .getMcpConfig()
      .then((cfg) => setMcpConfig(cfg))
      .catch(() => {});
  }, []);

  async function refreshBotStatus() {
    try {
      const status = await rigApi.getTelegramStatus();
      setBotStatus(status);
    } catch {
      // Ignore transient status fetch failure
    }
  }

  useEffect(() => {
    void refreshBotStatus();
    const timer = setInterval(() => void refreshBotStatus(), 5000);
    return () => clearInterval(timer);
  }, []);

  async function saveTelegram() {
    setSaving(true);
    try {
      await onPatchSettings({
        telegram: {
          botToken: tokenInput,
          botUsername: usernameInput.replace(/^@/, ''),
        },
      });
      setEditingToken(false);
      await refreshBotStatus();
      onToast('Configuração do Bot do Telegram salva.', 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Erro ao salvar token.', 'error');
    } finally {
      setSaving(false);
    }
  }

  async function handleTestBot() {
    setTestingBot(true);
    try {
      const res = await rigApi.testTelegramBot(tokenInput);
      onToast(res.message, res.ok ? 'success' : 'error');
      if (res.ok && res.username) {
        setUsernameInput(res.username);
      }
      await refreshBotStatus();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Erro ao testar bot.', 'error');
    } finally {
      setTestingBot(false);
    }
  }

  async function handleTestWebhook() {
    setTestingWebhook(true);
    try {
      const res = await rigApi.testWebhook(webhookInput.trim());
      setWebhookResult({ ok: res.ok, message: res.message });
      onToast(res.message, res.ok ? 'success' : 'error');
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Erro ao testar webhook.';
      setWebhookResult({ ok: false, message });
      onToast(message, 'error');
    } finally {
      setTestingWebhook(false);
    }
  }

  async function patchQuiet(patch: SettingsPatch, feedback?: string) {
    try {
      await onPatchSettings(patch);
      if (patch.telegram) {
        await refreshBotStatus();
      }
      if (feedback) onToast(feedback, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Erro ao salvar.', 'error');
    }
  }

  const tgConnected = Boolean(botStatus?.active);
  const displayUsername = botStatus?.botUsername
    ? `@${botStatus.botUsername}`
    : settings.telegram.botUsername
      ? `@${settings.telegram.botUsername}`
      : '@RigVideoBot';

  return (
    <div className="h-full overflow-y-auto bg-base">
      <div className="max-w-7xl mx-auto p-4 sm:p-6 grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* LEFT COLUMN: Telegram Bot Control */}
        <section className="rounded-[6px] border border-subtle bg-panel p-5 flex flex-col gap-5">
          <div>
            <h1 className="font-mono-tech text-sm font-semibold uppercase tracking-wide text-main">
              Bot do Telegram — Controle Remoto
            </h1>
            <p className="text-xs text-sec mt-1">
              Opere o RIG diretamente do celular via Telegram
            </p>
          </div>

          <div className="rounded-[5px] border border-subtle bg-elevated/60 p-4 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-mono-tech">
                <span
                  className={`w-2 h-2 rounded-full ${tgConnected ? 'pulse-dot' : ''}`}
                  style={{
                    backgroundColor: tgConnected
                      ? 'var(--status-ok)'
                      : botStatus?.lastError
                        ? 'var(--status-err)'
                        : 'var(--status-warn)',
                  }}
                />
                <span className={tgConnected ? 'text-main' : 'text-sec'}>
                  {tgConnected
                    ? `Conectado • ${displayUsername}`
                    : settings.telegram.configured
                      ? settings.telegram.enabled
                        ? `Reconectando • ${displayUsername}`
                        : `Pausado • ${displayUsername}`
                      : 'Desconectado — configure o BOT_TOKEN'}
                </span>
              </div>

              <ToggleSwitch
                checked={settings.telegram.enabled}
                label="Ativar Bot do Telegram"
                onChange={(next) =>
                  void patchQuiet(
                    { telegram: { enabled: next } },
                    next ? 'Bot habilitado.' : 'Bot pausado.'
                  )
                }
              />
            </div>

            {botStatus?.lastError && (
              <div
                className="font-mono-tech text-[10px] break-words"
                style={{ color: 'var(--status-err)' }}
              >
                {botStatus.lastError}
              </div>
            )}

            <div className="space-y-1.5">
              <label className="text-[11px] font-mono-tech uppercase text-sec block">
                BOT_TOKEN
              </label>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type={editingToken ? 'text' : 'password'}
                  value={tokenInput}
                  disabled={!editingToken}
                  onChange={(e) => setTokenInput(e.target.value)}
                  placeholder="Cole o token gerado pelo @BotFather"
                  className="rig-input flex-1 min-w-[160px] font-mono-tech disabled:opacity-75"
                />
                {editingToken ? (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void saveTelegram()}
                    className="btn-accent shrink-0"
                  >
                    Salvar
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setEditingToken(true)}
                    className="btn-tactile shrink-0"
                  >
                    Editar
                  </button>
                )}
                <button
                  type="button"
                  disabled={testingBot}
                  onClick={() => void handleTestBot()}
                  className="btn-tactile shrink-0"
                >
                  {testingBot ? 'Testando...' : 'Testar Bot'}
                </button>
              </div>
              {editingToken && (
                <input
                  type="text"
                  value={usernameInput}
                  onChange={(e) => setUsernameInput(e.target.value)}
                  placeholder="Username do bot (ex: RigVideoBot)"
                  className="rig-input w-full font-mono-tech mt-1.5"
                />
              )}
            </div>

            <div className="pt-2 border-t border-subtle space-y-3">
              <div className="flex items-center justify-between gap-3 text-xs">
                <span className="text-main">Enviar prévia automática ao finalizar</span>
                <ToggleSwitch
                  checked={settings.telegram.autoSendPreview}
                  label="Enviar prévia automática ao finalizar"
                  onChange={(next) =>
                    void patchQuiet({ telegram: { autoSendPreview: next } })
                  }
                />
              </div>

              <div className="flex items-center justify-between gap-3 text-xs">
                <span className="text-main">Permitir disparo de /fluxos pelo celular</span>
                <ToggleSwitch
                  checked={settings.telegram.allowSlashWorkflows}
                  label="Permitir disparo de /fluxos pelo celular"
                  onChange={(next) =>
                    void patchQuiet({ telegram: { allowSlashWorkflows: next } })
                  }
                />
              </div>
            </div>
          </div>

          {/* Live Telegram Activity / Guide */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono-tech text-[10px] uppercase tracking-wider text-sec">
                CHAT DO TELEGRAM // {displayUsername}
              </span>
              <span className="font-mono-tech text-[10px] px-1.5 py-0.5 rounded border border-subtle bg-elevated text-sec">
                {tgConnected ? 'Long-polling ativo' : 'Aguardando token'}
              </span>
            </div>

            <div className="rounded-[5px] border border-subtle bg-base p-4 space-y-3 text-xs max-h-64 overflow-y-auto">
              <div className="flex items-center gap-2 text-sec pb-2 border-b border-subtle">
                <MessageCircle size={13} className="text-accent" />
                <span className="font-medium text-main">{displayUsername}</span>
                <span>• Controle Remoto</span>
              </div>

              {botStatus && botStatus.recentActivity.length > 0 ? (
                botStatus.recentActivity.map((entry) => (
                  <div
                    key={entry.id}
                    className={`rounded-[5px] border px-3 py-2 max-w-[88%] ${
                      entry.direction === 'in'
                        ? 'ml-auto border-subtle bg-elevated text-main'
                        : 'border-subtle bg-panel text-sec'
                    }`}
                  >
                    <div className="whitespace-pre-wrap break-words">{entry.text}</div>
                    <div className="font-mono-tech text-[9px] text-mut mt-1">
                      {new Date(entry.timestamp).toLocaleTimeString('pt-BR')}
                    </div>
                  </div>
                ))
              ) : (
                <>
                  <div className="ml-auto max-w-[80%] rounded-[5px] border border-subtle bg-elevated px-3 py-2 text-main">
                    Corta os 3 melhores trechos desse podcast
                  </div>

                  <div className="max-w-[88%] rounded-[5px] border border-subtle bg-panel p-3 space-y-2">
                    <div className="text-sec">
                      Envie vídeo ou comando ao bot. Ele responde com botões interativos:
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div className="py-1.5 rounded-[4px] border border-subtle bg-elevated text-center text-sec font-mono-tech text-[11px]">
                        Aprovar
                      </div>
                      <div className="py-1.5 rounded-[4px] border border-subtle bg-elevated text-center text-sec font-mono-tech text-[11px]">
                        Ajustar
                      </div>
                    </div>
                  </div>
                </>
              )}

              <div className="font-mono-tech text-[10px] text-mut pt-1">
                Comandos disponíveis: /status, /fluxos, /ajuda
              </div>
            </div>
          </div>
        </section>

        {/* RIGHT COLUMN: Connectors & Webhooks / MCP */}
        <section className="rounded-[6px] border border-subtle bg-panel p-5 flex flex-col gap-5">
          <div>
            <h2 className="font-mono-tech text-sm font-semibold uppercase tracking-wide text-main">
              Conectores &amp; Webhooks / MCP
            </h2>
            <p className="text-xs text-sec mt-1">
              Integrações e fluxos automatizados de entrada e saída
            </p>
          </div>

          <div className="space-y-3">
            {/* Google Drive */}
            <div className="rounded-[5px] border border-subtle bg-elevated/60 p-4 flex items-center justify-between gap-3">
              <div className="flex items-start gap-3 min-w-0">
                <div className="w-8 h-8 rounded-[5px] border border-subtle bg-panel flex items-center justify-center shrink-0">
                  <UploadCloud size={16} className="text-accent" />
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-medium text-main">Google Drive</div>
                  <div className="text-xs text-sec">
                    Sincronizar pasta{' '}
                    <span className="font-mono-tech">
                      {settings.connectors.googleDrive.folder}
                    </span>
                  </div>
                  <span className="inline-block mt-1.5 font-mono-tech text-[10px] px-1.5 py-0.5 rounded border border-subtle bg-panel text-sec">
                    Entrada / Sincronização automática
                  </span>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <span
                  className={`font-mono-tech text-[10px] font-semibold ${
                    settings.connectors.googleDrive.enabled ? 'text-accent' : 'text-mut'
                  }`}
                >
                  {settings.connectors.googleDrive.enabled ? 'ATIVO' : 'INATIVO'}
                </span>
                <ToggleSwitch
                  checked={settings.connectors.googleDrive.enabled}
                  label="Google Drive"
                  onChange={(next) =>
                    void patchQuiet({
                      connectors: { googleDrive: { enabled: next } },
                    })
                  }
                />
              </div>
            </div>

            {/* YouTube */}
            <div className="rounded-[5px] border border-subtle bg-elevated/60 p-4 flex items-center justify-between gap-3">
              <div className="flex items-start gap-3 min-w-0">
                <div className="w-8 h-8 rounded-[5px] border border-subtle bg-panel flex items-center justify-center shrink-0">
                  <UploadCloud size={16} className="text-sec" />
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-medium text-main">YouTube</div>
                  <div className="text-xs text-sec">Upload automático como rascunho</div>
                  <span className="inline-block mt-1.5 font-mono-tech text-[10px] px-1.5 py-0.5 rounded border border-subtle bg-panel text-sec">
                    Saída / Enviar Shorts e Vídeos
                  </span>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <span
                  className={`font-mono-tech text-[10px] font-semibold ${
                    settings.connectors.youtube.enabled ? 'text-accent' : 'text-mut'
                  }`}
                >
                  {settings.connectors.youtube.enabled ? 'ATIVO' : 'INATIVO'}
                </span>
                <ToggleSwitch
                  checked={settings.connectors.youtube.enabled}
                  label="YouTube"
                  onChange={(next) =>
                    void patchQuiet({
                      connectors: { youtube: { enabled: next } },
                    })
                  }
                />
              </div>
            </div>

            {/* Watch Folder */}
            <div className="rounded-[5px] border border-subtle bg-elevated/60 p-4 flex items-center justify-between gap-3">
              <div className="flex items-start gap-3 min-w-0">
                <div className="w-8 h-8 rounded-[5px] border border-subtle bg-panel flex items-center justify-center shrink-0">
                  <Folder size={16} className="text-accent" />
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-medium text-main">
                    Pasta Local Monitorada
                  </div>
                  <div className="text-xs text-sec">
                    Monitorar diretório{' '}
                    <span className="font-mono-tech">
                      {settings.connectors.watchFolder.path}
                    </span>
                  </div>
                  <span className="inline-block mt-1.5 font-mono-tech text-[10px] px-1.5 py-0.5 rounded border border-subtle bg-panel text-sec">
                    Entrada / Auto-importar
                  </span>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <span
                  className={`font-mono-tech text-[10px] font-semibold ${
                    settings.connectors.watchFolder.enabled ? 'text-accent' : 'text-mut'
                  }`}
                >
                  {settings.connectors.watchFolder.enabled ? 'ATIVO' : 'INATIVO'}
                </span>
                <ToggleSwitch
                  checked={settings.connectors.watchFolder.enabled}
                  label="Pasta Local Monitorada"
                  onChange={(next) =>
                    void patchQuiet({
                      connectors: { watchFolder: { enabled: next } },
                    })
                  }
                />
              </div>
            </div>

            {/* Pexels Stock B-Roll API Key */}
            <div className="rounded-[5px] border border-subtle bg-elevated/60 p-4 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="text-sm font-medium text-main">
                    Pexels B-Roll (Opcional)
                  </div>
                  <div className="text-xs text-sec">
                    Chave gratuita da API Pexels para buscar vídeos de apoio automáticos (sem chave, usa sua biblioteca local).
                  </div>
                </div>
                <span className="font-mono-tech text-[10px] text-mut shrink-0">
                  {settings.connectors.pexelsApiKey ? 'CONFIGURADA' : 'OPCIONAL'}
                </span>
              </div>
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  const form = e.currentTarget;
                  const input = form.elements.namedItem('pexelsKey') as HTMLInputElement | null;
                  const val = input?.value.trim() ?? '';
                  await patchQuiet(
                    { connectors: { pexelsApiKey: val } },
                    val ? 'Chave Pexels salva.' : 'Chave Pexels removida.'
                  );
                  if (input) input.value = '';
                }}
                className="flex gap-2"
              >
                <input
                  name="pexelsKey"
                  type="password"
                  placeholder={settings.connectors.pexelsApiKey || 'Cole sua Pexels API key...'}
                  className="rig-input flex-1 font-mono-tech text-xs"
                />
                <button type="submit" className="btn-tactile !py-1 !px-3 text-xs shrink-0">
                  Salvar
                </button>
              </form>
            </div>
          </div>

          {/* Hub MCP (Servidor Nativo + Clientes Externos) & Webhooks */}
          <div className="rounded-[5px] border border-subtle bg-elevated/60 p-4 space-y-4 mt-auto">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-main">
                <Plug size={14} className="text-accent" />
                <span>Hub MCP (Servidor + Clientes Externos)</span>
              </div>
              <button
                type="button"
                onClick={() => setShowAddMcp((prev) => !prev)}
                className="btn-tactile !py-1 !px-2 font-mono-tech text-[10px]"
              >
                <Plus size={12} />
                <span>Adicionar Servidor</span>
              </button>
            </div>

            {/* RIG Native MCP Server */}
            <div className="rounded-[4px] border border-subtle bg-panel p-3 space-y-2 text-[11px]">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono-tech text-[10px] uppercase text-accent font-semibold">
                  RIG como Servidor MCP (Nativo)
                </span>
                <span className="font-mono-tech text-[10px] text-mut">v2024-11-05</span>
              </div>
              <p className="text-[11px] text-sec leading-relaxed">
                Conecte Claude Code, OpenCode ou Codex ao RIG usando HTTP ou stdio.
              </p>
              {mcpConfig && (
                <div className="space-y-1.5 font-mono-tech text-[10px]">
                  <div className="flex items-center justify-between gap-2 px-2 py-1 rounded bg-elevated border border-subtle">
                    <span className="truncate text-main">{mcpConfig.httpUrl}</span>
                    <button
                      type="button"
                      onClick={async () => {
                        await navigator.clipboard.writeText(mcpConfig.httpSnippet).catch(() => {});
                        onToast('Configuração HTTP MCP copiada.', 'success');
                      }}
                      className="text-accent hover:underline flex items-center gap-1 shrink-0 cursor-pointer bg-transparent border-0"
                    >
                      <Copy size={11} />
                      <span>Copiar JSON HTTP</span>
                    </button>
                  </div>
                  <div className="flex items-center justify-between gap-2 px-2 py-1 rounded bg-elevated border border-subtle">
                    <span className="truncate text-sec">{mcpConfig.stdioPath}</span>
                    <button
                      type="button"
                      onClick={async () => {
                        await navigator.clipboard.writeText(mcpConfig.stdioSnippet).catch(() => {});
                        onToast('Configuração stdio MCP copiada.', 'success');
                      }}
                      className="text-accent hover:underline flex items-center gap-1 shrink-0 cursor-pointer bg-transparent border-0"
                    >
                      <Copy size={11} />
                      <span>Copiar JSON stdio</span>
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* External MCP Servers List */}
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-mono-tech text-[10px] uppercase text-sec">
                  Servidores MCP Externos Conectados ({(settings.connectors.mcpServers ?? []).length})
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setMcpName('Google Flow MCP');
                      setMcpUrl('http://127.0.0.1:4095/mcp');
                      setShowAddMcp(true);
                    }}
                    className="btn-tactile !py-1 !px-2 font-mono-tech text-[10px]"
                    title="Preencher preset local para ponte MCP do Google Flow"
                  >
                    <Sparkles size={11} className="text-accent" />
                    <span>Preset Google Flow MCP</span>
                  </button>
                  <a
                    href="https://flow.google.com/"
                    target="_blank"
                    rel="noreferrer"
                    className="btn-tactile !py-1 !px-2 font-mono-tech text-[10px] no-underline"
                    title="Abrir Google Flow no navegador"
                  >
                    <ExternalLink size={11} />
                    <span>Abrir Flow</span>
                  </a>
                </div>
              </div>

              {showAddMcp && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (!mcpName.trim() || !mcpUrl.trim()) return;
                    const entry: McpServerEntry = {
                      id: `mcp_${Date.now().toString(36)}`,
                      name: mcpName.trim(),
                      url: mcpUrl.trim(),
                      enabled: true,
                    };
                    await patchQuiet(
                      {
                        connectors: {
                          mcpServers: [...(settings.connectors.mcpServers ?? []), entry],
                        },
                      },
                      `Servidor MCP "${entry.name}" adicionado.`
                    );
                    setMcpName('');
                    setMcpUrl('');
                    setShowAddMcp(false);
                  }}
                  className="p-2.5 rounded-[4px] border border-subtle bg-panel space-y-2"
                >
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <input
                      type="text"
                      required
                      value={mcpName}
                      onChange={(e) => setMcpName(e.target.value)}
                      placeholder="Nome (ex: B-Roll Pexels)"
                      className="rig-input text-xs"
                    />
                    <input
                      type="url"
                      required
                      value={mcpUrl}
                      onChange={(e) => setMcpUrl(e.target.value)}
                      placeholder="http://127.0.0.1:5050/mcp"
                      className="rig-input font-mono-tech text-xs"
                    />
                  </div>
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setShowAddMcp(false)}
                      className="btn-tactile !py-1 text-xs"
                    >
                      Cancelar
                    </button>
                    <button type="submit" className="btn-accent !py-1 text-xs">
                      Salvar Servidor
                    </button>
                  </div>
                </form>
              )}

              {(settings.connectors.mcpServers ?? []).length === 0 ? (
                <p className="text-[11px] text-mut">
                  Nenhum servidor externo adicionado. Conecte servidores de B-roll, áudio, música ou automações via HTTP JSON-RPC.
                </p>
              ) : (
                <div className="space-y-1.5">
                  {(settings.connectors.mcpServers ?? []).map((srv) => {
                    const disc = discoveredById[srv.id];
                    return (
                      <div
                        key={srv.id}
                        className="rounded-[4px] border border-subtle bg-panel p-2.5 space-y-2"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <div className="text-xs font-medium text-main truncate">
                              {srv.name}
                            </div>
                            <div className="font-mono-tech text-[10px] text-sec truncate">
                              {srv.url}
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              disabled={discoveringId === srv.id}
                              onClick={async () => {
                                setDiscoveringId(srv.id);
                                try {
                                  const res = await rigApi.discoverMcpServer({
                                    serverId: srv.id,
                                    name: srv.name,
                                    url: srv.url,
                                  });
                                  setDiscoveredById((prev) => ({ ...prev, [srv.id]: res }));
                                  onToast(res.message, res.ok ? 'success' : 'error');
                                } catch (err) {
                                  onToast(
                                    err instanceof Error ? err.message : 'Erro ao testar MCP.',
                                    'error'
                                  );
                                } finally {
                                  setDiscoveringId(null);
                                }
                              }}
                              className="btn-tactile !py-1 !px-2 font-mono-tech text-[10px]"
                            >
                              {discoveringId === srv.id ? 'Testando...' : 'Testar / Ver Tools'}
                            </button>
                            <ToggleSwitch
                              checked={srv.enabled}
                              label={`Ativar ${srv.name}`}
                              onChange={(next) => {
                                const updated = (settings.connectors.mcpServers ?? []).map((item) =>
                                  item.id === srv.id ? { ...item, enabled: next } : item
                                );
                                void patchQuiet({ connectors: { mcpServers: updated } });
                              }}
                            />
                            <button
                              type="button"
                              onClick={() => {
                                const updated = (settings.connectors.mcpServers ?? []).filter(
                                  (item) => item.id !== srv.id
                                );
                                void patchQuiet(
                                  { connectors: { mcpServers: updated } },
                                  `Servidor "${srv.name}" removido.`
                                );
                              }}
                              className="p-1 text-mut hover:text-[var(--status-err)] cursor-pointer"
                              aria-label={`Remover ${srv.name}`}
                            >
                              <Trash2 size={12} />
                            </button>
                          </div>
                        </div>

                        {disc && (
                          <div className="space-y-1">
                            <div
                              className="font-mono-tech text-[10px]"
                              style={{ color: disc.ok ? 'var(--status-ok)' : 'var(--status-err)' }}
                            >
                              {disc.message}
                            </div>
                            {disc.tools.length > 0 && (
                              <div className="flex flex-wrap gap-1">
                                {disc.tools.map((t) => (
                                  <span
                                    key={t.name}
                                    className="font-mono-tech text-[9px] px-1.5 py-0.5 rounded bg-elevated border border-subtle text-main"
                                    title={t.description}
                                  >
                                    {t.name}
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Webhook Alert Endpoint */}
            <div className="pt-3 border-t border-subtle space-y-2">
              <div className="flex items-center gap-1.5 text-[11px] font-mono-tech text-sec">
                <Webhook size={12} className="text-accent" />
                <span>Webhook de Alertas</span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="url"
                  value={webhookInput}
                  onChange={(e) => setWebhookInput(e.target.value)}
                  placeholder="https://api.meuservico.com/v1/rig-webhook"
                  className="rig-input flex-1 min-w-[180px] font-mono-tech"
                />
                <button
                  type="button"
                  disabled={testingWebhook}
                  onClick={() => void handleTestWebhook()}
                  className="btn-tactile shrink-0"
                >
                  {testingWebhook ? 'Testando...' : 'Testar'}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void patchQuiet(
                      { connectors: { webhookUrl: webhookInput.trim() } },
                      'Endpoint salvo.'
                    )
                  }
                  className="btn-accent shrink-0"
                >
                  <Save size={13} />
                  <span>Salvar</span>
                </button>
              </div>
              {webhookResult && (
                <div
                  className="font-mono-tech text-[10px]"
                  style={{
                    color: webhookResult.ok ? 'var(--status-ok)' : 'var(--status-err)',
                  }}
                >
                  {webhookResult.message}
                </div>
              )}
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
