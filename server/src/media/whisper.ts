export interface WhisperTranscriptSegment {
  startSec: number;
  endSec: number;
  text: string;
}

export interface WhisperTranscribeOptions {
  audioPath: string;
  language?: string;
  model?: string;
}

// TODO(Fase 3): Implementar transcrição local (whisper.cpp) ou via API com timestamps.
export async function transcribeWithWhisper(
  _options: WhisperTranscribeOptions
): Promise<never> {
  throw new Error('Transcrição Whisper será implementada na Fase 3.');
}
