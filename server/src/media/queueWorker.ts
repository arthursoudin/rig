import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type Database from 'better-sqlite3';
import { resolveSafeStoragePath } from '../config.js';
import type { EventBus } from '../services/events.js';
import { readRawSettings } from '../services/settingsStore.js';
import type {
  CameraMove,
  CaptionSize,
  CaptionStyle,
  ColorGradePreset,
  EngineId,
  LiveRenderPayload,
  LiveRenderStage,
  MotionGraphicOverlay,
  MotionTheme,
  RenderJob,
  RenderQualityPreset,
  RenderStatus,
  ReviewStatus,
  UiClickEvent,
  WordCaptionSegment,
} from '../types.js';
import {
  extractFrames,
  generateThumbnail,
  parseTimecodeToSeconds,
  probeMedia,
  renderClip,
  writeSrtFile,
} from './ffmpeg.js';
import { renderCommercialOverlayPng } from './commercialOverlay.js';
import { critiqueRenderedVideo } from './critic.js';
import { render3dUiShowcase, type Motion3dPreset } from './motion3d.js';
import { writeMotionGraphicsAss } from './motionGraphics.js';

interface QueueRow {
  id: string;
  conversation_id: string | null;
  engine: EngineId;
  title: string;
  status: RenderStatus;
  review_status: ReviewStatus;
  progress: number;
  input_path: string | null;
  output_path: string | null;
  params_json: string;
  error_message: string | null;
  created_at: string;
  updated_at: string;
}

function safeJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function mapQueueRow(row: QueueRow): RenderJob {
  return {
    id: row.id,
    conversation_id: row.conversation_id,
    engine: row.engine,
    title: row.title,
    status: row.status,
    review_status: row.review_status,
    progress: row.progress,
    input_path: row.input_path,
    output_path: row.output_path,
    output_url: row.output_path ? `/storage/${row.output_path.replace(/^\/+/, '')}` : null,
    params: safeJson<Record<string, unknown>>(row.params_json, {}),
    error_message: row.error_message,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function slugify(raw: string): string {
  return (
    raw
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 48) || 'clip'
  );
}

function parseAspectRatio(raw: unknown): '9:16' | '16:9' | '1:1' {
  if (raw === '16:9' || raw === '1:1' || raw === '9:16') return raw;
  if (typeof raw === 'string') {
    if (raw.includes('16:9') || raw.includes('1080p')) return '16:9';
    if (raw.includes('1:1')) return '1:1';
  }
  return '9:16';
}

export interface RenderQueueWorkerOptions {
  db: Database.Database;
  storageDir: string;
  events: EventBus;
  pollIntervalMs?: number;
  maxConcurrency?: number;
}

export class RenderQueueWorker {
  private readonly db: Database.Database;
  private readonly storageDir: string;
  private readonly events: EventBus;
  private readonly pollIntervalMs: number;
  private readonly maxConcurrency: number;
  private running = false;
  private timer: NodeJS.Timeout | null = null;
  private gcTimer: NodeJS.Timeout | null = null;
  private activeJobs = new Map<string, AbortController>();

  constructor(options: RenderQueueWorkerOptions) {
    this.db = options.db;
    this.storageDir = options.storageDir;
    this.events = options.events;
    this.pollIntervalMs = options.pollIntervalMs ?? 2500;
    this.maxConcurrency =
      options.maxConcurrency ?? Math.min(2, Math.max(1, Math.floor(os.cpus().length / 2)));
  }

  private cleanupOldLiveFrames(): void {
    const assetsDir = path.join(this.storageDir, 'assets');
    if (!fs.existsSync(assetsDir)) return;
    const cutoff = Date.now() - 30 * 60 * 1000;
    try {
      for (const entry of fs.readdirSync(assetsDir, { withFileTypes: true })) {
        if (!entry.isDirectory() || !entry.name.startsWith('live-')) continue;
        const full = path.join(assetsDir, entry.name);
        try {
          const stat = fs.statSync(full);
          if (stat.mtimeMs < cutoff) {
            fs.rmSync(full, { recursive: true, force: true });
          }
        } catch {
          // Ignore individual cleanup errors
        }
      }
    } catch {
      // Non-fatal GC pass
    }
  }

  start(): void {
    if (this.running) return;
    this.running = true;

    // Reset stale processing jobs after unexpected shutdown
    const now = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE render_queue SET status = 'queued', progress = 0, updated_at = ?
         WHERE status = 'processing'`
      )
      .run(now);

    this.cleanupOldLiveFrames();
    this.gcTimer = setInterval(() => {
      this.cleanupOldLiveFrames();
    }, 15 * 60 * 1000);
    this.gcTimer.unref?.();

    this.timer = setInterval(() => {
      void this.drain();
    }, this.pollIntervalMs);
    this.timer.unref?.();

    void this.drain();
  }

  stop(): void {
    this.running = false;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this.gcTimer) {
      clearInterval(this.gcTimer);
      this.gcTimer = null;
    }
    for (const controller of this.activeJobs.values()) {
      controller.abort();
    }
  }

  isRunning(): boolean {
    return this.running;
  }

  wake(): void {
    if (!this.running) return;
    setImmediate(() => {
      void this.drain();
    });
  }

  cancelJob(jobId: string): void {
    this.activeJobs.get(jobId)?.abort();
  }

  private emitJobUpdate(jobId: string): void {
    const row = this.db
      .prepare(`SELECT * FROM render_queue WHERE id = ?`)
      .get(jobId) as QueueRow | undefined;
    if (row) {
      this.events.emit('queue:updated', { action: 'updated', job: mapQueueRow(row) });
    }
  }

  private resolveInputFullPath(job: QueueRow, params: Record<string, unknown>): string | null {
    // 1. Explicit job.input_path
    if (job.input_path) {
      const candidate = resolveSafeStoragePath(this.storageDir, job.input_path);
      if (candidate && fs.existsSync(candidate)) return candidate;
    }

    // 2. params.library_item_id
    if (typeof params.library_item_id === 'string' && params.library_item_id.trim()) {
      const row = this.db
        .prepare(`SELECT file_path FROM library_items WHERE id = ? AND engine = ?`)
        .get(params.library_item_id.trim(), job.engine) as
        | { file_path: string | null }
        | undefined;
      if (row?.file_path) {
        const candidate = resolveSafeStoragePath(this.storageDir, row.file_path);
        if (candidate && fs.existsSync(candidate)) return candidate;
      }
    }

    // 3. params.handle
    if (typeof params.handle === 'string' && params.handle.trim()) {
      const clean = params.handle.replace(/^@+/, '').toLowerCase();
      const row = this.db
        .prepare(`SELECT file_path FROM library_items WHERE engine = ? AND LOWER(handle) = ?`)
        .get(job.engine, clean) as { file_path: string | null } | undefined;
      if (row?.file_path) {
        const candidate = resolveSafeStoragePath(this.storageDir, row.file_path);
        if (candidate && fs.existsSync(candidate)) return candidate;
      }
    }

    // 4. Latest uploaded video in this engine
    const fallbackRow = this.db
      .prepare(
        `SELECT file_path FROM library_items
         WHERE engine = ? AND file_path IS NOT NULL
           AND (LOWER(file_path) LIKE '%.mp4' OR LOWER(file_path) LIKE '%.mov'
                OR LOWER(file_path) LIKE '%.mkv' OR LOWER(file_path) LIKE '%.webm'
                OR LOWER(file_path) LIKE '%.avi')
         ORDER BY created_at DESC LIMIT 1`
      )
      .get(job.engine) as { file_path: string | null } | undefined;

    if (fallbackRow?.file_path) {
      const candidate = resolveSafeStoragePath(this.storageDir, fallbackRow.file_path);
      if (candidate && fs.existsSync(candidate)) return candidate;
    }

    return null;
  }

  private extractCaptionSegments(
    params: Record<string, unknown>,
    job: QueueRow,
    clipDurationSec: number
  ): WordCaptionSegment[] {
    let segments: WordCaptionSegment[] = [];

    if (Array.isArray(params.captions)) {
      segments = params.captions
        .filter((c) => c && typeof c === 'object')
        .map((c: any) => ({
          startSec: Number(c.startSec ?? c.start ?? 0),
          endSec: Number(c.endSec ?? c.end ?? 0),
          text: String(c.text ?? ''),
        }))
        .filter((s) => s.text.trim().length > 0 && s.endSec > s.startSec);
    } else if (typeof params.transcript_id === 'string' && params.transcript_id.trim()) {
      const row = this.db
        .prepare(`SELECT segments_json FROM transcripts WHERE id = ?`)
        .get(params.transcript_id.trim()) as { segments_json: string } | undefined;
      if (row) {
        const rawSegs = safeJson<WordCaptionSegment[]>(row.segments_json, []);
        const clipStart = parseTimecodeToSeconds(params.start as string | number | undefined) ?? 0;
        const clipEnd = parseTimecodeToSeconds(params.end as string | number | undefined);
        segments = rawSegs
          .filter((s) => s.endSec > clipStart && (clipEnd === undefined || s.startSec < clipEnd))
          .map((s) => ({
            startSec: Math.max(0, s.startSec - clipStart),
            endSec:
              clipEnd !== undefined
                ? Math.min(clipEnd - clipStart, s.endSec - clipStart)
                : s.endSec - clipStart,
            text: s.text,
          }))
          .filter((s) => s.text.trim().length > 0 && s.endSec > s.startSec);
      }
    }

    if (segments.length === 0 && params.dynamicCaptions === true && job.engine === 'creator') {
      const rawText = [
        job.title,
        typeof params.notes === 'string' ? params.notes : '',
      ]
        .filter((t) => t.trim().length > 0)
        .join(' — ');
      if (rawText) {
        segments = [
          {
            startSec: 0.2,
            endSec: Math.max(1.2, clipDurationSec - 0.2),
            text: rawText.slice(0, 120),
          },
        ];
      }
    }

    return segments;
  }

  private resolveOverlays(params: Record<string, unknown>): MotionGraphicOverlay[] {
    if (!Array.isArray(params.overlays)) return [];
    const validTypes = new Set(['hook_banner', 'lower_third', 'callout_badge', 'chapter_card']);
    return params.overlays
      .filter((entry) => entry && typeof entry === 'object')
      .map((entry: any) => ({
        type: validTypes.has(entry.type) ? entry.type : 'callout_badge',
        text: String(entry.text ?? '').trim(),
        ...(typeof entry.subtitle === 'string' && entry.subtitle.trim()
          ? { subtitle: entry.subtitle.trim() }
          : {}),
        startSec: Number.isFinite(Number(entry.startSec)) ? Math.max(0, Number(entry.startSec)) : 0,
        endSec: Number.isFinite(Number(entry.endSec)) ? Math.max(0.5, Number(entry.endSec)) : 3,
        ...(typeof entry.accentHex === 'string' && entry.accentHex.trim()
          ? { accentHex: entry.accentHex.trim() }
          : {}),
      }))
      .filter((ov) => ov.text.length > 0);
  }

  private drain(): void {
    if (!this.running) return;

    while (this.running && this.activeJobs.size < this.maxConcurrency) {
      const nextJob = this.db
        .prepare(
          `SELECT * FROM render_queue WHERE status = 'queued' ORDER BY created_at ASC, rowid ASC LIMIT 1`
        )
        .get() as QueueRow | undefined;

      if (!nextJob) break;

      const nowStart = new Date().toISOString();
      const claimed = this.db
        .prepare(
          `UPDATE render_queue SET status = 'processing', progress = 5, error_message = NULL, updated_at = ?
           WHERE id = ? AND status = 'queued'`
        )
        .run(nowStart, nextJob.id);

      if (claimed.changes !== 1) continue;

      const abort = new AbortController();
      this.activeJobs.set(nextJob.id, abort);
      this.emitJobUpdate(nextJob.id);

      void this.processJob(nextJob, abort).finally(() => {
        this.activeJobs.delete(nextJob.id);
        if (this.running) {
          setImmediate(() => this.drain());
        }
      });
    }
  }

  private async processJob(job: QueueRow, abort: AbortController): Promise<void> {
    const params = safeJson<Record<string, unknown>>(job.params_json, {});
    const settings = readRawSettings(this.db);

    const exportsDir = path.join(this.storageDir, 'exports');
    fs.mkdirSync(exportsDir, { recursive: true });
    const filename = `${Date.now()}-${job.id.slice(0, 8)}-${slugify(job.title)}.mp4`;
    const relativeOutput = path.posix.join('exports', filename);
    const fullOutputPath = path.join(exportsDir, filename);
    let tmpSrtPath: string | null = null;
    let tmpAssPath: string | null = null;
    let tmpOverlayPngPath: string | null = null;

    try {
      const inputFullPath = this.resolveInputFullPath(job, params);
      if (!inputFullPath && job.engine === 'editor') {
        throw new Error(
          'Nenhum vídeo de entrada encontrado na biblioteca do Modo Editor.'
        );
      }

      const startSec = parseTimecodeToSeconds(params.start as string | number | undefined);
      const endSec = parseTimecodeToSeconds(params.end as string | number | undefined);
      const durationSec =
        typeof params.durationSec === 'number' ? params.durationSec : undefined;
      const aspectRatio = parseAspectRatio(params.format);
      const keepOriginalAspect = params.keepOriginalAspect === true;

      const rawQuality = params.renderQuality;
      const renderQuality: RenderQualityPreset =
        rawQuality === 'draft' || rawQuality === 'standard' || rawQuality === 'master'
          ? rawQuality
          : settings.render_quality;

      const rawMotionTheme = params.motionTheme;
      const validThemes = new Set<MotionTheme>([
        'none',
        'kinetic_type',
        'cinema_hairline',
        'highlight_slash',
        'broadcast_lower',
      ]);
      const motionTheme: MotionTheme =
        typeof rawMotionTheme === 'string' && validThemes.has(rawMotionTheme as MotionTheme)
          ? (rawMotionTheme as MotionTheme)
          : 'kinetic_type';

      const rawGrade = params.colorGrade;
      const validGrades = new Set<ColorGradePreset>([
        'natural',
        'clean_punch',
        'film_warm',
        'moody_cinema',
      ]);
      const colorGrade: ColorGradePreset =
        typeof rawGrade === 'string' && validGrades.has(rawGrade as ColorGradePreset)
          ? (rawGrade as ColorGradePreset)
          : 'natural';

      const rawCameraMove = params.cameraMove;
      const validCameraMoves = new Set<CameraMove>([
        'static',
        'dolly_in',
        'pan_left',
        'pan_right',
        'handheld',
        'tilt_3d',
        'orbit_3d',
        'zoom_click',
      ]);
      const cameraMove: CameraMove =
        typeof rawCameraMove === 'string' &&
        validCameraMoves.has(rawCameraMove as CameraMove)
          ? (rawCameraMove as CameraMove)
          : 'static';

      const rawCaptionSize = params.captionSize;
      const captionSize: CaptionSize =
        rawCaptionSize === 'sm' || rawCaptionSize === 'md' || rawCaptionSize === 'lg'
          ? rawCaptionSize
          : 'md';

      const formatLabel = keepOriginalAspect ? 'original' : aspectRatio;
      const previewFrames: string[] = [];
      let originalUrl: string | null = null;
      if (inputFullPath) {
        const relInput = path
          .relative(this.storageDir, inputFullPath)
          .split(path.sep)
          .join('/');
        if (!relInput.startsWith('..')) {
          originalUrl = `/storage/${relInput.replace(/^\/+/, '')}`;
        }
      }

      const emitLive = (
        stage: LiveRenderStage,
        stageLabel: string,
        progress: number,
        extra: Partial<LiveRenderPayload> = {}
      ) => {
        const safePct = Math.max(0, Math.min(100, Math.round(progress)));
        const activeFrameIndex =
          previewFrames.length > 0
            ? Math.min(
                previewFrames.length - 1,
                Math.floor((safePct / 100) * previewFrames.length)
              )
            : 0;
        const payload: LiveRenderPayload = {
          jobId: job.id,
          engine: job.engine,
          title: job.title,
          status:
            stage === 'concluido'
              ? 'completed'
              : stage === 'erro'
                ? 'failed'
                : 'processing',
          stage,
          stageLabel,
          progress: safePct,
          currentTimeSec: extra.currentTimeSec ?? 0,
          totalDurationSec: extra.totalDurationSec ?? expectedDuration,
          fps: extra.fps ?? null,
          speed: extra.speed ?? null,
          format: formatLabel,
          motionTheme,
          colorGrade,
          cameraMove,
          captionSize,
          previewFrames,
          activeFrameIndex,
          outputUrl: extra.outputUrl ?? null,
          originalUrl,
          error: extra.error ?? null,
        };
        this.events.emit('render:live', payload);
      };

      let expectedDuration = durationSec ?? 4;
      let inputWidth: number | null = null;
      let inputHeight: number | null = null;
      if (inputFullPath) {
        const probe = await probeMedia(inputFullPath).catch(() => null);
        if (probe) {
          inputWidth = probe.width;
          inputHeight = probe.height;
          if (probe.durationSec > 0 && !(startSec !== undefined && endSec !== undefined && endSec > startSec)) {
            expectedDuration = Math.max(0.5, probe.durationSec - (startSec ?? 0));
          }
        }
      }
      if (startSec !== undefined && endSec !== undefined && endSec > startSec) {
        expectedDuration = endSec - startSec;
      }

      emitLive('preparando', 'Preparando cena e extraindo frames ao vivo...', 8);

      if (inputFullPath) {
        try {
          const liveSubdir = `live-${job.id.slice(0, 8)}`;
          const liveDir = path.join(this.storageDir, 'assets', liveSubdir);
          const extracted = await extractFrames(inputFullPath, liveDir, 5);
          for (const fp of extracted) {
            previewFrames.push(`/storage/assets/${liveSubdir}/${path.basename(fp)}`);
          }
        } catch {
          // Non-fatal: live monitor works cleanly even without extracted frames
        }
      }

      const rawOverlays = this.resolveOverlays(params);
      const overlays: MotionGraphicOverlay[] =
        motionTheme === 'none'
          ? []
          : rawOverlays.map((ov) => ({
              ...ov,
              text: ov.text.replace(/\{\{TITLE\}\}/g, job.title.slice(0, 42)),
            }));

      const dynamicCaptions = params.dynamicCaptions === true;
      const validCapStyles = new Set<CaptionStyle>([
        'whisper_clean',
        'editorial',
        'kinetic_highlight',
        'pop_yellow',
        'clean',
      ]);
      const captionStyle: CaptionStyle =
        typeof params.captionStyle === 'string' &&
        validCapStyles.has(params.captionStyle as CaptionStyle)
          ? (params.captionStyle as CaptionStyle)
          : 'editorial';
      const accentHex =
        typeof params.accentHex === 'string' && params.accentHex.trim()
          ? params.accentHex.trim()
          : '#E85D2A';
      const captions = this.extractCaptionSegments(params, job, expectedDuration);

      const isDraft = renderQuality === 'draft';
      const width = keepOriginalAspect && inputWidth
        ? inputWidth
        : aspectRatio === '16:9'
          ? isDraft
            ? 1280
            : 1920
          : isDraft
            ? 720
            : 1080;
      const height = keepOriginalAspect && inputHeight
        ? inputHeight
        : aspectRatio === '9:16'
          ? isDraft
            ? 1280
            : 1920
          : aspectRatio === '1:1'
            ? isDraft
              ? 720
              : 1080
            : isDraft
              ? 720
              : 1080;

      if (params.removeSilences === true) {
        emitLive('cortando_silencios', 'Detectando pausas e montando jump cuts...', 14);
      }
      if (cameraMove !== 'static' || colorGrade !== 'natural') {
        emitLive('aplicando_camera_cor', 'Aplicando movimento de câmera e cor...', 17);
      }

      let commercialOverlayStartSec = 0.1;
      let commercialOverlayEndSec = Math.min(3.5, expectedDuration);
      let assOverlays = overlays;

      // Allow reusing a generated/uploaded raster image (PNG/JPG/WebP) directly as overlay
      // without placing it in tmpOverlayPngPath (which is deleted in finally).
      let overlayAssetFullPath: string | null = null;
      if (typeof params.overlayImagePath === 'string' || typeof params.overlayAssetId === 'string') {
        let candidateOverlayPath: string | null = null;
        if (typeof params.overlayImagePath === 'string' && params.overlayImagePath.trim()) {
          candidateOverlayPath = resolveSafeStoragePath(
            this.storageDir,
            params.overlayImagePath.trim()
          );
        } else if (typeof params.overlayAssetId === 'string' && params.overlayAssetId.trim()) {
          const assetRow = this.db
            .prepare(`SELECT file_path FROM library_items WHERE id = ? AND engine = ?`)
            .get(params.overlayAssetId.trim(), job.engine) as
            | { file_path: string | null }
            | undefined;
          if (assetRow?.file_path) {
            candidateOverlayPath = resolveSafeStoragePath(this.storageDir, assetRow.file_path);
          }
        }
        if (
          candidateOverlayPath &&
          fs.existsSync(candidateOverlayPath) &&
          /\.(png|jpe?g|webp)$/i.test(candidateOverlayPath)
        ) {
          overlayAssetFullPath = candidateOverlayPath;
          commercialOverlayStartSec =
            typeof params.overlayImageStartSec === 'number' &&
            Number.isFinite(params.overlayImageStartSec)
              ? Math.max(0, params.overlayImageStartSec)
              : 0.1;
          commercialOverlayEndSec =
            typeof params.overlayImageEndSec === 'number' &&
            Number.isFinite(params.overlayImageEndSec) &&
            params.overlayImageEndSec > commercialOverlayStartSec
              ? Math.min(expectedDuration, params.overlayImageEndSec)
              : Math.min(3.5, expectedDuration);
        }
      }

      if (
        !overlayAssetFullPath &&
        overlays.length > 0 &&
        motionTheme !== 'none' &&
        params.overlayEngine !== 'ass' &&
        (params.overlayEngine === 'commercial_png' || params.overlayEngine === 'auto' || !params.overlayEngine)
      ) {
        const hero = overlays[0];
        const candidatePng = path.join(os.tmpdir(), `rig-ov-${crypto.randomUUID()}.png`);
        const renderedPng = await renderCommercialOverlayPng({
          width,
          height,
          title: hero.text,
          subtitle: hero.subtitle,
          accentHex: hero.accentHex || accentHex,
          motionTheme,
          outputPngPath: candidatePng,
        });
        if (renderedPng) {
          tmpOverlayPngPath = renderedPng;
          commercialOverlayStartSec = hero.startSec;
          commercialOverlayEndSec = hero.endSec;
          assOverlays = overlays.slice(1);
        }
      }

      if (assOverlays.length > 0 || (dynamicCaptions && captions.length > 0)) {
        emitLive('queimando_motion', 'Gerando tipografia motion e legendas (.ass)...', 20);
        tmpAssPath = path.join(os.tmpdir(), `rig-mg-${crypto.randomUUID()}.ass`);
        writeMotionGraphicsAss(
          {
            width,
            height,
            durationSec: expectedDuration,
            accentHex,
            motionTheme,
            captionStyle,
            captionSize,
            overlays: assOverlays,
            captions: dynamicCaptions ? captions : [],
          },
          tmpAssPath
        );
      } else if (captions.length > 0) {
        tmpSrtPath = path.join(os.tmpdir(), `rig-srt-${crypto.randomUUID()}.srt`);
        writeSrtFile(captions, tmpSrtPath);
      }

      const bgMusicPath =
        typeof params.bgMusicPath === 'string' && params.bgMusicPath.trim()
          ? resolveSafeStoragePath(this.storageDir, params.bgMusicPath.trim())
          : null;
      const voiceoverPath =
        typeof params.voiceoverPath === 'string' && params.voiceoverPath.trim()
          ? resolveSafeStoragePath(this.storageDir, params.voiceoverPath.trim())
          : null;
      const bgMusicVolume =
        typeof params.bgMusicVolume === 'number' && Number.isFinite(params.bgMusicVolume)
          ? params.bgMusicVolume
          : undefined;

      const rawKeepRanges = Array.isArray(params.keepRanges)
        ? (params.keepRanges as Array<{ startSec?: unknown; endSec?: unknown }>)
            .filter(
              (r): r is { startSec: number; endSec: number } =>
                typeof r?.startSec === 'number' &&
                typeof r?.endSec === 'number' &&
                r.endSec > r.startSec
            )
        : undefined;

      const is3dShowcase = Boolean(
        inputFullPath &&
          (params.showcase3d === true ||
            cameraMove === 'tilt_3d' ||
            cameraMove === 'orbit_3d' ||
            cameraMove === 'zoom_click')
      );

      let renderResult: {
        durationSec: number;
        encoder: string;
        removedSilenceCount: number;
        usedMotionGraphics: boolean;
        usedStreamCopy: boolean;
        sizeBytes?: number;
        warning?: string;
      };

      if (is3dShowcase && inputFullPath) {
        emitLive('aplicando_camera_cor', 'Renderizando cena 3D + cursor...', 18);
        const preset: Motion3dPreset =
          cameraMove === 'zoom_click'
            ? 'cursor_click_zoom'
            : cameraMove === 'orbit_3d'
              ? 'orbit_showcase'
              : 'hero_tilt_3d';
        const heroOverlay = overlays[0];
        const rawClicks = Array.isArray(params.uiClicks)
          ? (params.uiClicks as UiClickEvent[]).filter(
              (c) =>
                c &&
                typeof c.timeSec === 'number' &&
                typeof c.x === 'number' &&
                typeof c.y === 'number'
            )
          : undefined;
        const studioTheme: 'dark' | 'light' =
          params.studioTheme === 'light' ? 'light' : 'dark';
        const m3d = await render3dUiShowcase({
          inputPath: inputFullPath,
          outputPath: fullOutputPath,
          aspectRatio,
          renderQuality,
          durationSec,
          preset,
          studioTheme,
          accentHex: accentHex || '#2563EB',
          compHex: '#EA580C',
          clicks: rawClicks,
          headline: heroOverlay?.text,
          subtitle: heroOverlay?.subtitle,
          fadeInOut: params.fadeInOut !== false,
          signal: abort.signal,
          onProgress: (pct) => {
            const ts = new Date().toISOString();
            this.db
              .prepare(`UPDATE render_queue SET progress = ?, updated_at = ? WHERE id = ? AND status = 'processing'`)
              .run(pct, ts, job.id);
            this.emitJobUpdate(job.id);
            emitLive(
              pct >= 99 ? 'finalizando' : 'codificando',
              pct >= 99
                ? 'Finalizando cena 3D...'
                : 'Compondo perspectiva 3D e cursor animado...',
              pct
            );
          },
        });
        renderResult = {
          durationSec: m3d.durationSec,
          encoder: 'libx264-3d',
          removedSilenceCount: 0,
          usedMotionGraphics: true,
          usedStreamCopy: false,
          sizeBytes: m3d.sizeBytes,
        };
      } else {
        renderResult = await renderClip(
          {
            inputPath: inputFullPath,
            outputPath: fullOutputPath,
            startSec,
            endSec,
            durationSec,
            aspectRatio,
            keepOriginalAspect,
            subtitlePath: tmpSrtPath,
            motionAssPath: tmpAssPath,
            commercialOverlayPath: overlayAssetFullPath ?? tmpOverlayPngPath,
            commercialOverlayStartSec,
            commercialOverlayEndSec,
            keepRanges: rawKeepRanges && rawKeepRanges.length > 0 ? rawKeepRanges : undefined,
            removeSilences: params.removeSilences === true,
            silenceNoiseDb:
              typeof params.silenceNoiseDb === 'number' ? params.silenceNoiseDb : undefined,
            minSilenceSec:
              typeof params.minSilenceSec === 'number' ? params.minSilenceSec : undefined,
            speechPadSec:
              typeof params.speechPadSec === 'number' ? params.speechPadSec : undefined,
            punchInCuts: params.punchInCuts === true,
            cameraMove,
            colorGrade,
            fadeInOut: params.fadeInOut === true,
            normalizeAudio: params.normalizeAudio === true,
            voiceEnhance: params.voiceEnhance === true,
            autoReframe: params.autoReframe === true,
            reframeAnchorX:
              typeof params.reframeAnchorX === 'number' ? params.reframeAnchorX : undefined,
            progressBar: params.progressBar === true,
            accentHex,
            renderQuality,
            bgMusicPath,
            bgMusicVolume,
            voiceoverPath,
            syntheticCard: !inputFullPath && job.engine === 'creator',
            signal: abort.signal,
          },
          (pct, telemetry) => {
            const ts = new Date().toISOString();
            this.db
              .prepare(`UPDATE render_queue SET progress = ?, updated_at = ? WHERE id = ? AND status = 'processing'`)
              .run(pct, ts, job.id);
            this.emitJobUpdate(job.id);
            emitLive(
              pct >= 99 ? 'finalizando' : 'codificando',
              pct >= 99 ? 'Finalizando MP4 e miniatura...' : 'Codificando vídeo em H.264/AAC...',
              pct,
              {
                currentTimeSec: telemetry?.currentTimeSec ?? 0,
                fps: telemetry?.fps ?? null,
                speed: telemetry?.speed ?? null,
              }
            );
          }
        );
      }

      // Generate preview thumbnail
      const thumbFilename = `thumb-${job.id.slice(0, 8)}.jpg`;
      const thumbRelPath = path.posix.join('assets', thumbFilename);
      const thumbFullPath = path.join(this.storageDir, thumbRelPath);
      const thumbOk = await generateThumbnail(fullOutputPath, thumbFullPath);
      const thumbnailUrl = thumbOk ? `/storage/${thumbRelPath}` : undefined;

      // Crítico híbrido automático (0 tokens) — nota >= 7 por critério e >= 8 geral
      const criticReport = await critiqueRenderedVideo({
        outputPath: fullOutputPath,
        originalPath: inputFullPath,
        targetAspect: keepOriginalAspect ? undefined : aspectRatio,
      }).catch(() => null);

      const pacingFailed = Boolean(
        criticReport?.criteria.some((c) => c.id === 'pacing' && !c.passed)
      );
      const shouldRetryOnce =
        !is3dShowcase &&
        pacingFailed &&
        params.removeSilences !== true &&
        params.criticRetried !== true &&
        Boolean(inputFullPath);

      const finishedAt = new Date().toISOString();
      const nextParams: Record<string, unknown> = {
        ...params,
        durationSec: renderResult.durationSec,
        encoder: renderResult.encoder,
        removedSilenceCount: renderResult.removedSilenceCount,
        usedMotionGraphics: renderResult.usedMotionGraphics,
        usedStreamCopy: renderResult.usedStreamCopy,
        renderQuality,
        motionTheme,
        colorGrade,
        cameraMove,
        captionSize,
        ...(originalUrl ? { originalUrl } : {}),
        ...(thumbnailUrl ? { thumbnailUrl } : {}),
        ...(renderResult.warning ? { warning: renderResult.warning } : {}),
        ...(criticReport ? { criticReport } : {}),
      };

      if (shouldRetryOnce) {
        const retryParams = {
          ...nextParams,
          removeSilences: true,
          criticRetried: true,
        };
        this.db
          .prepare(
            `UPDATE render_queue
             SET status = 'queued', progress = 0, params_json = ?, error_message = NULL, updated_at = ?
             WHERE id = ?`
          )
          .run(JSON.stringify(retryParams), finishedAt, job.id);
        this.emitJobUpdate(job.id);
        emitLive('preparando', 'Crítico pediu ajuste de ritmo — re-renderizando (1/1)...', 5);
        this.wake();
        return;
      }

      this.db
        .prepare(
          `UPDATE render_queue
           SET status = 'completed', progress = 100, output_path = ?, params_json = ?, error_message = NULL, updated_at = ?
           WHERE id = ?`
        )
        .run(relativeOutput, JSON.stringify(nextParams), finishedAt, job.id);
      this.emitJobUpdate(job.id);

      emitLive('concluido', 'Edição concluída!', 100, {
        currentTimeSec: renderResult.durationSec,
        totalDurationSec: renderResult.durationSec,
        outputUrl: `/storage/${relativeOutput}`,
      });

      // Register rendered clip in Modo Editor's generated_clips library
      if (job.engine === 'editor') {
        const libId = crypto.randomUUID();
        const baseHandle = slugify(job.title).slice(0, 48);
        let handle = baseHandle;
        let suffix = 2;
        while (
          this.db
            .prepare(`SELECT 1 FROM library_items WHERE engine = 'editor' AND handle = ?`)
            .get(handle)
        ) {
          handle = `${baseHandle}_${suffix}`;
          suffix += 1;
        }
        this.db
          .prepare(
            `INSERT INTO library_items (id, engine, category, name, handle, file_path, metadata_json, created_at)
             VALUES (?, 'editor', 'generated_clips', ?, ?, ?, ?, ?)`
          )
          .run(
            libId,
            job.title,
            handle,
            relativeOutput,
            JSON.stringify({
              mimeType: 'video/mp4',
              sizeBytes: renderResult.sizeBytes,
              durationSec: renderResult.durationSec,
              format: keepOriginalAspect ? 'original' : aspectRatio,
              encoder: renderResult.encoder,
              removedSilenceCount: renderResult.removedSilenceCount,
              usedMotionGraphics: renderResult.usedMotionGraphics,
              usedStreamCopy: renderResult.usedStreamCopy,
              renderQuality,
              motionTheme,
              colorGrade,
              cameraMove,
              captionSize,
              ...(thumbnailUrl ? { thumbnailUrl } : {}),
              renderJobId: job.id,
            }),
            finishedAt
          );
        this.events.emit('library:updated', { action: 'generated', id: libId });
      }
    } catch (err) {
      if (fs.existsSync(fullOutputPath)) {
        try {
          fs.unlinkSync(fullOutputPath);
        } catch {
          // Ignore partial cleanup failure
        }
      }

      const rowCheck = this.db
        .prepare(`SELECT status FROM render_queue WHERE id = ?`)
        .get(job.id) as { status: RenderStatus } | undefined;

      if (!rowCheck || rowCheck.status === 'cancelled') {
        return;
      }

      const aborted = (err as Error)?.name === 'AbortError';
      const failedAt = new Date().toISOString();
      if (aborted) {
        this.db
          .prepare(
            `UPDATE render_queue SET status = 'cancelled', error_message = NULL, updated_at = ? WHERE id = ?`
          )
          .run(failedAt, job.id);
      } else {
        const message =
          err instanceof Error ? err.message.slice(0, 500) : 'Erro ao renderizar vídeo.';
        this.db
          .prepare(
            `UPDATE render_queue SET status = 'failed', error_message = ?, updated_at = ? WHERE id = ?`
          )
          .run(message, failedAt, job.id);
        this.events.emit('render:live', {
          jobId: job.id,
          engine: job.engine,
          title: job.title,
          status: 'failed',
          stage: 'erro',
          stageLabel: 'Falha ao renderizar',
          progress: 0,
          currentTimeSec: 0,
          totalDurationSec: typeof params.durationSec === 'number' ? params.durationSec : 0,
          fps: null,
          speed: null,
          format: typeof params.format === 'string' ? params.format : '9:16',
          previewFrames: [],
          activeFrameIndex: 0,
          error: message,
        } satisfies LiveRenderPayload);
      }
      this.emitJobUpdate(job.id);
    } finally {
      if (tmpSrtPath && fs.existsSync(tmpSrtPath)) {
        try {
          fs.unlinkSync(tmpSrtPath);
        } catch {
          // Ignore cleanup errors
        }
      }
      if (tmpAssPath && fs.existsSync(tmpAssPath)) {
        try {
          fs.unlinkSync(tmpAssPath);
        } catch {
          // Ignore cleanup errors
        }
      }
      if (tmpOverlayPngPath && fs.existsSync(tmpOverlayPngPath)) {
        try {
          fs.unlinkSync(tmpOverlayPngPath);
        } catch {
          // Ignore cleanup errors
        }
      }
    }
  }
}
