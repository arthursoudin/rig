import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { probeMedia } from './ffmpeg.js';

const execFileAsync = promisify(execFile);

export interface SubjectAnchorResult {
  anchorX: number;
  anchorY: number;
  confidence: number;
  method: 'salience-motion' | 'center';
}

export interface ContactSheetResult {
  outputPath: string;
  width: number;
  height: number;
  frameCount: number;
  sizeBytes: number;
}

const SALIENCE_PY_SCRIPT = `
import json, os, sys
from PIL import Image, ImageChops, ImageFilter

frame_paths = sys.argv[1:]
if not frame_paths:
    print(json.dumps({"anchorX": 0.5, "anchorY": 0.42, "confidence": 0.0}))
    sys.exit(0)

frames = [Image.open(p).convert("RGB") for p in frame_paths]
w, h = frames[0].size
col_weights = [0.0] * w
row_weights = [0.0] * h
total_mass = 0.0

for idx, img in enumerate(frames):
    ycbcr = img.convert("YCbCr")
    edges = img.convert("L").filter(ImageFilter.FIND_EDGES)
    motion = None
    if idx > 0:
        prev = frames[idx - 1].convert("L")
        motion = ImageChops.difference(img.convert("L"), prev)

    px_ycbcr = ycbcr.load()
    px_edges = edges.load()
    px_motion = motion.load() if motion is not None else None

    for y in range(0, h, 2):
        # Upper-middle bias where faces/subjects typically appear
        y_bias = 1.25 if (0.1 <= y / max(1, h) <= 0.72) else 0.7
        for x in range(0, w, 2):
            Y, Cb, Cr = px_ycbcr[x, y]
            # Skin-tone likelihood in YCbCr (broad range across skin tones)
            skin = 1.0 if (Y > 45 and 77 <= Cb <= 127 and 133 <= Cr <= 178) else 0.0
            edge_v = px_edges[x, y] / 255.0
            mot_v = (px_motion[x, y] / 255.0) if px_motion is not None else 0.0
            score = (skin * 2.8 + mot_v * 2.4 + edge_v * 0.6) * y_bias
            if score > 0.05:
                col_weights[x] += score
                row_weights[y] += score
                total_mass += score

if total_mass < 1.0:
    print(json.dumps({"anchorX": 0.5, "anchorY": 0.42, "confidence": 0.0}))
    sys.exit(0)

sum_x = sum(col_weights[x] * x for x in range(w))
sum_y = sum(row_weights[y] * y for y in range(h))
ax = (sum_x / total_mass) / max(1, w - 1)
ay = (sum_y / total_mass) / max(1, h - 1)
confidence = min(1.0, total_mass / (max(1, len(frames)) * (w * h / 4.0) * 0.35))
print(json.dumps({"anchorX": round(ax, 4), "anchorY": round(ay, 4), "confidence": round(confidence, 3)}))
`;

/**
 * Estimates the horizontal subject/speaker anchor (0.15..0.85) for smart
 * 16:9 -> 9:16 vertical auto-reframe using lightweight Pillow YCbCr skin-tone
 * salience, edges, and inter-frame motion energy. Falls back cleanly to center.
 */
export async function detectSubjectAnchorX(inputPath: string): Promise<SubjectAnchorResult> {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rig-vision-'));
  try {
    const probe = await probeMedia(inputPath).catch(() => null);
    if (!probe?.hasVideo || probe.durationSec <= 0) {
      return { anchorX: 0.5, anchorY: 0.42, confidence: 0, method: 'center' };
    }

    const count = Math.max(1, Math.min(5, Math.ceil(probe.durationSec / 0.8)));
    const framePaths: string[] = [];
    for (let i = 0; i < count; i += 1) {
      const t = Number(
        (((i + 0.5) / count) * Math.max(0.2, probe.durationSec)).toFixed(2)
      );
      const out = path.join(tmpDir, `f_${i}.jpg`);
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
          '-frames:v',
          '1',
          '-vf',
          'scale=160:-2',
          '-q:v',
          '5',
          out,
        ],
        { timeout: 10_000 }
      );
      if (fs.existsSync(out) && fs.statSync(out).size > 0) {
        framePaths.push(out);
      }
    }

    if (framePaths.length === 0) {
      return { anchorX: 0.5, anchorY: 0.42, confidence: 0, method: 'center' };
    }

    const { stdout } = await execFileAsync(
      'python3',
      ['-c', SALIENCE_PY_SCRIPT, ...framePaths],
      { timeout: 15_000 }
    );
    const parsed = JSON.parse(stdout.trim()) as {
      anchorX?: number;
      anchorY?: number;
      confidence?: number;
    };

    const rawX = typeof parsed.anchorX === 'number' && Number.isFinite(parsed.anchorX)
      ? parsed.anchorX
      : 0.5;
    const rawY = typeof parsed.anchorY === 'number' && Number.isFinite(parsed.anchorY)
      ? parsed.anchorY
      : 0.42;
    const conf = typeof parsed.confidence === 'number' && Number.isFinite(parsed.confidence)
      ? parsed.confidence
      : 0;

    if (conf <= 0.01) {
      return { anchorX: 0.5, anchorY: 0.42, confidence: 0, method: 'center' };
    }

    return {
      anchorX: Number(Math.max(0.15, Math.min(0.85, rawX)).toFixed(3)),
      anchorY: Number(Math.max(0.15, Math.min(0.85, rawY)).toFixed(3)),
      confidence: Number(conf.toFixed(3)),
      method: 'salience-motion',
    };
  } catch {
    return { anchorX: 0.5, anchorY: 0.42, confidence: 0, method: 'center' };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

/**
 * Generates a single low-token JPEG contact sheet (default 3x2 grid) so
 * multimodal agents can visually inspect key moments before editing.
 */
export async function generateContactSheet(
  inputPath: string,
  outputJpgPath: string,
  cols = 3,
  rows = 2
): Promise<ContactSheetResult> {
  fs.mkdirSync(path.dirname(outputJpgPath), { recursive: true });
  const probe = await probeMedia(inputPath);
  if (!probe.hasVideo) {
    throw new Error('Arquivo sem faixa de vídeo para gerar contact sheet.');
  }

  const safeCols = Math.max(1, Math.min(4, Math.round(cols)));
  const safeRows = Math.max(1, Math.min(4, Math.round(rows)));
  const totalTiles = safeCols * safeRows;
  const dur = Math.max(0.5, probe.durationSec || 1);

  if (dur < 0.6) {
    await execFileAsync(
      'ffmpeg',
      [
        '-y',
        '-hide_banner',
        '-loglevel',
        'error',
        '-i',
        inputPath,
        '-frames:v',
        '1',
        '-vf',
        'scale=640:-2',
        '-q:v',
        '4',
        outputJpgPath,
      ],
      { timeout: 15_000 }
    );
  } else {
    const fpsExpr = (totalTiles / dur).toFixed(4);
    await execFileAsync(
      'ffmpeg',
      [
        '-y',
        '-hide_banner',
        '-loglevel',
        'error',
        '-i',
        inputPath,
        '-vf',
        `fps=${fpsExpr},scale=320:-2,tile=${safeCols}x${safeRows}`,
        '-frames:v',
        '1',
        '-q:v',
        '4',
        outputJpgPath,
      ],
      { timeout: 25_000 }
    );
  }

  if (!fs.existsSync(outputJpgPath) || fs.statSync(outputJpgPath).size === 0) {
    // Fallback to single frame
    await execFileAsync(
      'ffmpeg',
      [
        '-y',
        '-hide_banner',
        '-loglevel',
        'error',
        '-ss',
        '0',
        '-i',
        inputPath,
        '-frames:v',
        '1',
        '-vf',
        'scale=640:-2',
        '-q:v',
        '4',
        outputJpgPath,
      ],
      { timeout: 15_000 }
    );
  }

  const stat = fs.statSync(outputJpgPath);
  const sheetProbe = await probeMedia(outputJpgPath).catch(() => null);
  return {
    outputPath: outputJpgPath,
    width: sheetProbe?.width ?? 960,
    height: sheetProbe?.height ?? 360,
    frameCount: dur < 0.6 ? 1 : totalTiles,
    sizeBytes: stat.size,
  };
}
