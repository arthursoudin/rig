import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type Database from 'better-sqlite3';
import { readRawSettings } from '../services/settingsStore.js';
import { extractAudioWav } from './ffmpeg.js';

const execFileAsync = promisify(execFile);

export interface WhisperTranscriptSegment {
  startSec: number;
  endSec: number;
  text: string;
}

export interface TranscriptRecord {
  id: string;
  library_item_id: string | null;
  language: string | null;
  backend: 'whisper-cli' | 'whisper-python' | 'openai-whisper';
  full_text: string;
  segments: WhisperTranscriptSegment[];
  created_at: string;
}

export interface TranscribeAudioOptions {
  db: Database.Database;
  libraryItemId: string | null;
  inputMediaPath: string;
  language?: string;
  signal?: AbortSignal;
}

async function binaryExists(cmd: string): Promise<boolean> {
  try {
    await execFileAsync(cmd, ['--help'], { timeout: 2500 });
    return true;
  } catch {
    return false;
  }
}

async function runWhisperCpp(
  wavPath: string,
  modelPath: string,
  language?: string
): Promise<{ fullText: string; segments: WhisperTranscriptSegment[]; language: string | null }> {
  const outPrefix = path.join(os.tmpdir(), `rig-wcpp-${crypto.randomUUID()}`);
  const args = ['-m', modelPath, '-f', wavPath, '-oj', '-of', outPrefix];
  if (language) args.push('-l', language);

  try {
    await execFileAsync('whisper-cli', args, { timeout: 180_000 });
    const jsonPath = `${outPrefix}.json`;
    const parsed = JSON.parse(fs.readFileSync(jsonPath, 'utf-8')) as {
      result?: { language?: string };
      transcription?: Array<{
        offsets?: { from?: number; to?: number };
        text?: string;
      }>;
    };
    const segments: WhisperTranscriptSegment[] = (parsed.transcription ?? []).map((item) => ({
      startSec: Number(((item.offsets?.from ?? 0) / 1000).toFixed(2)),
      endSec: Number(((item.offsets?.to ?? 0) / 1000).toFixed(2)),
      text: (item.text ?? '').trim(),
    }));
    return {
      fullText: segments.map((s) => s.text).filter(Boolean).join(' '),
      segments,
      language: parsed.result?.language ?? language ?? null,
    };
  } finally {
    for (const ext of ['.json', '.txt', '.srt', '.vtt']) {
      const f = `${outPrefix}${ext}`;
      if (fs.existsSync(f)) {
        try {
          fs.unlinkSync(f);
        } catch {
          // Ignore cleanup errors
        }
      }
    }
  }
}

async function runPythonWhisper(
  wavPath: string,
  language?: string
): Promise<{ fullText: string; segments: WhisperTranscriptSegment[]; language: string | null }> {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rig-wpy-'));
  const args = [wavPath, '--output_format', 'json', '--output_dir', outDir];
  if (language) args.push('--language', language);

  try {
    await execFileAsync('whisper', args, { timeout: 180_000 });
    const baseName = path.basename(wavPath, path.extname(wavPath));
    const jsonPath = path.join(outDir, `${baseName}.json`);
    const parsed = JSON.parse(fs.readFileSync(jsonPath, 'utf-8')) as {
      text?: string;
      language?: string;
      segments?: Array<{ start?: number; end?: number; text?: string }>;
    };
    const segments: WhisperTranscriptSegment[] = (parsed.segments ?? []).map((s) => ({
      startSec: Number((s.start ?? 0).toFixed(2)),
      endSec: Number((s.end ?? 0).toFixed(2)),
      text: (s.text ?? '').trim(),
    }));
    return {
      fullText: (parsed.text ?? '').trim() || segments.map((s) => s.text).join(' '),
      segments,
      language: parsed.language ?? language ?? null,
    };
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
  }
}

async function runOpenAiWhisper(
  wavPath: string,
  apiKey: string,
  language?: string,
  signal?: AbortSignal
): Promise<{ fullText: string; segments: WhisperTranscriptSegment[]; language: string | null }> {
  const fileBytes = fs.readFileSync(wavPath);
  const form = new FormData();
  form.append('file', new Blob([fileBytes], { type: 'audio/wav' }), 'audio.wav');
  form.append('model', 'whisper-1');
  form.append('response_format', 'verbose_json');
  form.append('timestamp_granularities[]', 'segment');
  if (language) form.append('language', language);

  const response = await fetch('https://api.openai.com/v1/audio/transcriptions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
    },
    body: form,
    signal,
  });

  if (!response.ok) {
    const body = await response.text().catch(() => '');
    throw new Error(
      `OpenAI Whisper falhou (HTTP ${response.status}): ${body.slice(0, 240)}`
    );
  }

  const parsed = (await response.json()) as {
    text?: string;
    language?: string;
    segments?: Array<{ start?: number; end?: number; text?: string }>;
  };

  const segments: WhisperTranscriptSegment[] = (parsed.segments ?? []).map((s) => ({
    startSec: Number((s.start ?? 0).toFixed(2)),
    endSec: Number((s.end ?? 0).toFixed(2)),
    text: (s.text ?? '').trim(),
  }));

  return {
    fullText: (parsed.text ?? '').trim() || segments.map((s) => s.text).join(' '),
    segments,
    language: parsed.language ?? language ?? null,
  };
}

export async function transcribeAudio(
  options: TranscribeAudioOptions
): Promise<TranscriptRecord> {
  const tmpWav = path.join(os.tmpdir(), `rig-audio-${crypto.randomUUID()}.wav`);
  try {
    await extractAudioWav(options.inputMediaPath, tmpWav, options.signal);

    let backend: TranscriptRecord['backend'] | null = null;
    let result: {
      fullText: string;
      segments: WhisperTranscriptSegment[];
      language: string | null;
    } | null = null;

    const modelPath = process.env.RIG_WHISPER_MODEL;
    if (modelPath && fs.existsSync(modelPath) && (await binaryExists('whisper-cli'))) {
      backend = 'whisper-cli';
      result = await runWhisperCpp(tmpWav, modelPath, options.language);
    } else if (await binaryExists('whisper')) {
      backend = 'whisper-python';
      result = await runPythonWhisper(tmpWav, options.language);
    } else {
      const settings = readRawSettings(options.db);
      const openAiKey = settings.byoa_providers.openai.apiKey;
      if (openAiKey) {
        backend = 'openai-whisper';
        result = await runOpenAiWhisper(
          tmpWav,
          openAiKey,
          options.language,
          options.signal
        );
      }
    }

    if (!backend || !result) {
      throw new Error(
        'Whisper local não instalado e chave OpenAI não configurada em Agentes & Motor.'
      );
    }

    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    options.db
      .prepare(
        `INSERT INTO transcripts (id, library_item_id, language, backend, full_text, segments_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        options.libraryItemId,
        result.language,
        backend,
        result.fullText,
        JSON.stringify(result.segments),
        now
      );

    return {
      id,
      library_item_id: options.libraryItemId,
      language: result.language,
      backend,
      full_text: result.fullText,
      segments: result.segments,
      created_at: now,
    };
  } finally {
    if (fs.existsSync(tmpWav)) {
      try {
        fs.unlinkSync(tmpWav);
      } catch {
        // Ignore cleanup errors
      }
    }
  }
}
