export interface ByoaChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
}

export type ByoaProviderId = 'anthropic' | 'gemini' | 'openai' | 'ollama';

export interface ByoaRequestOptions {
  provider: ByoaProviderId;
  model: string;
  apiKey?: string;
  baseUrl?: string;
  messages: ByoaChatMessage[];
  signal?: AbortSignal;
}

// TODO(Fase 3): Implementar conector unificado real para OpenAI, Anthropic, Gemini e Ollama/Local.
export async function sendByoaChat(_options: ByoaRequestOptions): Promise<never> {
  throw new Error('Conector BYOA será implementado na Fase 3.');
}
