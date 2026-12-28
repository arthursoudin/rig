import { detectSilences, probeMedia, type SilenceRange } from './ffmpeg.js';
import { analyzeVideoStyle } from './styleAnalyzer.js';
import { detectDynamicReframeTrack, type DynamicReframeTrack } from './visionEngine.js';

export interface VideoAnalysisDossier {
  filePath: string;
  durationSec: number;
  width: number | null;
  height: number | null;
  hasAudio: boolean;
  hasVideo: boolean;
  codec: string | null;
  silences: SilenceRange[];
  totalSilenceSec: number;
  speechRatio: number;
  styleSummary: {
    cutsPerMin: number;
    recommendedMotionTheme: string;
    recommendedColorGrade: string;
    recommendedEditLevel: string;
    recommendedSilenceRemoval: boolean;
  } | null;
  reframeTrack: DynamicReframeTrack | null;
  recommendations: string[];
}

/**
 * Analisador unificado: consolida probe, silêncios, DNA de estilo/ritmo e
 * rastreio de foco (reframe) em um único dossiê leve (0 tokens de LLM) antes
 * de propor o plano de edição.
 */
export async function analyzeVideoDossier(
  filePath: string,
  options: { includeReframe?: boolean; sampleIntervalSec?: number } = {}
): Promise<VideoAnalysisDossier> {
  const probe = await probeMedia(filePath);
  const [silenceResult, styleProfile, reframeTrack] = await Promise.all([
    probe.hasAudio
      ? detectSilences(filePath, { noiseDb: -32, minDurationSec: 0.45 }).catch(() => ({
          silences: [] as SilenceRange[],
        }))
      : Promise.resolve({ silences: [] as SilenceRange[] }),
    analyzeVideoStyle(filePath, { engine: 'editor' }).catch(() => null),
    options.includeReframe !== false && probe.hasVideo
      ? detectDynamicReframeTrack(filePath, options.sampleIntervalSec ?? 1.2).catch(() => null)
      : Promise.resolve(null),
  ]);
  const silences = silenceResult.silences;

  const totalSilenceSec = Number(
    silences.reduce((acc, s) => acc + Math.max(0, s.durationSec), 0).toFixed(2)
  );
  const speechRatio =
    probe.durationSec > 0
      ? Number(Math.max(0, Math.min(1, 1 - totalSilenceSec / probe.durationSec)).toFixed(2))
      : 1;

  const recommendations: string[] = [];
  if (silences.length >= 2 && totalSilenceSec >= 1.2) {
    recommendations.push(
      `Remover ${silences.length} silêncios (~${totalSilenceSec}s) para melhorar o ritmo.`
    );
  }
  if (probe.width && probe.height && probe.width > probe.height) {
    recommendations.push(
      reframeTrack?.isDynamic
        ? 'Vídeo 16:9 com sujeito em movimento: usar auto-reframe dinâmico para 9:16.'
        : 'Vídeo 16:9: aplicar auto-reframe central/âncora para gerar Shorts 9:16.'
    );
  }
  if (probe.hasAudio) {
    recommendations.push('Aplicar normalização -14 LUFS (loudnorm) e limpeza leve de voz.');
  } else {
    recommendations.push('Vídeo sem faixa de áudio: sugerir narração TTS ou trilha de fundo.');
  }
  if (recommendations.length === 0) {
    recommendations.push('Material limpo: manter edição discreta com legendas e corte firme.');
  }

  return {
    filePath,
    durationSec: Number(probe.durationSec.toFixed(2)),
    width: probe.width,
    height: probe.height,
    hasAudio: probe.hasAudio,
    hasVideo: probe.hasVideo,
    codec: probe.codec,
    silences,
    totalSilenceSec,
    speechRatio,
    styleSummary: styleProfile
      ? {
          cutsPerMin: styleProfile.metrics.cutsPerMinute,
          recommendedMotionTheme: styleProfile.suggestedPreset.motionTheme ?? 'none',
          recommendedColorGrade: styleProfile.suggestedPreset.colorGrade ?? 'natural',
          recommendedEditLevel: styleProfile.suggestedPreset.editLevel ?? 'moderate',
          recommendedSilenceRemoval: Boolean(styleProfile.suggestedPreset.removeSilences),
        }
      : null,
    reframeTrack,
    recommendations,
  };
}
