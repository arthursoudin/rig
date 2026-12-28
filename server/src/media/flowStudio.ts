import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type Database from 'better-sqlite3';
import type { EventBus } from '../services/events.js';
import { readRawSettings } from '../services/settingsStore.js';
import type { EngineId, LibraryCategory, LibraryItem } from '../types.js';

export type FlowAssetKind =
  | 'storyboard_frame'
  | 'ingredient'
  | 'title_card'
  | 'moodboard';

export interface GenerateDesignAssetInput {
  db: Database.Database;
  storageDir: string;
  events: EventBus;
  engine: EngineId;
  kind: FlowAssetKind;
  prompt: string;
  title?: string;
  aspect?: '9:16' | '16:9' | '1:1';
  accentHex?: string;
}

export interface GenerateDesignAssetResult {
  ok: true;
  item: LibraryItem;
  fileUrl: string;
  source: 'gemini' | 'local-svg';
  warning?: string;
}

function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function normalizeHandle(raw: string): string {
  const cleaned = raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/^@+/, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);
  return cleaned || 'flow_asset';
}

function ensureUniqueHandle(db: Database.Database, engine: EngineId, base: string): string {
  const root = normalizeHandle(base);
  const existsStmt = db.prepare(`SELECT 1 FROM library_items WHERE engine = ? AND handle = ?`);
  if (!existsStmt.get(engine, root)) return root;
  let suffix = 2;
  while (suffix < 1000) {
    const candidate = `${root}_${suffix}`;
    if (!existsStmt.get(engine, candidate)) return candidate;
    suffix += 1;
  }
  return `${root}_${Date.now()}`;
}

function safeAccent(hex?: string): string {
  const clean = (hex || '#E85D2A').trim();
  if (/^#[0-9a-fA-F]{6}$/.test(clean)) {
    return clean.toUpperCase();
  }
  return '#E85D2A';
}

function wrapLines(text: string, maxChars: number, maxLines: number): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length <= maxChars) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      current = word;
      if (lines.length >= maxLines - 1) break;
    }
  }
  if (current && lines.length < maxLines) {
    lines.push(current.slice(0, maxChars));
  }
  return lines.length > 0 ? lines : ['RIG FLOW FRAME'];
}

const KIND_LABELS: Record<FlowAssetKind, string> = {
  storyboard_frame: 'STORYBOARD FRAME',
  ingredient: 'FLOW INGREDIENT',
  title_card: 'TITLE CARD',
  moodboard: 'MOODBOARD SHEET',
};

function buildEditorialSvg(params: {
  kind: FlowAssetKind;
  title: string;
  prompt: string;
  aspect: '9:16' | '16:9' | '1:1';
  accentHex: string;
}): string {
  const dims =
    params.aspect === '9:16'
      ? { w: 720, h: 1280 }
      : params.aspect === '1:1'
        ? { w: 1080, h: 1080 }
        : { w: 1280, h: 720 };

  const { w, h } = dims;
  const accent = safeAccent(params.accentHex);
  const pad = Math.round(Math.min(w, h) * 0.06);
  const titleSize = Math.round(Math.min(w, h) * (params.aspect === '9:16' ? 0.068 : 0.062));
  const promptSize = Math.round(Math.min(w, h) * 0.025);
  const monoSize = Math.round(Math.min(w, h) * 0.021);
  const titleLines = wrapLines(params.title, params.aspect === '9:16' ? 18 : 28, 3);
  const promptLines = wrapLines(params.prompt, params.aspect === '9:16' ? 32 : 52, 4);

  const thirdX1 = Math.round(w / 3);
  const thirdX2 = Math.round((w * 2) / 3);
  const thirdY1 = Math.round(h / 3);
  const thirdY2 = Math.round((h * 2) / 3);
  const centerY = Math.round(h * (params.kind === 'title_card' ? 0.45 : 0.42));

  const titleSvg = titleLines
    .map(
      (line, idx) =>
        `<text x="${pad + 18}" y="${centerY + idx * Math.round(titleSize * 1.15)}" font-family="Inter, Liberation Sans, sans-serif" font-weight="700" font-size="${titleSize}" fill="#F2F2F0">${escapeXml(line)}</text>`
    )
    .join('\n  ');

  const hairlineY = centerY + titleLines.length * Math.round(titleSize * 1.15) - Math.round(titleSize * 0.35);

  const promptSvg = promptLines
    .map(
      (line, idx) =>
        `<text x="${pad + 18}" y="${hairlineY + 34 + idx * Math.round(promptSize * 1.45)}" font-family="Inter, Liberation Sans, sans-serif" font-weight="400" font-size="${promptSize}" fill="#9AA0AC">${escapeXml(line)}</text>`
    )
    .join('\n  ');

  const swatchRow =
    params.kind === 'moodboard'
      ? `
  <g transform="translate(${pad + 18}, ${h - pad - 110})">
    <rect x="0" y="0" width="90" height="44" fill="#0D0E10" stroke="#3A404A" stroke-width="1"/>
    <rect x="102" y="0" width="90" height="44" fill="#1E2126" stroke="#3A404A" stroke-width="1"/>
    <rect x="204" y="0" width="90" height="44" fill="${accent}"/>
    <rect x="306" y="0" width="90" height="44" fill="#F4F3EE"/>
    <text x="0" y="66" font-family="JetBrains Mono, Liberation Mono, monospace" font-size="${Math.max(12, monoSize - 2)}" fill="#8B919E">#0D0E10  #1E2126  ${accent}  #F4F3EE</text>
  </g>`
      : '';

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
  <rect width="${w}" height="${h}" fill="#0D0E10"/>
  <rect x="${pad}" y="${pad}" width="${w - pad * 2}" height="${h - pad * 2}" fill="#15171A" stroke="#2A2E35" stroke-width="1.5"/>

  <!-- Rule-of-thirds viewfinder guides -->
  <line x1="${thirdX1}" y1="${pad}" x2="${thirdX1}" y2="${h - pad}" stroke="#23272E" stroke-width="1" stroke-dasharray="4 6"/>
  <line x1="${thirdX2}" y1="${pad}" x2="${thirdX2}" y2="${h - pad}" stroke="#23272E" stroke-width="1" stroke-dasharray="4 6"/>
  <line x1="${pad}" y1="${thirdY1}" x2="${w - pad}" y2="${thirdY1}" stroke="#23272E" stroke-width="1" stroke-dasharray="4 6"/>
  <line x1="${pad}" y1="${thirdY2}" x2="${w - pad}" y2="${thirdY2}" stroke="#23272E" stroke-width="1" stroke-dasharray="4 6"/>

  <!-- Corner camera crop marks -->
  <path d="M ${pad} ${pad + 28} L ${pad} ${pad} L ${pad + 28} ${pad}" fill="none" stroke="${accent}" stroke-width="2.5"/>
  <path d="M ${w - pad - 28} ${pad} L ${w - pad} ${pad} L ${w - pad} ${pad + 28}" fill="none" stroke="${accent}" stroke-width="2.5"/>
  <path d="M ${pad} ${h - pad - 28} L ${pad} ${h - pad} L ${pad + 28} ${h - pad}" fill="none" stroke="${accent}" stroke-width="2.5"/>
  <path d="M ${w - pad - 28} ${h - pad} L ${w - pad} ${h - pad} L ${w - pad} ${h - pad - 28}" fill="none" stroke="${accent}" stroke-width="2.5"/>

  <!-- Editorial Header Metadata -->
  <text x="${pad + 18}" y="${pad + 38}" font-family="JetBrains Mono, Liberation Mono, monospace" font-size="${monoSize}" letter-spacing="2" fill="${accent}">${KIND_LABELS[params.kind]}</text>
  <text x="${w - pad - 18}" y="${pad + 38}" text-anchor="end" font-family="JetBrains Mono, Liberation Mono, monospace" font-size="${monoSize}" fill="#8B919E">${params.aspect} // ${w}x${h}</text>

  <!-- Main Title & Accent Hairline -->
  ${titleSvg}
  <line x1="${pad + 18}" y1="${hairlineY}" x2="${pad + 18 + Math.round((w - pad * 2) * 0.42)}" y2="${hairlineY}" stroke="${accent}" stroke-width="3"/>
  ${promptSvg}
  ${swatchRow}

  <!-- Bottom Technical Strip -->
  <line x1="${pad + 18}" y1="${h - pad - 44}" x2="${w - pad - 18}" y2="${h - pad - 44}" stroke="#2A2E35" stroke-width="1"/>
  <text x="${pad + 18}" y="${h - pad - 18}" font-family="JetBrains Mono, Liberation Mono, monospace" font-size="${Math.max(12, monoSize - 2)}" fill="#5F6571">RIG // FLOW STUDIO DESIGN ASSET</text>
  <text x="${w - pad - 18}" y="${h - pad - 18}" text-anchor="end" font-family="JetBrains Mono, Liberation Mono, monospace" font-size="${Math.max(12, monoSize - 2)}" fill="#5F6571">ANTI-SLOP EDITORIAL</text>
</svg>`;
}

async function tryGeminiImage(
  apiKey: string,
  prompt: string,
  kind: FlowAssetKind,
  aspect: string
): Promise<
  | { ok: true; buffer: Buffer; mimeType: string; ext: string }
  | { ok: false; error: string }
> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15_000);
  const model =
    process.env.RIG_GEMINI_IMAGE_MODEL?.trim() || 'gemini-2.0-flash-exp-image-generation';
  try {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        contents: [
          {
            parts: [
              {
                text: `Create a clean cinematic ${KIND_LABELS[kind]} (${aspect}) with industrial editorial aesthetic, no purple/neon clichés: ${prompt}`,
              },
            ],
          },
        ],
        generationConfig: { responseModalities: ['IMAGE', 'TEXT'] },
      }),
    });
    if (!res.ok) {
      const detail = (await res.text().catch(() => '')).slice(0, 180);
      return {
        ok: false,
        error: `Gemini (${model}) retornou HTTP ${res.status}${detail ? `: ${detail}` : ''}`,
      };
    }
    const data = (await res.json()) as {
      candidates?: Array<{
        content?: {
          parts?: Array<{ inlineData?: { mimeType?: string; data?: string } }>;
        };
      }>;
    };
    const inline = data.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data)
      ?.inlineData;
    if (!inline?.data) {
      return { ok: false, error: `Gemini (${model}) não retornou dados de imagem.` };
    }
    const mimeType = inline.mimeType || 'image/png';
    const ext = mimeType.includes('jpeg') || mimeType.includes('jpg') ? '.jpg' : '.png';
    return {
      ok: true,
      buffer: Buffer.from(inline.data, 'base64'),
      mimeType,
      ext,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, error: `Falha ao chamar Gemini (${model}): ${msg}` };
  } finally {
    clearTimeout(timeout);
  }
}

export async function generateDesignAsset(
  input: GenerateDesignAssetInput
): Promise<GenerateDesignAssetResult> {
  const settings = readRawSettings(input.db);
  const aspect = input.aspect ?? '9:16';
  const cleanPrompt = input.prompt.trim().slice(0, 600);
  const cleanTitle =
    input.title?.trim().slice(0, 120) ||
    cleanPrompt.slice(0, 42) ||
    KIND_LABELS[input.kind];

  const assetsDir = path.join(input.storageDir, 'assets');
  fs.mkdirSync(assetsDir, { recursive: true });

  const id = crypto.randomUUID();
  const shortId = id.slice(0, 8);
  let source: 'gemini' | 'local-svg' = 'local-svg';
  let ext = '.svg';
  let mimeType = 'image/svg+xml';
  let outputBuffer: Buffer | null = null;
  let warning: string | undefined;

  const geminiCfg = settings.byoa_providers.gemini;
  if (
    geminiCfg?.enabled &&
    (geminiCfg.authMode ?? 'api_key') === 'api_key' &&
    geminiCfg.apiKey?.trim()
  ) {
    const img = await tryGeminiImage(geminiCfg.apiKey.trim(), cleanPrompt, input.kind, aspect);
    if (img.ok) {
      source = 'gemini';
      ext = img.ext;
      mimeType = img.mimeType;
      outputBuffer = img.buffer;
    } else {
      warning = `${img.error}. Usado fallback SVG editorial local.`;
      console.warn(`[RIG Flow] ${warning}`);
    }
  }

  if (!outputBuffer) {
    const svg = buildEditorialSvg({
      kind: input.kind,
      title: cleanTitle,
      prompt: cleanPrompt,
      aspect,
      accentHex: input.accentHex || '#E85D2A',
    });
    outputBuffer = Buffer.from(svg, 'utf-8');
  }

  const filename = `flow-${input.kind}-${shortId}${ext}`;
  const relativePath = path.posix.join('assets', filename);
  const fullPath = path.join(input.storageDir, relativePath);
  fs.writeFileSync(fullPath, outputBuffer);

  // Strict engine isolation for library categories
  const category: LibraryCategory =
    input.engine === 'creator'
      ? input.kind === 'moodboard' || input.kind === 'title_card'
        ? 'styles'
        : 'assets_gameplays'
      : 'raw_videos';

  const handle = ensureUniqueHandle(input.db, input.engine, cleanTitle);
  const now = new Date().toISOString();
  const metadata = {
    mimeType,
    sizeBytes: outputBuffer.length,
    isIngredient: true,
    flowKind: input.kind,
    flowSource: source,
    motion3dCompatible: ext !== '.svg',
    aspect,
    prompt: cleanPrompt,
    thumbnailUrl: `/storage/${relativePath}`,
    ...(warning ? { warning } : {}),
  };

  input.db
    .prepare(
      `INSERT INTO library_items (id, engine, category, name, handle, file_path, metadata_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(id, input.engine, category, cleanTitle, handle, relativePath, JSON.stringify(metadata), now);

  const item: LibraryItem = {
    id,
    engine: input.engine,
    category,
    name: cleanTitle,
    handle,
    file_path: relativePath,
    file_url: `/api/library/${id}/file`,
    metadata,
    created_at: now,
  };

  input.events.emit('library:updated', { action: 'flow_asset_created', item });
  return {
    ok: true,
    item,
    fileUrl: `/storage/${relativePath}`,
    source,
    ...(warning ? { warning } : {}),
  };
}
