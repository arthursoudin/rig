import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { probeMedia } from './ffmpeg.js';
import type { RenderQualityPreset, UiClickEvent } from '../types.js';

export type Motion3dPreset =
  | 'hero_tilt_3d'
  | 'cursor_click_zoom'
  | 'orbit_showcase';

export interface Render3dShowcaseOptions {
  inputPath: string;
  outputPath: string;
  aspectRatio?: '16:9' | '9:16' | '1:1';
  renderQuality?: RenderQualityPreset;
  durationSec?: number;
  fps?: number;
  preset?: Motion3dPreset;
  studioTheme?: 'dark' | 'light';
  accentHex?: string;
  compHex?: string;
  clicks?: UiClickEvent[];
  headline?: string;
  subtitle?: string;
  fadeInOut?: boolean;
  signal?: AbortSignal;
  onProgress?: (pct: number) => void;
}

export interface Render3dShowcaseResult {
  outputPath: string;
  durationSec: number;
  sizeBytes: number;
  width: number;
  height: number;
  preset: Motion3dPreset;
}

const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp']);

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

function resolveDimensions(
  ratio: '16:9' | '9:16' | '1:1',
  quality: RenderQualityPreset
): { width: number; height: number } {
  const isMaster = quality === 'master';
  if (ratio === '9:16') {
    return isMaster ? { width: 900, height: 1600 } : { width: 720, height: 1280 };
  }
  if (ratio === '1:1') {
    return isMaster ? { width: 1080, height: 1080 } : { width: 720, height: 720 };
  }
  return isMaster ? { width: 1600, height: 900 } : { width: 1280, height: 720 };
}

const MOTION_3D_PY_SCRIPT = `
import json, math, os, subprocess, sys
from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageFont

cfg = json.loads(sys.argv[1])
input_path = cfg["inputPath"]
output_path = cfg["outputPath"]
is_image = bool(cfg["isImage"])
has_audio = bool(cfg["hasAudio"])
W, H = int(cfg["width"]), int(cfg["height"])
FPS = int(cfg["fps"])
DUR = max(0.8, float(cfg["durationSec"]))
TOTAL_FRAMES = max(2, int(round(DUR * FPS)))
PRESET = cfg["preset"]
THEME = cfg["studioTheme"]
CLICKS = cfg.get("clicks") or []
HEADLINE = (cfg.get("headline") or "").strip()[:54]
SUBTITLE = (cfg.get("subtitle") or "").strip()[:64]
FADE_IO = bool(cfg.get("fadeInOut", True))
FONT_SANS = cfg.get("fontSans", "")
FONT_MONO = cfg.get("fontMono", "")

def hex_rgb(hx, fallback=(37, 99, 235)):
    c = (hx or "").lstrip("#").strip()
    if len(c) != 6:
        return fallback
    try:
        return (int(c[0:2], 16), int(c[2:4], 16), int(c[4:6], 16))
    except Exception:
        return fallback

ACCENT = hex_rgb(cfg.get("accentHex"), (37, 99, 235))
COMP = hex_rgb(cfg.get("compHex"), (234, 88, 12))

def ease_out_cubic(t):
    t = max(0.0, min(1.0, t))
    return 1.0 - (1.0 - t) ** 3

def ease_in_out_cubic(t):
    t = max(0.0, min(1.0, t))
    return 4*t*t*t if t < 0.5 else 1 - ((-2*t + 2)**3) / 2

def solve_8x8(A, b):
    n = 8
    M = [row[:] + [b[i]] for i, row in enumerate(A)]
    for col in range(n):
        piv = max(range(col, n), key=lambda r: abs(M[r][col]))
        M[col], M[piv] = M[piv], M[col]
        denom = M[col][col]
        if abs(denom) < 1e-12:
            denom = 1e-12
        for j in range(col, n + 1):
            M[col][j] /= denom
        for r in range(n):
            if r == col:
                continue
            factor = M[r][col]
            for j in range(col, n + 1):
                M[r][j] -= factor * M[col][j]
    return [M[i][n] for i in range(n)]

def find_persp_coeffs(dst_pts, src_pts):
    # PIL Image.Transform.PERSPECTIVE maps output (x,y) -> input (u,v)
    A = []
    b = []
    for (x, y), (u, v) in zip(dst_pts, src_pts):
        A.append([x, y, 1, 0, 0, 0, -u*x, -u*y])
        A.append([0, 0, 0, x, y, 1, -v*x, -v*y])
        b.append(u)
        b.append(v)
    return solve_8x8(A, b)

def project_quad(cw, ch, rx_deg, ry_deg, rz_deg, scale, tx, ty, focal, cx, cy):
    rx, ry, rz = math.radians(rx_deg), math.radians(ry_deg), math.radians(rz_deg)
    crx, srx = math.cos(rx), math.sin(rx)
    cry, sry = math.cos(ry), math.sin(ry)
    crz, srz = math.cos(rz), math.sin(rz)
    hw, hh = cw * 0.5 * scale, ch * 0.5 * scale
    corners = [(-hw, -hh, 0.0), (hw, -hh, 0.0), (hw, hh, 0.0), (-hw, hh, 0.0)]
    out = []
    for x, y, z in corners:
        # Rotate Y
        x1 = x * cry + z * sry
        z1 = -x * sry + z * cry
        y1 = y
        # Rotate X
        y2 = y1 * crx - z1 * srx
        z2 = y1 * srx + z1 * crx
        x2 = x1
        # Rotate Z
        x3 = x2 * crz - y2 * srz
        y3 = x2 * srz + y2 * crz
        z3 = z2
        p = focal / max(80.0, focal + z3)
        out.append((cx + tx + x3 * p, cy + ty + y3 * p))
    return out

def project_point(u_norm, v_norm, cw, ch, rx_deg, ry_deg, rz_deg, scale, tx, ty, focal, cx, cy):
    rx, ry, rz = math.radians(rx_deg), math.radians(ry_deg), math.radians(rz_deg)
    crx, srx = math.cos(rx), math.sin(rx)
    cry, sry = math.cos(ry), math.sin(ry)
    crz, srz = math.cos(rz), math.sin(rz)
    x = (u_norm - 0.5) * cw * scale
    y = (v_norm - 0.5) * ch * scale
    z = 0.0
    x1 = x * cry + z * sry
    z1 = -x * sry + z * cry
    y2 = y * crx - z1 * srx
    z2 = y * srx + z1 * crx
    x3 = x1 * crz - y2 * srz
    y3 = x1 * srz + y2 * crz
    p = focal / max(80.0, focal + z2)
    return (cx + tx + x3 * p, cy + ty + y3 * p)

# Build studio background once (Azul Studio + Âmbar ambient radial glow)
def make_studio_bg():
    base_col = (248, 250, 252) if THEME == "light" else (11, 15, 23)
    bg = Image.new("RGBA", (W, H), base_col + (255,))
    glow = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow)
    rad1 = int(max(W, H) * 0.42)
    rad2 = int(max(W, H) * 0.34)
    a1 = 30 if THEME == "light" else 52
    a2 = 22 if THEME == "light" else 40
    gd.ellipse([-int(W*0.12), -int(H*0.22), rad1, rad1], fill=ACCENT + (a1,))
    gd.ellipse([W - rad2 + int(W*0.12), H - rad2 + int(H*0.18), W + int(W*0.2), H + int(H*0.2)], fill=COMP + (a2,))
    glow = glow.filter(ImageFilter.GaussianBlur(radius=max(32, int(min(W, H) * 0.14))))
    bg = Image.alpha_composite(bg, glow)
    # Subtle studio dot grid
    dot_col = (15, 23, 42, 16) if THEME == "light" else (241, 245, 249, 13)
    dd = ImageDraw.Draw(bg)
    step = max(24, int(min(W, H) * 0.042))
    for gy in range(step // 2, H, step):
        for gx in range(step // 2, W, step):
            dd.point((gx, gy), fill=dot_col)
            dd.point((gx + 1, gy), fill=dot_col)
    return bg.convert("RGB")

STUDIO_BG = make_studio_bg()

# Pre-build crisp optional caption pill
CAPTION_OVERLAY = None
if HEADLINE:
    min_dim = min(W, H)
    try:
        f_title = ImageFont.truetype(FONT_SANS, max(16, int(min_dim * 0.036))) if FONT_SANS else ImageFont.load_default()
        f_sub = ImageFont.truetype(FONT_MONO, max(11, int(min_dim * 0.02))) if FONT_MONO else ImageFont.load_default()
    except Exception:
        f_title = ImageFont.load_default()
        f_sub = ImageFont.load_default()
    ov = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    od = ImageDraw.Draw(ov)
    tb = od.textbbox((0, 0), HEADLINE, font=f_title)
    sb = od.textbbox((0, 0), SUBTITLE.upper(), font=f_sub) if SUBTITLE else (0, 0, 0, 0)
    pw = max(tb[2] - tb[0], sb[2] - sb[0]) + 56
    ph = (tb[3] - tb[1]) + ((sb[3] - sb[1] + 8) if SUBTITLE else 0) + 24
    px0 = (W - pw) // 2
    py0 = int(H * (0.90 if H <= W else 0.88)) - ph // 2
    card_bg = (255, 255, 255, 244) if THEME == "light" else (19, 26, 38, 240)
    card_bd = (203, 213, 225, 210) if THEME == "light" else (50, 65, 91, 210)
    txt_col = (15, 23, 42, 255) if THEME == "light" else (241, 245, 249, 255)
    od.rounded_rectangle([px0, py0, px0 + pw, py0 + ph], radius=14, fill=card_bg, outline=card_bd, width=2)
    od.ellipse([px0 + 16, py0 + ph // 2 - 5, px0 + 26, py0 + ph // 2 + 5], fill=COMP + (255,))
    tx = px0 + 36
    ty = py0 + 11
    if SUBTITLE:
        od.text((tx, ty), SUBTITLE.upper(), font=f_sub, fill=ACCENT + (255,))
        ty += (sb[3] - sb[1]) + 7
    od.text((tx, ty), HEADLINE, font=f_title, fill=txt_col)
    CAPTION_OVERLAY = ov

# Determine card size fitting cleanly inside canvas with breathing room
if is_image:
    raw_src = Image.open(input_path).convert("RGB")
    src_w0, src_h0 = raw_src.size
else:
    src_w0, src_h0 = int(cfg["srcWidth"]), int(cfg["srcHeight"])

src_aspect = max(0.45, min(2.4, src_w0 / max(1, src_h0)))
max_cw = int(W * (0.76 if W >= H else 0.84))
max_ch = int(H * (0.70 if W >= H else 0.62))
if max_cw / max_ch > src_aspect:
    CARD_H = max_ch
    CARD_W = int(round(CARD_H * src_aspect))
else:
    CARD_W = max_cw
    CARD_H = int(round(CARD_W / src_aspect))
CARD_W = max(160, (CARD_W // 2) * 2)
CARD_H = max(120, (CARD_H // 2) * 2)

# Pre-build rounded mask + clean studio bezel border for the floating 3D card
RADIUS = max(12, int(min(CARD_W, CARD_H) * 0.032))
CARD_MASK = Image.new("L", (CARD_W, CARD_H), 0)
ImageDraw.Draw(CARD_MASK).rounded_rectangle([0, 0, CARD_W - 1, CARD_H - 1], radius=RADIUS, fill=255)
BEZEL_IMG = Image.new("RGBA", (CARD_W, CARD_H), (0, 0, 0, 0))
bezel_col = (203, 213, 225, 220) if THEME == "light" else (50, 65, 91, 220)
ImageDraw.Draw(BEZEL_IMG).rounded_rectangle([0, 0, CARD_W - 1, CARD_H - 1], radius=RADIUS, outline=bezel_col, width=3)

# Start input reader if video
reader = None
if not is_image:
    reader = subprocess.Popen(
        [
            "ffmpeg", "-hide_banner", "-loglevel", "error",
            "-i", input_path,
            "-vf", f"scale={CARD_W}:{CARD_H}:flags=lanczos,fps={FPS},format=rgb24",
            "-f", "rawvideo", "-pix_fmt", "rgb24", "-",
        ],
        stdout=subprocess.PIPE,
    )

# Start FFmpeg encoder reading composited raw RGB frames
enc_cmd = [
    "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
    "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H}", "-r", str(FPS), "-i", "-",
]
if has_audio and not is_image:
    enc_cmd += ["-i", input_path, "-map", "0:v:0", "-map", "1:a:0", "-c:a", "aac", "-b:a", "128k", "-ar", "44100", "-ac", "2"]
else:
    enc_cmd += ["-f", "lavfi", "-t", f"{DUR:.3f}", "-i", "anullsrc=r=44100:cl=stereo", "-map", "0:v:0", "-map", "1:a:0", "-c:a", "aac", "-b:a", "128k"]

enc_cmd += [
    "-t", f"{DUR:.3f}",
    "-c:v", "libx264", "-preset", "veryfast", "-crf", "20",
    "-pix_fmt", "yuv420p", "-movflags", "+faststart", "-shortest",
    output_path,
]
encoder = subprocess.Popen(enc_cmd, stdin=subprocess.PIPE)

static_card_rgb = raw_src.resize((CARD_W, CARD_H), Image.Resampling.LANCZOS) if is_image else None
frame_bytes_len = CARD_W * CARD_H * 3
last_valid_card = static_card_rgb

def draw_cursor_and_ripples(draw_ctx, cx, cy, press_amt, active_ripples):
    for r_prog in active_ripples:
        rad = 10 + r_prog * 58
        alpha = int((1.0 - r_prog) * 210)
        draw_ctx.ellipse([cx - rad, cy - rad, cx + rad, cy + rad], outline=ACCENT + (alpha,), width=3)
        rad2 = 6 + max(0.0, r_prog - 0.14) * 38
        a2 = int(max(0.0, 1.0 - r_prog) * 180)
        if r_prog > 0.14:
            draw_ctx.ellipse([cx - rad2, cy - rad2, cx + rad2, cy + rad2], outline=COMP + (a2,), width=2)
    sc = 1.0 - 0.18 * press_amt
    # Clean macOS/studio-inspired dark pointer with crisp white border
    pts = [
        (0, 0), (0, 26), (7, 20), (12, 31), (16, 29), (11, 18), (20, 18)
    ]
    poly = [(cx + px * sc * 1.15, cy + py * sc * 1.15) for px, py in pts]
    shadow_poly = [(px + 2, py + 4) for px, py in poly]
    draw_ctx.polygon(shadow_poly, fill=(0, 0, 0, 95))
    draw_ctx.polygon(poly, fill=(15, 23, 42, 255), outline=(255, 255, 255, 255))

def get_cursor_state(t_sec):
    if not CLICKS:
        return None, 0.0, [], 1.0, 0.5, 0.5
    # Start off-center bottom-right
    prev_x, prev_y, prev_t = 0.78, 0.76, 0.0
    cur_x, cur_y = prev_x, prev_y
    press = 0.0
    ripples = []
    cam_zoom = 1.0
    focus_x, focus_y = 0.5, 0.5
    for ev in CLICKS:
        ct = float(ev.get("timeSec", DUR * 0.45))
        tx = max(0.06, min(0.94, float(ev.get("x", 0.5))))
        ty = max(0.06, min(0.94, float(ev.get("y", 0.5))))
        tz = max(1.0, min(1.85, float(ev.get("zoom", 1.38))))
        move_start = max(prev_t, ct - 0.65)
        if move_start <= t_sec <= ct:
            u = ease_in_out_cubic((t_sec - move_start) / max(0.05, ct - move_start))
            cur_x = prev_x + (tx - prev_x) * u
            cur_y = prev_y + (ty - prev_y) * u
        elif t_sec > ct:
            cur_x, cur_y = tx, ty
        if ct - 0.06 <= t_sec <= ct + 0.14:
            p = 1.0 - abs((t_sec - (ct + 0.03)) / 0.11)
            press = max(press, max(0.0, min(1.0, p)))
        if ct <= t_sec <= ct + 0.65:
            ripples.append((t_sec - ct) / 0.65)
        # Spring zoom in toward clicked hotspot, hold, gently relax near end
        if t_sec >= ct:
            zin = ease_out_cubic(min(1.0, (t_sec - ct) / 0.55))
            zout_start = max(ct + 1.25, DUR - 0.65)
            zout = ease_in_out_cubic((t_sec - zout_start) / 0.65) if t_sec > zout_start else 0.0
            eff = zin * (1.0 - 0.65 * zout)
            cam_zoom = max(cam_zoom, 1.0 + (tz - 1.0) * eff)
            focus_x = 0.5 + (tx - 0.5) * eff
            focus_y = 0.5 + (ty - 0.5) * eff
        prev_x, prev_y, prev_t = tx, ty, ct
    return (cur_x, cur_y), press, ripples, cam_zoom, focus_x, focus_y

src_quad = [(0, 0), (CARD_W, 0), (CARD_W, CARD_H), (0, CARD_H)]
FOCAL = max(W, H) * 1.15
CENTER_X, CENTER_Y = W * 0.5, H * (0.46 if HEADLINE else 0.50)

for i in range(TOTAL_FRAMES):
    t_sec = i / FPS
    u = i / max(1, TOTAL_FRAMES - 1)

    if reader is not None:
        buf = reader.stdout.read(frame_bytes_len)
        if len(buf) == frame_bytes_len:
            card_rgb = Image.frombytes("RGB", (CARD_W, CARD_H), buf)
            last_valid_card = card_rgb
        else:
            card_rgb = last_valid_card
    else:
        card_rgb = static_card_rgb

    card_rgba = card_rgb.convert("RGBA")
    card_rgba.putalpha(CARD_MASK)
    card_rgba = Image.alpha_composite(card_rgba, BEZEL_IMG)

    # 3D camera kinematics per preset
    float_y = math.sin(t_sec * 1.8) * (H * 0.011)
    if PRESET == "orbit_showcase":
        eu = ease_in_out_cubic(u)
        ry = -18.0 + 36.0 * eu
        rx = 5.5 - 3.0 * math.sin(u * math.pi)
        rz = -1.2 + 2.4 * eu
        scale = 0.94 + 0.06 * math.sin(u * math.pi)
        tx, ty = 0.0, float_y
        cursor_state = None
    elif PRESET == "cursor_click_zoom":
        eu = ease_out_cubic(min(1.0, u * 1.4))
        ry = -9.5 + 6.5 * eu
        rx = 6.0 - 3.5 * eu
        rz = -0.8 + 0.8 * eu
        cursor_pos, press, ripples, cam_zoom, fx, fy = get_cursor_state(t_sec)
        scale = (0.93 + 0.05 * eu) * cam_zoom
        tx = -(fx - 0.5) * CARD_W * (cam_zoom - 1.0) * 0.72
        ty = float_y - (fy - 0.5) * CARD_H * (cam_zoom - 1.0) * 0.65
        cursor_state = (cursor_pos, press, ripples)
    else:
        # hero_tilt_3d
        eu = ease_out_cubic(min(1.0, u * 1.35))
        ry = -16.0 + 21.0 * eu
        rx = 9.0 - 7.0 * eu
        rz = -2.2 + 2.2 * eu
        scale = 0.89 + 0.11 * eu
        tx = 0.0
        ty = float_y + (1.0 - eu) * H * 0.05
        cursor_state = None

    # Soft perspective drop shadow
    dst_pts = project_quad(CARD_W, CARD_H, rx, ry, rz, scale, tx, ty, FOCAL, CENTER_X, CENTER_Y)
    frame = STUDIO_BG.convert("RGBA")

    shadow_layer = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    sh_off_y = max(14, int(H * 0.032))
    sh_pts = [(px, py + sh_off_y) for px, py in dst_pts]
    sh_alpha = 52 if THEME == "light" else 135
    ImageDraw.Draw(shadow_layer).polygon(sh_pts, fill=(15, 23, 42, sh_alpha))
    shadow_layer = shadow_layer.filter(ImageFilter.GaussianBlur(radius=max(16, int(min(W, H) * 0.03))))
    frame = Image.alpha_composite(frame, shadow_layer)

    # Diagonal subtle glass sheen moving gently across screen
    sheen_x = int(CARD_W * (-0.3 + 1.6 * u))
    sheen = Image.new("RGBA", (CARD_W, CARD_H), (0, 0, 0, 0))
    sw = max(56, int(CARD_W * 0.16))
    ImageDraw.Draw(sheen).polygon(
        [(sheen_x, 0), (sheen_x + sw, 0), (sheen_x - sw // 2, CARD_H), (sheen_x - sw, CARD_H)],
        fill=(255, 255, 255, 24 if THEME == "light" else 18),
    )
    sheen = sheen.filter(ImageFilter.GaussianBlur(radius=14))
    s_alpha = ImageChops.multiply(sheen.split()[3], CARD_MASK)
    sheen.putalpha(s_alpha)
    card_rgba = Image.alpha_composite(card_rgba, sheen)

    # Project 3D quad using exact homography
    coeffs = find_persp_coeffs(dst_pts, src_quad)
    warped = card_rgba.transform((W, H), Image.Transform.PERSPECTIVE, coeffs, Image.Resampling.BILINEAR)
    frame = Image.alpha_composite(frame, warped)

    # Overlay animated cursor & click ripples projected onto the 3D surface
    if cursor_state and cursor_state[0] is not None:
        (cu, cv), press, ripples = cursor_state
        px, py = project_point(cu, cv, CARD_W, CARD_H, rx, ry, rz, scale, tx, ty, FOCAL, CENTER_X, CENTER_Y)
        c_layer = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        draw_cursor_and_ripples(ImageDraw.Draw(c_layer), px, py, press, ripples)
        frame = Image.alpha_composite(frame, c_layer)

    if CAPTION_OVERLAY is not None:
        frame = Image.alpha_composite(frame, CAPTION_OVERLAY)

    out_rgb = frame.convert("RGB")
    if FADE_IO:
        alpha = 1.0
        if t_sec < 0.28:
            alpha = t_sec / 0.28
        elif t_sec > DUR - 0.35:
            alpha = max(0.0, (DUR - t_sec) / 0.35)
        if alpha < 0.999:
            out_rgb = Image.blend(STUDIO_BG, out_rgb, alpha)

    encoder.stdin.write(out_rgb.tobytes())
    if i % max(1, TOTAL_FRAMES // 12) == 0 or i == TOTAL_FRAMES - 1:
        pct = int(round(((i + 1) / TOTAL_FRAMES) * 95))
        print(f"PROGRESS {pct}", file=sys.stderr, flush=True)

if reader is not None:
    reader.stdout.close()
    reader.wait()
encoder.stdin.close()
rc = encoder.wait()
if rc != 0:
    sys.exit(rc)
print("PROGRESS 100", file=sys.stderr, flush=True)
`;

/**
 * Renders a real 3D perspective UI showcase clip (tilting floating screen,
 * diagonal glass sheen, optional studio headline pill, animated cursor glide,
 * click ripples, and spring zoom toward clicked coordinates) using pure Python
 * Pillow homography piped directly into FFmpeg H.264/AAC.
 */
export async function render3dUiShowcase(
  options: Render3dShowcaseOptions
): Promise<Render3dShowcaseResult> {
  if (!fs.existsSync(options.inputPath)) {
    throw new Error(`Arquivo de entrada não encontrado para Motion 3D: ${options.inputPath}`);
  }
  fs.mkdirSync(path.dirname(options.outputPath), { recursive: true });

  const ext = path.extname(options.inputPath).toLowerCase();
  if (ext === '.svg') {
    throw new Error(
      'Motion 3D não suporta arquivos SVG diretamente. Use uma imagem PNG/JPG/WebP ou vídeo.'
    );
  }
  const isImage = IMAGE_EXTS.has(ext);
  const probe = await probeMedia(options.inputPath).catch(() => null);

  const ratio = options.aspectRatio ?? '16:9';
  const quality = options.renderQuality ?? 'standard';
  const dims = resolveDimensions(ratio, quality);
  const fps = Math.max(15, Math.min(30, options.fps ?? 30));
  const preset: Motion3dPreset = options.preset ?? 'hero_tilt_3d';
  const durationSec = Math.max(
    1.0,
    Math.min(
      30,
      options.durationSec ?? (isImage ? 4.0 : Math.max(1.5, probe?.durationSec || 4.0))
    )
  );

  const defaultClicks: UiClickEvent[] =
    preset === 'cursor_click_zoom'
      ? [{ timeSec: Number((durationSec * 0.42).toFixed(2)), x: 0.56, y: 0.54, zoom: 1.42 }]
      : [];
  const clicks =
    options.clicks && options.clicks.length > 0 ? options.clicks : defaultClicks;

  const payload = JSON.stringify({
    inputPath: options.inputPath,
    outputPath: options.outputPath,
    isImage,
    hasAudio: Boolean(!isImage && probe?.hasAudio),
    srcWidth: probe?.width || dims.width,
    srcHeight: probe?.height || dims.height,
    width: dims.width,
    height: dims.height,
    fps,
    durationSec,
    preset,
    studioTheme: options.studioTheme ?? 'dark',
    accentHex: options.accentHex ?? '#2563EB',
    compHex: options.compHex ?? '#EA580C',
    clicks,
    headline: options.headline ?? '',
    subtitle: options.subtitle ?? '',
    fadeInOut: options.fadeInOut ?? true,
    fontSans: pickFont(FONT_SANS_CANDIDATES),
    fontMono: pickFont(FONT_MONO_CANDIDATES),
  });

  const tmpScript = path.join(os.tmpdir(), `rig-m3d-${Date.now()}-${Math.random().toString(36).slice(2, 6)}.py`);
  fs.writeFileSync(tmpScript, MOTION_3D_PY_SCRIPT, 'utf-8');

  try {
    await new Promise<void>((resolve, reject) => {
      const child = spawn('python3', [tmpScript, payload], {
        stdio: ['ignore', 'ignore', 'pipe'],
        signal: options.signal,
      });
      let stderrBuf = '';
      child.stderr.on('data', (chunk: Buffer) => {
        const text = chunk.toString('utf-8');
        stderrBuf += text;
        for (const line of text.split('\n')) {
          const m = line.match(/PROGRESS\s+(\d+)/);
          if (m && options.onProgress) {
            options.onProgress(Math.min(99, Number(m[1])));
          }
        }
      });
      child.on('error', (err) => reject(err));
      child.on('close', (code) => {
        if (code === 0) resolve();
        else reject(new Error(`Motion 3D falhou (exit ${code}): ${stderrBuf.slice(-400)}`));
      });
    });
  } finally {
    fs.rmSync(tmpScript, { recursive: true, force: true });
  }

  const stat = fs.statSync(options.outputPath);
  return {
    outputPath: options.outputPath,
    durationSec: Number(durationSec.toFixed(2)),
    sizeBytes: stat.size,
    width: dims.width,
    height: dims.height,
    preset,
  };
}
