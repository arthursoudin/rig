import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export type HyperframesTrackKind = 'video' | 'image' | 'text' | 'shape' | 'caption' | 'audio';

export interface HyperframesTransform {
  x?: number; // % from center (-100..100)
  y?: number; // % from center (-100..100)
  scale?: number;
  rotateX?: number; // deg (CSS 3D)
  rotateY?: number; // deg (CSS 3D)
  rotateZ?: number; // deg
  opacity?: number; // 0..1
  borderRadius?: number; // px
}

export interface HyperframesTrackItem {
  id: string;
  kind: HyperframesTrackKind;
  layer: number; // z-index
  startSec: number;
  endSec: number;
  src?: string;
  text?: string;
  color?: string;
  background?: string;
  fontSize?: number;
  widthPct?: number;
  heightPct?: number;
  from?: HyperframesTransform;
  to?: HyperframesTransform;
}

export interface HyperframesCompositionInput {
  title: string;
  width: number;
  height: number;
  fps?: number;
  durationSec: number;
  backgroundHex?: string;
  accentHex?: string;
  perspectivePx?: number;
  tracks: HyperframesTrackItem[];
}

export interface HyperframesRenderResult {
  htmlPath: string;
  outputMp4Path: string | null;
  backend: 'hyperframes-cli' | 'html-composition';
  durationSec: number;
  trackCount: number;
  warning?: string;
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeAttr(raw: string): string {
  return escapeHtml(raw);
}

/**
 * Checks whether the external HyperFrames CLI is installed in PATH.
 */
export async function isHyperframesCliAvailable(): Promise<boolean> {
  try {
    await execFileAsync('hyperframes', ['--version'], { timeout: 2500 });
    return true;
  } catch {
    return false;
  }
}

/**
 * Generates a self-contained, deterministic HTML composition following the
 * HyperFrames contract (data-start / data-end / data-layer + seekable clock).
 * Supports CSS 3D perspective transforms, multi-track video/image/shape/text/caption
 * layers, and works completely offline without external CDNs.
 */
export function buildHyperframesHtml(input: HyperframesCompositionInput): string {
  const width = Math.max(320, Math.round(input.width));
  const height = Math.max(320, Math.round(input.height));
  const fps = Math.max(15, Math.min(60, Math.round(input.fps ?? 30)));
  const durationSec = Math.max(0.5, Number(input.durationSec.toFixed(3)));
  const bg = /^#[0-9a-fA-F]{6}$/.test(input.backgroundHex ?? '')
    ? input.backgroundHex!
    : '#0D0E10';
  const accent = /^#[0-9a-fA-F]{6}$/.test(input.accentHex ?? '')
    ? input.accentHex!
    : '#2563EB';
  const perspectivePx = Math.max(400, Math.min(2400, Math.round(input.perspectivePx ?? 1200)));

  const sortedTracks = [...input.tracks].sort((a, b) => a.layer - b.layer);

  const elementsHtml = sortedTracks
    .map((item) => {
      const start = Math.max(0, Number(item.startSec.toFixed(3)));
      const end = Math.max(start + 0.05, Math.min(durationSec, Number(item.endSec.toFixed(3))));
      const fromJson = escapeAttr(JSON.stringify(item.from ?? {}));
      const toJson = escapeAttr(JSON.stringify(item.to ?? item.from ?? {}));
      const baseStyle = [
        `position:absolute`,
        `z-index:${Math.round(item.layer)}`,
        `left:50%`,
        `top:50%`,
        `width:${item.widthPct ?? (item.kind === 'video' ? 100 : item.kind === 'caption' ? 86 : 60)}%`,
        item.heightPct ? `height:${item.heightPct}%` : '',
        `transform-origin:center center`,
        `will-change:transform,opacity`,
      ]
        .filter(Boolean)
        .join(';');

      const attrs =
        `id="track-${escapeAttr(item.id)}" ` +
        `class="hf-track hf-${item.kind}" ` +
        `data-track="${escapeAttr(item.id)}" ` +
        `data-kind="${item.kind}" ` +
        `data-layer="${Math.round(item.layer)}" ` +
        `data-start="${start}" ` +
        `data-end="${end}" ` +
        `data-from="${fromJson}" ` +
        `data-to="${toJson}"`;

      if (item.kind === 'video' && item.src) {
        return `<video ${attrs} src="${escapeAttr(item.src)}" muted playsinline preload="auto" style="${baseStyle};object-fit:cover;border-radius:${item.from?.borderRadius ?? 0}px;"></video>`;
      }
      if (item.kind === 'image' && item.src) {
        return `<img ${attrs} src="${escapeAttr(item.src)}" alt="" style="${baseStyle};object-fit:contain;border-radius:${item.from?.borderRadius ?? 12}px;" />`;
      }
      if (item.kind === 'audio' && item.src) {
        return `<audio ${attrs} src="${escapeAttr(item.src)}" preload="auto"></audio>`;
      }
      if (item.kind === 'shape') {
        const bgCol = item.background || accent;
        const radius = item.from?.borderRadius ?? 16;
        return `<div ${attrs} style="${baseStyle};background:${escapeAttr(bgCol)};border-radius:${radius}px;box-shadow:0 24px 60px rgba(0,0,0,0.45);"></div>`;
      }
      if (item.kind === 'caption') {
        const fSize = Math.round(item.fontSize ?? Math.min(width, height) * 0.048);
        return `<div ${attrs} style="${baseStyle};font-family:Inter,system-ui,sans-serif;font-weight:800;font-size:${fSize}px;line-height:1.18;text-align:center;color:${escapeAttr(item.color || '#FFFFFF')};text-shadow:0 4px 18px rgba(0,0,0,0.75);">${escapeHtml(item.text || '')}</div>`;
      }
      const fSize = Math.round(item.fontSize ?? Math.min(width, height) * 0.06);
      const pillBg = item.background ? `background:${escapeAttr(item.background)};padding:18px 28px;border-radius:14px;` : '';
      return `<div ${attrs} style="${baseStyle};${pillBg}font-family:Inter,system-ui,sans-serif;font-weight:800;font-size:${fSize}px;line-height:1.12;letter-spacing:-0.02em;text-align:center;color:${escapeAttr(item.color || '#F8FAFC')};">${escapeHtml(item.text || '')}</div>`;
    })
    .join('\n    ');

  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(input.title)}</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body { width: ${width}px; height: ${height}px; overflow: hidden; background: ${bg}; }
    #stage {
      position: relative;
      width: ${width}px;
      height: ${height}px;
      overflow: hidden;
      perspective: ${perspectivePx}px;
      background:
        radial-gradient(circle at 12% 10%, ${accent}33 0%, transparent 45%),
        radial-gradient(circle at 88% 90%, #EA580C26 0%, transparent 42%),
        ${bg};
    }
  </style>
</head>
<body>
  <div id="stage" data-composition="true" data-width="${width}" data-height="${height}" data-fps="${fps}" data-duration="${durationSec}">
    ${elementsHtml}
  </div>
  <script>
    (function () {
      const DURATION = ${durationSec};
      const easeOutCubic = (u) => 1 - Math.pow(1 - Math.max(0, Math.min(1, u)), 3);
      const lerp = (a, b, u) => a + (b - a) * u;
      const tracks = Array.from(document.querySelectorAll('.hf-track')).map((el) => ({
        el,
        kind: el.dataset.kind,
        start: parseFloat(el.dataset.start || '0'),
        end: parseFloat(el.dataset.end || String(DURATION)),
        from: JSON.parse(el.dataset.from || '{}'),
        to: JSON.parse(el.dataset.to || '{}'),
      }));

      function seek(timeSec) {
        const t = Math.max(0, Math.min(DURATION, Number(timeSec) || 0));
        for (const item of tracks) {
          const active = t >= item.start && t <= item.end;
          item.el.style.visibility = active ? 'visible' : 'hidden';
          if (!active) continue;
          const dur = Math.max(0.001, item.end - item.start);
          const u = easeOutCubic((t - item.start) / dur);
          const x = lerp(item.from.x ?? 0, item.to.x ?? item.from.x ?? 0, u);
          const y = lerp(item.from.y ?? 0, item.to.y ?? item.from.y ?? 0, u);
          const sc = lerp(item.from.scale ?? 1, item.to.scale ?? item.from.scale ?? 1, u);
          const rx = lerp(item.from.rotateX ?? 0, item.to.rotateX ?? item.from.rotateX ?? 0, u);
          const ry = lerp(item.from.rotateY ?? 0, item.to.rotateY ?? item.from.rotateY ?? 0, u);
          const rz = lerp(item.from.rotateZ ?? 0, item.to.rotateZ ?? item.from.rotateZ ?? 0, u);
          const op = lerp(item.from.opacity ?? 1, item.to.opacity ?? item.from.opacity ?? 1, u);
          item.el.style.opacity = String(op.toFixed(4));
          item.el.style.transform =
            'translate(-50%, -50%) ' +
            'translate3d(' + x.toFixed(2) + '%, ' + y.toFixed(2) + '%, 0) ' +
            'rotateX(' + rx.toFixed(2) + 'deg) ' +
            'rotateY(' + ry.toFixed(2) + 'deg) ' +
            'rotateZ(' + rz.toFixed(2) + 'deg) ' +
            'scale(' + sc.toFixed(4) + ')';
          if (item.kind === 'video') {
            try { item.el.currentTime = Math.max(0, t - item.start); } catch {}
          }
        }
        return t;
      }

      window.__RIG_SEEK__ = seek;
      window.__HYPERFRAMES_SEEK__ = seek;
      seek(0);
    })();
  </script>
</body>
</html>`;
}

/**
 * Persists a deterministic HyperFrames HTML composition and, when the external
 * `hyperframes` CLI is installed, attempts to render it to MP4.
 */
export async function renderHyperframesComposition(options: {
  composition: HyperframesCompositionInput;
  htmlOutputPath: string;
  mp4OutputPath?: string;
}): Promise<HyperframesRenderResult> {
  fs.mkdirSync(path.dirname(options.htmlOutputPath), { recursive: true });
  const html = buildHyperframesHtml(options.composition);
  fs.writeFileSync(options.htmlOutputPath, html, 'utf-8');

  const cliReady = options.mp4OutputPath ? await isHyperframesCliAvailable() : false;
  if (cliReady && options.mp4OutputPath) {
    fs.mkdirSync(path.dirname(options.mp4OutputPath), { recursive: true });
    try {
      await execFileAsync(
        'hyperframes',
        ['render', options.htmlOutputPath, '-o', options.mp4OutputPath],
        { timeout: 180_000 }
      );
      if (fs.existsSync(options.mp4OutputPath)) {
        return {
          htmlPath: options.htmlOutputPath,
          outputMp4Path: options.mp4OutputPath,
          backend: 'hyperframes-cli',
          durationSec: options.composition.durationSec,
          trackCount: options.composition.tracks.length,
        };
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return {
        htmlPath: options.htmlOutputPath,
        outputMp4Path: null,
        backend: 'html-composition',
        durationSec: options.composition.durationSec,
        trackCount: options.composition.tracks.length,
        warning: `CLI HyperFrames falhou (${msg.slice(0, 180)}); composição HTML salva para preview/render.`,
      };
    }
  }

  return {
    htmlPath: options.htmlOutputPath,
    outputMp4Path: null,
    backend: 'html-composition',
    durationSec: options.composition.durationSec,
    trackCount: options.composition.tracks.length,
    warning: options.mp4OutputPath
      ? 'CLI externa `hyperframes` não encontrada no PATH; composição HTML determinística salva e pronta para preview.'
      : undefined,
  };
}
