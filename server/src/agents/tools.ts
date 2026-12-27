export interface RigToolDefinition {
  name: string;
  description: string;
  parameters: {
    type: 'object';
    properties: Record<string, { type: string; description: string }>;
    required: string[];
  };
}

/**
 * Ferramentas reais expostas a qualquer modelo BYOA conectado.
 * Implementação de execução será conectada na Fase 3.
 */
export const RIG_TOOL_DEFINITIONS: ReadonlyArray<RigToolDefinition> = [
  {
    name: 'save_preferences',
    description: 'Salva ou atualiza preferências no painel direito.',
    parameters: {
      type: 'object',
      properties: {
        preferences: {
          type: 'object',
          description: 'Mapa chave-valor das preferências definidas durante a conversa.',
        },
      },
      required: ['preferences'],
    },
  },
  {
    name: 'transcribe_video',
    description: 'Extrai áudio e gera transcrição com timestamps (Whisper).',
    parameters: {
      type: 'object',
      properties: {
        file_id: {
          type: 'string',
          description: 'ID do item de vídeo na biblioteca.',
        },
      },
      required: ['file_id'],
    },
  },
  {
    name: 'detect_silence_and_hooks',
    description: 'Identifica silêncios e melhores ganchos a partir da transcrição.',
    parameters: {
      type: 'object',
      properties: {
        transcript_id: {
          type: 'string',
          description: 'ID da transcrição gerada.',
        },
        mode: {
          type: 'string',
          description: 'Submodo de edição (ex.: shorts, clipper, long).',
        },
      },
      required: ['transcript_id', 'mode'],
    },
  },
  {
    name: 'propose_edit_plan',
    description: 'Envia o plano de cortes ou cenas para aprovação do usuário antes de renderizar.',
    parameters: {
      type: 'object',
      properties: {
        clips_or_scenes: {
          type: 'array',
          description: 'Lista de cortes ou cenas propostas com timecodes e descrição.',
        },
      },
      required: ['clips_or_scenes'],
    },
  },
  {
    name: 'enqueue_render',
    description: 'Adiciona cortes ou cenas aprovados na fila real do FFmpeg.',
    parameters: {
      type: 'object',
      properties: {
        job_params: {
          type: 'object',
          description: 'Parâmetros de corte, formato 9:16, legendas queimadas e exportação.',
        },
      },
      required: ['job_params'],
    },
  },
  {
    name: 'list_library',
    description: 'Consulta arquivos, estilos e skills disponíveis no motor ativo.',
    parameters: {
      type: 'object',
      properties: {
        engine: {
          type: 'string',
          description: 'Motor alvo: editor ou creator.',
        },
        category: {
          type: 'string',
          description: 'Categoria exclusiva do motor selecionado.',
        },
      },
      required: ['engine'],
    },
  },
];
