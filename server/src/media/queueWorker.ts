// TODO(Fase 3): Implementar worker real da fila de exportação em lote consumindo render_queue no SQLite.
export class RenderQueueWorker {
  private running = false;

  start(): void {
    this.running = true;
  }

  stop(): void {
    this.running = false;
  }

  isRunning(): boolean {
    return this.running;
  }
}
