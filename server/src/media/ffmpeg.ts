import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import type { CameraMove, ColorGradePreset, FlowTransition, RenderQualityPreset } from '../types.js';
import {
  buildDynamicCropXExpr,
  detectDynamicReframeTrack,
} from './visionEngine.js';

const execFileAsync = promisify(execFile);

export interface FfmpegProgressTelemetry {
  currentTimeSec: number;
  fps: number | null;
  speed: string | null;
}

export interface MediaProbeInfo {
  durationSec: number;
  width: number | null;
  height: number | null;
  hasVideo: boolean;
  hasAudio: boolean;
  codec: string | null;
}

export interface SilenceRange {
  startSec: number;
  endSec: number;
  durationSec: number;
}

export interface SpeechRange {
  startSec: number;
  endSec: number;
  durationSec: number;
}

export interface FfmpegRenderOptions {
  inputPath?: string | null;
  outputPath: string;
  startSec?: number;
  endSec?: number;
  durationSec?: number;
  aspectRatio?: '9:16' | '16:9' | '1:1';
  keepOriginalAspect?: boolean;
  subtitlePath?: string | null;
  motionAssPath?: string | null;
  commercialOverlayPath?: string | null;
  commercialOverlayStartSec?: number;
  commercialOverlayEndSec?: number;
  keepRanges?: Array<{ startSec: number; endSec: number }>;
  removeSilences?: boolean;
  silenceNoiseDb?: number;
  minSilenceSec?: number;
  speechPadSec?: number;
  punchInCuts?: boolean;
  cameraMove?: CameraMove;
  colorGrade?: ColorGradePreset;
  fadeInOut?: boolean;
  normalizeAudio?: boolean;
  voiceEnhance?: boolean;
  autoReframe?: boolean;
  reframeAnchorX?: number;
  reframeCropXExpr?: string;
  progressBar?: boolean;
  accentHex?: string;
  renderQuality?: RenderQualityPreset;
  bgMusicPath?: string | null;
  bgMusicVolume?: number;
  voiceoverPath?: string | null;
  syntheticCard?: boolean;
  signal?: AbortSignal;
}

export interface FfmpegRenderResult {
  outputPath: string;
  durationSec: number;
  sizeBytes: number;
  usedSubtitles: boolean;
  usedMotionGraphics: boolean;
  usedStreamCopy: boolean;
  removedSilenceCount: number;
  encoder: string;
  warning?: string;
}

export function parseTimecodeToSeconds(
  input: string | number | undefined | null
): number | undefined {
  if (input === undefined || input === null) return undefined;
  if (typeof input === 'number') {
    return Number.isFinite(input) && input >= 0 ? input : undefined;
  }
  const trimmed = input.trim();
  if (!trimmed) return undefined;
  if (/^\d+(\.\d+)?$/.test(trimmed)) {
    const val = Number.parseFloat(trimmed);
    return Number.isFinite(val) && val >= 0 ? val : undefined;
  }
  const parts = trimmed.split(':').map((part) => Number.parseFloat(part));
  if (parts.some((n) => Number.isNaN(n) || n < 0)) return undefined;
  if (parts.length === 2) {
    return parts[0] * 60 + parts[1];
  }
  if (parts.length === 3) {
    return parts[0] * 3600 + parts[1] * 60 + parts[2];
  }
  return undefined;
}

export function formatSecondsToTimecode(sec: number): string {
  const safe = Math.max(0, Math.floor(sec));
  const hours = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  return [hours, mins, secs].map((v) => String(v).padStart(2, '0')).join(':');
}

function formatSrtTimestamp(sec: number): string {
  const safeMs = Math.max(0, Math.round(sec * 1000));
  const hours = Math.floor(safeMs / 3_600_000);
  const mins = Math.floor((safeMs % 3_600_000) / 60_000);
  const secs = Math.floor((safeMs % 60_000) / 1000);
  const ms = safeMs % 1000;
  return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
}

export function writeSrtFile(
  segments: Array<{ startSec: number; endSec: number; text: string }>,
  srtPath: string
): void {
  const blocks = segments
    .filter((seg) => seg.text.trim().length > 0 && seg.endSec > seg.startSec)
    .map(
      (seg, idx) =>
        `${idx + 1}\n${formatSrtTimestamp(seg.startSec)} --> ${formatSrtTimestamp(seg.endSec)}\n${seg.text.trim()}\n`
    );
  fs.mkdirSync(path.dirname(srtPath), { recursive: true });
  fs.writeFileSync(srtPath, blocks.join('\n'), 'utf-8');
}

function escapeFilterPath(filePath: string): string {
  return filePath
    .replace(/\\/g, '/')
    .replace(/:/g, '\\:')
    .replace(/'/g, "\\'");
}

let cachedFiltersText: string | null = null;
async function getFiltersText(): Promise<string> {
  if (cachedFiltersText !== null) return cachedFiltersText;
  try {
    const { stdout } = await execFileAsync('ffmpeg', ['-hide_banner', '-filters'], {
      timeout: 3000,
    });
    cachedFiltersText = stdout;
  } catch {
    cachedFiltersText = '';
  }
  return cachedFiltersText;
}

export async function hasSubtitlesFilter(): Promise<boolean> {
  return /\ssubtitles\s/.test(await getFiltersText());
}

export async function hasAssFilter(): Promise<boolean> {
  return /\sass\s/.test(await getFiltersText());
}

let cachedEncoder: string | null = null;
export async function detectPreferredVideoEncoder(): Promise<string> {
  if (cachedEncoder) return cachedEncoder;
  const candidates = ['h264_nvenc', 'h264_qsv', 'h264_vaapi', 'h264_videotoolbox'];
  for (const encoder of candidates) {
    try {
      await execFileAsync(
        'ffmpeg',
        [
          '-hide_banner',
          '-loglevel',
          'error',
          '-f',
          'lavfi',
          '-i',
          'color=c=black:s=256x256:d=0.1:r=10',
          '-c:v',
          encoder,
          '-f',
          'null',
          '-',
        ],
        { timeout: 3000 }
      );
      cachedEncoder = encoder;
      return encoder;
    } catch {
      // Try next candidate
    }
  }
  cachedEncoder = 'libx264';
  return 'libx264';
}

export async function isFfmpegAvailable(): Promise<boolean> {
  try {
    await execFileAsync('ffmpeg', ['-version'], { timeout: 2500 });
    return true;
  } catch {
    return false;
  }
}

export async function probeMedia(filePath: string): Promise<MediaProbeInfo> {
  const { stdout } = await execFileAsync(
    'ffprobe',
    [
      '-v',
      'quiet',
      '-print_format',
      'json',
      '-show_format',
      '-show_streams',
      filePath,
    ],
    { timeout: 10_000 }
  );

  const parsed = JSON.parse(stdout) as {
    format?: { duration?: string };
    streams?: Array<{
      codec_type?: string;
      codec_name?: string;
      width?: number;
      height?: number;
    }>;
  };

  const streams = parsed.streams ?? [];
  const videoStream = streams.find((s) => s.codec_type === 'video');
  const audioStream = streams.find((s) => s.codec_type === 'audio');
  const rawDuration = parsed.format?.duration
    ? Number.parseFloat(parsed.format.duration)
    : 0;

  return {
    durationSec: Number.isFinite(rawDuration) ? rawDuration : 0,
    width: typeof videoStream?.width === 'number' ? videoStream.width : null,
    height: typeof videoStream?.height === 'number' ? videoStream.height : null,
    hasVideo: Boolean(videoStream),
    hasAudio: Boolean(audioStream),
    codec: videoStream?.codec_name ?? audioStream?.codec_name ?? null,
  };
}

export async function generateThumbnail(
  inputPath: string,
  outputJpgPath: string
): Promise<boolean> {
  try {
    fs.mkdirSync(path.dirname(outputJpgPath), { recursive: true });
    const probe = await probeMedia(inputPath).catch(() => null);
    if (!probe?.hasVideo) return false;
    const ss = probe.durationSec > 1 ? 0.5 : 0;
    await execFileAsync(
      'ffmpeg',
      [
        '-y',
        '-hide_banner',
        '-loglevel',
        'error',
        '-ss',
        String(ss),
        '-i',
        inputPath,
        '-vframes',
        '1',
        '-vf',
        'scale=480:-2',
        '-q:v',
        '4',
        outputJpgPath,
      ],
      { timeout: 15_000 }
    );
    return fs.existsSync(outputJpgPath);
  } catch {
    return false;
  }
}

export async function extractFrames(
  inputPath: string,
  outputDir: string,
  count = 4
): Promise<string[]> {
  fs.mkdirSync(outputDir, { recursive: true });
  const probe = await probeMedia(inputPath);
  if (!probe.hasVideo || probe.durationSec <= 0) {
    return [];
  }
  const safeCount = Math.max(1, Math.min(Math.trunc(count), 12));
  const outputPaths: string[] = [];

  for (let i = 0; i < safeCount; i += 1) {
    const t = Number(
      (((i + 0.5) / safeCount) * Math.max(0.2, probe.durationSec)).toFixed(2)
    );
    const framePath = path.join(outputDir, `frame_${String(i + 1).padStart(2, '0')}.jpg`);
    await execFileAsync(
      'ffmpeg',
      [
        '-y',
        '-hide_banner',
        '-loglevel',
        'error',
        '-ss',
        String(t),
        '-i',
        inputPath,
        '-vframes',
        '1',
        '-vf',
        'scale=640:-2',
        '-q:v',
        '4',
        framePath,
      ],
      { timeout: 15_000 }
    );
    if (fs.existsSync(framePath)) {
      outputPaths.push(framePath);
    }
  }
  return outputPaths;
}

function runFfmpegProcess(
  args: string[],
  options: {
    signal?: AbortSignal;
    onStderrLine?: (line: string) => void;
    onStdoutLine?: (line: string) => void;
  } = {}
): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn('ffmpeg', args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stderrAcc = '';
    let stdoutBuf = '';
    let stderrBuf = '';
    let aborted = false;

    const onAbort = () => {
      aborted = true;
      child.kill('SIGTERM');
      setTimeout(() => {
        if (!child.killed) child.kill('SIGKILL');
      }, 1500).unref();
    };

    if (options.signal) {
      if (options.signal.aborted) {
        onAbort();
      } else {
        options.signal.addEventListener('abort', onAbort, { once: true });
      }
    }

    child.stdout.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf-8');
      stdoutBuf += text;
      const lines = stdoutBuf.split(/\r?\n/);
      stdoutBuf = lines.pop() ?? '';
      for (const line of lines) {
        options.onStdoutLine?.(line);
      }
    });

    child.stderr.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf-8');
      stderrAcc += text;
      if (stderrAcc.length > 64_000) {
        stderrAcc = stderrAcc.slice(-64_000);
      }
      stderrBuf += text;
      const lines = stderrBuf.split(/\r?\n/);
      stderrBuf = lines.pop() ?? '';
      for (const line of lines) {
        options.onStderrLine?.(line);
      }
    });

    child.on('error', (err) => {
      options.signal?.removeEventListener('abort', onAbort);
      reject(err);
    });

    child.on('close', (code) => {
      options.signal?.removeEventListener('abort', onAbort);
      if (stdoutBuf.trim()) options.onStdoutLine?.(stdoutBuf);
      if (stderrBuf.trim()) options.onStderrLine?.(stderrBuf);

      if (aborted) {
        const abortErr = new Error('Operação FFmpeg cancelada.');
        abortErr.name = 'AbortError';
        reject(abortErr);
        return;
      }

      if (code !== 0) {
        const tail = stderrAcc.trim().split('\n').slice(-8).join('\n');
        reject(new Error(`FFmpeg falhou (código ${code}): ${tail || 'erro desconhecido'}`));
        return;
      }

      resolve(stderrAcc);
    });
  });
}

export async function extractAudioWav(
  inputPath: string,
  outputWavPath: string,
  signal?: AbortSignal
): Promise<void> {
  fs.mkdirSync(path.dirname(outputWavPath), { recursive: true });
  await runFfmpegProcess(
    [
      '-y',
      '-i',
      inputPath,
      '-vn',
      '-acodec',
      'pcm_s16le',
      '-ar',
      '16000',
      '-ac',
      '1',
      outputWavPath,
    ],
    { signal }
  );
}

const SILENCE_CACHE_MAX = 64;
const silenceCache = new Map<
  string,
  {
    silences: SilenceRange[];
    speechSegments: SpeechRange[];
    durationSec: number;
  }
>();

export function clearSilenceCache(): void {
  silenceCache.clear();
}

export async function detectSilences(
  inputPath: string,
  options: { noiseDb?: number; minDurationSec?: number; signal?: AbortSignal } = {}
): Promise<{
  silences: SilenceRange[];
  speechSegments: SpeechRange[];
  durationSec: number;
}> {
  const noiseDb = options.noiseDb ?? -32;
  const minDurationSec = options.minDurationSec ?? 0.45;

  let cacheKey: string | null = null;
  try {
    const st = fs.statSync(inputPath);
    cacheKey = `${inputPath}|${st.mtimeMs}|${st.size}|${noiseDb}|${minDurationSec}`;
    const cached = silenceCache.get(cacheKey);
    if (cached) {
      // Refresh LRU ordering
      silenceCache.delete(cacheKey);
      silenceCache.set(cacheKey, cached);
      return cached;
    }
  } catch {
    // Proceed without cache
  }

  const probe = await probeMedia(inputPath);
  const durationSec = probe.durationSec;

  if (!probe.hasAudio) {
    const emptyResult = {
      silences: [],
      speechSegments:
        durationSec > 0 ? [{ startSec: 0, endSec: durationSec, durationSec }] : [],
      durationSec,
    };
    if (cacheKey) {
      silenceCache.set(cacheKey, emptyResult);
      if (silenceCache.size > SILENCE_CACHE_MAX) {
        const oldest = silenceCache.keys().next().value;
        if (oldest) silenceCache.delete(oldest);
      }
    }
    return emptyResult;
  }

  const stderr = await runFfmpegProcess(
    [
      '-hide_banner',
      '-i',
      inputPath,
      '-af',
      `silencedetect=noise=${noiseDb}dB:d=${minDurationSec}`,
      '-f',
      'null',
      '-',
    ],
    { signal: options.signal }
  );

  const silences: SilenceRange[] = [];
  let pendingStart: number | null = null;

  for (const line of stderr.split(/\r?\n/)) {
    const startMatch = /silence_start:\s*([0-9.]+)/.exec(line);
    if (startMatch) {
      pendingStart = Number.parseFloat(startMatch[1]);
      continue;
    }
    const endMatch = /silence_end:\s*([0-9.]+)\s*\|\s*silence_duration:\s*([0-9.]+)/.exec(
      line
    );
    if (endMatch) {
      const endSec = Number.parseFloat(endMatch[1]);
      const dur = Number.parseFloat(endMatch[2]);
      const startSec = pendingStart !== null ? pendingStart : Math.max(0, endSec - dur);
      silences.push({
        startSec: Number(startSec.toFixed(3)),
        endSec: Number(endSec.toFixed(3)),
        durationSec: Number(dur.toFixed(3)),
      });
      pendingStart = null;
    }
  }

  if (pendingStart !== null && durationSec > pendingStart) {
    silences.push({
      startSec: Number(pendingStart.toFixed(3)),
      endSec: Number(durationSec.toFixed(3)),
      durationSec: Number((durationSec - pendingStart).toFixed(3)),
    });
  }

  const speechSegments: SpeechRange[] = [];
  let cursor = 0;
  for (const silence of silences) {
    if (silence.startSec - cursor >= 0.25) {
      speechSegments.push({
        startSec: Number(cursor.toFixed(3)),
        endSec: Number(silence.startSec.toFixed(3)),
        durationSec: Number((silence.startSec - cursor).toFixed(3)),
      });
    }
    cursor = Math.max(cursor, silence.endSec);
  }
  if (durationSec - cursor >= 0.25) {
    speechSegments.push({
      startSec: Number(cursor.toFixed(3)),
      endSec: Number(durationSec.toFixed(3)),
      durationSec: Number((durationSec - cursor).toFixed(3)),
    });
  }

  const result = { silences, speechSegments, durationSec };
  if (cacheKey) {
    silenceCache.set(cacheKey, result);
    if (silenceCache.size > SILENCE_CACHE_MAX) {
      const oldest = silenceCache.keys().next().value;
      if (oldest) silenceCache.delete(oldest);
    }
  }
  return result;
}

function getAspectDimensions(
  ratio: '9:16' | '16:9' | '1:1',
  quality: RenderQualityPreset = 'standard',
  anchorX = 0.5,
  dynamicCropXExpr?: string
): {
  width: number;
  height: number;
  vf: string;
} {
  const isDraft = quality === 'draft';
  const clampedAnchor = Math.max(0.1, Math.min(0.9, Number.isFinite(anchorX) ? anchorX : 0.5)).toFixed(3);
  if (ratio === '16:9') {
    const w = isDraft ? 1280 : 1920;
    const h = isDraft ? 720 : 1080;
    return {
      width: w,
      height: h,
      vf: `scale=${w}:${h}:force_original_aspect_ratio=decrease,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2,setsar=1`,
    };
  }
  if (ratio === '1:1') {
    const s = isDraft ? 720 : 1080;
    const xExpr =
      dynamicCropXExpr ??
      `max(0,min(iw-${s},round(iw*${clampedAnchor}-${s}/2)))`;
    return {
      width: s,
      height: s,
      vf: `scale=${s}:${s}:force_original_aspect_ratio=increase,crop=${s}:${s}:x='${xExpr}':y='(ih-${s})/2',setsar=1`,
    };
  }
  const w = isDraft ? 720 : 1080;
  const h = isDraft ? 1280 : 1920;
  const xExpr =
    dynamicCropXExpr ??
    `max(0,min(iw-${w},round(iw*${clampedAnchor}-${w}/2)))`;
  return {
    width: w,
    height: h,
    vf: `scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h}:x='${xExpr}':y='(ih-${h})/2',setsar=1`,
  };
}

function getColorGradeFilter(preset?: ColorGradePreset): string | null {
  switch (preset) {
    case 'clean_punch':
      return 'eq=contrast=1.06:saturation=1.08:brightness=0.01';
    case 'film_warm':
      return 'eq=contrast=1.04:saturation=0.94:gamma_r=1.04:gamma_b=0.96';
    case 'moody_cinema':
      return 'eq=contrast=1.10:saturation=0.84:brightness=-0.03,vignette=PI/6';
    default:
      return null;
  }
}

function toFfmpegHexColor(hex?: string): string {
  const clean = (hex || '#E85D2A').replace(/^#/, '').trim();
  const norm = clean.length === 6 ? clean : 'E85D2A';
  return `0x${norm}@0.85`;
}

function buildCameraMoveFilter(
  move: CameraMove | undefined,
  w: number,
  h: number,
  durationSec: number
): string | null {
  if (!move || move === 'static') return null;
  const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);
  const tw = even(w);
  const th = even(h);
  const safeDur = Math.max(0.5, durationSec).toFixed(3);
  switch (move) {
    case 'pan_right':
      return `scale=${even(tw * 1.12)}:${even(th * 1.12)},crop=${tw}:${th}:x='(iw-ow)*min(1,t/${safeDur})':y='(ih-oh)/2',setsar=1`;
    case 'pan_left':
      return `scale=${even(tw * 1.12)}:${even(th * 1.12)},crop=${tw}:${th}:x='(iw-ow)*(1-min(1,t/${safeDur}))':y='(ih-oh)/2',setsar=1`;
    case 'handheld':
      return `scale=${even(tw * 1.06)}:${even(th * 1.06)},crop=${tw}:${th}:x='(iw-ow)/2+sin(t*6.5)*${Math.max(4, Math.round(tw * 0.008))}':y='(ih-oh)/2+cos(t*4.7)*${Math.max(3, Math.round(th * 0.006))}',setsar=1`;
    case 'dolly_in':
      return `fps=30,zoompan=z='min(1.12,1+0.0018*on)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=1:s=${tw}x${th}:fps=30,setsar=1`;
    default:
      return null;
  }
}

export async function renderClip(
  options: FfmpegRenderOptions,
  onProgress?: (pct: number, telemetry?: FfmpegProgressTelemetry) => void
): Promise<FfmpegRenderResult> {
  fs.mkdirSync(path.dirname(options.outputPath), { recursive: true });
  const ratio = options.aspectRatio ?? '9:16';
  const quality: RenderQualityPreset = options.renderQuality ?? 'standard';
  let resolvedAnchorX =
    typeof options.reframeAnchorX === 'number' && Number.isFinite(options.reframeAnchorX)
      ? options.reframeAnchorX
      : 0.5;
  let dynamicCropXExpr = options.reframeCropXExpr;
  if (
    options.autoReframe &&
    options.reframeAnchorX === undefined &&
    !options.reframeCropXExpr &&
    !options.keepOriginalAspect &&
    ratio !== '16:9' &&
    options.inputPath
  ) {
    const track = await detectDynamicReframeTrack(options.inputPath, 1.0);
    resolvedAnchorX = track.avgAnchorX;
    if (track.isDynamic) {
      const targetW =
        ratio === '1:1'
          ? quality === 'draft'
            ? 720
            : 1080
          : quality === 'draft'
            ? 720
            : 1080;
      dynamicCropXExpr = buildDynamicCropXExpr(track.keyframes, targetW);
    }
  }
  const dim = getAspectDimensions(ratio, quality, resolvedAnchorX, dynamicCropXExpr);

  let usedSubtitles = false;
  let usedMotionGraphics = false;
  let removedSilenceCount = 0;
  let warning: string | undefined;
  let hasAudioStream = true;
  let targetDurationSec = options.durationSec ?? 4;
  let speechSegments: SpeechRange[] = [];
  let sourceWidth: number | null = null;
  let sourceHeight: number | null = null;

  const args: string[] = ['-y', '-hide_banner'];
  const complexParts: string[] = [];
  let nextInputIdx = 0;
  let videoLabel = '';
  let audioLabel = '';

  const hasMotionAss = Boolean(options.motionAssPath && fs.existsSync(options.motionAssPath));
  const hasSubtitleFile = Boolean(options.subtitlePath && fs.existsSync(options.subtitlePath));
  const hasCommercialOverlay = Boolean(
    options.commercialOverlayPath && fs.existsSync(options.commercialOverlayPath)
  );
  const hasKeepRanges = Boolean(options.keepRanges && options.keepRanges.length > 0);
  const gradeFilter = getColorGradeFilter(options.colorGrade);
  const hasCameraMove = Boolean(options.cameraMove && options.cameraMove !== 'static');
  const hasVoiceover = Boolean(options.voiceoverPath && fs.existsSync(options.voiceoverPath));
  const hasBgMusic = Boolean(options.bgMusicPath && fs.existsSync(options.bgMusicPath));

  if (options.inputPath) {
    const probe = await probeMedia(options.inputPath);
    if (!probe.hasVideo) {
      throw new Error('O arquivo de entrada não contém faixa de vídeo.');
    }
    hasAudioStream = probe.hasAudio;
    sourceWidth = probe.width;
    sourceHeight = probe.height;

    const totalDur = probe.durationSec > 0 ? probe.durationSec : 10;
    const rawStart = options.startSec ?? 0;
    const safeStart = Math.max(0, Math.min(rawStart, Math.max(0, totalDur - 0.5)));
    const rawEnd =
      options.endSec !== undefined
        ? options.endSec
        : options.durationSec !== undefined
          ? safeStart + options.durationSec
          : totalDur;
    const safeEnd = Math.max(safeStart + 0.5, Math.min(rawEnd, totalDur));
    targetDurationSec = Math.max(0.5, safeEnd - safeStart);

    // Lossless stream-copy fast path when no filters/overlays/re-framing/audio transforms are needed
    const ratioMatchesTarget =
      sourceWidth !== null &&
      sourceHeight !== null &&
      sourceHeight > 0 &&
      Math.abs(sourceWidth / sourceHeight - dim.width / dim.height) /
        (dim.width / dim.height) <=
        0.02;
    const canStreamCopy =
      quality !== 'draft' &&
      !options.removeSilences &&
      !hasKeepRanges &&
      !hasMotionAss &&
      !hasCommercialOverlay &&
      !hasSubtitleFile &&
      !options.progressBar &&
      !options.normalizeAudio &&
      !options.voiceEnhance &&
      !options.autoReframe &&
      !options.fadeInOut &&
      !gradeFilter &&
      !hasCameraMove &&
      !hasVoiceover &&
      !hasBgMusic &&
      (options.keepOriginalAspect === true || ratioMatchesTarget);

    if (canStreamCopy) {
      onProgress?.(10);
      await runFfmpegProcess(
        [
          '-y',
          '-hide_banner',
          '-ss',
          safeStart.toFixed(3),
          '-t',
          targetDurationSec.toFixed(3),
          '-i',
          options.inputPath,
          '-c',
          'copy',
          '-movflags',
          '+faststart',
          '-progress',
          'pipe:1',
          '-nostats',
          options.outputPath,
        ],
        { signal: options.signal }
      );
      const stat = fs.statSync(options.outputPath);
      const finalProbe = await probeMedia(options.outputPath).catch(() => null);
      onProgress?.(100);
      return {
        outputPath: options.outputPath,
        durationSec: Number((finalProbe?.durationSec ?? targetDurationSec).toFixed(2)),
        sizeBytes: stat.size,
        usedSubtitles: false,
        usedMotionGraphics: false,
        usedStreamCopy: true,
        removedSilenceCount: 0,
        encoder: 'copy',
      };
    }

    // Explicit transcript-driven keepRanges take precedence over silence detection
    if (hasKeepRanges && options.keepRanges) {
      const normalized = options.keepRanges
        .map((r) => ({
          startSec: Math.max(0, Math.max(r.startSec, safeStart) - safeStart),
          endSec: Math.min(targetDurationSec, Math.min(r.endSec, safeEnd) - safeStart),
        }))
        .filter((r) => r.endSec - r.startSec >= 0.15)
        .sort((a, b) => a.startSec - b.startSec)
        .slice(0, 60);

      if (normalized.length > 0) {
        speechSegments = normalized.map((s) => ({
          startSec: Number(s.startSec.toFixed(3)),
          endSec: Number(s.endSec.toFixed(3)),
          durationSec: Number((s.endSec - s.startSec).toFixed(3)),
        }));
        targetDurationSec = Number(
          speechSegments.reduce((acc, s) => acc + s.durationSec, 0).toFixed(3)
        );
      }
    } else if (options.removeSilences && probe.hasAudio) {
      // Real silence detection (jump cuts) with human breath padding & segment merging
      try {
        const noiseDb = options.silenceNoiseDb ?? -32;
        const minDurationSec = options.minSilenceSec ?? 0.45;
        const padSec = Math.max(0, Math.min(0.35, options.speechPadSec ?? 0.08));

        const detected = await detectSilences(options.inputPath, {
          noiseDb,
          minDurationSec,
          signal: options.signal,
        });

        const rawSpeech = detected.speechSegments
          .map((s) => ({
            startSec: Math.max(0, Math.max(s.startSec, safeStart) - safeStart - padSec),
            endSec: Math.min(
              targetDurationSec,
              Math.min(s.endSec, safeEnd) - safeStart + padSec * 1.35
            ),
          }))
          .filter((s) => s.endSec - s.startSec >= 0.25)
          .sort((a, b) => a.startSec - b.startSec);

        // Merge overlapping or near-touching speech segments (< 0.12s gap)
        const merged: Array<{ startSec: number; endSec: number }> = [];
        for (const seg of rawSpeech) {
          const prev = merged[merged.length - 1];
          if (prev && seg.startSec - prev.endSec < 0.12) {
            prev.endSec = Math.max(prev.endSec, seg.endSec);
          } else {
            merged.push({ ...seg });
          }
        }
        const clipped = merged.slice(0, 30);

        if (clipped.length > 0 && detected.silences.length > 0) {
          const totalSpeech = clipped.reduce((acc, s) => acc + (s.endSec - s.startSec), 0);
          if (totalSpeech >= 0.5 && totalSpeech < targetDurationSec - 0.12) {
            speechSegments = clipped.map((s) => ({
              startSec: Number(s.startSec.toFixed(3)),
              endSec: Number(s.endSec.toFixed(3)),
              durationSec: Number((s.endSec - s.startSec).toFixed(3)),
            }));
            removedSilenceCount = detected.silences.length;
            targetDurationSec = Number(totalSpeech.toFixed(3));
          }
        }
      } catch {
        // Proceed without jump cuts if silence detection fails
      }
    }

    const inputIdx = nextInputIdx++;
    args.push(
      '-ss',
      safeStart.toFixed(3),
      '-t',
      Math.max(0.5, safeEnd - safeStart).toFixed(3),
      '-i',
      options.inputPath
    );

    if (speechSegments.length > 0 && hasAudioStream) {
      const concatInputs: string[] = [];
      for (const [idx, seg] of speechSegments.entries()) {
        const segDur = Math.max(0.1, seg.endSec - seg.startSec);
        const fadeOutStart = Math.max(0, segDur - 0.015).toFixed(3);
        const punchFilter =
          options.punchInCuts &&
          idx % 2 === 1 &&
          sourceWidth !== null &&
          sourceHeight !== null &&
          sourceWidth > 0 &&
          sourceHeight > 0
            ? `,scale=${Math.round((sourceWidth * 1.07) / 2) * 2}:${Math.round((sourceHeight * 1.07) / 2) * 2},crop=${sourceWidth}:${sourceHeight},setsar=1`
            : ',setsar=1';

        complexParts.push(
          `[${inputIdx}:v]trim=start=${seg.startSec}:end=${seg.endSec},setpts=PTS-STARTPTS${punchFilter}[v${idx}]`
        );
        complexParts.push(
          `[${inputIdx}:a]atrim=start=${seg.startSec}:end=${seg.endSec},asetpts=PTS-STARTPTS,afade=t=in:st=0:d=0.015,afade=t=out:st=${fadeOutStart}:d=0.015[a${idx}]`
        );
        concatInputs.push(`[v${idx}][a${idx}]`);
      }
      complexParts.push(
        `${concatInputs.join('')}concat=n=${speechSegments.length}:v=1:a=1[vcat][acat]`
      );
      videoLabel = '[vcat]';
      audioLabel = '[acat]';
    } else {
      videoLabel = `[${inputIdx}:v]`;
      audioLabel = hasAudioStream ? `[${inputIdx}:a]` : '';
    }
  } else if (options.syntheticCard) {
    const dur = Math.max(1, Math.min(options.durationSec ?? 4, 60));
    targetDurationSec = dur;
    const vidIdx = nextInputIdx++;
    args.push('-f', 'lavfi', '-i', `color=c=#0D0E10:s=${dim.width}x${dim.height}:r=30:d=${dur}`);
    const audIdx = nextInputIdx++;
    args.push('-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=stereo');
    videoLabel = `[${vidIdx}:v]`;
    audioLabel = `[${audIdx}:a]`;
    hasAudioStream = true;
  } else {
    throw new Error('Nenhum vídeo de entrada especificado para renderização.');
  }

  const encoder = await detectPreferredVideoEncoder();

  // Video filter chain
  const vFilters: string[] = [];
  if (options.inputPath && !options.keepOriginalAspect) {
    vFilters.push(dim.vf);
  }

  const outW = options.keepOriginalAspect && sourceWidth ? sourceWidth : dim.width;
  const outH = options.keepOriginalAspect && sourceHeight ? sourceHeight : dim.height;
  const camFilter = buildCameraMoveFilter(options.cameraMove, outW, outH, targetDurationSec);
  if (camFilter) {
    vFilters.push(camFilter);
  }

  if (gradeFilter) {
    vFilters.push(gradeFilter);
  }

  if (options.progressBar) {
    const safeDur = Math.max(0.5, targetDurationSec).toFixed(2);
    const barColor = toFfmpegHexColor(options.accentHex);
    vFilters.push(
      `drawbox=x=0:y=0:w='iw*min(1,t/${safeDur})':h=4:color=${barColor}:t=fill`
    );
  }

  if (options.fadeInOut && targetDurationSec >= 1.2) {
    const outStart = Math.max(0.25, targetDurationSec - 0.25).toFixed(3);
    vFilters.push(`fade=t=in:st=0:d=0.25,fade=t=out:st=${outStart}:d=0.25`);
  }

  if (hasMotionAss && options.motionAssPath) {
    if (await hasAssFilter()) {
      vFilters.push(`ass='${escapeFilterPath(options.motionAssPath)}'`);
      usedMotionGraphics = true;
    } else {
      warning = 'Filtro ass (libass) ausente no FFmpeg; exportado sem motion graphics.';
    }
  } else if (hasSubtitleFile && options.subtitlePath) {
    if (await hasSubtitlesFilter()) {
      const escaped = escapeFilterPath(options.subtitlePath);
      vFilters.push(
        `subtitles='${escaped}':force_style='FontSize=20,PrimaryColour=&H00FFFFFF,OutlineColour=&H00000000,Outline=2,Alignment=2,MarginV=48'`
      );
      usedSubtitles = true;
    } else {
      warning = 'Filtro subtitles (libass) ausente no FFmpeg; vídeo exportado sem legendas.';
    }
  }

  if (vFilters.length > 0) {
    complexParts.push(`${videoLabel}${vFilters.join(',')}[vout]`);
    videoLabel = '[vout]';
  }

  // Optional 2x-supersampled commercial RGBA PNG overlay (slide-in animation)
  if (hasCommercialOverlay && options.commercialOverlayPath) {
    const ovIdx = nextInputIdx++;
    args.push('-loop', '1', '-i', options.commercialOverlayPath);
    const ovStart = Math.max(0, options.commercialOverlayStartSec ?? 0.1).toFixed(3);
    const ovEnd = Math.max(
      Number(ovStart) + 0.5,
      Math.min(targetDurationSec, options.commercialOverlayEndSec ?? Math.min(3.5, targetDurationSec))
    ).toFixed(3);
    complexParts.push(
      `${videoLabel}[${ovIdx}:v]overlay=x=0:y='if(lt(t-${ovStart},0.28),(1-(t-${ovStart})/0.28)*24,0)':shortest=1:enable='between(t,${ovStart},${ovEnd})'[vov]`
    );
    videoLabel = '[vov]';
    usedMotionGraphics = true;
  }

  // Optional voiceover track
  let voiceIdx: number | null = null;
  if (hasVoiceover && options.voiceoverPath) {
    voiceIdx = nextInputIdx++;
    args.push('-i', options.voiceoverPath);
  }

  // Optional background music with automatic sidechain ducking
  let bgIdx: number | null = null;
  if (hasBgMusic && options.bgMusicPath) {
    bgIdx = nextInputIdx++;
    args.push('-stream_loop', '-1', '-i', options.bgMusicPath);
  }

  if (voiceIdx !== null && bgIdx !== null) {
    const vol = Math.max(0.05, Math.min(0.6, options.bgMusicVolume ?? 0.18));
    complexParts.push(
      `[${bgIdx}:a]volume=${vol.toFixed(2)},atrim=0:${targetDurationSec.toFixed(3)}[bg]`,
      `[${voiceIdx}:a]atrim=0:${targetDurationSec.toFixed(3)},asplit=2[vo_sc][vo_mix]`,
      `[bg][vo_sc]sidechaincompress=threshold=0.05:ratio=6:attack=50:release=300[bgduck]`,
      `[vo_mix][bgduck]amix=inputs=2:duration=first:dropout_transition=2[amixed]`
    );
    audioLabel = '[amixed]';
    hasAudioStream = true;
  } else if (voiceIdx !== null) {
    complexParts.push(`[${voiceIdx}:a]atrim=0:${targetDurationSec.toFixed(3)}[amixed]`);
    audioLabel = '[amixed]';
    hasAudioStream = true;
  } else if (bgIdx !== null && audioLabel) {
    const vol = Math.max(0.05, Math.min(0.6, options.bgMusicVolume ?? 0.18));
    complexParts.push(
      `[${bgIdx}:a]volume=${vol.toFixed(2)},atrim=0:${targetDurationSec.toFixed(3)}[bg]`,
      `${audioLabel}asplit=2[sp_sc][sp_mix]`,
      `[bg][sp_sc]sidechaincompress=threshold=0.05:ratio=6:attack=50:release=300[bgduck]`,
      `[sp_mix][bgduck]amix=inputs=2:duration=first:dropout_transition=2[amixed]`
    );
    audioLabel = '[amixed]';
  }

  // Optional audio fade in/out + Studio Voice cleanup (highpass + FFT denoise + compressor) + loudness (-14 LUFS)
  if (audioLabel && options.fadeInOut && targetDurationSec >= 1.2) {
    const outStart = Math.max(0.25, targetDurationSec - 0.25).toFixed(3);
    complexParts.push(
      `${audioLabel}afade=t=in:st=0:d=0.25,afade=t=out:st=${outStart}:d=0.25[afaded]`
    );
    audioLabel = '[afaded]';
  }

  if (audioLabel && options.voiceEnhance) {
    complexParts.push(
      `${audioLabel}highpass=f=80,afftdn=nf=-25:tn=1,acompressor=threshold=-20dB:ratio=3:attack=10:release=120[aclean]`
    );
    audioLabel = '[aclean]';
  }

  if (audioLabel && options.normalizeAudio) {
    complexParts.push(`${audioLabel}loudnorm=I=-14:TP=-1.5:LRA=11[anorm]`);
    audioLabel = '[anorm]';
  }

  if (complexParts.length > 0) {
    const toMapSpec = (label: string) =>
      /^\[\d+:[va]\]$/.test(label) ? label.slice(1, -1) : label;
    args.push('-filter_complex', complexParts.join(';'));
    args.push('-map', toMapSpec(videoLabel));
    if (audioLabel && hasAudioStream) {
      args.push('-map', toMapSpec(audioLabel));
    }
  }

  args.push('-t', targetDurationSec.toFixed(3));
  args.push('-c:v', encoder);
  if (encoder === 'libx264') {
    if (quality === 'draft') {
      args.push('-preset', 'ultrafast', '-crf', '27');
    } else if (quality === 'master') {
      args.push('-preset', 'medium', '-crf', '18');
    } else {
      args.push('-preset', 'veryfast', '-crf', '22');
    }
  }
  args.push('-pix_fmt', 'yuv420p');

  if (hasAudioStream) {
    const audioBitrate = quality === 'draft' ? '96k' : quality === 'master' ? '192k' : '128k';
    args.push('-c:a', 'aac', '-b:a', audioBitrate);
  }

  args.push('-movflags', '+faststart', '-progress', 'pipe:1', '-nostats', options.outputPath);

  let lastPct = 5;
  let curFps: number | null = null;
  let curSpeed: string | null = null;
  let curTimeSec = 0;
  onProgress?.(lastPct, { currentTimeSec: 0, fps: null, speed: null });

  await runFfmpegProcess(args, {
    signal: options.signal,
    onStdoutLine: (line) => {
      if (line.startsWith('fps=')) {
        const val = Number.parseFloat(line.slice('fps='.length));
        if (Number.isFinite(val) && val >= 0) curFps = Number(val.toFixed(1));
      } else if (line.startsWith('speed=')) {
        const val = line.slice('speed='.length).trim();
        if (val && val !== 'N/A') curSpeed = val;
      } else if (line.startsWith('out_time_us=')) {
        const us = Number.parseInt(line.slice('out_time_us='.length), 10);
        if (Number.isFinite(us) && targetDurationSec > 0) {
          curTimeSec = Number(Math.min(targetDurationSec, Math.max(0, us / 1_000_000)).toFixed(2));
          const pct = Math.min(
            98,
            Math.max(5, Math.round((us / 1_000_000 / targetDurationSec) * 100))
          );
          if (pct >= lastPct + 3 || pct === 98) {
            lastPct = pct;
            onProgress?.(pct, {
              currentTimeSec: curTimeSec,
              fps: curFps,
              speed: curSpeed,
            });
          }
        }
      }
    },
  });

  const stat = fs.statSync(options.outputPath);
  const finalProbe = await probeMedia(options.outputPath).catch(() => null);
  onProgress?.(100, {
    currentTimeSec: Number((finalProbe?.durationSec ?? targetDurationSec).toFixed(2)),
    fps: curFps,
    speed: curSpeed,
  });

  return {
    outputPath: options.outputPath,
    durationSec: Number((finalProbe?.durationSec ?? targetDurationSec).toFixed(2)),
    sizeBytes: stat.size,
    usedSubtitles,
    usedMotionGraphics,
    usedStreamCopy: false,
    removedSilenceCount,
    encoder,
    warning,
  };
}

export async function extractLastFrame(
  inputPath: string,
  outputPath: string
): Promise<boolean> {
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  const probe = await probeMedia(inputPath);
  if (!probe.hasVideo || probe.durationSec <= 0) {
    return false;
  }

  let videoDur = probe.durationSec;
  try {
    const { stdout } = await execFileAsync(
      'ffprobe',
      [
        '-v',
        'error',
        '-select_streams',
        'v:0',
        '-show_entries',
        'stream=duration',
        '-of',
        'csv=p=0',
        inputPath,
      ],
      { timeout: 10_000 }
    );
    const parsed = Number.parseFloat(stdout.trim());
    if (Number.isFinite(parsed) && parsed > 0) {
      videoDur = parsed;
    }
  } catch {
    // Fall back to container duration
  }

  const hasNonEmptyOutput = () =>
    fs.existsSync(outputPath) && fs.statSync(outputPath).size > 0;

  const attempts: string[][] = [
    [
      '-ss',
      String(Number(Math.max(0, videoDur - 0.15).toFixed(2))),
      '-i',
      inputPath,
      '-map',
      '0:v:0',
      '-frames:v',
      '1',
      '-q:v',
      '2',
      outputPath,
    ],
    [
      '-ss',
      String(Number(Math.max(0, videoDur - 0.5).toFixed(2))),
      '-i',
      inputPath,
      '-map',
      '0:v:0',
      '-frames:v',
      '1',
      '-q:v',
      '2',
      outputPath,
    ],
    [
      '-i',
      inputPath,
      '-map',
      '0:v:0',
      '-update',
      '1',
      '-q:v',
      '2',
      outputPath,
    ],
  ];

  for (const tailArgs of attempts) {
    try {
      await execFileAsync(
        'ffmpeg',
        ['-y', '-hide_banner', '-loglevel', 'error', ...tailArgs],
        { timeout: 15_000 }
      );
      if (hasNonEmptyOutput()) {
        return true;
      }
    } catch {
      // Try next fallback
    }
  }
  return false;
}

export interface StitchClipsOptions {
  inputs: string[];
  outputPath: string;
  aspectRatio?: '9:16' | '16:9' | '1:1';
  transition?: FlowTransition;
  quality?: RenderQualityPreset;
  signal?: AbortSignal;
}

export interface StitchClipsResult {
  outputPath: string;
  durationSec: number;
  sizeBytes: number;
  clipCount: number;
}

export async function stitchClips(
  options: StitchClipsOptions
): Promise<StitchClipsResult> {
  if (!options.inputs || options.inputs.length === 0) {
    throw new Error('Selecione ao menos um clipe para costurar a sequência.');
  }
  fs.mkdirSync(path.dirname(options.outputPath), { recursive: true });

  const ratio = options.aspectRatio ?? '9:16';
  const quality = options.quality ?? 'standard';
  const dim = getAspectDimensions(ratio, quality);
  const transition = options.transition ?? 'cut';

  const probes = await Promise.all(
    options.inputs.map(async (filePath) => ({
      filePath,
      probe: await probeMedia(filePath),
    }))
  );

  const args: string[] = ['-y', '-hide_banner'];
  const complexParts: string[] = [];
  const concatPairs: string[] = [];
  let nextIdx = 0;

  for (let i = 0; i < probes.length; i += 1) {
    const { filePath, probe } = probes[i];
    if (!probe.hasVideo) {
      throw new Error(`Clipe sem faixa de vídeo: ${path.basename(filePath)}`);
    }
    const dur = Math.max(0.4, probe.durationSec || 1);
    const vIdx = nextIdx++;
    args.push('-i', filePath);

    const fadeParts =
      transition === 'fade' && dur >= 0.8
        ? `,fade=t=in:st=0:d=0.2,fade=t=out:st=${(dur - 0.2).toFixed(3)}:d=0.2`
        : '';
    complexParts.push(
      `[${vIdx}:v]${dim.vf},fps=30,format=yuv420p${fadeParts}[sv${i}]`
    );

    if (probe.hasAudio) {
      const afadeParts =
        transition === 'fade' && dur >= 0.8
          ? `,afade=t=in:st=0:d=0.2,afade=t=out:st=${(dur - 0.2).toFixed(3)}:d=0.2`
          : '';
      complexParts.push(
        `[${vIdx}:a]aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo,asetpts=PTS-STARTPTS${afadeParts}[sa${i}]`
      );
    } else {
      const sIdx = nextIdx++;
      args.push('-f', 'lavfi', '-t', dur.toFixed(3), '-i', 'anullsrc=r=44100:cl=stereo');
      complexParts.push(
        `[${sIdx}:a]aformat=sample_fmts=fltp:channel_layouts=stereo,asetpts=PTS-STARTPTS[sa${i}]`
      );
    }

    concatPairs.push(`[sv${i}][sa${i}]`);
  }

  complexParts.push(`${concatPairs.join('')}concat=n=${probes.length}:v=1:a=1[vout][aout]`);

  const encoder = await detectPreferredVideoEncoder();
  args.push(
    '-filter_complex',
    complexParts.join(';'),
    '-map',
    '[vout]',
    '-map',
    '[aout]',
    '-c:v',
    encoder
  );
  if (encoder === 'libx264') {
    if (quality === 'draft') args.push('-preset', 'ultrafast', '-crf', '27');
    else if (quality === 'master') args.push('-preset', 'medium', '-crf', '18');
    else args.push('-preset', 'veryfast', '-crf', '22');
  }
  args.push(
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    '-b:a',
    quality === 'master' ? '192k' : '128k',
    '-movflags',
    '+faststart',
    options.outputPath
  );

  await runFfmpegProcess(args, { signal: options.signal });

  const stat = fs.statSync(options.outputPath);
  const finalProbe = await probeMedia(options.outputPath).catch(() => null);
  return {
    outputPath: options.outputPath,
    durationSec: Number((finalProbe?.durationSec ?? 0).toFixed(2)),
    sizeBytes: stat.size,
    clipCount: probes.length,
  };
}
