import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Download,
  RefreshCw,
  Scissors,
  Sparkles,
  X,
} from 'lucide-react';
import {
  rigApi,
  type EngineId,
  type LibraryItem,
  type TranscriptResponse,
} from '../api/client';

interface TranscriptCutModalProps {
  open: boolean;
  activeEngine: EngineId;
  videoItem: LibraryItem | null;
  onClose: () => void;
  onRenderedJob: (message: string) => Promise<void>;
  onToast: (message: string, kind?: 'info' | 'success' | 'error') => void;
}

function fmtSec(sec: number): string {
  const safe = Math.max(0, sec);
  const mins = Math.floor(safe / 60);
  const rem = safe - mins * 60;
  return `${String(mins).padStart(2, '0')}:${rem < 10 ? '0' : ''}${rem.toFixed(1)}`;
}

export function TranscriptCutModal({
  open,
  activeEngine,
  videoItem,
  onClose,
  onRenderedJob,
  onToast,
}: TranscriptCutModalProps) {
  const [transcript, setTranscript] = useState<TranscriptResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [usedFallback, setUsedFallback] = useState(false);
  const [cutIds, setCutIds] = useState<Set<string>>(new Set());
  const [voiceEnhance, setVoiceEnhance] = useState(true);
  const [autoReframe, setAutoReframe] = useState(true);
  const [format, setFormat] = useState<'9:16' | '16:9' | '1:1'>('9:16');

  async function loadOrGenerate(force = false) {
    if (!videoItem) return;
    setLoading(true);
    try {
      const res = await rigApi.generateTranscript({
        libraryItemId: videoItem.id,
        force,
        allowFallback: true,
      });
      setTranscript(res.transcript);
      setUsedFallback(Boolean(res.usedFallback || res.transcript.backend === 'vad-fallback'));
      setCutIds(new Set());
    } catch (err) {
      onToast(
        err instanceof Error ? err.message : 'Não foi possível ler a transcrição do vídeo.',
        'error'
      );
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (!open || !videoItem) return;
    void loadOrGenerate(false);
  }, [open, videoItem?.id]);

  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const stats = useMemo(() => {
    if (!transcript) {
      return { totalSec: 0, keptSec: 0, suggestedCount: 0, cutCount: 0 };
    }
    const totalSec =
      transcript.summary.totalDurationSec ||
      Math.max(...transcript.segments.map((s) => s.endSec), 0);
    const keptSec = transcript.segments
      .filter((s) => !cutIds.has(s.id))
      .reduce((acc, s) => acc + Math.max(0.1, s.endSec - s.startSec), 0);
    return {
      totalSec,
      keptSec: Math.min(totalSec || keptSec, keptSec),
      suggestedCount: transcript.summary.suggestedCutCount,
      cutCount: cutIds.size,
    };
  }, [transcript, cutIds]);

  if (!open) return null;

  function toggleSegment(id: string) {
    setCutIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function markSuggestedCuts() {
    if (!transcript) return;
    const next = new Set<string>();
    for (const seg of transcript.segments) {
      if (seg.suggestedCut) next.add(seg.id);
    }
    setCutIds(next);
    onToast(`${next.size} trecho(s) de erro/muleta marcados para corte.`, 'info');
  }

  async function handleRenderCuts() {
    if (!transcript) return;
    setSubmitting(true);
    try {
      const res = await rigApi.applyTranscriptCuts(transcript.id, {
        cutSegmentIds: Array.from(cutIds),
        engine: activeEngine,
        format,
        voiceEnhance,
        autoReframe,
        normalizeAudio: true,
      });
      await onRenderedJob(
        `Corte enviado para fila (${res.keptCount} trechos mantidos, ${res.cutCount} removidos).`
      );
      onClose();
    } catch (err) {
      onToast(
        err instanceof Error ? err.message : 'Erro ao aplicar cortes do texto.',
        'error'
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function handleExportTimeline(exportFormat: 'fcpxml' | 'otio') {
    if (!transcript) return;
    setSubmitting(true);
    try {
      const res = await fetch(`/api/transcripts/${encodeURIComponent(transcript.id)}/apply-cuts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          cutSegmentIds: Array.from(cutIds),
          engine: activeEngine,
          format,
          exportFormat,
        }),
      });
      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        throw new Error(errText || `Falha HTTP ${res.status}`);
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${videoItem?.handle || 'rig_timeline'}.${exportFormat}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      onToast(
        exportFormat === 'fcpxml'
          ? 'Timeline FCPXML baixada (abra no DaVinci Resolve / Premiere / Final Cut).'
          : 'Timeline OpenTimelineIO (.otio) baixada.',
        'success'
      );
    } catch (err) {
      onToast(
        err instanceof Error ? err.message : 'Erro ao exportar timeline.',
        'error'
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-3 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label="Cortar vídeo pelo texto"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="w-full max-w-3xl max-h-[88vh] flex flex-col rounded-2xl border border-subtle bg-panel overflow-hidden"
        style={{ boxShadow: 'var(--shadow-popover)' }}
      >
        {/* Header */}
        <div className="px-4 py-3 border-b border-subtle flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <Scissors size={15} className="text-accent shrink-0" />
            <div className="min-w-0">
              <div className="text-sm font-semibold text-main truncate">
                Cortar pelo Texto {videoItem ? `— ${videoItem.name}` : ''}
              </div>
              <div className="text-[11px] text-sec">
                Clique em qualquer frase para riscar e remover do vídeo antes de renderizar ou exportar.
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="btn-tactile !p-1.5 shrink-0"
            aria-label="Fechar"
          >
            <X size={14} />
          </button>
        </div>

        {/* Simple Toolbar */}
        <div className="px-4 py-2.5 border-b border-subtle bg-elevated/50 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex flex-wrap items-center gap-1.5">
            {stats.suggestedCount > 0 && (
              <button
                type="button"
                onClick={markSuggestedCuts}
                className="btn-tactile !py-1 !px-2.5 text-[11px]"
              >
                <Sparkles size={12} className="text-accent" />
                <span>Marcar Erros e Repetições ({stats.suggestedCount})</span>
              </button>
            )}
            {stats.cutCount > 0 && (
              <button
                type="button"
                onClick={() => setCutIds(new Set())}
                className="btn-tactile !py-1 !px-2.5 text-[11px]"
              >
                Restaurar tudo
              </button>
            )}
            <button
              type="button"
              disabled={loading || !videoItem}
              onClick={() => void loadOrGenerate(true)}
              className="btn-tactile !py-1 !px-2 text-[11px]"
              title="Reanalisar áudio do vídeo"
            >
              <RefreshCw size={11} className={loading ? 'animate-spin' : ''} />
              <span>Reanalisar</span>
            </button>
          </div>

          <div className="font-mono-tech text-[11px] text-sec">
            {fmtSec(stats.totalSec)} →{' '}
            <span className="text-accent font-semibold">{fmtSec(stats.keptSec)}</span>
            {stats.cutCount > 0 && (
              <span className="text-mut"> ({stats.cutCount} cortado(s))</span>
            )}
          </div>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
          {!videoItem ? (
            <div className="py-12 text-center text-sm text-sec">
              Selecione um vídeo na biblioteca primeiro para cortar pelo texto.
            </div>
          ) : loading ? (
            <div className="py-12 text-center font-mono-tech text-xs text-sec flex items-center justify-center gap-2">
              <span className="w-2 h-2 rounded-full bg-accent pulse-dot" />
              <span>Lendo falas e identificando repetições...</span>
            </div>
          ) : !transcript || transcript.segments.length === 0 ? (
            <div className="py-12 text-center text-sm text-sec">
              Nenhum trecho de fala detectado neste arquivo.
            </div>
          ) : (
            <>
              {usedFallback && (
                <div className="rounded-[5px] border border-subtle bg-base px-3 py-2 text-[11px] text-sec">
                  Modo offline rápido: Whisper não configurado, então agrupamos os{' '}
                  <strong className="text-main">trechos de fala reais por áudio</strong> (0 tokens).
                  Configure Whisper ou OpenAI em <strong className="text-main">Agentes &amp; Motor</strong> para exibir as palavras transcritas.
                </div>
              )}

              <div className="space-y-1.5">
                {transcript.segments.map((seg) => {
                  const isCut = cutIds.has(seg.id);
                  return (
                    <button
                      key={seg.id}
                      type="button"
                      onClick={() => toggleSegment(seg.id)}
                      className={`w-full text-left px-3 py-2 rounded-[5px] border flex items-start justify-between gap-3 cursor-pointer transition-colors ${
                        isCut
                          ? 'border-[var(--status-err)]/50 bg-[var(--status-err)]/10 text-mut line-through'
                          : 'border-subtle bg-base hover:border-strong text-main'
                      }`}
                    >
                      <div className="flex items-start gap-2.5 min-w-0">
                        <span className="font-mono-tech text-[10px] text-sec shrink-0 pt-0.5">
                          {fmtSec(seg.startSec)}
                        </span>
                        <span className="text-xs leading-relaxed break-words">{seg.text}</span>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {seg.isBadTake && (
                          <span className="px-1.5 py-0.5 rounded font-mono-tech text-[9px] border border-accent/50 bg-accent-soft text-accent no-underline">
                            RETAKE
                          </span>
                        )}
                        {!seg.isBadTake && seg.isFiller && (
                          <span className="px-1.5 py-0.5 rounded font-mono-tech text-[9px] border border-[var(--status-warn)]/50 text-[var(--status-warn)] no-underline">
                            MULETA
                          </span>
                        )}
                        <span className="font-mono-tech text-[10px] text-mut">
                          {isCut ? 'CORTAR' : 'MANTER'}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </>
          )}
        </div>

        {/* Footer — Simple plain-language switches + Export/Render */}
        <div className="px-4 py-3 border-t border-subtle bg-elevated/40 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <select
              value={format}
              onChange={(e) => setFormat(e.target.value as '9:16' | '16:9' | '1:1')}
              className="btn-tactile !py-1 !px-2 font-mono-tech text-[11px]"
              aria-label="Formato de saída"
            >
              <option value="9:16">Vertical 9:16</option>
              <option value="16:9">Horizontal 16:9</option>
              <option value="1:1">Quadrado 1:1</option>
            </select>
            <button
              type="button"
              onClick={() => setVoiceEnhance((v) => !v)}
              className={`px-2 py-1 rounded-[4px] border text-[11px] font-medium cursor-pointer ${
                voiceEnhance
                  ? 'border-accent bg-accent-soft text-accent'
                  : 'border-subtle bg-panel text-sec'
              }`}
            >
              {voiceEnhance ? '✓ ' : ''}Voz de Estúdio
            </button>
            <button
              type="button"
              onClick={() => setAutoReframe((v) => !v)}
              className={`px-2 py-1 rounded-[4px] border text-[11px] font-medium cursor-pointer ${
                autoReframe
                  ? 'border-accent bg-accent-soft text-accent'
                  : 'border-subtle bg-panel text-sec'
              }`}
            >
              {autoReframe ? '✓ ' : ''}Auto-Enquadrar
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 ml-auto">
            <button
              type="button"
              disabled={submitting || !transcript}
              onClick={() => void handleExportTimeline('otio')}
              className="btn-tactile !py-1.5 !px-2.5 text-[11px] font-mono-tech"
              title="Exportar OpenTimelineIO (.otio)"
            >
              .otio
            </button>
            <button
              type="button"
              disabled={submitting || !transcript}
              onClick={() => void handleExportTimeline('fcpxml')}
              className="btn-tactile !py-1.5 !px-2.5 text-[11px]"
              title="Baixar projeto editável para DaVinci Resolve, Premiere ou Final Cut"
            >
              <Download size={12} />
              <span>Baixar FCPXML</span>
            </button>
            <button
              type="button"
              disabled={submitting || !transcript}
              onClick={() => void handleRenderCuts()}
              className="btn-accent !py-1.5 !px-3 text-[11px]"
            >
              <Check size={13} />
              <span>{submitting ? 'Enviando...' : 'Renderizar Cortes'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
