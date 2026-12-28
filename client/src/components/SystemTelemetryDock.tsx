import { useState } from 'react';
import {
  Activity,
  Cpu,
  HardDrive,
  Maximize2,
  Minimize2,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type { QuotaLimitsSetting, SystemTelemetryResponse } from '../api/client';

interface SystemTelemetryDockProps {
  telemetry: SystemTelemetryResponse | null;
  onUpdateQuotaPreset?: (preset: QuotaLimitsSetting) => Promise<void>;
  onCleanTemp?: () => Promise<void>;
  onExpandChange?: (view: 'none' | 'quota' | 'pc') => void;
}

const QUOTA_PRESETS: Array<{ label: string; preset: QuotaLimitsSetting }> = [
  {
    label: 'Leve',
    preset: { window5hTokens: 100_000, weeklyTokens: 1_000_000, planLabel: 'Leve' },
  },
  {
    label: 'Padrão',
    preset: { window5hTokens: 250_000, weeklyTokens: 2_500_000, planLabel: 'Padrão' },
  },
  {
    label: 'Alto',
    preset: { window5hTokens: 1_000_000, weeklyTokens: 10_000_000, planLabel: 'Alto' },
  },
];

function barColor(pct: number): string {
  if (pct >= 90) return 'var(--status-err)';
  if (pct >= 70) return 'var(--comp-warm)';
  return 'var(--accent)';
}

function fmtTokens(n: number): string {
  if (n >= 1_000_000) {
    const val = n / 1_000_000;
    return `${val % 1 === 0 ? val.toFixed(0) : val.toFixed(1).replace('.', ',')}M`;
  }
  if (n >= 1_000) {
    const val = n / 1_000;
    return `${val >= 100 ? val.toFixed(0) : val.toFixed(1).replace('.', ',')}k`;
  }
  return String(Math.round(n));
}

function fmtBytes(bytes: number | null): string {
  if (bytes === null || !Number.isFinite(bytes)) return '—';
  if (bytes >= 1_073_741_824) {
    return `${(bytes / 1_073_741_824).toFixed(1).replace('.', ',')} GB`;
  }
  if (bytes >= 1_048_576) {
    return `${(bytes / 1_048_576).toFixed(0)} MB`;
  }
  if (bytes >= 1024) {
    return `${(bytes / 1024).toFixed(0)} KB`;
  }
  return `${bytes} B`;
}

function fmtReset(minutes: number | null): string {
  if (minutes === null) return 'Janela limpa';
  if (minutes < 60) return `Renova em ${minutes}m`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h >= 24) {
    const d = Math.floor(h / 24);
    const remH = h % 24;
    return `Renova em ${d}d ${remH}h`;
  }
  return m > 0 ? `Renova em ${h}h ${m}m` : `Renova em ${h}h`;
}

const CPU_BADGE_MAP: Record<
  'folgado' | 'moderado' | 'alto',
  { label: string; color: string }
> = {
  folgado: { label: 'Folgado', color: 'var(--status-ok)' },
  moderado: { label: 'Moderado', color: 'var(--comp-warm)' },
  alto: { label: 'Alto', color: 'var(--status-err)' },
};

export function SystemTelemetryDock({
  telemetry,
  onUpdateQuotaPreset,
  onCleanTemp,
  onExpandChange,
}: SystemTelemetryDockProps) {
  const [expanded, setExpanded] = useState<'none' | 'quota' | 'pc'>('none');
  const [cleaning, setCleaning] = useState(false);
  const [savingPreset, setSavingPreset] = useState(false);

  function toggleView(target: 'quota' | 'pc') {
    const next = expanded === target ? 'none' : target;
    setExpanded(next);
    onExpandChange?.(next);
  }

  async function handleClean() {
    if (!onCleanTemp || cleaning) return;
    setCleaning(true);
    try {
      await onCleanTemp();
    } finally {
      setCleaning(false);
    }
  }

  async function handlePreset(preset: QuotaLimitsSetting) {
    if (!onUpdateQuotaPreset || savingPreset) return;
    setSavingPreset(true);
    try {
      await onUpdateQuotaPreset(preset);
    } finally {
      setSavingPreset(false);
    }
  }

  const q5Pct = telemetry ? telemetry.quota.window5h.percentUsed : 0;
  const qWeekPct = telemetry ? telemetry.quota.weekly.percentUsed : 0;
  const ramPct = telemetry ? telemetry.pc.ram.usedPct : 0;
  const diskPct = telemetry?.pc.storage.diskUsedPct ?? 0;

  return (
    <div className="space-y-1.5" aria-label="Uso de IA e saúde do PC">
      {/* Expanded Card View */}
      {expanded === 'quota' && telemetry && (
        <div
          className="rounded-xl border border-subtle bg-panel p-3 space-y-2.5 studio-card"
          role="region"
          aria-label="Limites de IA 5 horas e semanal"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 min-w-0">
              <Sparkles size={13} className="text-accent shrink-0" />
              <span className="text-xs font-semibold text-main truncate">
                Limites de IA
              </span>
              <span className="font-mono-tech text-[9px] px-1.5 py-0.5 rounded-full bg-elevated border border-subtle text-sec">
                {telemetry.quota.planLabel}
              </span>
            </div>
            <button
              type="button"
              onClick={() => toggleView('quota')}
              className="p-1 rounded-md text-mut hover:text-main hover-elevated cursor-pointer bg-transparent border-0"
              title="Recolher"
              aria-label="Recolher limites de IA"
            >
              <Minimize2 size={12} />
            </button>
          </div>

          {/* 5h Window */}
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-medium text-main">Janela de 5h</span>
              <span className="font-mono-tech text-[10px] text-sec tabular-nums">
                {q5Pct.toFixed(0)}% • {fmtTokens(telemetry.quota.window5h.usedTokens)} /{' '}
                {fmtTokens(telemetry.quota.window5h.limitTokens)}
              </span>
            </div>
            <div className="w-full h-1.5 rounded-full bg-elevated overflow-hidden">
              <div
                className="h-full rounded-full transition-all duration-300"
                style={{
                  width: `${Math.max(q5Pct > 0 ? 3 : 0, Math.min(100, q5Pct))}%`,
                  backgroundColor: barColor(q5Pct),
                }}
              />
            </div>
            <div className="flex items-center justify-between text-[10px] text-mut font-mono-tech">
              <span>{telemetry.quota.window5h.llmCalls} chamadas</span>
              <span>{fmtReset(telemetry.quota.window5h.resetsInMinutes)}</span>
            </div>
          </div>

          {/* Weekly Window */}
          <div className="space-y-1 pt-1.5 border-t border-subtle/80">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-medium text-main">Semanal (7d)</span>
              <span className="font-mono-tech text-[10px] text-sec tabular-nums">
                {qWeekPct.toFixed(0)}% • {fmtTokens(telemetry.quota.weekly.usedTokens)} /{' '}
                {fmtTokens(telemetry.quota.weekly.limitTokens)}
              </span>
            </div>
            <div className="w-full h-1.5 rounded-full bg-elevated overflow-hidden">
              <div
                className="h-full rounded-full transition-all duration-300"
                style={{
                  width: `${Math.max(qWeekPct > 0 ? 3 : 0, Math.min(100, qWeekPct))}%`,
                  backgroundColor: barColor(qWeekPct),
                }}
              />
            </div>
            <div className="flex items-center justify-between text-[10px] text-mut font-mono-tech">
              <span>{telemetry.quota.weekly.cacheHitPct}% cache</span>
              <span>{telemetry.quota.weekly.zeroTokenTurns}x 0-tok local</span>
            </div>
          </div>

          {/* Plan Limit Presets */}
          {onUpdateQuotaPreset && (
            <div className="grid grid-cols-3 gap-1 pt-1">
              {QUOTA_PRESETS.map(({ label, preset }) => {
                const active = telemetry.quota.planLabel === preset.planLabel;
                return (
                  <button
                    key={label}
                    type="button"
                    disabled={savingPreset}
                    onClick={() => void handlePreset(preset)}
                    className={`py-1 px-1 rounded-lg text-[10px] font-medium cursor-pointer border transition-colors ${
                      active
                        ? 'border-accent bg-accent-soft text-accent'
                        : 'border-subtle bg-elevated text-sec hover:text-main'
                    }`}
                    title={`${fmtTokens(preset.window5hTokens)} / 5h • ${fmtTokens(preset.weeklyTokens)} / semana`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          )}

          <p className="text-[10px] text-mut m-0 leading-tight">
            Rastreado localmente no RIG
          </p>
        </div>
      )}

      {expanded === 'pc' && telemetry && (
        <div
          className="rounded-xl border border-subtle bg-panel p-3 space-y-2.5 studio-card"
          role="region"
          aria-label="RAM e armazenamento do PC"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 min-w-0">
              <Cpu size={13} className="text-accent shrink-0" />
              <span className="text-xs font-semibold text-main truncate">
                Saúde do PC
              </span>
              <span
                className="font-mono-tech text-[9px] px-1.5 py-0.5 rounded-full bg-elevated border border-subtle"
                style={{ color: CPU_BADGE_MAP[telemetry.pc.cpu.status].color }}
              >
                {CPU_BADGE_MAP[telemetry.pc.cpu.status].label} · {telemetry.pc.cpu.cores}c
              </span>
            </div>
            <button
              type="button"
              onClick={() => toggleView('pc')}
              className="p-1 rounded-md text-mut hover:text-main hover-elevated cursor-pointer bg-transparent border-0"
              title="Recolher"
              aria-label="Recolher saúde do PC"
            >
              <Minimize2 size={12} />
            </button>
          </div>

          {/* RAM */}
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-medium text-main">Memória RAM</span>
              <span className="font-mono-tech text-[10px] text-sec tabular-nums">
                {fmtBytes(telemetry.pc.ram.usedBytes)} / {fmtBytes(telemetry.pc.ram.totalBytes)} ({ramPct.toFixed(0)}%)
              </span>
            </div>
            <div className="w-full h-1.5 rounded-full bg-elevated overflow-hidden">
              <div
                className="h-full rounded-full transition-all duration-300"
                style={{
                  width: `${Math.max(3, Math.min(100, ramPct))}%`,
                  backgroundColor: barColor(ramPct),
                }}
              />
            </div>
            <div className="flex items-center justify-between text-[10px] text-mut font-mono-tech">
              <span>Livre: {fmtBytes(telemetry.pc.ram.freeBytes)}</span>
              <span>RIG: {fmtBytes(telemetry.pc.ram.rigProcessRssBytes)}</span>
            </div>
          </div>

          {/* Storage */}
          <div className="space-y-1 pt-1.5 border-t border-subtle/80">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-medium text-main flex items-center gap-1">
                <HardDrive size={11} className="text-sec" />
                <span>Disco</span>
              </span>
              <span className="font-mono-tech text-[10px] text-sec tabular-nums">
                {telemetry.pc.storage.diskFreeBytes !== null
                  ? `${fmtBytes(telemetry.pc.storage.diskFreeBytes)} livres`
                  : 'Indisponível'}
              </span>
            </div>
            {telemetry.pc.storage.diskTotalBytes !== null && (
              <div className="w-full h-1.5 rounded-full bg-elevated overflow-hidden">
                <div
                  className="h-full rounded-full transition-all duration-300"
                  style={{
                    width: `${Math.max(3, Math.min(100, diskPct))}%`,
                    backgroundColor: barColor(diskPct),
                  }}
                />
              </div>
            )}
            <div className="text-[10px] text-mut font-mono-tech leading-snug">
              RIG: {fmtBytes(telemetry.pc.storage.rigBytes)} (brutos{' '}
              {fmtBytes(telemetry.pc.storage.uploadsBytes)} • exports{' '}
              {fmtBytes(telemetry.pc.storage.exportsBytes)})
            </div>
          </div>

          {telemetry.pc.storage.tempBytes > 0 && onCleanTemp && (
            <button
              type="button"
              disabled={cleaning}
              onClick={() => void handleClean()}
              className="btn-tactile w-full !py-1 text-[11px] !rounded-lg"
            >
              <Trash2 size={11} className="text-comp" />
              <span>
                {cleaning
                  ? 'Limpando...'
                  : `Limpar temp (${fmtBytes(telemetry.pc.storage.tempBytes)})`}
              </span>
            </button>
          )}
        </div>
      )}

      {/* Compact Side-by-Side Tiles */}
      <div className="grid grid-cols-2 gap-1.5">
        <button
          type="button"
          onClick={() => toggleView('quota')}
          aria-expanded={expanded === 'quota'}
          className={`rounded-xl border px-2.5 py-2 text-left transition-colors cursor-pointer space-y-1.5 ${
            expanded === 'quota'
              ? 'border-accent bg-accent-soft'
              : 'border-subtle bg-panel hover:border-strong studio-card'
          }`}
          title="Ver limite de IA (5h e semanal)"
        >
          <div className="flex items-center justify-between gap-1">
            <span className="text-[10px] font-semibold text-sec truncate">IA · 5h</span>
            {expanded === 'quota' ? (
              <Minimize2 size={10} className="text-accent shrink-0" />
            ) : (
              <Maximize2 size={10} className="text-mut shrink-0" />
            )}
          </div>
          <div className="flex items-baseline justify-between gap-1 font-mono-tech">
            <span className="text-[11px] font-semibold text-main tabular-nums">
              {telemetry ? `${q5Pct.toFixed(0)}%` : '—'}
            </span>
            <span className="text-[9px] text-mut tabular-nums">
              7d {telemetry ? `${qWeekPct.toFixed(0)}%` : '—'}
            </span>
          </div>
          <div className="w-full h-1 rounded-full bg-elevated overflow-hidden">
            <div
              className="h-full rounded-full transition-all duration-300"
              style={{
                width: `${Math.max(q5Pct > 0 ? 4 : 0, Math.min(100, q5Pct))}%`,
                backgroundColor: barColor(q5Pct),
              }}
            />
          </div>
        </button>

        <button
          type="button"
          onClick={() => toggleView('pc')}
          aria-expanded={expanded === 'pc'}
          className={`rounded-xl border px-2.5 py-2 text-left transition-colors cursor-pointer space-y-1.5 ${
            expanded === 'pc'
              ? 'border-accent bg-accent-soft'
              : 'border-subtle bg-panel hover:border-strong studio-card'
          }`}
          title="Ver RAM e armazenamento do PC"
        >
          <div className="flex items-center justify-between gap-1">
            <span className="text-[10px] font-semibold text-sec truncate">PC · RAM</span>
            {expanded === 'pc' ? (
              <Minimize2 size={10} className="text-accent shrink-0" />
            ) : (
              <Maximize2 size={10} className="text-mut shrink-0" />
            )}
          </div>
          <div className="flex items-baseline justify-between gap-1 font-mono-tech">
            <span className="text-[11px] font-semibold text-main tabular-nums">
              {telemetry ? `${ramPct.toFixed(0)}%` : '—'}
            </span>
            <span className="text-[9px] text-mut tabular-nums truncate">
              {telemetry?.pc.storage.diskFreeBytes !== null && telemetry
                ? fmtBytes(telemetry.pc.storage.diskFreeBytes)
                : '—'}
            </span>
          </div>
          <div className="w-full h-1 rounded-full bg-elevated overflow-hidden">
            <div
              className="h-full rounded-full transition-all duration-300"
              style={{
                width: `${Math.max(ramPct > 0 ? 4 : 0, Math.min(100, ramPct))}%`,
                backgroundColor: barColor(ramPct),
              }}
            />
          </div>
        </button>
      </div>
    </div>
  );
}

/**
 * Compact header button shown only when left sidebar is collapsed on xl+ screens
 * so users always have 1-click access to AI quota & PC health without crowding the bar.
 */
export function TopBarTelemetryButton({
  telemetry,
  onClick,
}: {
  telemetry: SystemTelemetryResponse | null;
  onClick: () => void;
}) {
  const q5 = telemetry ? Math.round(telemetry.quota.window5h.percentUsed) : 0;
  const ram = telemetry ? Math.round(telemetry.pc.ram.usedPct) : 0;
  return (
    <button
      type="button"
      onClick={onClick}
      className="hidden xl:inline-flex items-center gap-2 px-2.5 py-1.5 rounded-xl border border-subtle bg-panel hover:border-strong text-[11px] font-mono-tech text-sec hover:text-main cursor-pointer studio-card transition-colors"
      title="Abrir barra lateral para ver limites de IA (5h/7d), RAM e armazenamento"
    >
      <Activity size={13} className="text-accent shrink-0" />
      <span className="tabular-nums">5h {q5}%</span>
      <span className="text-mut">•</span>
      <span className="tabular-nums">RAM {ram}%</span>
    </button>
  );
}
