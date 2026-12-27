import { useEffect, useState } from 'react';
import { Folder, MessageCircle, Save, UploadCloud, Webhook } from 'lucide-react';
import type { RigSettings, SettingsPatch } from '../api/client';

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

  useEffect(() => {
    setTokenInput(settings.telegram.botToken);
    setUsernameInput(settings.telegram.botUsername);
    setWebhookInput(settings.connectors.webhookUrl);
  }, [settings.telegram.botToken, settings.telegram.botUsername, settings.connectors.webhookUrl]);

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
      onToast('Configuração do Bot do Telegram salva.', 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Erro ao salvar token.', 'error');
    } finally {
      setSaving(false);
    }
  }

  async function patchQuiet(patch: SettingsPatch, feedback?: string) {
    try {
      await onPatchSettings(patch);
      if (feedback) onToast(feedback, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Erro ao salvar.', 'error');
    }
  }

  const tgConnected = settings.telegram.enabled && Boolean(settings.telegram.configured);
  const displayUsername = settings.telegram.botUsername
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
                  className="w-2 h-2 rounded-full"
                  style={{
                    backgroundColor: tgConnected
                      ? 'var(--status-ok)'
                      : 'var(--status-warn)',
                  }}
                />
                <span className={tgConnected ? 'text-main' : 'text-sec'}>
                  {tgConnected
                    ? `Configurado • ${displayUsername}`
                    : settings.telegram.configured
                      ? `Pausado • ${displayUsername}`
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

            <div className="space-y-1.5">
              <label className="text-[11px] font-mono-tech uppercase text-sec block">
                BOT_TOKEN
              </label>
              <div className="flex items-center gap-2">
                <input
                  type={editingToken ? 'text' : 'password'}
                  value={tokenInput}
                  disabled={!editingToken}
                  onChange={(e) => setTokenInput(e.target.value)}
                  placeholder="Cole o token gerado pelo @BotFather"
                  className="rig-input flex-1 min-w-0 font-mono-tech disabled:opacity-75"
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

          {/* Telegram Remote Preview Panel */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono-tech text-[10px] uppercase tracking-wider text-sec">
                CHAT DO TELEGRAM // {displayUsername}
              </span>
              <span className="font-mono-tech text-[10px] px-1.5 py-0.5 rounded border border-subtle bg-elevated text-sec">
                Integração ativa na Fase 4
              </span>
            </div>

            <div className="rounded-[5px] border border-subtle bg-base p-4 space-y-3 text-xs">
              <div className="flex items-center gap-2 text-sec pb-2 border-b border-subtle">
                <MessageCircle size={13} className="text-accent" />
                <span className="font-medium text-main">{displayUsername}</span>
                <span>• Controle Remoto</span>
              </div>

              <div className="ml-auto max-w-[80%] rounded-[5px] border border-subtle bg-elevated px-3 py-2 text-main">
                Corta os 3 melhores trechos desse podcast
              </div>

              <div className="max-w-[88%] rounded-[5px] border border-subtle bg-panel p-3 space-y-2">
                <div className="text-sec">
                  Processando no PC Local... Prévia enviada com botões interativos:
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

              <div className="font-mono-tech text-[10px] text-mut pt-1">
                Comandos previstos: /status, /fluxos, /ajuda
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
          </div>

          {/* Webhooks & MCP */}
          <div className="rounded-[5px] border border-subtle bg-elevated/60 p-4 space-y-2.5 mt-auto">
            <div className="flex items-center gap-2 text-xs font-semibold text-main">
              <Webhook size={14} className="text-accent" />
              <span>Webhooks &amp; Model Context Protocol (MCP)</span>
            </div>
            <label className="text-[11px] font-mono-tech text-sec block">
              URL de Endpoint / MCP Host
            </label>
            <div className="flex items-center gap-2">
              <input
                type="url"
                value={webhookInput}
                onChange={(e) => setWebhookInput(e.target.value)}
                placeholder="https://api.meuservico.com/v1/rig-webhook"
                className="rig-input flex-1 min-w-0 font-mono-tech"
              />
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
            <p className="text-[11px] text-mut">
              Receba alertas de renderização ou conecte ferramentas externas via protocolo MCP.
            </p>
          </div>
        </section>
      </div>
    </div>
  );
}
