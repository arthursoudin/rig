import path from 'node:path';

export interface TimelineExportClip {
  title: string;
  sourcePath: string;
  startSec: number;
  endSec: number;
  durationSec?: number;
  notes?: string;
  format?: '9:16' | '16:9' | '1:1';
}

export interface TimelineExportMarker {
  timeSec: number;
  label: string;
}

export interface TimelineExportInput {
  title: string;
  format?: '9:16' | '16:9' | '1:1';
  fps?: number;
  clips: TimelineExportClip[];
  markers?: TimelineExportMarker[];
}

function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function toFileUri(filePath: string): string {
  const abs = path.resolve(filePath).replace(/\\/g, '/');
  const encoded = abs
    .split('/')
    .map((seg, idx) => (idx === 0 && /^[a-zA-Z]:$/.test(seg) ? seg : encodeURIComponent(seg)))
    .join('/');
  return abs.startsWith('/') ? `file://${encoded}` : `file:///${encoded}`;
}

function formatDimensions(format: '9:16' | '16:9' | '1:1' = '9:16'): { width: number; height: number } {
  if (format === '16:9') return { width: 1920, height: 1080 };
  if (format === '1:1') return { width: 1080, height: 1080 };
  return { width: 1080, height: 1920 };
}

function rationalSeconds(sec: number, fps = 30): string {
  const safeSec = Math.max(0, Number.isFinite(sec) ? sec : 0);
  const frameDurationDen = fps * 100;
  const frames = Math.round(safeSec * fps);
  return `${frames * 100}/${frameDurationDen}s`;
}

function frameDurationRational(fps = 30): string {
  return `100/${fps * 100}s`;
}

/**
 * Generates a spec-valid FCPXML 1.10 document importable by DaVinci Resolve,
 * Final Cut Pro, and Premiere Pro (via FCPXML bridge/plugins).
 */
export function buildFcpxml(input: TimelineExportInput): string {
  const fps = input.fps && input.fps > 0 ? Math.round(input.fps) : 30;
  const format = input.format ?? input.clips[0]?.format ?? '9:16';
  const { width, height } = formatDimensions(format);
  const projectName = escapeXml(input.title || 'RIG Timeline');

  const assetIdBySource = new Map<string, string>();
  const assetResources: string[] = [];
  let assetCounter = 2;

  for (const clip of input.clips) {
    const key = path.resolve(clip.sourcePath || clip.title || 'clip.mp4');
    if (assetIdBySource.has(key)) continue;
    const assetId = `r${assetCounter++}`;
    assetIdBySource.set(key, assetId);
    const totalDur = Math.max(
      clip.durationSec ?? 0,
      clip.endSec > clip.startSec ? clip.endSec : 1,
      1
    );
    const srcUri = escapeXml(toFileUri(key));
    const assetName = escapeXml(path.basename(key));
    assetResources.push(
      `    <asset id="${assetId}" name="${assetName}" start="0s" duration="${rationalSeconds(totalDur, fps)}" hasVideo="1" hasAudio="1" format="r1">`,
      `      <media-rep kind="original-media" src="${srcUri}"/>`,
      `    </asset>`
    );
  }

  let offsetSec = 0;
  const spineEntries: string[] = [];
  const markers = input.markers ?? [];

  for (const [idx, clip] of input.clips.entries()) {
    const key = path.resolve(clip.sourcePath || clip.title || 'clip.mp4');
    const refId = assetIdBySource.get(key) ?? 'r2';
    const safeStart = Math.max(0, clip.startSec);
    const durSec = Math.max(0.1, clip.endSec - safeStart);
    const clipName = escapeXml(clip.title || `Clip ${idx + 1}`);
    const noteAttr = clip.notes ? ` note="${escapeXml(clip.notes.slice(0, 200))}"` : '';

    const clipMarkers = markers.filter(
      (m) => m.timeSec >= offsetSec && m.timeSec < offsetSec + durSec
    );

    if (clipMarkers.length === 0) {
      spineEntries.push(
        `            <asset-clip ref="${refId}" name="${clipName}" offset="${rationalSeconds(offsetSec, fps)}" start="${rationalSeconds(safeStart, fps)}" duration="${rationalSeconds(durSec, fps)}" format="r1"${noteAttr}/>`
      );
    } else {
      spineEntries.push(
        `            <asset-clip ref="${refId}" name="${clipName}" offset="${rationalSeconds(offsetSec, fps)}" start="${rationalSeconds(safeStart, fps)}" duration="${rationalSeconds(durSec, fps)}" format="r1"${noteAttr}>`
      );
      for (const m of clipMarkers) {
        const localStart = safeStart + Math.max(0, m.timeSec - offsetSec);
        spineEntries.push(
          `              <marker start="${rationalSeconds(localStart, fps)}" duration="${frameDurationRational(fps)}" value="${escapeXml(m.label.slice(0, 120))}"/>`
        );
      }
      spineEntries.push(`            </asset-clip>`);
    }

    offsetSec += durSec;
  }

  const totalDuration = rationalSeconds(Math.max(offsetSec, 1), fps);

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE fcpxml>',
    '<fcpxml version="1.10">',
    '  <resources>',
    `    <format id="r1" name="FFVideoFormat${height}p${fps}" frameDuration="${frameDurationRational(fps)}" width="${width}" height="${height}" colorSpace="1-1-1 (Rec. 709)"/>`,
    ...assetResources,
    '  </resources>',
    '  <library>',
    `    <event name="RIG Exports">`,
    `      <project name="${projectName}">`,
    `        <sequence format="r1" duration="${totalDuration}" tcStart="0s" tcFormat="NDF" audioLayout="stereo" audioRate="48k">`,
    '          <spine>',
    ...spineEntries,
    '          </spine>',
    '        </sequence>',
    '      </project>',
    '    </event>',
    '  </library>',
    '</fcpxml>',
    '',
  ].join('\n');
}

/**
 * Generates an OpenTimelineIO (OTIO) Timeline.1 JSON document compatible with
 * DaVinci Resolve, Kdenlive, Premiere/Blender bridges, and Python OTIO tooling.
 */
export function buildOtio(input: TimelineExportInput): string {
  const fps = input.fps && input.fps > 0 ? Math.round(input.fps) : 30;
  const markers = input.markers ?? [];

  const buildTrackClips = () => {
    let cursor = 0;
    return input.clips.map((clip, idx) => {
      const safeStart = Math.max(0, clip.startSec);
      const durSec = Math.max(0.1, clip.endSec - safeStart);
      const sourceDur = Math.max(clip.durationSec ?? 0, clip.endSec, safeStart + durSec);
      const absSource = path.resolve(clip.sourcePath || clip.title || 'clip.mp4');

      const clipMarkers = markers
        .filter((m) => m.timeSec >= cursor && m.timeSec < cursor + durSec)
        .map((m) => ({
          OTIO_SCHEMA: 'Marker.2',
          name: m.label,
          color: 'ORANGE',
          marked_range: {
            OTIO_SCHEMA: 'TimeRange.1',
            start_time: {
              OTIO_SCHEMA: 'RationalTime.1',
              rate: fps,
              value: Math.round((safeStart + Math.max(0, m.timeSec - cursor)) * fps),
            },
            duration: {
              OTIO_SCHEMA: 'RationalTime.1',
              rate: fps,
              value: 1,
            },
          },
          metadata: {},
        }));

      cursor += durSec;
      return {
        OTIO_SCHEMA: 'Clip.2',
        name: clip.title || `Clip ${idx + 1}`,
        source_range: {
          OTIO_SCHEMA: 'TimeRange.1',
          start_time: {
            OTIO_SCHEMA: 'RationalTime.1',
            rate: fps,
            value: Math.round(safeStart * fps),
          },
          duration: {
            OTIO_SCHEMA: 'RationalTime.1',
            rate: fps,
            value: Math.round(durSec * fps),
          },
        },
        media_reference: {
          OTIO_SCHEMA: 'ExternalReference.1',
          name: path.basename(absSource),
          target_url: toFileUri(absSource),
          available_range: {
            OTIO_SCHEMA: 'TimeRange.1',
            start_time: {
              OTIO_SCHEMA: 'RationalTime.1',
              rate: fps,
              value: 0,
            },
            duration: {
              OTIO_SCHEMA: 'RationalTime.1',
              rate: fps,
              value: Math.round(sourceDur * fps),
            },
          },
          metadata: {},
        },
        effects: [],
        markers: clipMarkers,
        metadata: clip.notes ? { rig_notes: clip.notes } : {},
      };
    });
  };

  const timeline = {
    OTIO_SCHEMA: 'Timeline.1',
    name: input.title || 'RIG Timeline',
    global_start_time: {
      OTIO_SCHEMA: 'RationalTime.1',
      rate: fps,
      value: 0,
    },
    tracks: {
      OTIO_SCHEMA: 'Stack.1',
      name: 'tracks',
      children: [
        {
          OTIO_SCHEMA: 'Track.1',
          name: 'Video 1',
          kind: 'Video',
          children: buildTrackClips(),
          metadata: {},
        },
        {
          OTIO_SCHEMA: 'Track.1',
          name: 'Audio 1',
          kind: 'Audio',
          children: buildTrackClips(),
          metadata: {},
        },
      ],
      metadata: {},
    },
    metadata: {
      rig_generator: 'RIG Pro-Bridge',
      format: input.format ?? input.clips[0]?.format ?? '9:16',
      fps,
    },
  };

  return JSON.stringify(timeline, null, 2);
}
