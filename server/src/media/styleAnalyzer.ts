import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type {
  CaptionSize,
  CaptionStyle,
  ClipMotionOptions,
  ColorGradePreset,
  EditLevel,
  EngineId,
  LearnedStyleBlueprint,
  MotionTheme,
} from '../types.js';
import { detectSilences, probeMedia } from './ffmpeg.js';

const execFileAsync = promisify(execFile);

function slugifyKey(raw: string): string {
  const cleaned = raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/^@+/, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);
  return cleaned || 'estilo';
}

export interface AnalyzeVideoStyleOptions {
  signal?: AbortSignal;
  styleName?: string;
  engine?: EngineId;
  sourceHandle?: string;
  sourceItemId?: string;
}

/**
 * Runs 3 fast, bounded local FFmpeg sub-analyzers (0 LLM tokens):
 * 1) Cut learner: probeMedia + silencedetect + scene change cadence (up to 45s)
 * 2) Effects learner: signalstats luma, saturation, warmth bias (up to 15s)
 * 3) Audio learner: volumedetect mean/max volume (up to 45s)
 */
export async function analyzeVideoStyle(
  inputPath: string,
  options: AnalyzeVideoStyleOptions = {}
): Promise<LearnedStyleBlueprint> {
  const engine: EngineId = options.engine ?? 'editor';
  const probe = await probeMedia(inputPath);
  const durationSec = Number(Math.max(0.5, probe.durationSec || 1).toFixed(2));
  const width = probe.width ?? 1080;
  const height = probe.height ?? 1920;

  let aspect: '9:16' | '16:9' | '1:1' | 'original' = 'original';
  if (width > 0 && height > 0) {
    const ratio = width / height;
    if (ratio < 0.72) aspect = '9:16';
    else if (ratio > 1.45) aspect = '16:9';
    else if (ratio >= 0.85 && ratio <= 1.15) aspect = '1:1';
    else aspect = 'original';
  }

  // --- Sub-agent 1: Cut & rhythm learner ---
  let silenceCount = 0;
  let silenceTotalSec = 0;
  if (probe.hasAudio) {
    try {
      const sil = await detectSilences(inputPath, {
        noiseDb: -32,
        minDurationSec: 0.4,
        signal: options.signal,
      });
      silenceCount = sil.silences.length;
      silenceTotalSec = sil.silences.reduce((acc, s) => acc + Math.max(0, s.endSec - s.startSec), 0);
    } catch {
      // Best-effort silence analysis
    }
  }
  const silenceRatio = Number(Math.min(1, silenceTotalSec / durationSec).toFixed(2));

  let shotCutCount = 0;
  const sceneWindow = Math.min(durationSec, 45);
  try {
    const { stderr } = await execFileAsync(
      'ffmpeg',
      [
        '-hide_banner',
        '-t',
        String(sceneWindow),
        '-i',
        inputPath,
        '-vf',
        "fps=4,select='gt(scene,0.32)',showinfo",
        '-f',
        'null',
        '-',
      ],
      { timeout: 25_000, maxBuffer: 4 * 1024 * 1024, signal: options.signal }
    );
    const matches = stderr.matchAll(/pts_time:([0-9.]+)/g);
    for (const _m of matches) {
      shotCutCount += 1;
    }
  } catch {
    // Scene detection can safely return 0 cuts on static/short videos
  }

  const cutsPerMinute = Number(
    ((shotCutCount / Math.max(1, sceneWindow)) * 60).toFixed(1)
  );
  const avgShotSec = Number(
    (sceneWindow / Math.max(1, shotCutCount + 1)).toFixed(2)
  );

  // --- Sub-agent 2: Effects & visual learner (signalstats) ---
  let avgLuma = 120;
  let avgSaturation = 45;
  let warmthBias = 0;
  const statsWindow = Math.min(durationSec, 15);
  try {
    const { stdout } = await execFileAsync(
      'ffmpeg',
      [
        '-hide_banner',
        '-t',
        String(statsWindow),
        '-i',
        inputPath,
        '-vf',
        'fps=1,signalstats,metadata=print:file=-',
        '-f',
        'null',
        '-',
      ],
      { timeout: 20_000, maxBuffer: 4 * 1024 * 1024, signal: options.signal }
    );
    const extractAvg = (key: string): number | null => {
      const re = new RegExp(`lavfi\\.signalstats\\.${key}=([0-9.-]+)`, 'g');
      const vals: number[] = [];
      for (const m of stdout.matchAll(re)) {
        const num = Number(m[1]);
        if (Number.isFinite(num)) vals.push(num);
      }
      if (vals.length === 0) return null;
      return vals.reduce((a, b) => a + b, 0) / vals.length;
    };

    const y = extractAvg('YAVG');
    const u = extractAvg('UAVG');
    const v = extractAvg('VAVG');
    const sat = extractAvg('SATAVG');
    if (y !== null) avgLuma = Number(y.toFixed(1));
    if (sat !== null) avgSaturation = Number(sat.toFixed(1));
    if (u !== null && v !== null) warmthBias = Number((v - u).toFixed(1));
  } catch {
    // Fallback to neutral visual estimates
  }

  // --- Sub-agent 3: Audio learner (volumedetect) ---
  let meanVolumeDb: number | null = null;
  let maxVolumeDb: number | null = null;
  if (probe.hasAudio) {
    try {
      const { stderr } = await execFileAsync(
        'ffmpeg',
        [
          '-hide_banner',
          '-t',
          String(Math.min(durationSec, 45)),
          '-i',
          inputPath,
          '-af',
          'volumedetect',
          '-vn',
          '-f',
          'null',
          '-',
        ],
        { timeout: 15_000, maxBuffer: 2 * 1024 * 1024, signal: options.signal }
      );
      const meanMatch = /mean_volume:\s*([0-9.-]+)\s*dB/.exec(stderr);
      const maxMatch = /max_volume:\s*([0-9.-]+)\s*dB/.exec(stderr);
      if (meanMatch) meanVolumeDb = Number(meanMatch[1]);
      if (maxMatch) maxVolumeDb = Number(maxMatch[1]);
    } catch {
      // Optional audio telemetry
    }
  }

  // --- Map real metrics to anti-slop preset ---
  const isFast = cutsPerMinute >= 12;
  const isMedium = cutsPerMinute >= 5 && cutsPerMinute < 12;
  const editLevel: EditLevel = isFast
    ? 'dynamic'
    : isMedium
      ? 'moderate'
      : silenceRatio >= 0.25
        ? 'moderate'
        : 'minimal';

  const removeSilences = silenceRatio >= 0.14 || isFast;
  const minSilenceSec = isFast ? 0.35 : isMedium ? 0.5 : 0.75;
  const speechPadSec = isFast ? 0.06 : isMedium ? 0.09 : 0.13;
  const punchInCuts = isFast || (isMedium && silenceCount >= 2);

  let colorGrade: ColorGradePreset = 'natural';
  if (avgLuma < 82) {
    colorGrade = 'moody_cinema';
  } else if (warmthBias >= 6) {
    colorGrade = 'film_warm';
  } else if (avgSaturation >= 62) {
    colorGrade = 'clean_punch';
  }

  const motionTheme: MotionTheme =
    editLevel === 'minimal'
      ? 'none'
      : editLevel === 'dynamic'
        ? 'highlight_slash'
        : colorGrade === 'moody_cinema' || colorGrade === 'film_warm'
          ? 'cinema_hairline'
          : 'kinetic_type';

  const dynamicCaptions = editLevel !== 'minimal';
  const captionStyle: CaptionStyle =
    editLevel === 'dynamic' ? 'kinetic_highlight' : 'whisper_clean';
  const captionSize: CaptionSize = editLevel === 'dynamic' ? 'md' : 'sm';
  const normalizeAudio =
    probe.hasAudio && (meanVolumeDb === null || Math.abs(meanVolumeDb - -14) > 2.5);
  const fadeInOut = editLevel === 'minimal' || colorGrade === 'film_warm';

  const baseName =
    options.styleName?.trim() ||
    (options.sourceHandle
      ? `Estilo @${options.sourceHandle.replace(/^@+/, '')}`
      : 'Estilo Aprendido');
  const styleKey = `estilo_${slugifyKey(
    options.styleName?.trim() || options.sourceHandle || 'aprendido'
  )}`.replace(/^estilo_estilo_/, 'estilo_');

  const format: '9:16' | '16:9' | '1:1' | undefined =
    aspect === 'original' ? undefined : aspect;

  const suggestedPreset: LearnedStyleBlueprint['suggestedPreset'] = {
    ...(format ? { format } : { keepOriginalAspect: true }),
    editLevel,
    removeSilences,
    minSilenceSec,
    speechPadSec,
    punchInCuts,
    colorGrade,
    motionTheme,
    dynamicCaptions,
    captionStyle,
    captionSize,
    normalizeAudio,
    progressBar: false,
    fadeInOut,
  };

  const cutsFinding = `${shotCutCount} corte(s) (~${cutsPerMinute}/min, plano médio ${avgShotSec}s), ${silenceCount} silêncio(s) (${Math.round(silenceRatio * 100)}%) → ritmo ${editLevel}`;
  const effectsFinding = `Luma ${avgLuma}, saturação ${avgSaturation}, temp ${warmthBias >= 0 ? `+${warmthBias}` : warmthBias} → look ${colorGrade}, motion ${motionTheme}`;
  const audioFinding = probe.hasAudio
    ? `Média ${meanVolumeDb ?? 'n/d'} dB / pico ${maxVolumeDb ?? 'n/d'} dB → ${normalizeAudio ? 'normalizar -14 LUFS' : 'nível natural preservado'}`
    : 'Sem faixa de áudio detectada';

  const suggestedPrompt =
    `Estilo "${baseName}" (${editLevel}): ${format ?? 'proporção original'}, ` +
    `${removeSilences ? `jump cuts (${minSilenceSec}s, respiro ${speechPadSec}s)` : 'sem jump cuts'}, ` +
    `${punchInCuts ? 'punch-in alternado, ' : ''}` +
    `colorGrade=${colorGrade}, motionTheme=${motionTheme}` +
    `${dynamicCaptions ? `, legendas ${captionStyle} (${captionSize})` : ', sem legendas'}.`;

  return {
    styleKey,
    name: baseName,
    engine,
    ...(options.sourceHandle ? { sourceHandle: options.sourceHandle } : {}),
    ...(options.sourceItemId ? { sourceItemId: options.sourceItemId } : {}),
    metrics: {
      durationSec,
      width,
      height,
      aspect,
      shotCutCount,
      cutsPerMinute,
      avgShotSec,
      silenceCount,
      silenceRatio,
      avgLuma,
      avgSaturation,
      warmthBias,
      meanVolumeDb,
      maxVolumeDb,
    },
    subagentFindings: {
      cuts: cutsFinding,
      effects: effectsFinding,
      audio: audioFinding,
    },
    suggestedPreset,
    suggestedPrompt,
  };
}

export function formatLearnedStyleMemory(blueprint: LearnedStyleBlueprint): string {
  const readable =
    `${blueprint.name}: ${blueprint.subagentFindings.cuts} | ${blueprint.subagentFindings.effects} | ${blueprint.subagentFindings.audio}`;
  return `${readable} [preset:${JSON.stringify(blueprint.suggestedPreset)}]`;
}

export function parseLearnedStylePreset(
  content: string
): (ClipMotionOptions & { format?: string; editLevel?: EditLevel }) | null {
  const marker = '[preset:';
  const idx = content.indexOf(marker);
  if (idx < 0) return null;
  const start = idx + marker.length;
  const end = content.lastIndexOf(']');
  if (end <= start) return null;
  try {
    const parsed = JSON.parse(content.slice(start, end)) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    return parsed as ClipMotionOptions & { format?: string; editLevel?: EditLevel };
  } catch {
    return null;
  }
}

export function stripPresetTag(content: string): string {
  return content.replace(/\s*\[preset:\{.*$/s, '').trim();
}

export function preferencesToPreset(
  prefs: Array<{ key: string; value: string }>
): ClipMotionOptions & { format?: string; editLevel?: EditLevel } {
  const out: ClipMotionOptions & { format?: string; editLevel?: EditLevel } = {};

  for (const pref of prefs) {
    const k = pref.key.trim().toLowerCase();
    const v = pref.value.trim().toLowerCase();

    if (k === 'tipo_corte' || k === 'corte' || k === 'ritmo') {
      if (/(natural|pouca|invis[ií]vel|minimal|nenhum)/.test(v)) {
        out.editLevel = 'minimal';
        out.removeSilences = false;
        out.punchInCuts = false;
        out.fadeInOut = true;
      } else if (/(highlight|cl[ií]max|din[aâ]mic|r[aá]pid|agressiv)/.test(v)) {
        out.editLevel = 'dynamic';
        out.removeSilences = true;
        out.minSilenceSec = 0.4;
        out.speechPadSec = 0.07;
        out.punchInCuts = true;
      } else if (/(moderad|jump|limp|youtube|podcast)/.test(v)) {
        out.editLevel = 'moderate';
        out.removeSilences = true;
        out.minSilenceSec = 0.55;
        out.speechPadSec = 0.1;
        out.punchInCuts = false;
      }
    }

    if (k === 'legenda' || k === 'legendas' || k === 'caption_style') {
      if (/(off|sem|nenhum|nao|não|deslig)/.test(v)) {
        out.dynamicCaptions = false;
      } else if (/(destaque|kinetic|pop|amarel|din[aâ]mic)/.test(v)) {
        out.dynamicCaptions = true;
        out.captionStyle = v.includes('amarel') || v.includes('pop')
          ? 'pop_yellow'
          : 'kinetic_highlight';
      } else {
        out.dynamicCaptions = true;
        out.captionStyle = 'whisper_clean';
      }
    }

    if (k === 'tamanho_legenda' || k === 'legenda_tamanho' || k === 'caption_size') {
      if (/^(p|sm|pequen|small)/.test(v)) out.captionSize = 'sm';
      else if (/^(g|lg|grand|large)/.test(v)) out.captionSize = 'lg';
      else out.captionSize = 'md';
    }

    if (k === 'efeitos' || k === 'visual' || k === 'motion' || k === 'look') {
      if (/(nenhum|sem|natural|limp|none)/.test(v)) {
        out.motionTheme = 'none';
        out.colorGrade = 'natural';
        out.progressBar = false;
      } else if (/(cinema|hairline|filme|quente|serif)/.test(v)) {
        out.motionTheme = 'cinema_hairline';
        out.colorGrade = v.includes('moody') ? 'moody_cinema' : 'film_warm';
      } else if (/(slash|highlight|diagonal)/.test(v)) {
        out.motionTheme = 'highlight_slash';
        out.colorGrade = 'clean_punch';
      } else if (/(broadcast|lower|podcast)/.test(v)) {
        out.motionTheme = 'broadcast_lower';
        out.colorGrade = 'natural';
      } else if (/(editorial|tipograf|kinetic)/.test(v)) {
        out.motionTheme = 'kinetic_type';
        out.colorGrade = 'clean_punch';
      }
    }

    if (k === 'formato' || k === 'aspect' || k === 'proporcao') {
      if (v.includes('original') || v.includes('manter')) {
        out.keepOriginalAspect = true;
        delete out.format;
      } else if (v.includes('16:9') || v.includes('horizontal') || v.includes('youtube')) {
        out.keepOriginalAspect = false;
        out.format = '16:9';
      } else if (v.includes('1:1') || v.includes('quadrad')) {
        out.keepOriginalAspect = false;
        out.format = '1:1';
      } else if (v.includes('9:16') || v.includes('vertical') || v.includes('short') || v.includes('reel')) {
        out.keepOriginalAspect = false;
        out.format = '9:16';
      }
    }

    if (k === 'audio_lufs' || k === 'audio' || k === 'loudnorm') {
      out.normalizeAudio = !/(off|nao|não|sem|false|0)/.test(v);
    }
  }

  return out;
}
