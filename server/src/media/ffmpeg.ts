import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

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
  subtitlePath?: string | null;
  syntheticCard?: boolean;
  signal?: AbortSignal;
}

export interface FfmpegRenderResult {
  outputPath: string;
  durationSec: number;
  sizeBytes: number;
  usedSubtitles: boolean;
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

function escapeSubtitlesFilterPath(filePath: string): string {
  return filePath
    .replace(/\\/g, '/')
    .replace(/:/g, '\\:')
    .replace(/'/g, "\\'");
}

let cachedSubtitlesSupport: boolean | null = null;

export async function hasSubtitlesFilter(): Promise<boolean> {
  if (cachedSubtitlesSupport !== null) return cachedSubtitlesSupport;
  try {
    const { stdout } = await execFileAsync('ffmpeg', ['-hide_banner', '-filters'], {
      timeout: 3000,
    });
    cachedSubtitlesSupport = /\ssubtitles\s/.test(stdout);
  } catch {
    cachedSubtitlesSupport = false;
  }
  return cachedSubtitlesSupport;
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
        const tail = stderrAcc.trim().split('\n').slice(-6).join('\n');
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

export async function detectSilences(
  inputPath: string,
  options: { noiseDb?: number; minDurationSec?: number; signal?: AbortSignal } = {}
): Promise<{
  silences: SilenceRange[];
  speechSegments: SpeechRange[];
  durationSec: number;
}> {
  const noiseDb = options.noiseDb ?? -32;
  const minDurationSec = options.minDurationSec ?? 0.5;
  const probe = await probeMedia(inputPath);
  const durationSec = probe.durationSec;

  if (!probe.hasAudio) {
    return {
      silences: [],
      speechSegments:
        durationSec > 0 ? [{ startSec: 0, endSec: durationSec, durationSec }] : [],
      durationSec,
    };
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
    if (silence.startSec - cursor >= 0.3) {
      speechSegments.push({
        startSec: Number(cursor.toFixed(3)),
        endSec: Number(silence.startSec.toFixed(3)),
        durationSec: Number((silence.startSec - cursor).toFixed(3)),
      });
    }
    cursor = Math.max(cursor, silence.endSec);
  }
  if (durationSec - cursor >= 0.3) {
    speechSegments.push({
      startSec: Number(cursor.toFixed(3)),
      endSec: Number(durationSec.toFixed(3)),
      durationSec: Number((durationSec - cursor).toFixed(3)),
    });
  }

  return { silences, speechSegments, durationSec };
}

function getAspectDimensions(ratio: '9:16' | '16:9' | '1:1'): {
  width: number;
  height: number;
  vf: string;
} {
  if (ratio === '16:9') {
    return {
      width: 1920,
      height: 1080,
      vf: 'scale=1920:1080:force_original_aspect_ratio=decrease,pad=1920:1080:(ow-iw)/2:(oh-ih)/2,setsar=1',
    };
  }
  if (ratio === '1:1') {
    return {
      width: 1080,
      height: 1080,
      vf: 'scale=1080:1080:force_original_aspect_ratio=increase,crop=1080:1080,setsar=1',
    };
  }
  return {
    width: 1080,
    height: 1920,
    vf: 'scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,setsar=1',
  };
}

export async function renderClip(
  options: FfmpegRenderOptions,
  onProgress?: (pct: number) => void
): Promise<FfmpegRenderResult> {
  fs.mkdirSync(path.dirname(options.outputPath), { recursive: true });
  const ratio = options.aspectRatio ?? '9:16';
  const dim = getAspectDimensions(ratio);

  const filters: string[] = [];
  let usedSubtitles = false;
  let warning: string | undefined;

  const args: string[] = ['-y', '-hide_banner'];
  let targetDurationSec = options.durationSec ?? 4;

  if (options.inputPath) {
    const probe = await probeMedia(options.inputPath);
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

    args.push('-ss', safeStart.toFixed(3), '-i', options.inputPath, '-t', targetDurationSec.toFixed(3));
    if (probe.hasVideo) {
      filters.push(dim.vf);
    } else {
      throw new Error('O arquivo de entrada não contém faixa de vídeo.');
    }
  } else if (options.syntheticCard) {
    const dur = Math.max(1, Math.min(options.durationSec ?? 4, 60));
    targetDurationSec = dur;
    args.push(
      '-f',
      'lavfi',
      '-i',
      `color=c=#0D0E10:s=${dim.width}x${dim.height}:r=30:d=${dur}`,
      '-f',
      'lavfi',
      '-i',
      `anullsrc=r=44100:cl=stereo`,
      '-t',
      dur.toFixed(3)
    );
  } else {
    throw new Error('Nenhum vídeo de entrada especificado para renderização.');
  }

  if (options.subtitlePath && fs.existsSync(options.subtitlePath)) {
    const supported = await hasSubtitlesFilter();
    if (supported) {
      const escaped = escapeSubtitlesFilterPath(options.subtitlePath);
      filters.push(
        `subtitles='${escaped}':force_style='FontSize=20,PrimaryColour=&H00FFFFFF,OutlineColour=&H00000000,Outline=2,Alignment=2,MarginV=48'`
      );
      usedSubtitles = true;
    } else {
      warning = 'Filtro subtitles (libass) ausente no FFmpeg; vídeo exportado sem legendas queimadas.';
    }
  }

  if (filters.length > 0) {
    args.push('-vf', filters.join(','));
  }

  args.push(
    '-c:v',
    'libx264',
    '-preset',
    'veryfast',
    '-crf',
    '23',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    '-b:a',
    '128k',
    '-movflags',
    '+faststart',
    '-progress',
    'pipe:1',
    '-nostats',
    options.outputPath
  );

  let lastPct = 5;
  onProgress?.(lastPct);

  await runFfmpegProcess(args, {
    signal: options.signal,
    onStdoutLine: (line) => {
      if (line.startsWith('out_time_us=')) {
        const us = Number.parseInt(line.slice('out_time_us='.length), 10);
        if (Number.isFinite(us) && targetDurationSec > 0) {
          const pct = Math.min(98, Math.max(5, Math.round((us / 1_000_000 / targetDurationSec) * 100)));
          if (pct >= lastPct + 5 || pct === 98) {
            lastPct = pct;
            onProgress?.(pct);
          }
        }
      }
    },
  });

  const stat = fs.statSync(options.outputPath);
  onProgress?.(100);

  return {
    outputPath: options.outputPath,
    durationSec: Number(targetDurationSec.toFixed(2)),
    sizeBytes: stat.size,
    usedSubtitles,
    warning,
  };
}
