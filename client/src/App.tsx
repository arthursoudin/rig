import { useEffect, useState } from 'react';
import { CheckCircle2, Database, HardDrive, Moon, RefreshCw, Sun, Terminal } from 'lucide-react';
import {
  rigApi,
  type AccentId,
  type HealthResponse,
  type RigSettings,
  type SystemStatusResponse,
  type ThemeId,
} from './api/client';

const ACCENTS: Array<{ id: AccentId; label: string; hex: string }> = [
  { id: 'signal-orange', label: 'Laranja Sinal', hex: '#E85D2A' },
  { id: 'tech-green', label: 'Verde Técnico', hex: '#22C55E' },
  { id: 'cobalt-blue', label: 'Azul Cobalto', hex: '#3B82F6' },
  { id: 'amber', label: 'Âmbar', hex: '#F59E0B' },
  { id: 'studio-red', label: 'Vermelho Estúdio', hex: '#EF4444' },
];

const API_GROUPS = [
  { route: '/api/health · /api/system/status · /api/events', desc: 'Saúde, hardware e SSE' },
  { route: '/api/conversations · /:id/messages', desc: 'Conversas e mensagens por motor' },
  { route: '/api/library · /upload · /:id/file', desc: 'Biblioteca isolada + upload + Range' },
  { route: '/api/preferences', desc: 'Preferências globais e por conversa' },
  { route: '/api/workflows · /from-conversation/:id', desc: 'Fluxos reutilizáveis (/)' },
  { route: '/api/queue', desc: 'Fila de renderização em lote' },
  { route: '/api/settings', desc: 'Tema, acento, BYOA e Telegram' },
];

export function App() {
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [status, setStatus] = useState<SystemStatusResponse | null>(null);
  const [settings, setSettings] = useState<RigSettings | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  async function loadAll() {
    setLoading(true);
    setError(null);
    try {
      const [h, s, cfg] = await Promise.all([
        rigApi.health(),
        rigApi.systemStatus(),
        rigApi.getSettings(),
      ]);
      setHealth(h);
      setStatus(s);
      setSettings(cfg);
      document.documentElement.dataset.theme = cfg.theme;
      document.documentElement.dataset.accent = cfg.accent;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha ao conectar à API do RIG.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadAll();
  }, []);

  async function updateAppearance(patch: { theme?: ThemeId; accent?: AccentId }) {
    if (!settings) return;
    if (patch.theme) document.documentElement.dataset.theme = patch.theme;
    if (patch.accent) document.documentElement.dataset.accent = patch.accent;
    try {
      const updated = await rigApi.patchSettings(patch);
      setSettings(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao salvar aparência.');
    }
  }

  return (
    <div className="min-h-screen flex flex-col">
      <header
        className="h-14 px-5 flex items-center justify-between border-b"
        style={{ backgroundColor: 'var(--rig-panel)', borderColor: 'var(--rig-border)' }}
      >
        <div className="flex items-center gap-3">
          <div
            className="w-7 h-7 rounded flex items-center justify-center font-mono font-semibold text-sm text-white"
            style={{ backgroundColor: 'var(--rig-accent)' }}
          >
            R
          </div>
          <span className="font-semibold tracking-tight text-sm">RIG</span>
          <span
            className="font-mono text-[11px] px-2 py-0.5 border rounded"
            style={{
              borderColor: 'var(--rig-border)',
              color: 'var(--rig-text-muted)',
              backgroundColor: 'var(--rig-elevated)',
            }}
          >
            FASE 1 // BASE + SQLITE + API
          </span>
        </div>

        <div className="flex items-center gap-3">
          <div className="hidden sm:flex items-center gap-1.5">
            {ACCENTS.map((accent) => {
              const active = settings?.accent === accent.id;
              return (
                <button
                  key={accent.id}
                  type="button"
                  title={accent.label}
                  aria-label={`Cor de acento ${accent.label}`}
                  onClick={() => void updateAppearance({ accent: accent.id })}
                  className="w-4 h-4 rounded-sm border transition-transform cursor-pointer"
                  style={{
                    backgroundColor: accent.hex,
                    borderColor: active ? 'var(--rig-text)' : 'transparent',
                    transform: active ? 'scale(1.15)' : 'scale(1)',
                  }}
                />
              );
            })}
          </div>

          <button
            type="button"
            onClick={() =>
              void updateAppearance({ theme: settings?.theme === 'paper' ? 'dark' : 'paper' })
            }
            className="h-8 px-2.5 rounded border flex items-center gap-1.5 text-xs font-mono cursor-pointer"
            style={{
              backgroundColor: 'var(--rig-elevated)',
              borderColor: 'var(--rig-border)',
              color: 'var(--rig-text)',
            }}
            title="Alternar tema"
          >
            {settings?.theme === 'paper' ? <Moon size={13} /> : <Sun size={13} />}
            <span>{settings?.theme === 'paper' ? 'Escuro' : 'Papel'}</span>
          </button>

          <div className="flex items-center gap-1.5 text-xs font-mono">
            <span
              className="w-2 h-2 rounded-full"
              style={{
                backgroundColor: health?.ok ? 'var(--rig-status-ok)' : 'var(--rig-status-err)',
              }}
            />
            <span style={{ color: 'var(--rig-text-muted)' }}>PC Local</span>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-5xl w-full mx-auto px-5 py-8 flex flex-col gap-5">
        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div>
            <h1 className="text-lg font-semibold tracking-tight uppercase">
              Diagnóstico da Fase 1
            </h1>
            <p className="text-sm mt-1" style={{ color: 'var(--rig-text-muted)' }}>
              Shell temporário para validar o servidor Express (<span className="font-mono">0.0.0.0</span>), SQLite persistente e rotas REST. A interface completa (Workbench, Fluxos, Automações e Agentes &amp; Motor) entra na Fase 2.
            </p>
          </div>

          <button
            type="button"
            onClick={() => void loadAll()}
            disabled={loading}
            className="h-8 px-3 rounded text-xs font-mono flex items-center gap-1.5 cursor-pointer text-white disabled:opacity-60"
            style={{ backgroundColor: 'var(--rig-accent)' }}
          >
            <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
            <span>Atualizar</span>
          </button>
        </div>

        {error && (
          <div
            role="alert"
            className="p-3 rounded text-xs font-mono border"
            style={{
              borderColor: 'var(--rig-status-err)',
              backgroundColor: 'var(--rig-panel)',
              color: 'var(--rig-status-err)',
            }}
          >
            {error}
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <section className="rig-surface rounded p-4 flex flex-col gap-2">
            <div className="flex items-center gap-2 text-xs font-mono uppercase" style={{ color: 'var(--rig-text-muted)' }}>
              <CheckCircle2 size={14} style={{ color: health?.ok ? 'var(--rig-status-ok)' : 'var(--rig-status-err)' }} />
              <span>Servidor HTTP</span>
            </div>
            <div className="font-mono text-sm">
              {status ? `${status.host}:${status.port}` : '—'}
            </div>
            <div className="font-mono text-xs" style={{ color: 'var(--rig-text-muted)' }}>
              {health ? `v${health.version} · DB ${health.db}` : 'Verificando...'}
            </div>
          </section>

          <section className="rig-surface rounded p-4 flex flex-col gap-2">
            <div className="flex items-center gap-2 text-xs font-mono uppercase" style={{ color: 'var(--rig-text-muted)' }}>
              <Database size={14} style={{ color: 'var(--rig-accent)' }} />
              <span>SQLite Persistente</span>
            </div>
            <div className="font-mono text-sm">
              {status ? `${status.counts.workflows} fluxos · ${status.counts.conversations} conversas` : '—'}
            </div>
            <div className="font-mono text-xs" style={{ color: 'var(--rig-text-muted)' }}>
              {status ? `${status.counts.library_items} itens · ${status.counts.render_queue} na fila` : '—'}
            </div>
          </section>

          <section className="rig-surface rounded p-4 flex flex-col gap-2">
            <div className="flex items-center gap-2 text-xs font-mono uppercase" style={{ color: 'var(--rig-text-muted)' }}>
              <HardDrive size={14} style={{ color: 'var(--rig-accent)' }} />
              <span>Ferramentas de Vídeo</span>
            </div>
            <div className="font-mono text-xs flex flex-col gap-1">
              <span>
                FFmpeg:{' '}
                <strong style={{ color: status?.hardware.ffmpeg.available ? 'var(--rig-status-ok)' : 'var(--rig-status-warn)' }}>
                  {status?.hardware.ffmpeg.available ? 'OK' : 'Pendente (Fase 3)'}
                </strong>
              </span>
              <span>
                Whisper:{' '}
                <strong style={{ color: status?.hardware.whisper.available ? 'var(--rig-status-ok)' : 'var(--rig-status-warn)' }}>
                  {status?.hardware.whisper.available ? status.hardware.whisper.backend : 'Pendente (Fase 3)'}
                </strong>
              </span>
            </div>
          </section>
        </div>

        <section className="rig-surface rounded p-4 flex flex-col gap-3">
          <div className="flex items-center gap-2 text-xs font-mono uppercase" style={{ color: 'var(--rig-text-muted)' }}>
            <Terminal size={14} />
            <span>Endpoints REST Ativos</span>
          </div>
          <div className="divide-y" style={{ borderColor: 'var(--rig-border)' }}>
            {API_GROUPS.map((group) => (
              <div
                key={group.route}
                className="py-2 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1 text-xs"
                style={{ borderColor: 'var(--rig-border)' }}
              >
                <span className="font-mono">{group.route}</span>
                <span style={{ color: 'var(--rig-text-muted)' }}>{group.desc}</span>
              </div>
            ))}
          </div>
        </section>

        {status && status.lanUrls.length > 0 && (
          <section className="rig-surface rounded p-4 flex flex-col gap-2">
            <div className="text-xs font-mono uppercase" style={{ color: 'var(--rig-text-muted)' }}>
              Acesso na Rede Local
            </div>
            <div className="flex flex-wrap gap-2">
              {status.lanUrls.map((url) => (
                <span
                  key={url}
                  className="font-mono text-xs px-2.5 py-1 rounded border"
                  style={{
                    borderColor: 'var(--rig-border)',
                    backgroundColor: 'var(--rig-elevated)',
                  }}
                >
                  {url}
                </span>
              ))}
            </div>
          </section>
        )}
      </main>
    </div>
  );
}
