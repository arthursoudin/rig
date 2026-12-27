import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import type Database from 'better-sqlite3';
import { readRawSettings } from '../services/settingsStore.js';
import { probeMedia } from './ffmpeg.js';

const execFileAsync = promisify(execFile);

export interface TtsResult {
  backend: 'openai-tts' | 'edge-tts' | 'espeak';
  outputPath: string;
  durationSec: number;
  sizeBytes: number;
}

async function binaryExists(cmd: string): Promise<boolean> {
  try {
    await execFileAsync(cmd, ['--help'], { timeout: 2500 });
    return true;
  } catch {
    return false;
  }
}

export async function generateTtsAudio(options: {
  db: Database.Database;
  text: string;
  outputPath: string;
  voice?: string;
  signal?: AbortSignal;
}): Promise<TtsResult> {
  const cleanText = options.text.trim();
  if (!cleanText) {
    throw new Error('Texto vazio para geração de narração TTS.');
  }

  fs.mkdirSync(path.dirname(options.outputPath), { recursive: true });
  const settings = readRawSettings(options.db);
  const openAiKey = settings.byoa_providers.openai.apiKey?.trim();

  if (openAiKey) {
    const res = await fetch('https://api.openai.com/v1/audio/speech', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${openAiKey}`,
      },
      body: JSON.stringify({
        model: 'tts-1',
        voice: options.voice || 'alloy',
        input: cleanText.slice(0, 4000),
      }),
      signal: options.signal,
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`OpenAI TTS falhou (HTTP ${res.status}): ${errText.slice(0, 200)}`);
    }
    const buf = Buffer.from(await res.arrayBuffer());
    fs.writeFileSync(options.outputPath, buf);
    const probe = await probeMedia(options.outputPath).catch(() => null);
    return {
      backend: 'openai-tts',
      outputPath: options.outputPath,
      durationSec: probe?.durationSec ?? 0,
      sizeBytes: buf.byteLength,
    };
  }

  if (await binaryExists('edge-tts')) {
    const voice = options.voice || 'pt-BR-AntonioNeural';
    await execFileAsync(
      'edge-tts',
      ['--voice', voice, '--text', cleanText.slice(0, 4000), '--write-media', options.outputPath],
      { timeout: 60_000 }
    );
    const stat = fs.statSync(options.outputPath);
    const probe = await probeMedia(options.outputPath).catch(() => null);
    return {
      backend: 'edge-tts',
      outputPath: options.outputPath,
      durationSec: probe?.durationSec ?? 0,
      sizeBytes: stat.size,
    };
  }

  for (const bin of ['espeak-ng', 'espeak']) {
    if (await binaryExists(bin)) {
      await execFileAsync(
        bin,
        ['-v', options.voice || 'pt-br', '-w', options.outputPath, cleanText.slice(0, 2000)],
        { timeout: 30_000 }
      );
      const stat = fs.statSync(options.outputPath);
      const probe = await probeMedia(options.outputPath).catch(() => null);
      return {
        backend: 'espeak',
        outputPath: options.outputPath,
        durationSec: probe?.durationSec ?? 0,
        sizeBytes: stat.size,
      };
    }
  }

  throw new Error(
    'Nenhum motor TTS disponível. Configure uma chave OpenAI em Agentes & Motor ou instale edge-tts / espeak-ng no PC.'
  );
}
