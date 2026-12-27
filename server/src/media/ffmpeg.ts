export interface FfmpegRenderOptions {
  inputPath: string;
  outputPath: string;
  startSec?: number;
  endSec?: number;
  aspectRatio?: '9:16' | '16:9' | '1:1';
  subtitlePath?: string;
}

// TODO(Fase 3): Implementar pipeline real de corte, detecção de silêncio, 9:16, legendas e exportação via FFmpeg.
export async function renderWithFfmpeg(_options: FfmpegRenderOptions): Promise<never> {
  throw new Error('Pipeline FFmpeg será implementado na Fase 3.');
}
