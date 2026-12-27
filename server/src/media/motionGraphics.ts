import fs from 'node:fs';
import path from 'node:path';
import type { MotionGraphicOverlay, WordCaptionSegment } from '../types.js';

export interface BuildMotionAssOptions {
  width: number;
  height: number;
  durationSec: number;
  accentHex?: string;
  captionStyle?: 'editorial' | 'pop_yellow' | 'clean';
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
    .replace(/\r?\n/g, '\\N')
    .replace(/[{}]/g, '')
    .trim();
}

function buildRectDrawing(w: number, h: number): string {
  const rw = Math.max(10, Math.round(w));
  const rh = Math.max(10, Math.round(h));
  return `m 0 0 l ${rw} 0 ${rw} ${rh} 0 ${rh}`;
}

function buildWordEvents(
  captions: WordCaptionSegment[],
  durationSec: number,
  captionStyle: 'editorial' | 'pop_yellow' | 'clean',
  accentHex: string
): string[] {
  const events: string[] = [];
  const highlightHex = captionStyle === 'pop_yellow' ? '#FACC15' : accentHex;
  const highlightAss = hexToAssColor(highlightHex);
  const whiteAss = '&H00F2F2F0';

  for (const seg of captions) {
    const start = Math.max(0, seg.startSec);
    const end = Math.min(Math.max(durationSec, seg.endSec), seg.endSec);
    if (end <= start || !seg.text.trim()) continue;

    const words = seg.text.trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) continue;

    // Group words into rhythmic 3-word chunks for mobile readability
    const chunkSize = captionStyle === 'clean' ? 6 : 3;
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
            if (j === wi && captionStyle !== 'clean') {
              return `{\\c${highlightAss}\\fscx110\\fscy110}${safeWord}{\\c${whiteAss}\\fscx100\\fscy100}`;
            }
            return safeWord;
          })
          .join(' ');
        const styleName = captionStyle === 'pop_yellow' ? 'CaptionPop' : 'CaptionEditorial';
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
  defaultAccentHex: string
): string[] {
  const events: string[] = [];
  const isVertical = height > width;

  for (const ov of overlays) {
    const start = Math.max(0, Math.min(ov.startSec, Math.max(0, durationSec - 0.3)));
    const end = Math.max(start + 0.3, Math.min(ov.endSec, durationSec));
    const t0 = formatAssTime(start);
    const t1 = formatAssTime(end);
    const accent = ov.accentHex || defaultAccentHex;
    const accentAss = hexToAssColor(accent);
    const bgAss = hexToAssColor('#0D0E10', 30);
    const borderAss = hexToAssColor('#2A2E35', 20);
    const textMain = escapeAssText(ov.text.toUpperCase());
    const textSub = ov.subtitle ? escapeAssText(ov.subtitle) : '';

    if (ov.type === 'hook_banner') {
      const boxW = Math.round(width * (isVertical ? 0.84 : 0.62));
      const boxH = textSub ? (isVertical ? 148 : 112) : isVertical ? 104 : 84;
      const centerX = Math.round(width / 2);
      const topY = isVertical ? Math.round(height * 0.14) : Math.round(height * 0.1);
      const boxX = centerX - Math.round(boxW / 2);

      // Background dark industrial card
      events.push(
        `Dialogue: 10,${t0},${t1},Shape,,0,0,0,,{\\an7\\pos(${boxX},${topY})\\1c${bgAss}\\3c${borderAss}\\bord2\\fad(150,200)\\p1}${buildRectDrawing(boxW, boxH)}{\\p0}`
      );
      // Left accent signal bar
      events.push(
        `Dialogue: 11,${t0},${t1},Shape,,0,0,0,,{\\an7\\pos(${boxX},${topY})\\1c${accentAss}\\bord0\\fad(150,200)\\p1}${buildRectDrawing(14, boxH)}{\\p0}`
      );
      // Title text with pop-in scale
      const titleY = textSub ? topY + Math.round(boxH * 0.36) : topY + Math.round(boxH * 0.5);
      events.push(
        `Dialogue: 12,${t0},${t1},HookTitle,,0,0,0,,{\\an5\\pos(${centerX + 8},${titleY})\\fscx88\\fscy88\\t(0,180,\\fscx100\\fscy100)\\fad(120,180)}${textMain}`
      );
      if (textSub) {
        events.push(
          `Dialogue: 12,${t0},${t1},HookSub,,0,0,0,,{\\an5\\pos(${centerX + 8},${topY + Math.round(boxH * 0.72)})\\fad(180,180)}${textSub}`
        );
      }
    } else if (ov.type === 'lower_third') {
      const boxW = Math.round(width * (isVertical ? 0.76 : 0.44));
      const boxH = textSub ? (isVertical ? 124 : 96) : isVertical ? 84 : 68;
      const targetX = isVertical ? Math.round(width * 0.08) : Math.round(width * 0.05);
      const startX = -boxW;
      const posY = isVertical ? Math.round(height * 0.67) : Math.round(height * 0.78);

      events.push(
        `Dialogue: 10,${t0},${t1},Shape,,0,0,0,,{\\an7\\move(${startX},${posY},${targetX},${posY},0,220)\\1c${bgAss}\\3c${borderAss}\\bord2\\fad(100,220)\\p1}${buildRectDrawing(boxW, boxH)}{\\p0}`
      );
      events.push(
        `Dialogue: 11,${t0},${t1},Shape,,0,0,0,,{\\an7\\move(${startX},${posY},${targetX},${posY},0,220)\\1c${accentAss}\\bord0\\fad(100,220)\\p1}${buildRectDrawing(10, boxH)}{\\p0}`
      );
      events.push(
        `Dialogue: 12,${t0},${t1},LowerTitle,,0,0,0,,{\\an4\\move(${startX + 32},${posY + (textSub ? 38 : Math.round(boxH / 2))},${targetX + 32},${posY + (textSub ? 38 : Math.round(boxH / 2))},0,220)\\fad(100,220)}${escapeAssText(ov.text)}`
      );
      if (textSub) {
        events.push(
          `Dialogue: 12,${t0},${t1},LowerSub,,0,0,0,,{\\an4\\move(${startX + 32},${posY + boxH - 28},${targetX + 32},${posY + boxH - 28},0,220)\\fad(120,220)}${textSub}`
        );
      }
    } else if (ov.type === 'callout_badge') {
      const badgeW = Math.min(Math.round(width * 0.68), Math.max(220, ov.text.length * 26 + 70));
      const badgeH = isVertical ? 68 : 54;
      const posX = isVertical ? Math.round((width - badgeW) / 2) : width - badgeW - 60;
      const posY = isVertical ? Math.round(height * 0.28) : 64;

      events.push(
        `Dialogue: 14,${t0},${t1},Shape,,0,0,0,,{\\an7\\pos(${posX},${posY})\\1c${accentAss}\\bord0\\fad(120,180)\\p1}${buildRectDrawing(badgeW, badgeH)}{\\p0}`
      );
      events.push(
        `Dialogue: 15,${t0},${t1},BadgeText,,0,0,0,,{\\an5\\pos(${posX + Math.round(badgeW / 2)},${posY + Math.round(badgeH / 2)})\\fscx80\\fscy80\\t(0,160,\\fscx100\\fscy100)\\fad(100,160)}${textMain}`
      );
    } else if (ov.type === 'chapter_card') {
      const barW = Math.round(width * (isVertical ? 0.8 : 0.48));
      const barH = textSub ? 110 : 76;
      const posX = Math.round((width - barW) / 2);
      const posY = Math.round(height * 0.44);

      events.push(
        `Dialogue: 10,${t0},${t1},Shape,,0,0,0,,{\\an7\\pos(${posX},${posY})\\1c${bgAss}\\3c${accentAss}\\bord2\\fad(180,220)\\p1}${buildRectDrawing(barW, barH)}{\\p0}`
      );
      events.push(
        `Dialogue: 12,${t0},${t1},HookTitle,,0,0,0,,{\\an5\\pos(${Math.round(width / 2)},${posY + (textSub ? 38 : Math.round(barH / 2))})\\fad(180,220)}${textMain}`
      );
      if (textSub) {
        events.push(
          `Dialogue: 12,${t0},${t1},HookSub,,0,0,0,,{\\an5\\pos(${Math.round(width / 2)},${posY + 76})\\fad(180,220)}${textSub}`
        );
      }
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
    captionStyle = 'editorial',
    fontFamily = 'Liberation Sans',
    overlays = [],
    captions = [],
  } = options;

  const isVertical = height > width;
  const captionMarginV = isVertical ? 320 : 88;
  const hookSize = isVertical ? 48 : 38;
  const hookSubSize = isVertical ? 28 : 22;
  const lowerSize = isVertical ? 34 : 28;
  const lowerSubSize = isVertical ? 24 : 20;
  const badgeSize = isVertical ? 30 : 24;
  const capEditorialSize = isVertical ? 54 : 42;
  const capPopSize = isVertical ? 60 : 46;

  const header = `[Script Info]
Title: RIG Motion Graphics
ScriptType: v4.00+
WrapStyle: 0
ScaledBorderAndShadow: yes
PlayResX: ${width}
PlayResY: ${height}

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Shape,${fontFamily},20,&H0015171A,&H00000000,&H002A2E35,&H00000000,0,0,0,0,100,100,0,0,1,0,0,7,0,0,0,1
Style: HookTitle,${fontFamily},${hookSize},&H00F2F2F0,&H00000000,&H000D0E10,&H00000000,1,0,0,0,100,100,1,0,1,2,0,5,20,20,20,1
Style: HookSub,${fontFamily},${hookSubSize},&H00B5BAC4,&H00000000,&H000D0E10,&H00000000,0,0,0,0,100,100,0,0,1,1,0,5,20,20,20,1
Style: LowerTitle,${fontFamily},${lowerSize},&H00F2F2F0,&H00000000,&H000D0E10,&H00000000,1,0,0,0,100,100,0,0,1,1,0,4,20,20,20,1
Style: LowerSub,${fontFamily},${lowerSubSize},&H00A5AAB4,&H00000000,&H000D0E10,&H00000000,0,0,0,0,100,100,0,0,1,1,0,4,20,20,20,1
Style: BadgeText,${fontFamily},${badgeSize},&H00FFFFFF,&H00000000,&H000D0E10,&H00000000,1,0,0,0,100,100,1,0,1,0,0,5,12,12,12,1
Style: CaptionEditorial,${fontFamily},${capEditorialSize},&H00F2F2F0,&H00000000,&H000D0E10,&H800D0E10,1,0,0,0,100,100,0,0,1,4,2,2,60,60,${captionMarginV},1
Style: CaptionPop,${fontFamily},${capPopSize},&H00FFFFFF,&H00000000,&H00000000,&H90000000,1,0,0,0,100,100,0,0,1,6,2,2,60,60,${captionMarginV},1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text`;

  const lines = [
    ...buildOverlayEvents(overlays, width, height, durationSec, accentHex),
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
