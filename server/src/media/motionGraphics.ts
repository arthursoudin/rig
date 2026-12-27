import fs from 'node:fs';
import path from 'node:path';
import type {
  CaptionSize,
  CaptionStyle,
  MotionGraphicOverlay,
  MotionTheme,
  WordCaptionSegment,
} from '../types.js';

export interface BuildMotionAssOptions {
  width: number;
  height: number;
  durationSec: number;
  accentHex?: string;
  motionTheme?: MotionTheme;
  captionStyle?: CaptionStyle;
  captionSize?: CaptionSize;
  fontFamily?: string;
  overlays?: MotionGraphicOverlay[];
  captions?: WordCaptionSegment[];
}

export function hexToAssColor(hex: string, alpha = 0): string {
  const clean = hex.replace(/^#/, '').trim();
  const normalized =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean.padEnd(6, '0').slice(0, 6);
  const r = normalized.slice(0, 2).toUpperCase();
  const g = normalized.slice(2, 4).toUpperCase();
  const b = normalized.slice(4, 6).toUpperCase();
  const a = Math.max(0, Math.min(255, Math.round(alpha)))
    .toString(16)
    .toUpperCase()
    .padStart(2, '0');
  return `&H${a}${b}${g}${r}`;
}

function formatAssTime(sec: number): string {
  const safe = Math.max(0, sec);
  const csTotal = Math.round(safe * 100);
  const hours = Math.floor(csTotal / 360_000);
  const mins = Math.floor((csTotal % 360_000) / 6_000);
  const secs = Math.floor((csTotal % 6_000) / 100);
  const cs = csTotal % 100;
  return `${hours}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

function escapeAssText(raw: string): string {
  return raw
    .replace(/\{\{TITLE\}\}/g, 'RIG')
    .replace(/\r?\n/g, '\\N')
    .replace(/[{}]/g, '')
    .trim();
}

function buildRectDrawing(w: number, h: number): string {
  const rw = Math.max(2, Math.round(w));
  const rh = Math.max(2, Math.round(h));
  return `m 0 0 l ${rw} 0 ${rw} ${rh} 0 ${rh}`;
}

function buildSlashDrawing(w: number, h: number, slant = 18): string {
  const rw = Math.max(40, Math.round(w));
  const rh = Math.max(24, Math.round(h));
  const s = Math.max(6, Math.min(Math.round(rh * 0.45), Math.round(slant)));
  return `m ${s} 0 l ${rw} 0 ${rw - s} ${rh} 0 ${rh}`;
}

function buildSlashTickDrawing(h: number, slant = 18, thickness = 9): string {
  const rh = Math.max(24, Math.round(h));
  const s = Math.max(6, Math.min(Math.round(rh * 0.45), Math.round(slant)));
  const t = Math.max(4, Math.round(thickness));
  return `m ${s} 0 l ${s + t} 0 ${t} ${rh} 0 ${rh}`;
}

function buildWordEvents(
  captions: WordCaptionSegment[],
  durationSec: number,
  captionStyle: CaptionStyle,
  accentHex: string
): string[] {
  const events: string[] = [];
  const highlightHex = captionStyle === 'pop_yellow' ? '#F59E0B' : accentHex;
  const highlightAss = hexToAssColor(highlightHex);
  const whiteAss = '&H00F2F2F0';

  const isWhisper = captionStyle === 'whisper_clean' || captionStyle === 'clean';
  const chunkSize = isWhisper ? 6 : captionStyle === 'kinetic_highlight' ? 4 : 3;
  const styleName =
    captionStyle === 'whisper_clean'
      ? 'CaptionWhisper'
      : captionStyle === 'kinetic_highlight'
        ? 'CaptionKinetic'
        : captionStyle === 'pop_yellow'
          ? 'CaptionPop'
          : 'CaptionEditorial';

  for (const seg of captions) {
    const start = Math.max(0, seg.startSec);
    const end = Math.min(Math.max(durationSec, seg.endSec), seg.endSec);
    if (end <= start || !seg.text.trim()) continue;

    const words = seg.text.trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) continue;

    if (isWhisper) {
      const totalDur = end - start;
      const chunkCount = Math.ceil(words.length / chunkSize);
      const chunkDur = totalDur / chunkCount;
      for (let c = 0; c < chunkCount; c += 1) {
        const chunkWords = words.slice(c * chunkSize, (c + 1) * chunkSize);
        const wStart = start + c * chunkDur;
        const wEnd = start + (c + 1) * chunkDur;
        const rendered = chunkWords.map((w) => escapeAssText(w)).join(' ');
        events.push(
          `Dialogue: 20,${formatAssTime(wStart)},${formatAssTime(wEnd)},${styleName},,0,0,0,,{\\fad(90,110)\\blur2}${rendered}`
        );
      }
      continue;
    }

    const totalDur = end - start;
    const wordDur = totalDur / words.length;
    for (let c = 0; c < words.length; c += chunkSize) {
      const chunkWords = words.slice(c, c + chunkSize);
      for (let wi = 0; wi < chunkWords.length; wi += 1) {
        const globalIdx = c + wi;
        const wStart = start + globalIdx * wordDur;
        const wEnd = start + (globalIdx + 1) * wordDur;
        const rendered = chunkWords
          .map((word, j) => {
            const safeWord = escapeAssText(word);
            if (j === wi) {
              if (captionStyle === 'kinetic_highlight') {
                return `{\\c${highlightAss}}${safeWord}{\\c${whiteAss}}`;
              }
              return `{\\c${highlightAss}\\fscx104\\fscy104}${safeWord}{\\c${whiteAss}\\fscx100\\fscy100}`;
            }
            return safeWord;
          })
          .join(' ');
        events.push(
          `Dialogue: 20,${formatAssTime(wStart)},${formatAssTime(wEnd)},${styleName},,0,0,0,,${rendered}`
        );
      }
    }
  }

  return events;
}

function buildOverlayEvents(
  overlays: MotionGraphicOverlay[],
  width: number,
  height: number,
  durationSec: number,
  defaultAccentHex: string,
  motionTheme: MotionTheme
): string[] {
  if (motionTheme === 'none' || overlays.length === 0) {
    return [];
  }

  const events: string[] = [];
  const isVertical = height > width;

  for (const ov of overlays) {
    const start = Math.max(0, Math.min(ov.startSec, Math.max(0, durationSec - 0.3)));
    const end = Math.max(start + 0.3, Math.min(ov.endSec, durationSec));
    const t0 = formatAssTime(start);
    const t1 = formatAssTime(end);
    const accent = ov.accentHex || defaultAccentHex;
    const accentAss = hexToAssColor(accent);
    const slashFillAss = hexToAssColor('#0D0E10', 55);
    const textMain = escapeAssText(ov.text);
    const textSub = ov.subtitle ? escapeAssText(ov.subtitle) : '';

    if (motionTheme === 'kinetic_type') {
      // Zero boxes or borders: direct editorial kinetic typography with animated accent underline sweep
      const anchorX = Math.round(width * 0.08);
      const isBottom = ov.type === 'lower_third';
      const anchorY = isBottom
        ? Math.round(height * (isVertical ? 0.68 : 0.78))
        : Math.round(height * (isVertical ? 0.19 : 0.18));
      const lineW = Math.min(Math.round(width * 0.66), Math.max(140, textMain.length * (isVertical ? 26 : 20)));
      const lineY = anchorY + (isVertical ? 40 : 32);

      events.push(
        `Dialogue: 12,${t0},${t1},KineticTitle,,0,0,0,,{\\an4\\pos(${anchorX},${anchorY})\\bord0\\blur5\\shad4\\fscx96\\fscy96\\t(0,220,0.4,\\fscx100\\fscy100)\\fad(160,220)}${textMain}`
      );
      events.push(
        `Dialogue: 11,${t0},${t1},Shape,,0,0,0,,{\\an7\\pos(${anchorX},${lineY})\\1c${accentAss}\\bord0\\fscx0\\t(0,260,0.35,\\fscx100)\\fad(140,220)\\p1}${buildRectDrawing(lineW, 4)}{\\p0}`
      );
      if (textSub) {
        events.push(
          `Dialogue: 12,${t0},${t1},MonoKicker,,0,0,0,,{\\an4\\pos(${anchorX},${lineY + (isVertical ? 26 : 22)})\\bord0\\blur3\\shad2\\fsp2\\fad(220,220)}${textSub}`
        );
      }
      continue;
    }

    if (motionTheme === 'cinema_hairline') {
      // Zero boxes or borders: serif title + tracked monospace kicker + expanding 2px hairline
      const centerX = Math.round(width / 2);
      const titleY = Math.round(height * (ov.type === 'lower_third' ? 0.72 : 0.44));
      const ruleW = Math.min(Math.round(width * 0.48), Math.max(120, textMain.length * 18));
      const ruleY = titleY + (isVertical ? 38 : 32);

      events.push(
        `Dialogue: 12,${t0},${t1},CinemaTitle,,0,0,0,,{\\an5\\pos(${centerX},${titleY})\\bord0\\blur4\\shad3\\t(0,280,0.4,\\blur0)\\fad(220,280)}${textMain}`
      );
      events.push(
        `Dialogue: 11,${t0},${t1},Shape,,0,0,0,,{\\an5\\pos(${centerX},${ruleY})\\1c${accentAss}\\bord0\\fscx0\\t(0,320,0.35,\\fscx100)\\fad(180,260)\\p1}${buildRectDrawing(ruleW, 2)}{\\p0}`
      );
      if (textSub) {
        events.push(
          `Dialogue: 12,${t0},${t1},MonoKicker,,0,0,0,,{\\an5\\pos(${centerX},${ruleY + (isVertical ? 28 : 24)})\\bord0\\shad2\\fsp3\\fad(280,260)}${textSub.toUpperCase()}`
        );
      }
      continue;
    }

    if (motionTheme === 'highlight_slash') {
      // Chamfered parallelogram slash ribbon — no 90° rectangular blocks
      const slant = isVertical ? 22 : 16;
      const ribbonH = isVertical ? 76 : 58;
      const ribbonW = Math.min(
        Math.round(width * (isVertical ? 0.78 : 0.56)),
        Math.max(240, textMain.length * (isVertical ? 22 : 18) + 84)
      );
      const posX = isVertical ? Math.round(width * 0.08) : Math.round(width * 0.06);
      const posY =
        ov.type === 'lower_third'
          ? Math.round(height * (isVertical ? 0.68 : 0.78))
          : Math.round(height * (isVertical ? 0.2 : 0.14));

      events.push(
        `Dialogue: 10,${t0},${t1},Shape,,0,0,0,,{\\an7\\pos(${posX},${posY})\\1c${slashFillAss}\\bord0\\fscx92\\fscy92\\t(0,150,0.25,\\fscx100\\fscy100)\\fad(90,180)\\p1}${buildSlashDrawing(ribbonW, ribbonH, slant)}{\\p0}`
      );
      events.push(
        `Dialogue: 11,${t0},${t1},Shape,,0,0,0,,{\\an7\\pos(${posX},${posY})\\1c${accentAss}\\bord0\\fscx92\\fscy92\\t(0,150,0.25,\\fscx100\\fscy100)\\fad(90,180)\\p1}${buildSlashTickDrawing(ribbonH, slant, 9)}{\\p0}`
      );
      events.push(
        `Dialogue: 12,${t0},${t1},SlashTitle,,0,0,0,,{\\an4\\pos(${posX + slant + 22},${posY + Math.round(ribbonH / 2)})\\bord0\\fscx92\\fscy92\\t(0,150,0.25,\\fscx100\\fscy100)\\fad(90,180)}${textMain.toUpperCase()}`
      );
      if (textSub) {
        events.push(
          `Dialogue: 12,${t0},${t1},MonoKicker,,0,0,0,,{\\an7\\pos(${posX + slant + 10},${posY - (isVertical ? 26 : 22)})\\bord0\\shad2\\fsp3\\fad(120,180)}${textSub.toUpperCase()}`
        );
      }
      continue;
    }

    // broadcast_lower: floating lower-left editorial nameplate with sweeping 3px accent baseline
    const baseX = Math.round(width * 0.07);
    const baseY = Math.round(height * (isVertical ? 0.69 : 0.79));
    const lineW = Math.min(
      Math.round(width * 0.54),
      Math.max(150, textMain.length * (isVertical ? 20 : 16))
    );
    const lineY = baseY + (isVertical ? 24 : 20);

    events.push(
      `Dialogue: 12,${t0},${t1},BroadcastTitle,,0,0,0,,{\\an4\\pos(${baseX},${baseY})\\bord0\\blur4\\shad3\\fad(150,220)}${textMain}`
    );
    events.push(
      `Dialogue: 11,${t0},${t1},Shape,,0,0,0,,{\\an7\\pos(${baseX},${lineY})\\1c${accentAss}\\bord0\\fscx0\\t(0,260,0.35,\\fscx100)\\fad(120,220)\\p1}${buildRectDrawing(lineW, 3)}{\\p0}`
    );
    if (textSub) {
      events.push(
        `Dialogue: 12,${t0},${t1},MonoKicker,,0,0,0,,{\\an4\\pos(${baseX},${lineY + (isVertical ? 22 : 18)})\\bord0\\blur2\\shad2\\fsp2\\fad(200,220)}${textSub}`
      );
    }
  }

  return events;
}

export function buildMotionGraphicsAss(options: BuildMotionAssOptions): string {
  const {
    width,
    height,
    durationSec,
    accentHex = '#E85D2A',
    motionTheme = 'kinetic_type',
    captionStyle = 'editorial',
    captionSize = 'md',
    fontFamily = 'Liberation Sans',
    overlays = [],
    captions = [],
  } = options;

  const isVertical = height > width;
  const sizeScale = captionSize === 'sm' ? 0.82 : captionSize === 'lg' ? 1.22 : 1.0;
  const captionMarginV = isVertical ? 300 : 76;
  const kineticSize = isVertical ? 54 : 44;
  const cinemaSize = isVertical ? 52 : 42;
  const slashSize = isVertical ? 32 : 25;
  const broadcastSize = isVertical ? 38 : 30;
  const kickerSize = isVertical ? 22 : 17;
  const capWhisperSize = Math.round((isVertical ? 38 : 30) * sizeScale);
  const capKineticSize = Math.round((isVertical ? 48 : 38) * sizeScale);
  const capEditorialSize = Math.round((isVertical ? 50 : 40) * sizeScale);
  const capPopSize = Math.round((isVertical ? 54 : 42) * sizeScale);

  const header = `[Script Info]
Title: RIG Craft Motion
ScriptType: v4.00+
WrapStyle: 0
ScaledBorderAndShadow: yes
PlayResX: ${width}
PlayResY: ${height}

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Shape,${fontFamily},20,&H0015171A,&H00000000,&H000D0E10,&H00000000,0,0,0,0,100,100,0,0,1,0,0,7,0,0,0,1
Style: KineticTitle,${fontFamily},${kineticSize},&H00F2F2F0,&H00000000,&H000D0E10,&H90000000,1,0,0,0,100,100,0.5,0,1,0,4,4,20,20,20,1
Style: CinemaTitle,Liberation Serif,${cinemaSize},&H00F4F3EE,&H00000000,&H000D0E10,&H80000000,0,0,0,0,100,100,1,0,1,0,3,5,20,20,20,1
Style: SlashTitle,Liberation Mono,${slashSize},&H00F2F2F0,&H00000000,&H000D0E10,&H00000000,1,0,0,0,100,100,2,0,1,0,0,4,16,16,16,1
Style: BroadcastTitle,${fontFamily},${broadcastSize},&H00F2F2F0,&H00000000,&H000D0E10,&H90000000,1,0,0,0,100,100,0.3,0,1,0,3,4,20,20,20,1
Style: MonoKicker,Liberation Mono,${kickerSize},&H00D4D8DF,&H00000000,&H000D0E10,&H90000000,0,0,0,0,100,100,2,0,1,0,2,4,20,20,20,1
Style: CaptionWhisper,${fontFamily},${capWhisperSize},&H00F4F3EE,&H00000000,&H000D0E10,&H78000000,0,0,0,0,100,100,0.2,0,1,1,2,2,72,72,${captionMarginV},1
Style: CaptionKinetic,${fontFamily},${capKineticSize},&H00F2F2F0,&H00000000,&H000D0E10,&H88000000,1,0,0,0,100,100,0.2,0,1,2,2,2,64,64,${captionMarginV},1
Style: CaptionEditorial,${fontFamily},${capEditorialSize},&H00F2F2F0,&H00000000,&H000D0E10,&H800D0E10,1,0,0,0,100,100,0,0,1,2.5,2,2,60,60,${captionMarginV},1
Style: CaptionPop,${fontFamily},${capPopSize},&H00FFFFFF,&H00000000,&H000D0E10,&H88000000,1,0,0,0,100,100,0,0,1,2.5,2,2,60,60,${captionMarginV},1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text`;

  const lines = [
    ...buildOverlayEvents(overlays, width, height, durationSec, accentHex, motionTheme),
    ...buildWordEvents(captions, durationSec, captionStyle, accentHex),
  ];

  return `${header}\n${lines.join('\n')}\n`;
}

export function writeMotionGraphicsAss(
  options: BuildMotionAssOptions,
  filePath: string
): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, buildMotionGraphicsAss(options), 'utf-8');
}
