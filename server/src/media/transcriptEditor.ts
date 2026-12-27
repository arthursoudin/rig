import { detectSilences, type SpeechRange } from './ffmpeg.js';
import type { WhisperTranscriptSegment } from './whisper.js';

export interface AnnotatedTranscriptSegment {
  id: string;
  index: number;
  startSec: number;
  endSec: number;
  text: string;
  isFiller: boolean;
  isBadTake: boolean;
  badTakeOfIndex?: number;
  suggestedCut: boolean;
  reason?: 'filler' | 'bad_take';
}

const PURE_FILLER_REGEX =
  /^(?:[eé]{2,}|h[aã]m?|hmm+|a+h+m?|tipo(?:\s+assim)?|n[eé]|ent[aã]o(?:\s+assim)?|uh+|um+|er+|like|you\s+know)[.,!?\s]*$/i;

const INLINE_FILLER_PATTERNS = [
  /\b(?:e{3,}|é{2,}|hã+|hmm+|uh+|um+)\b/i,
  /\btipo assim\b/i,
  /\bentão assim\b/i,
  /\byou know\b/i,
];

function normalizeWords(text: string): string[] {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]+/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 0);
}

function wordSimilarity(aWords: string[], bWords: string[]): number {
  if (aWords.length === 0 || bWords.length === 0) return 0;

  // Check shared opening 3-word prefix (classic creator retake restart)
  const prefixLen = Math.min(3, aWords.length, bWords.length);
  let sharedPrefix = 0;
  for (let i = 0; i < prefixLen; i += 1) {
    if (aWords[i] === bWords[i]) sharedPrefix += 1;
    else break;
  }
  if (prefixLen >= 3 && sharedPrefix === 3) {
    return 0.72;
  }

  const setA = new Set(aWords);
  const setB = new Set(bWords);
  let intersection = 0;
  for (const w of setA) {
    if (setB.has(w)) intersection += 1;
  }
  const union = setA.size + setB.size - intersection;
  return union > 0 ? intersection / union : 0;
}

export function annotateTranscriptSegments(
  segments: WhisperTranscriptSegment[]
): AnnotatedTranscriptSegment[] {
  const annotated: AnnotatedTranscriptSegment[] = segments.map((seg, idx) => {
    const trimmed = seg.text.trim();
    const isPureFiller = PURE_FILLER_REGEX.test(trimmed);
    const hasHeavyFiller =
      trimmed.split(/\s+/).length <= 5 &&
      INLINE_FILLER_PATTERNS.some((re) => re.test(trimmed));
    const isFiller = isPureFiller || hasHeavyFiller;

    return {
      id: `seg_${idx}`,
      index: idx,
      startSec: Number(Math.max(0, seg.startSec).toFixed(2)),
      endSec: Number(Math.max(seg.startSec + 0.05, seg.endSec).toFixed(2)),
      text: trimmed,
      isFiller,
      isBadTake: false,
      suggestedCut: isFiller,
      ...(isFiller ? { reason: 'filler' as const } : {}),
    };
  });

  // Detect retakes / bad takes: compare each segment with upcoming segments within 25s
  const wordCache = annotated.map((s) => normalizeWords(s.text));
  for (let i = 0; i < annotated.length; i += 1) {
    if (wordCache[i].length < 2) continue;
    for (let j = i + 1; j < annotated.length; j += 1) {
      if (annotated[j].startSec - annotated[i].endSec > 25) break;
      if (wordCache[j].length < 2) continue;
      const sim = wordSimilarity(wordCache[i], wordCache[j]);
      if (sim >= 0.55) {
        annotated[i].isBadTake = true;
        annotated[i].badTakeOfIndex = j;
        annotated[i].suggestedCut = true;
        annotated[i].reason = 'bad_take';
        break;
      }
    }
  }

  return annotated;
}

export function buildKeptRanges(
  segments: AnnotatedTranscriptSegment[],
  cutIds: string[],
  totalDurationSec?: number
): SpeechRange[] {
  const cutSet = new Set(cutIds);
  const pad = 0.08;
  const maxDur =
    totalDurationSec && totalDurationSec > 0
      ? totalDurationSec
      : Math.max(...segments.map((s) => s.endSec), 0);

  const rawKept = segments
    .filter((s) => !cutSet.has(s.id))
    .map((s) => ({
      startSec: Math.max(0, s.startSec - pad),
      endSec: maxDur > 0 ? Math.min(maxDur, s.endSec + pad) : s.endSec + pad,
    }))
    .filter((r) => r.endSec - r.startSec >= 0.1)
    .sort((a, b) => a.startSec - b.startSec);

  const merged: SpeechRange[] = [];
  for (const r of rawKept) {
    const prev = merged[merged.length - 1];
    if (prev && r.startSec - prev.endSec < 0.18) {
      prev.endSec = Number(Math.max(prev.endSec, r.endSec).toFixed(3));
      prev.durationSec = Number((prev.endSec - prev.startSec).toFixed(3));
    } else {
      const startSec = Number(r.startSec.toFixed(3));
      const endSec = Number(r.endSec.toFixed(3));
      merged.push({
        startSec,
        endSec,
        durationSec: Number((endSec - startSec).toFixed(3)),
      });
    }
  }

  return merged;
}

/**
 * Fallback clickable speech-block transcript generated from local FFmpeg
 * silence detection (zero tokens, works offline even without Whisper).
 */
export async function buildVadFallbackSegments(
  inputPath: string
): Promise<{
  fullText: string;
  segments: WhisperTranscriptSegment[];
  durationSec: number;
}> {
  const detected = await detectSilences(inputPath, {
    noiseDb: -32,
    minDurationSec: 0.35,
  });

  const blocks =
    detected.speechSegments.length > 0
      ? detected.speechSegments
      : [{ startSec: 0, endSec: Math.max(0.5, detected.durationSec), durationSec: Math.max(0.5, detected.durationSec) }];

  const segments: WhisperTranscriptSegment[] = blocks.map((seg, idx) => ({
    startSec: Number(seg.startSec.toFixed(2)),
    endSec: Number(seg.endSec.toFixed(2)),
    text: `Trecho de fala #${idx + 1} (${seg.durationSec.toFixed(1)}s)`,
  }));

  return {
    fullText: segments.map((s) => s.text).join(' • '),
    segments,
    durationSec: detected.durationSec,
  };
}
