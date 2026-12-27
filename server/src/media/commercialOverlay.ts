import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import type { MotionTheme } from '../types.js';

const execFileAsync = promisify(execFile);

export interface CommercialOverlayOptions {
  width: number;
  height: number;
  title: string;
  subtitle?: string;
  accentHex?: string;
  motionTheme?: MotionTheme;
  outputPngPath: string;
}

const FONT_SANS_CANDIDATES = [
  '/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf',
  '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
];

const FONT_MONO_CANDIDATES = [
  '/usr/share/fonts/truetype/liberation/LiberationMono-Regular.ttf',
  '/usr/share/fonts/truetype/dejavu/DejaVuSansMono-Bold.ttf',
];

function pickFont(candidates: string[]): string {
  for (const fp of candidates) {
    if (fs.existsSync(fp)) return fp;
  }
  return '';
}

const OVERLAY_PY_SCRIPT = `
import json, sys
from PIL import Image, ImageDraw, ImageFilter, ImageFont

cfg = json.loads(sys.argv[1])
w, h = int(cfg["width"]), int(cfg["height"])
scale = 2
W, H = w * scale, h * scale

def hex_rgba(hx, alpha=255):
    c = hx.lstrip("#")
    if len(c) != 6:
        c = "E85D2A"
    return (int(c[0:2], 16), int(c[2:4], 16), int(c[4:6], 16), alpha)

accent = hex_rgba(cfg.get("accentHex", "#E85D2A"), 255)
theme = cfg.get("motionTheme", "kinetic_type")
title = (cfg.get("title") or "").strip()[:60]
subtitle = (cfg.get("subtitle") or "").strip()[:80]
font_sans_path = cfg.get("fontSans", "")
font_mono_path = cfg.get("fontMono", "")

min_dim = min(W, H)
title_px = max(28, int(min_dim * (0.056 if H > W else 0.052)))
sub_px = max(18, int(min_dim * 0.028))

try:
    f_title = ImageFont.truetype(font_sans_path, title_px) if font_sans_path else ImageFont.load_default()
except Exception:
    f_title = ImageFont.load_default()

try:
    f_sub = ImageFont.truetype(font_mono_path, sub_px) if font_mono_path else ImageFont.load_default()
except Exception:
    f_sub = ImageFont.load_default()

# Wrap title cleanly
words = title.split()
max_tw = int(W * 0.78)
probe_img = Image.new("RGBA", (16, 16))
pd = ImageDraw.Draw(probe_img)
lines = []
cur = ""
for word in words:
    cand = (cur + " " + word).strip()
    bbox = pd.textbbox((0, 0), cand, font=f_title)
    if bbox[2] - bbox[0] <= max_tw or not cur:
        cur = cand
    else:
        lines.append(cur)
        cur = word
    if len(lines) >= 2:
        break
if cur and len(lines) < 2:
    lines.append(cur)
if not lines:
    lines = ["RIG"]

line_h = int(title_px * 1.18)
sub_h = int(sub_px * 1.45) if subtitle else 0
pad_x = int(min_dim * 0.045)
pad_y = int(min_dim * 0.032)

max_line_w = max((pd.textbbox((0, 0), ln, font=f_title)[2] for ln in lines), default=200)
sub_w = pd.textbbox((0, 0), subtitle.upper(), font=f_sub)[2] if subtitle else 0
card_w = min(int(W * 0.88), max(max_line_w, sub_w) + pad_x * 2 + 16)
card_h = len(lines) * line_h + sub_h + pad_y * 2

x0 = int(W * 0.06)
y0 = int(H * (0.11 if H > W else 0.74))
x1 = x0 + card_w
y1 = y0 + card_h

base = Image.new("RGBA", (W, H), (0, 0, 0, 0))

if theme != "cinema_hairline":
    # Soft drop shadow
    shadow = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    sd = ImageDraw.Draw(shadow)
    sd.rounded_rectangle([x0 + 6, y0 + 12, x1 + 6, y1 + 12], radius=16, fill=(0, 0, 0, 125))
    shadow = shadow.filter(ImageFilter.GaussianBlur(radius=14))
    base = Image.alpha_composite(base, shadow)

draw = ImageDraw.Draw(base)

if theme == "cinema_hairline":
    # Minimal centered editorial typography with hairline
    cx = W // 2
    ty = y0
    for ln in lines:
        bw = draw.textbbox((0, 0), ln, font=f_title)[2]
        draw.text((cx - bw // 2 + 2, ty + 2), ln, font=f_title, fill=(0, 0, 0, 150))
        draw.text((cx - bw // 2, ty), ln, font=f_title, fill=(244, 243, 238, 255))
        ty += line_h
    draw.rectangle([cx - int(card_w * 0.25), ty + 6, cx + int(card_w * 0.25), ty + 11], fill=accent)
    if subtitle:
        sw = draw.textbbox((0, 0), subtitle.upper(), font=f_sub)[2]
        draw.text((cx - sw // 2, ty + 22), subtitle.upper(), font=f_sub, fill=(244, 243, 238, 220))
else:
    # Frosted dark editorial card + crisp accent slash/bar (zero purple/neon)
    draw.rounded_rectangle(
        [x0, y0, x1, y1],
        radius=14,
        fill=(13, 14, 16, 208),
        outline=(58, 64, 74, 180),
        width=2,
    )
    if theme == "highlight_slash":
        draw.polygon([(x0, y0), (x0 + 16, y0), (x0 + 4, y1), (x0, y1)], fill=accent)
    else:
        draw.rectangle([x0, y0 + 10, x0 + 8, y1 - 10], fill=accent)

    tx = x0 + pad_x + 8
    ty = y0 + pad_y
    if subtitle:
        draw.text((tx, ty), subtitle.upper(), font=f_sub, fill=accent)
        ty += sub_h
    for ln in lines:
        draw.text((tx, ty), ln, font=f_title, fill=(242, 242, 240, 255))
        ty += line_h

final = base.resize((w, h), Image.Resampling.LANCZOS)
final.save(cfg["outputPngPath"], "PNG")
print("OK")
`;

/**
 * Renders a 2x-supersampled anti-aliased RGBA PNG overlay card for FFmpeg
 * compositing (surpassing libass visual limits). Returns null if Python/Pillow
 * is unavailable so the pipeline falls back seamlessly to .ass.
 */
export async function renderCommercialOverlayPng(
  options: CommercialOverlayOptions
): Promise<string | null> {
  if (!options.title.trim() || options.motionTheme === 'none') {
    return null;
  }
  try {
    fs.mkdirSync(path.dirname(options.outputPngPath), { recursive: true });
    const payload = JSON.stringify({
      width: Math.max(320, Math.round(options.width)),
      height: Math.max(320, Math.round(options.height)),
      title: options.title,
      subtitle: options.subtitle ?? '',
      accentHex: options.accentHex ?? '#E85D2A',
      motionTheme: options.motionTheme ?? 'kinetic_type',
      fontSans: pickFont(FONT_SANS_CANDIDATES),
      fontMono: pickFont(FONT_MONO_CANDIDATES),
      outputPngPath: options.outputPngPath,
    });

    await execFileAsync('python3', ['-c', OVERLAY_PY_SCRIPT, payload], {
      timeout: 15_000,
    });
    if (fs.existsSync(options.outputPngPath) && fs.statSync(options.outputPngPath).size > 200) {
      return options.outputPngPath;
    }
    return null;
  } catch {
    return null;
  }
}
