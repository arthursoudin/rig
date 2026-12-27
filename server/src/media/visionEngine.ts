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
  method: 'opencv-face' | 'salience-motion' | 'center';
}

export interface ReframeKeyframe {
  timeSec: number;
  anchorX: number;
  confidence: number;
}

export interface DynamicReframeTrack {
  keyframes: ReframeKeyframe[];
  avgAnchorX: number;
  isDynamic: boolean;
  method: 'opencv-face' | 'salience-motion' | 'center';
}

export interface ContactSheetResult {
  outputPath: string;
  width: number;
  height: number;
  frameCount: number;
  sizeBytes: number;
  timestampsSec: number[];
}

export interface VideoProxyResult {
  outputPath: string;
  sizeBytes: number;
  durationSec: number;
  mimeType: 'video/mp4';
}

const FONT_MONO_CANDIDATES = [
  '/usr/share/fonts/truetype/liberation/LiberationMono-Regular.ttf',
  '/usr/share/fonts/truetype/dejavu/DejaVuSansMono-Bold.ttf',
];

function pickMonoFont(): string {
  for (const fp of FONT_MONO_CANDIDATES) {
    if (fs.existsSync(fp)) return fp;
  }
  return '';
}

const TRACK_PY_SCRIPT = `
import json, sys
from PIL import Image, ImageChops, ImageFilter

cfg = json.loads(sys.argv[1])
frame_paths = cfg["frames"]
timestamps = cfg["timestamps"]
if not frame_paths:
    print(json.dumps({"method": "center", "keyframes": []}))
    sys.exit(0)

use_cv2 = False
face_cascade = None
try:
    import cv2
    xml = cv2.data.haarcascades + "haarcascade_frontalface_default.xml"
    cc = cv2.CascadeClassifier(xml)
    if not cc.empty():
        face_cascade = cc
        use_cv2 = True
except Exception:
    use_cv2 = False

frames = [Image.open(p).convert("RGB") for p in frame_paths]
w, h = frames[0].size
raw_points = []
used_face = False

for idx, img in enumerate(frames):
    t = float(timestamps[idx])
    if use_cv2 and face_cascade is not None:
        try:
            gray = cv2.imread(frame_paths[idx], cv2.IMREAD_GRAYSCALE)
            faces = face_cascade.detectMultiScale(gray, 1.15, 4, minSize=(20, 20))
            if len(faces) > 0:
                fx, fy, fw, fh = max(faces, key=lambda r: r[2] * r[3])
                ax = (fx + fw * 0.5) / max(1, w)
                raw_points.append({"timeSec": round(t, 2), "anchorX": round(max(0.12, min(0.88, ax)), 4), "confidence": 0.92})
                used_face = True
                continue
        except Exception:
            pass

    ycbcr = img.convert("YCbCr")
    edges = img.convert("L").filter(ImageFilter.FIND_EDGES)
    motion = None
    if idx > 0:
        motion = ImageChops.difference(img.convert("L"), frames[idx - 1].convert("L"))
    elif len(frames) > 1:
        motion = ImageChops.difference(img.convert("L"), frames[1].convert("L"))

    px_ycbcr = ycbcr.load()
    px_edges = edges.load()
    px_motion = motion.load() if motion is not None else None

    col_w = [0.0] * w
    total = 0.0
    for y in range(0, h, 2):
        y_bias = 1.25 if (0.08 <= y / max(1, h) <= 0.78) else 0.7
        for x in range(0, w, 2):
            Y, Cb, Cr = px_ycbcr[x, y]
            skin = 1.0 if (Y > 45 and 77 <= Cb <= 127 and 133 <= Cr <= 178) else 0.0
            edge_v = px_edges[x, y] / 255.0
            mot_v = (px_motion[x, y] / 255.0) if px_motion is not None else 0.0
            score = (skin * 3.0 + mot_v * 2.1 + edge_v * 0.45) * y_bias
            if score > 0.08:
                col_w[x] += score
                total += score

    if total < 1.0:
        raw_points.append({"timeSec": round(t, 2), "anchorX": 0.5, "confidence": 0.0})
    else:
        sum_x = sum(col_w[x] * x for x in range(w))
        ax = (sum_x / total) / max(1, w - 1)
        conf = min(1.0, total / (max(1.0, (w * h / 4.0) * 0.30)))
        raw_points.append({
            "timeSec": round(t, 2),
            "anchorX": round(max(0.12, min(0.88, ax)), 4),
            "confidence": round(conf, 3),
        })

# Smooth with zero-phase 3-point kernel + small deadzone (no lag on moving subjects)
smoothed = []
n_pts = len(raw_points)
prev_out = None
for i, pt in enumerate(raw_points):
    if n_pts == 1:
        cand = pt["anchorX"]
    elif i == 0:
        cand = 0.85 * pt["anchorX"] + 0.15 * raw_points[1]["anchorX"]
    elif i == n_pts - 1:
        cand = 0.15 * raw_points[i - 1]["anchorX"] + 0.85 * pt["anchorX"]
    else:
        cand = (
            0.15 * raw_points[i - 1]["anchorX"]
            + 0.70 * pt["anchorX"]
            + 0.15 * raw_points[i + 1]["anchorX"]
        )
    if prev_out is not None and abs(cand - prev_out) < 0.03:
        sx = prev_out
    else:
        sx = cand
    prev_out = sx
    smoothed.append({
        "timeSec": pt["timeSec"],
        "anchorX": round(max(0.12, min(0.88, sx)), 3),
        "confidence": pt["confidence"],
    })

method = "opencv-face" if used_face else ("salience-motion" if any(p["confidence"] > 0.01 for p in smoothed) else "center")
print(json.dumps({"method": method, "keyframes": smoothed}))
`;

const CONTACT_SHEET_PY_SCRIPT = `
import json, sys
from PIL import Image, ImageDraw, ImageFont

cfg = json.loads(sys.argv[1])
frames = cfg["frames"]
timestamps = cfg["timestamps"]
cols = int(cfg["cols"])
rows = int(cfg["rows"])
out_path = cfg["outputPath"]
font_path = cfg.get("fontMono", "")

if not frames:
    sys.exit(1)

tw = int(cfg.get("tileWidth", 320))
sample = Image.open(frames[0]).convert("RGB")
sw, sh = sample.size
th = max(120, int(round(tw * (sh / max(1, sw)))))
gap = 2
sheet_w = cols * tw + (cols + 1) * gap
sheet_h = rows * th + (rows + 1) * gap

canvas = Image.new("RGB", (sheet_w, sheet_h), (42, 46, 53))
try:
    font = ImageFont.truetype(font_path, 15) if font_path else ImageFont.load_default()
except Exception:
    font = ImageFont.load_default()

def fmt_tc(sec):
    s = max(0, int(round(sec)))
    return f"{s // 60:02d}:{s % 60:02d}"

for idx, fp in enumerate(frames[:cols * rows]):
    img = Image.open(fp).convert("RGB").resize((tw, th), Image.Resampling.LANCZOS)
    r = idx // cols
    c = idx % cols
    x0 = gap + c * (tw + gap)
    y0 = gap + r * (th + gap)
    canvas.paste(img, (x0, y0))

    draw = ImageDraw.Draw(canvas)
    label = fmt_tc(timestamps[idx])
    tb = draw.textbbox((0, 0), label, font=font)
    lw = tb[2] - tb[0]
    lh = tb[3] - tb[1]
    bx0, by0 = x0 + 6, y0 + 6
    bx1, by1 = bx0 + lw + 22, by0 + lh + 10
    draw.rounded_rectangle([bx0, by0, bx1, by1], radius=4, fill=(13, 14, 16))
    draw.ellipse([bx0 + 6, by0 + (by1 - by0) // 2 - 3, bx0 + 12, by0 + (by1 - by0) // 2 + 3], fill=(232, 93, 42))
    draw.text((bx0 + 16, by0 + 3), label, font=font, fill=(242, 242, 240))

canvas.save(out_path, "JPEG", quality=82, optimize=True)
print(json.dumps({"width": sheet_w, "height": sheet_h}))
`;

/**
 * Computes a smoothed per-segment horizontal reframe track (3..14 samples) so
 * vertical 9:16 crops can dynamically pan/follow a moving speaker.
 */
export async function detectDynamicReframeTrack(
  inputPath: string,
  intervalSec = 1.0
): Promise<DynamicReframeTrack> {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rig-reframe-'));
  try {
    const probe = await probeMedia(inputPath).catch(() => null);
    if (!probe?.hasVideo || probe.durationSec <= 0) {
      return { keyframes: [], avgAnchorX: 0.5, isDynamic: false, method: 'center' };
    }

    const dur = Math.max(0.4, probe.durationSec);
    const count = Math.max(3, Math.min(14, Math.ceil(dur / Math.max(0.35, intervalSec))));
    const framePaths: string[] = [];
    const timestamps: number[] = [];

    for (let i = 0; i < count; i += 1) {
      const t = Number((((i + 0.5) / count) * dur).toFixed(2));
      const out = path.join(tmpDir, `f_${i}.jpg`);
      await execFileAsync(
        'ffmpeg',
        [
          '-y',
          '-hide_banner',
          '-loglevel',
          'error',
          '-ss',
          String(Math.min(Math.max(0, dur - 0.08), t)),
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
        timestamps.push(t);
      }
    }

    if (framePaths.length === 0) {
      return { keyframes: [], avgAnchorX: 0.5, isDynamic: false, method: 'center' };
    }

    const payload = JSON.stringify({ frames: framePaths, timestamps });
    const { stdout } = await execFileAsync(
      'python3',
      ['-c', TRACK_PY_SCRIPT, payload],
      { timeout: 20_000 }
    );
    const parsed = JSON.parse(stdout.trim()) as {
      method?: 'opencv-face' | 'salience-motion' | 'center';
      keyframes?: ReframeKeyframe[];
    };

    const keyframes = Array.isArray(parsed.keyframes) ? parsed.keyframes : [];
    if (keyframes.length === 0) {
      return { keyframes: [], avgAnchorX: 0.5, isDynamic: false, method: 'center' };
    }

    const activeKfs = keyframes.filter((k) => k.confidence > 0.01);
    const pool = activeKfs.length > 0 ? activeKfs : keyframes;
    const avg = Number(
      (pool.reduce((acc, k) => acc + k.anchorX, 0) / pool.length).toFixed(3)
    );
    const xs = keyframes.map((k) => k.anchorX);
    const span = Math.max(...xs) - Math.min(...xs);
    const isDynamic = keyframes.length >= 2 && span >= 0.08;

    return {
      keyframes,
      avgAnchorX: Math.max(0.15, Math.min(0.85, avg)),
      isDynamic,
      method: parsed.method ?? 'salience-motion',
    };
  } catch {
    return { keyframes: [], avgAnchorX: 0.5, isDynamic: false, method: 'center' };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

/**
 * Builds a clean piecewise-linear FFmpeg crop x-expression interpolating
 * normalized subject anchorX values across timestamps.
 */
export function buildDynamicCropXExpr(
  keyframes: ReframeKeyframe[],
  targetW: number
): string {
  const safeW = Math.max(2, Math.round(targetW));
  if (keyframes.length === 0) {
    return `(iw-${safeW})/2`;
  }
  if (keyframes.length === 1) {
    const a = keyframes[0].anchorX.toFixed(3);
    return `max(0,min(iw-${safeW},round(iw*${a}-${safeW}/2)))`;
  }

  // Cap at 10 segments so FFmpeg expression stays compact and fast
  const sampled =
    keyframes.length <= 10
      ? keyframes
      : Array.from({ length: 10 }, (_, idx) =>
          keyframes[Math.round((idx / 9) * (keyframes.length - 1))]
        );

  let expr = sampled[sampled.length - 1].anchorX.toFixed(3);
  for (let i = sampled.length - 2; i >= 0; i -= 1) {
    const k0 = sampled[i];
    const k1 = sampled[i + 1];
    const dt = Math.max(0.1, k1.timeSec - k0.timeSec);
    const t0 = k0.timeSec.toFixed(2);
    const t1 = k1.timeSec.toFixed(2);
    const a0 = k0.anchorX.toFixed(3);
    const slope = ((k1.anchorX - k0.anchorX) / dt).toFixed(4);
    if (i === 0) {
      expr = `if(lte(t,${t0}),${a0},if(lte(t,${t1}),${a0}+(${slope})*(t-${t0}),${expr}))`;
    } else {
      expr = `if(lte(t,${t1}),${a0}+(${slope})*(t-${t0}),${expr})`;
    }
  }

  return `max(0,min(iw-${safeW},round(iw*(${expr})-${safeW}/2)))`;
}

/**
 * Estimates the average horizontal subject anchor (0.15..0.85) for static
 * crop compatibility. Delegates to detectDynamicReframeTrack.
 */
export async function detectSubjectAnchorX(inputPath: string): Promise<SubjectAnchorResult> {
  const track = await detectDynamicReframeTrack(inputPath, 0.8);
  const maxConf = track.keyframes.reduce((m, k) => Math.max(m, k.confidence), 0);
  return {
    anchorX: track.avgAnchorX,
    anchorY: 0.42,
    confidence: Number(maxConf.toFixed(3)),
    method: track.method,
  };
}

/**
 * Generates a compact JPEG contact sheet with burned-in MM:SS timecode badges
 * so multimodal models (Claude, Gemini, OpenAI) can inspect real video frames.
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

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rig-csheet-'));
  try {
    const framePaths: string[] = [];
    const timestampsSec: number[] = [];

    for (let i = 0; i < totalTiles; i += 1) {
      const t = Number((((i + 0.5) / totalTiles) * dur).toFixed(2));
      const safeT = Math.min(Math.max(0, dur - 0.08), t);
      const outFrame = path.join(tmpDir, `tile_${String(i).padStart(2, '0')}.jpg`);
      await execFileAsync(
        'ffmpeg',
        [
          '-y',
          '-hide_banner',
          '-loglevel',
          'error',
          '-ss',
          String(safeT),
          '-i',
          inputPath,
          '-frames:v',
          '1',
          '-vf',
          'scale=320:-2',
          '-q:v',
          '4',
          outFrame,
        ],
        { timeout: 12_000 }
      );
      if (fs.existsSync(outFrame) && fs.statSync(outFrame).size > 0) {
        framePaths.push(outFrame);
        timestampsSec.push(t);
      }
    }

    if (framePaths.length > 0) {
      try {
        const pyCfg = JSON.stringify({
          frames: framePaths,
          timestamps: timestampsSec,
          cols: safeCols,
          rows: safeRows,
          tileWidth: 320,
          outputPath: outputJpgPath,
          fontMono: pickMonoFont(),
        });
        const { stdout } = await execFileAsync(
          'python3',
          ['-c', CONTACT_SHEET_PY_SCRIPT, pyCfg],
          { timeout: 20_000 }
        );
        if (fs.existsSync(outputJpgPath) && fs.statSync(outputJpgPath).size > 0) {
          const dims = JSON.parse(stdout.trim()) as { width?: number; height?: number };
          const stat = fs.statSync(outputJpgPath);
          return {
            outputPath: outputJpgPath,
            width: dims.width ?? safeCols * 320,
            height: dims.height ?? safeRows * 180,
            frameCount: framePaths.length,
            sizeBytes: stat.size,
            timestampsSec,
          };
        }
      } catch {
        // Fall through to pure FFmpeg tile fallback
      }
    }

    // Pure FFmpeg fallback when Python/Pillow is unavailable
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
    const stat = fs.statSync(outputJpgPath);
    const sheetProbe = await probeMedia(outputJpgPath).catch(() => null);
    return {
      outputPath: outputJpgPath,
      width: sheetProbe?.width ?? 960,
      height: sheetProbe?.height ?? 360,
      frameCount: totalTiles,
      sizeBytes: stat.size,
      timestampsSec:
        timestampsSec.length > 0
          ? timestampsSec
          : Array.from({ length: totalTiles }, (_, i) =>
              Number((((i + 0.5) / totalTiles) * dur).toFixed(2))
            ),
    };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

/**
 * Transcodes a compact 360p 2fps MP4 proxy suitable for Gemini native video
 * understanding (timing, gestures, reactions) at very low token/bandwidth cost.
 */
export async function generateVideoProxy(
  inputPath: string,
  outputMp4Path: string,
  maxDurationSec = 90
): Promise<VideoProxyResult> {
  fs.mkdirSync(path.dirname(outputMp4Path), { recursive: true });
  const probe = await probeMedia(inputPath);
  if (!probe.hasVideo) {
    throw new Error('Arquivo sem faixa de vídeo para criar proxy visual.');
  }
  const cappedDur = Math.max(0.5, Math.min(maxDurationSec, probe.durationSec || 5));

  const args = [
    '-y',
    '-hide_banner',
    '-loglevel',
    'error',
    '-i',
    inputPath,
    '-t',
    cappedDur.toFixed(2),
    '-vf',
    'fps=2,scale=640:360:force_original_aspect_ratio=decrease,pad=640:360:(ow-iw)/2:(oh-ih)/2,setsar=1',
    '-c:v',
    'libx264',
    '-preset',
    'ultrafast',
    '-crf',
    '32',
    '-pix_fmt',
    'yuv420p',
  ];
  if (probe.hasAudio) {
    args.push('-c:a', 'aac', '-ac', '1', '-ar', '16000', '-b:a', '32k');
  } else {
    args.push('-an');
  }
  args.push('-movflags', '+faststart', outputMp4Path);

  await execFileAsync('ffmpeg', args, { timeout: 45_000 });
  const stat = fs.statSync(outputMp4Path);
  return {
    outputPath: outputMp4Path,
    sizeBytes: stat.size,
    durationSec: Number(cappedDur.toFixed(2)),
    mimeType: 'video/mp4',
  };
}
