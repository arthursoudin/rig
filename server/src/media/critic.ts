import { detectSilences, probeMedia } from './ffmpeg.js';

export interface CriticCriterion {
  id: 'integrity' | 'resolution' | 'audio' | 'pacing' | 'duration';
  label: string;
  score: number; // 0..10
  passed: boolean; // >= 7
  note: string;
}

export interface CriticReport {
  outputPath: string;
  originalPath: string | null;
  criteria: CriticCriterion[];
  overallScore: number; // 0..10
  passed: boolean; // all criteria >= 7 AND overall >= 8
  suggestions: string[];
}

export interface CritiqueRenderOptions {
  outputPath: string;
  originalPath?: string | null;
  targetAspect?: '9:16' | '16:9' | '1:1';
  expectAudio?: boolean;
  minDurationSec?: number;
  maxDurationSec?: number;
}

function clampScore(value: number): number {
  return Math.round(Math.max(0, Math.min(10, value)) * 10) / 10;
}

/**
 * Crítico híbrido (camada objetiva 0-tokens): compara o vídeo renderizado com
 * o original e aplica a regra de aprovação: nota >= 7 em cada critério e >= 8 na geral.
 */
export async function critiqueRenderedVideo(
  options: CritiqueRenderOptions
): Promise<CriticReport> {
  const outProbe = await probeMedia(options.outputPath);
  const origProbe = options.originalPath
    ? await probeMedia(options.originalPath).catch(() => null)
    : null;
  const silenceRes = outProbe.hasAudio
    ? await detectSilences(options.outputPath, { noiseDb: -35, minDurationSec: 0.9 }).catch(() => ({
        silences: [],
      }))
    : { silences: [] };
  const outSilences = silenceRes.silences;

  const criteria: CriticCriterion[] = [];
  const suggestions: string[] = [];

  // 1. Integridade básica (tem vídeo válido e duração > 0)
  const integrityScore =
    outProbe.hasVideo && outProbe.durationSec >= 0.4 && outProbe.codec ? 9.5 : 2;
  criteria.push({
    id: 'integrity',
    label: 'Integridade do arquivo',
    score: clampScore(integrityScore),
    passed: integrityScore >= 7,
    note: outProbe.hasVideo
      ? `Codec ${outProbe.codec ?? 'desconhecido'}, ${outProbe.durationSec.toFixed(2)}s.`
      : 'Stream de vídeo ausente ou corrompido.',
  });
  if (integrityScore < 7) {
    suggestions.push('Re-renderizar em H.264/AAC (libx264) verificando o arquivo de entrada.');
  }

  // 2. Resolução e proporção
  let resScore = 8.5;
  let resNote = `${outProbe.width ?? '?'}x${outProbe.height ?? '?'}`;
  if (outProbe.width && outProbe.height) {
    const ratio = outProbe.width / outProbe.height;
    if (options.targetAspect === '9:16' && ratio > 0.72) {
      resScore = 5.5;
      resNote += ' (esperado 9:16 vertical)';
      suggestions.push('Ajustar aspectRatio para 9:16 com auto-reframe.');
    } else if (options.targetAspect === '16:9' && ratio < 1.45) {
      resScore = 5.5;
      resNote += ' (esperado 16:9 horizontal)';
      suggestions.push('Ajustar aspectRatio para 16:9.');
    } else if (options.targetAspect === '1:1' && Math.abs(ratio - 1) > 0.12) {
      resScore = 5.5;
      resNote += ' (esperado 1:1 quadrado)';
      suggestions.push('Ajustar aspectRatio para 1:1.');
    } else if (Math.min(outProbe.width, outProbe.height) >= 720) {
      resScore = 9.0;
    } else {
      resScore = 7.2;
      resNote += ' (resolução baixa)';
    }
  } else {
    resScore = 3;
  }
  criteria.push({
    id: 'resolution',
    label: 'Resolução e enquadramento',
    score: clampScore(resScore),
    passed: resScore >= 7,
    note: resNote,
  });

  // 3. Áudio
  const shouldHaveAudio = options.expectAudio ?? Boolean(origProbe?.hasAudio);
  const audioScore = outProbe.hasAudio ? 9.0 : shouldHaveAudio ? 4.0 : 8.0;
  criteria.push({
    id: 'audio',
    label: 'Faixa de áudio',
    score: clampScore(audioScore),
    passed: audioScore >= 7,
    note: outProbe.hasAudio
      ? 'Áudio presente no render final.'
      : shouldHaveAudio
        ? 'Áudio ausente apesar do original possuir áudio.'
        : 'Sem áudio esperado.',
  });
  if (audioScore < 7) {
    suggestions.push('Preservar a faixa de áudio original ou adicionar narração TTS.');
  }

  // 4. Ritmo / silêncio excessivo
  const silenceTotal = outSilences.reduce((sum, s) => sum + s.durationSec, 0);
  const silenceRatio = outProbe.durationSec > 0 ? silenceTotal / outProbe.durationSec : 0;
  const pacingScore =
    !outProbe.hasAudio
      ? 8.0
      : silenceRatio <= 0.15
        ? 9.0
        : silenceRatio <= 0.35
          ? 7.5
          : 5.5;
  criteria.push({
    id: 'pacing',
    label: 'Ritmo e pausas',
    score: clampScore(pacingScore),
    passed: pacingScore >= 7,
    note: outProbe.hasAudio
      ? `${outSilences.length} pausas longas (${Math.round(silenceRatio * 100)}% da duração).`
      : 'Avaliado sem faixa de áudio.',
  });
  if (pacingScore < 7) {
    suggestions.push('Ativar removeSilences para reduzir pausas longas e acelerar o ritmo.');
  }

  // 5. Duração dentro do alvo
  let durationScore = 8.5;
  let durationNote = `${outProbe.durationSec.toFixed(2)}s`;
  if (options.minDurationSec !== undefined && outProbe.durationSec < options.minDurationSec) {
    durationScore = 5.0;
    durationNote += ` (abaixo do mínimo ${options.minDurationSec}s)`;
    suggestions.push(`Ampliar janela de corte para atingir >= ${options.minDurationSec}s.`);
  } else if (options.maxDurationSec !== undefined && outProbe.durationSec > options.maxDurationSec) {
    durationScore = 5.5;
    durationNote += ` (acima do máximo ${options.maxDurationSec}s)`;
    suggestions.push(`Encurtar corte para caber em <= ${options.maxDurationSec}s.`);
  } else if (origProbe && origProbe.durationSec > 0) {
    durationNote += ` (original: ${origProbe.durationSec.toFixed(2)}s)`;
  }
  criteria.push({
    id: 'duration',
    label: 'Duração do vídeo',
    score: clampScore(durationScore),
    passed: durationScore >= 7,
    note: durationNote,
  });

  const overallScore = clampScore(
    criteria.reduce((sum, c) => sum + c.score, 0) / Math.max(1, criteria.length)
  );
  const allCriteriaPassed = criteria.every((c) => c.passed);

  return {
    outputPath: options.outputPath,
    originalPath: options.originalPath ?? null,
    criteria,
    overallScore,
    passed: allCriteriaPassed && overallScore >= 8,
    suggestions,
  };
}
