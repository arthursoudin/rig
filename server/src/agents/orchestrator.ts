import type { EngineId } from '../types.js';

export interface OrchestratorInput {
  conversationId: string;
  engine: EngineId;
  prompt: string;
  model?: string;
  signal?: AbortSignal;
}

// TODO(Fase 3): Implementar orquestrador principal com delegação para sub-agentes e streaming SSE.
export async function runOrchestrator(_input: OrchestratorInput): Promise<never> {
  throw new Error('Orquestrador de agentes será implementado na Fase 3.');
}
