import { useEffect, useRef, useState } from 'react';
import {
  Camera,
  Check,
  Copy,
  Download,
  FolderOpen,
  Pause,
  Play,
  Scissors,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { RigStudioLogo } from './RigStudioLogo';
import type {
  LiveRenderPayload,
  LiveRenderStage,
  MessageTask,
  PreviewMedia,
  UiMode,
} from '../api/client';

interface LiveEditMonitorProps {
  uiMode?: UiMode;
  liveRender: LiveRenderPayload | null;
  streamingTasks: MessageTask[] | null;
  previewMedia: PreviewMedia | null;
  originalUrl?: string | null;
  activeJobId?: string | null;
  exportFcpxmlUrl?: string | null;
  capturingFrame?: boolean;
  onCaptureLastFrame?: (jobId: string) => Promise<void>;
  onOpenTranscriptCutter?: () => void;
  onOpenLibraryModal: () => void;
  onToast: (message: string, kind?: 'info' | 'success' | 'error') => void;
}

const PIPELINE_STEPS: Array<{ key: string; label: string; stages: LiveRenderStage[] }> = [
  { key: 'prep', label: 'Prep', stages: ['preparando'] },
  { key: 'cut', label: 'Cortes', stages: ['cortando_silencios'] },
  { key: 'cam', label: 'Câmera', stages: ['aplicando_camera_cor'] },
  { key: 'fx', label: 'Motion', stages: ['queimando_motion'] },
  { key: 'enc', label: 'Encode', stages: ['codificando', 'finalizando', 'concluido'] },
];

function stageIndex(stage: LiveRenderStage): number {
  switch (stage) {
    case 'preparando':
      return 0;
    case 'cortando_silencios':
      return 1;
    case 'aplicando_camera_cor':
      return 2;
    case 'queimando_motion':
      return 3;
    case 'codificando':
    case 'finalizando':
    case 'concluido':
      return 4;
    default:
      return 0;
  }
}

function fmtSec(sec: number): string {
  const safe = Math.max(0, sec);
  const mins = Math.floor(safe / 60);
  const rem = safe - mins * 60;
  return `${String(mins).padStart(2, '0')}:${rem < 10 ? '0' : ''}${rem.toFixed(1)}`;
}

function cssGradeFilter(grade?: string): string | undefined {
  switch (grade) {
    case 'clean_punch':
      return 'contrast(1.07) saturate(1.1) brightness(1.02)';
    case 'film_warm':
      return 'contrast(1.04) saturate(0.95) sepia(0.14)';
    case 'moody_cinema':
      return 'contrast(1.12) saturate(0.84) brightness(0.93)';
    default:
      return undefined;
  }
}

function buildFlowPrompt(title: string, format: string, move?: string, grade?: string): string {
  const parts = [
    `Cena "${title}"`,
    `formato ${format}`,
    move && move !== 'static' ? `movimento de câmera ${move.replace('_', ' ')}` : 'câmera estável',
    grade && grade !== 'natural' ? `paleta ${grade.replace('_', ' ')}` : 'cor natural cinematográfica',
    'estética editorial industrial limpa, sem clichês visuais nem neon excessivo',
  ];
  return parts.join(', ') + '.';
}

export function LiveEditMonitor({
  uiMode = 'simple',
  liveRender,
  streamingTasks,
  previewMedia,
  originalUrl,
  activeJobId,
  exportFcpxmlUrl,
  capturingFrame = false,
  onCaptureLastFrame,
  onOpenTranscriptCutter,
  onOpenLibraryModal,
  onToast,
}: LiveEditMonitorProps) {
  const [manualFrameIdx, setManualFrameIdx] = useState<number | null>(null);
  const [compareOriginal, setCompareOriginal] = useState(false);
  const [copiedFlow, setCopiedFlow] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [videoRatio, setVideoRatio] = useState<'portrait' | 'landscape' | 'square'>('landscape');

  const isRenderingLive =
    Boolean(liveRender) &&
    liveRender?.status !== 'completed' &&
    liveRender?.status !== 'failed' &&
    liveRender?.stage !== 'concluido' &&
    liveRender?.stage !== 'erro';

  const isAgentWorking = Boolean(streamingTasks && streamingTasks.length > 0 && !isRenderingLive);

  useEffect(() => {
    setManualFrameIdx(null);
  }, [liveRender?.jobId, liveRender?.activeFrameIndex]);

  useEffect(() => {
    setCompareOriginal(false);
    setIsPlaying(false);
    setCurrentTime(0);
    setDuration(0);
  }, [previewMedia?.url]);

  const activeMediaSrc =
    compareOriginal && originalUrl ? originalUrl : previewMedia?.url ?? null;

  const isImagePreview = Boolean(
    activeMediaSrc && /\.(svg|png|jpe?g|webp|gif)(\?|$)/i.test(activeMediaSrc)
  );

  async function handleCopyFlowPrompt() {
    const prompt = buildFlowPrompt(
      liveRender?.title || previewMedia?.title || 'Cena RIG',
      liveRender?.format || '9:16',
      liveRender?.cameraMove,
      liveRender?.colorGrade
    );
    try {
      await navigator.clipboard.writeText(prompt);
      setCopiedFlow(true);
      onToast('Prompt Flow copiado para a área de transferência.', 'success');
      setTimeout(() => setCopiedFlow(false), 1600);
    } catch {
      onToast('Não foi possível copiar o prompt.', 'error');
    }
  }

  // 1. LIVE AI RENDERING MONITOR
  if (isRenderingLive && liveRender) {
    const frames = liveRender.previewFrames;
    const frameIdx =
      manualFrameIdx !== null && frames[manualFrameIdx]
        ? manualFrameIdx
        : liveRender.activeFrameIndex;
    const currentFrame = frames[frameIdx] ?? null;
    const curStep = stageIndex(liveRender.stage);
    const gradeCss = cssGradeFilter(liveRender.colorGrade);

    const aspectClass =
      liveRender.format === '16:9'
        ? 'aspect-video'
        : liveRender.format === '1:1'
          ? 'aspect-square max-h-56 mx-auto'
          : 'aspect-[9/16] max-h-64 mx-auto';

    const isSimple = uiMode === 'simple';

    return (
      <div className="space-y-3">
        <div
          className={`relative w-full ${aspectClass} rounded-2xl border border-strong/60 bg-[#0B0F17] overflow-hidden studio-card`}
        >
          {currentFrame ? (
            <img
              src={currentFrame}
              alt={liveRender.title}
              className="w-full h-full object-cover transition-all duration-300"
              style={{
                filter: gradeCss,
                transform:
                  liveRender.cameraMove === 'dolly_in'
                    ? `scale(${(1 + liveRender.progress * 0.0012).toFixed(3)})`
                    : undefined,
              }}
            />
          ) : (
            <div className="w-full h-full flex flex-col items-center justify-center gap-2.5 bg-gradient-to-b from-[#162033] via-[#101726] to-[#0B0F17] text-white/70 px-3 text-center">
              <RigStudioLogo size={32} />
              <span className="font-mono-tech text-[10px]">{liveRender.stageLabel}</span>
            </div>
          )}

          {/* Viewfinder corner crop guides */}
          <div className="pointer-events-none absolute inset-2.5">
            <span className="absolute top-0 left-0 w-3 h-3 border-t-2 border-l-2 border-accent rounded-tl-[3px]" />
            <span className="absolute top-0 right-0 w-3 h-3 border-t-2 border-r-2 border-accent rounded-tr-[3px]" />
            <span className="absolute bottom-0 left-0 w-3 h-3 border-b-2 border-l-2 border-accent rounded-bl-[3px]" />
            <span className="absolute bottom-0 right-0 w-3 h-3 border-b-2 border-r-2 border-accent rounded-br-[3px]" />
          </div>

          {/* Live HUD Top Strip */}
          <div className="absolute top-2.5 left-2.5 right-2.5 flex items-center justify-between gap-1.5 pointer-events-none">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-black/75 border border-[var(--comp)]/40 font-mono-tech text-[9px] text-[var(--comp)]">
              <span className="w-1.5 h-1.5 rounded-full bg-comp pulse-dot" />
              <span>AO VIVO</span>
            </span>
            <span className="px-2 py-0.5 rounded-full bg-black/75 border border-white/15 font-mono-tech text-[9px] text-white/90 tabular-nums">
              {liveRender.progress}%
            </span>
          </div>

          {/* Subtle Live Motion Theme Preview HUD */}
          {liveRender.motionTheme && liveRender.motionTheme !== 'none' && (
            <div className="pointer-events-none absolute inset-x-3 bottom-9 flex items-end justify-start">
              {liveRender.motionTheme === 'highlight_slash' ? (
                <div
                  className="px-2.5 py-1 bg-black/75 border-l-4 border-comp text-white font-mono-tech text-[10px] font-semibold uppercase tracking-wide"
                  style={{ transform: 'skewX(-12deg)' }}
                >
                  <span style={{ display: 'inline-block', transform: 'skewX(12deg)' }}>
                    {liveRender.title.slice(0, 22)}
                  </span>
                </div>
              ) : liveRender.motionTheme === 'cinema_hairline' ? (
                <div className="w-full text-center space-y-1">
                  <div className="font-serif text-[12px] text-[#F1F5F9] drop-shadow">
                    {liveRender.title.slice(0, 24)}
                  </div>
                  <div className="h-[1px] w-1/2 mx-auto bg-accent" />
                </div>
              ) : (
                <div className="space-y-0.5">
                  <div className="text-[11px] font-semibold text-white drop-shadow">
                    {liveRender.title.slice(0, 24)}
                  </div>
                  <div className="h-[2px] w-14 bg-accent" />
                </div>
              )}
            </div>
          )}

          {/* Live HUD Bottom Telemetry (fps/speed only in Pro) */}
          {!isSimple && (
            <div className="absolute bottom-2 left-2 right-2 flex items-center justify-between gap-2 font-mono-tech text-[9px] text-white/90 bg-black/70 px-2 py-0.5 rounded-full pointer-events-none">
              <span>
                {fmtSec(liveRender.currentTimeSec)} / {fmtSec(liveRender.totalDurationSec)}
              </span>
              <span>
                {liveRender.fps !== null ? `${liveRender.fps} fps` : 'proc'}
                {liveRender.speed ? ` • ${liveRender.speed}` : ''}
              </span>
            </div>
          )}
        </div>

        {/* Stage Pipeline Ticker (Pro only) */}
        {!isSimple && (
          <div className="grid grid-cols-5 gap-1">
            {PIPELINE_STEPS.map((step, idx) => {
              const done = idx < curStep || liveRender.stage === 'concluido';
              const active = idx === curStep;
              return (
                <div
                  key={step.key}
                  className={`py-0.5 px-1 rounded-md border text-center font-mono-tech text-[8px] truncate ${
                    active
                      ? 'border-accent bg-accent-soft text-accent font-semibold'
                      : done
                        ? 'border-[var(--status-ok)]/50 bg-panel text-[var(--status-ok)]'
                        : 'border-subtle bg-elevated text-mut'
                  }`}
                >
                  {step.label}
                </div>
              );
            })}
          </div>
        )}

        {/* Smooth Studio Progress Bar (Azul -> Âmbar) */}
        <div className="space-y-1.5">
          <div className="w-full h-1.5 rounded-full bg-elevated border border-subtle overflow-hidden">
            <div
              className="h-full rounded-full transition-all duration-200 bg-gradient-to-r from-[var(--accent)] to-[var(--comp)]"
              style={{ width: `${Math.max(4, liveRender.progress)}%` }}
            />
          </div>
          <div className="flex items-center justify-between gap-2 text-[11px] text-sec">
            <span className="truncate">{liveRender.stageLabel}</span>
            <span className="shrink-0 font-mono-tech text-[10px] text-mut">
              {liveRender.format}
            </span>
          </div>
        </div>

        {/* Clickable Live Filmstrip (Pro only) */}
        {!isSimple && frames.length > 0 && (
          <div className="grid grid-cols-5 gap-1">
            {frames.map((url, idx) => (
              <button
                key={url}
                type="button"
                onClick={() => setManualFrameIdx(idx)}
                className={`h-9 rounded-[5px] overflow-hidden border cursor-pointer transition-all p-0 bg-black ${
                  idx === frameIdx
                    ? 'border-accent opacity-100'
                    : 'border-subtle opacity-60 hover:opacity-95'
                }`}
                title={`Inspecionar frame ${idx + 1}`}
              >
                <img src={url} alt={`Frame ${idx + 1}`} className="w-full h-full object-cover" />
              </button>
            ))}
          </div>
        )}
      </div>
    );
  }

  // 2. AGENT WORKING HUD (during chat orchestration)
  if (isAgentWorking && streamingTasks) {
    const runningTask =
      [...streamingTasks].reverse().find((t) => t.status === 'running') ??
      streamingTasks[streamingTasks.length - 1];

    return (
      <div className="space-y-2">
        <div className="relative rounded-[10px] border-[1.5px] border-accent/60 bg-black overflow-hidden">
          {previewMedia?.url ? (
            isImagePreview ? (
              <img
                src={previewMedia.url}
                alt={previewMedia.title}
                className="w-full max-h-52 object-cover opacity-70"
              />
            ) : (
              <video
                src={previewMedia.url}
                muted
                playsInline
                className="w-full max-h-52 object-cover opacity-65"
              />
            )
          ) : (
            <div className="py-10 flex flex-col items-center justify-center gap-2 bg-[#0D0E10]">
              <RigStudioLogo size={32} />
            </div>
          )}

          <div className="absolute inset-x-2 top-2 flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-black/80 border border-accent/60 font-mono-tech text-[9px] text-white">
              <span className="w-1.5 h-1.5 rounded-full bg-accent pulse-dot" />
              <span>PROCESSANDO</span>
            </span>
          </div>

          <div className="absolute inset-x-2 bottom-2 px-2.5 py-1.5 rounded-[8px] bg-black/80 border border-white/15 font-mono-tech text-[10px] text-white truncate">
            {runningTask
              ? `● ${runningTask.label}${runningTask.detail ? ` — ${runningTask.detail}` : ''}`
              : 'Analisando pedido...'}
          </div>
        </div>
      </div>
    );
  }

  // 3. STANDARD PLAYER (custom minimalist controls + adaptive aspect ratio)
  if (activeMediaSrc && previewMedia) {
    const togglePlay = () => {
      const el = videoRef.current;
      if (!el) return;
      if (el.paused) {
        void el.play().catch(() => undefined);
      } else {
        el.pause();
      }
    };

    const toggleMute = () => {
      const el = videoRef.current;
      if (!el) return;
      el.muted = !el.muted;
      setIsMuted(el.muted);
    };

    const handleSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
      const el = videoRef.current;
      if (!el) return;
      const next = Number(e.target.value);
      el.currentTime = next;
      setCurrentTime(next);
    };

    const frameAspect =
      videoRatio === 'portrait'
        ? 'aspect-[9/16] max-h-[340px] mx-auto'
        : videoRatio === 'square'
          ? 'aspect-square max-h-[280px] mx-auto'
          : 'aspect-video w-full';

    const progressPct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;

    return (
      <div className="space-y-3">
        <div
          className={`relative rounded-2xl overflow-hidden border border-subtle bg-[#0B0F17] studio-card ${
            isImagePreview ? 'w-full' : frameAspect
          }`}
        >
          {isImagePreview ? (
            <img
              src={activeMediaSrc}
              alt={previewMedia.title}
              className="w-full max-h-64 object-contain bg-[#0B0F17]"
            />
          ) : (
            <>
              <video
                ref={videoRef}
                key={activeMediaSrc}
                src={activeMediaSrc}
                playsInline
                onClick={togglePlay}
                onPlay={() => setIsPlaying(true)}
                onPause={() => setIsPlaying(false)}
                onEnded={() => setIsPlaying(false)}
                onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
                onLoadedMetadata={(e) => {
                  const v = e.currentTarget;
                  setDuration(v.duration || 0);
                  if (v.videoWidth && v.videoHeight) {
                    const r = v.videoWidth / v.videoHeight;
                    setVideoRatio(r < 0.85 ? 'portrait' : r > 1.15 ? 'landscape' : 'square');
                  }
                }}
                className="w-full h-full object-contain bg-[#0B0F17] block cursor-pointer"
              />

              {/* Center subtle play overlay when paused */}
              {!isPlaying && (
                <button
                  type="button"
                  onClick={togglePlay}
                  aria-label="Reproduzir vídeo"
                  className="absolute inset-0 flex items-center justify-center bg-black/20 hover:bg-black/30 transition-colors border-0 cursor-pointer"
                >
                  <span className="w-11 h-11 rounded-full bg-white/95 text-[#0B0F17] flex items-center justify-center shadow-lg">
                    <Play size={18} className="ml-0.5" fill="currentColor" />
                  </span>
                </button>
              )}

              {/* Minimalist Control Bar */}
              <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/45 to-transparent px-3 pt-5 pb-2.5 flex items-center gap-2">
                <button
                  type="button"
                  onClick={togglePlay}
                  aria-label={isPlaying ? 'Pausar' : 'Reproduzir'}
                  className="text-white/95 hover:text-white p-1 rounded-md bg-transparent border-0 cursor-pointer shrink-0"
                >
                  {isPlaying ? <Pause size={14} /> : <Play size={14} fill="currentColor" />}
                </button>

                <div className="relative flex-1 flex items-center h-4">
                  <div className="w-full h-1 rounded-full bg-white/25 overflow-hidden pointer-events-none">
                    <div
                      className="h-full bg-white rounded-full"
                      style={{ width: `${progressPct}%` }}
                    />
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={duration || 1}
                    step={0.05}
                    value={Math.min(currentTime, duration || 1)}
                    onChange={handleSeek}
                    aria-label="Posição do vídeo"
                    className="absolute inset-0 w-full opacity-0 cursor-pointer"
                  />
                </div>

                <span className="font-mono-tech text-[10px] text-white/90 tabular-nums shrink-0">
                  {fmtSec(currentTime)}
                </span>

                <button
                  type="button"
                  onClick={toggleMute}
                  aria-label={isMuted ? 'Ativar som' : 'Silenciar'}
                  className="text-white/85 hover:text-white p-1 rounded-md bg-transparent border-0 cursor-pointer shrink-0"
                >
                  {isMuted ? <VolumeX size={13} /> : <Volume2 size={13} />}
                </button>
              </div>
            </>
          )}
        </div>

        <div className="flex items-center justify-between gap-2 text-xs">
          <span className="font-semibold text-main truncate">{previewMedia.title}</span>
          {previewMedia.handle && uiMode === 'pro' && (
            <span className="font-mono-tech text-[10px] text-accent shrink-0">
              {previewMedia.handle}
            </span>
          )}
        </div>
        {previewMedia.subtitle && (
          <div className="text-[11px] text-mut -mt-1.5">{previewMedia.subtitle}</div>
        )}

        {/* Clean Action Strip: Cortar pelo Texto, Baixar MP4, FCPXML; Pro extras gated */}
        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
          {!isImagePreview && (
            <a
              href={activeMediaSrc}
              download
              className="btn-accent !py-1.5 !px-2.5 text-[11px] no-underline"
              title="Baixar vídeo renderizado em MP4"
            >
              <Download size={12} />
              <span>Baixar MP4</span>
            </a>
          )}

          {onOpenTranscriptCutter && !isImagePreview && (
            <button
              type="button"
              onClick={onOpenTranscriptCutter}
              className="btn-tactile !py-1.5 !px-2.5 text-[11px]"
              title="Abrir editor clicável para cortar erros, muletas e repetições pelo texto"
            >
              <Scissors size={12} className="text-accent" />
              <span>Cortar pelo Texto</span>
            </button>
          )}

          {exportFcpxmlUrl && (
            <a
              href={exportFcpxmlUrl}
              download
              className="btn-tactile !py-1.5 !px-2.5 text-[11px] no-underline"
              title="Exportar projeto editável FCPXML para DaVinci Resolve, Premiere ou Final Cut"
            >
              <Download size={12} />
              <span>FCPXML</span>
            </a>
          )}

          {originalUrl && originalUrl !== previewMedia.url && (
            <div className="inline-flex rounded-[4px] border border-subtle bg-base p-0.5">
              <button
                type="button"
                onClick={() => setCompareOriginal(false)}
                className={`px-1.5 py-0.5 rounded-[3px] font-mono-tech text-[9px] cursor-pointer ${
                  !compareOriginal ? 'bg-accent-soft text-accent' : 'text-sec'
                }`}
              >
                Editado
              </button>
              <button
                type="button"
                onClick={() => setCompareOriginal(true)}
                className={`px-1.5 py-0.5 rounded-[3px] font-mono-tech text-[9px] cursor-pointer ${
                  compareOriginal ? 'bg-elevated text-main' : 'text-sec'
                }`}
              >
                Original
              </button>
            </div>
          )}

          {uiMode === 'pro' && activeJobId && onCaptureLastFrame && !isImagePreview && (
            <button
              type="button"
              disabled={capturingFrame}
              onClick={() => void onCaptureLastFrame(activeJobId)}
              className="btn-tactile !py-1 !px-2 font-mono-tech text-[9px]"
              title="Salvar último frame como ingrediente @ para a próxima cena (estilo Google Flow)"
            >
              <Camera size={11} />
              <span>{capturingFrame ? 'Salvando...' : 'Último Frame'}</span>
            </button>
          )}

          {uiMode === 'pro' && (
            <button
              type="button"
              onClick={() => void handleCopyFlowPrompt()}
              className="btn-tactile !py-1 !px-2 font-mono-tech text-[9px]"
              title="Copiar prompt cinematográfico pronto para o Google Flow"
            >
              {copiedFlow ? <Check size={11} /> : <Copy size={11} />}
              <span>{copiedFlow ? 'Copiado' : 'Prompt Flow'}</span>
            </button>
          )}
        </div>
      </div>
    );
  }

  // 4. EMPTY STATE
  return (
    <button
      type="button"
      onClick={onOpenLibraryModal}
      className="w-full py-7 px-3 rounded-[12px] border-[1.5px] border-dashed border-strong bg-elevated/50 hover-elevated flex flex-col items-center justify-center gap-2 text-center cursor-pointer"
    >
      <FolderOpen size={18} className="text-mut" />
      <div className="text-xs text-sec">Nenhum vídeo no Monitor ao Vivo</div>
      <div className="font-mono-tech text-[10px] text-accent">
        Abrir biblioteca para selecionar
      </div>
    </button>
  );
}
