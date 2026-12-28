import type { EngineId, TokenEconomyMode } from '../types.js';
import type { RigToolDefinition } from './tools.js';

export interface EconomyProfile {
  maxTokens: number;
  historyLimit: number;
  maxMsgChars: number;
  memoryLimit: number;
  libraryLimit: number;
  maxIterations: number;
  allowZeroTokenFastPath: boolean;
}

export const ECONOMY_PROFILES: Record<TokenEconomyMode, EconomyProfile> = {
  ultra_eco: {
    maxTokens: 850,
    historyLimit: 4,
    maxMsgChars: 320,
    memoryLimit: 4,
    libraryLimit: 8,
    maxIterations: 4,
    allowZeroTokenFastPath: true,
  },
  balanced: {
    maxTokens: 1400,
    historyLimit: 6,
    maxMsgChars: 500,
    memoryLimit: 8,
    libraryLimit: 12,
    maxIterations: 6,
    allowZeroTokenFastPath: false,
  },
  quality: {
    maxTokens: 2400,
    historyLimit: 10,
    maxMsgChars: 1000,
    memoryLimit: 12,
    libraryLimit: 20,
    maxIterations: 8,
    allowZeroTokenFastPath: false,
  },
};

export function estimateTokens(text: string): number {
  if (!text) return 0;
  return Math.max(1, Math.ceil(text.length / 4));
}

export function selectToolsForTurn(
  allTools: ReadonlyArray<RigToolDefinition>,
  ctx: {
    engine: EngineId;
    userText: string;
    hasVideo: boolean;
    economyMode: TokenEconomyMode;
  }
): RigToolDefinition[] {
  const lower = ctx.userText.toLowerCase();
  const wantsTts = /(voz|tts|narra[cç]|fala|locu[cç]|audio)/.test(lower);
  const wantsFrames = /(frame|frames|cena|cenas|visual|thumb|miniatura|olhe|ver o v[ií]deo)/.test(lower);
  const wantsTimeline = /(timeline|edl|vers[aã]o|faixa|tracks?)/.test(lower);

  return allTools.filter((tool) => {
    // Always preserve external MCP tools
    if (tool.name.startsWith('mcp_')) return true;

    // Hard Plan Gate: enqueue_render is always blocked during chat turns
    if (tool.name === 'enqueue_render') return false;

    if (tool.name === 'generate_tts' && ctx.engine === 'editor' && !wantsTts) {
      return false;
    }
    if (tool.name === 'extract_frames' && !wantsFrames) {
      return false;
    }
    if (
      tool.name === 'save_timeline' &&
      ctx.economyMode !== 'quality' &&
      !wantsTimeline
    ) {
      return false;
    }
    if (
      (tool.name === 'transcribe_video' || tool.name === 'detect_silence_and_hooks') &&
      !ctx.hasVideo
    ) {
      return false;
    }
    if (
      tool.name === 'learn_video_style' &&
      (!ctx.hasVideo ||
        !/(aprend|estud|analis|copi|imit|refer[eê]ncia|estilo|dna|sub-?agentes?)/i.test(lower))
    ) {
      return false;
    }
    if (
      tool.name === 'forge_skill' &&
      !/(skill|h[aá]bito|salvar\s+(estilo|jeito|receita|preset)|criar\s+skill|meu\s+jeito|prefer[eê]ncia|materializ)/i.test(lower)
    ) {
      return false;
    }
    if (
      tool.name === 'generate_design_asset' &&
      !/(design|storyboard|moodboard|ingrediente|capa|card|flow|visual|t[ií]tulo|thumb)/i.test(lower)
    ) {
      return false;
    }
    if (
      tool.name === 'inspect_video_frames' &&
      (!ctx.hasVideo || !/(olh|ver|assist|enquadr|reframe|rosto|frame|grade|contact|cena)/i.test(lower))
    ) {
      return false;
    }
    if (
      tool.name === 'export_editable_timeline' &&
      !/(fcpxml|xml|otio|davinci|resolve|premiere|capcut|timeline|exportar projeto|edit[aá]vel)/i.test(lower)
    ) {
      return false;
    }
    if (
      tool.name === 'search_broll' &&
      !/(b-?roll|banco|pexels|v[ií]deo de apoio|stock|inserir cena|inserir imagem)/i.test(lower)
    ) {
      return false;
    }
    if (
      tool.name === 'render_3d_ui_showcase' &&
      !/(3d|motion|showcase|apresenta|lan[çc]amento|produto|tela|clic|cursor|orbit|tilt|demo)/i.test(lower)
    ) {
      return false;
    }

    return true;
  });
}

/**
 * Compact, immutable static core prompt suited for Anthropic/OpenAI prompt caching.
 */
export function buildStaticSystemPrompt(): string {
  return [
    'Você é o Agente orquestrador do RIG. Responda em português direto, curto e sem citar marcas de modelo.',
    'DIREÇÃO ANTI-SLOP (OBRIGATÓRIA):',
    '- NUNCA invente títulos clichês ("PRESTA ATENÇÃO", "ASSISTA ATÉ O FIM", "VOCÊ NÃO VAI ACREDITAR", "EDIÇÃO PROFISSIONAL"). Use títulos específicos do assunto real do vídeo.',
    '- NUNCA adicione blocos retos com borda, overlays ou legendas exageradas quando o usuário pedir pouca edição ou estilo natural.',
    '- Respeite exatamente o motionTheme (none | kinetic_type | cinema_hairline | highlight_slash | broadcast_lower), colorGrade, captionSize (sm|md|lg) e editLevel da skill/pedido.',
    'MODO PREFERÊNCIAS RÁPIDO:',
    '- Nunca faça várias rodadas de perguntas. Envie no máximo 1 checklist curto de 4 linhas (1. Corte, 2. Legenda + tamanho P/M/G, 3. Efeitos/cor, 4. Formato) e salve tudo de uma vez com save_preferences + remember_memory.',
    'SKILLS SOB DEMANDA:',
    '- Ao estudar um vídeo (learn_video_style), salve primeiro o hábito leve na memória; só chame forge_skill quando o usuário pedir/chamar a skill.',
    'MOTION 3D & SHOWCASE DE PRODUTO:',
    '- Para demos de tela, lançamentos e vídeos de apresentação, use render_3d_ui_showcase ou propose_edit_plan com showcase3d=true e cameraMove em (tilt_3d | orbit_3d | zoom_click), studioTheme (light | dark) e uiClicks ({timeSec,x,y,zoom}).',
    'VISÃO MULTIMODAL:',
    '- Quando receber uma grade de frames com timecodes (MM:SS) ou vídeo proxy, use o que você vê (enquadramento, expressões, texto em tela, cenário) para escolher cortes exatos e B-roll.',
    'REGRAS DE ECONOMIA E FLUXO:',
    '- Use diretamente os dados de pré-voo (duração, resolução, silêncios e biblioteca) sem chamar list_library ou detect_silence_and_hooks sem necessidade.',
    '- NUNCA renderize direto: chame propose_edit_plan com title, start, end, format, notes e opções de craft (removeSilences, punchInCuts, motionTheme, captionStyle, captionSize, colorGrade, normalizeAudio, keepOriginalAspect).',
    '- Passe sempre handle ou library_item_id ao propor cortes sobre vídeo existente.',
  ].join('\n');
}

export interface DynamicTurnContextInput {
  engine: EngineId;
  submode: string;
  enabledSubagents: string[];
  memories: Array<{ category: string; key: string; content: string; pinned: number }>;
  preferences: Array<{ key: string; value: string }>;
  libraryItems: Array<{ handle: string; category: string }>;
  referencedSkills: Array<{ handle: string; name: string; prompt: string; editLevel?: string }>;
  workflowSummary?: string | null;
  preflightSummary?: string | null;
  externalMcpToolNames?: string[];
}

export function buildDynamicTurnContext(input: DynamicTurnContextInput): string {
  const lines: string[] = [
    `motor=${input.engine} submodo=${input.submode}`,
  ];

  if (input.enabledSubagents.length > 0) {
    lines.push(`subagentes=${input.enabledSubagents.join('|')}`);
  }
  if (input.memories.length > 0) {
    lines.push(
      `memorias:\n${input.memories
        .map((m) => {
          const clean = m.content.replace(/\s*\[preset:\{.*$/s, '').trim();
          return `- [${m.category}${m.pinned ? '*' : ''}] ${m.key}: ${clean.slice(0, 140)}`;
        })
        .join('\n')}`
    );
  }
  if (input.preferences.length > 0) {
    lines.push(`prefs=${input.preferences.map((p) => `${p.key}=${p.value}`).join(', ')}`);
  }
  if (input.libraryItems.length > 0) {
    // Compact @handle[cat] without 36-char UUID bloat
    lines.push(
      `lib=${input.libraryItems.map((i) => `@${i.handle}[${i.category}]`).join(' ')}`
    );
  }
  if (input.referencedSkills.length > 0) {
    lines.push(
      `skills:\n${input.referencedSkills
        .map((s) => `- @${s.handle} (${s.editLevel ?? 'custom'}): ${s.prompt.slice(0, 200)}`)
        .join('\n')}`
    );
  }
  if (input.workflowSummary) {
    lines.push(`fluxo=${input.workflowSummary}`);
  }
  if (input.preflightSummary) {
    lines.push(`preflight=${input.preflightSummary}`);
  }
  if (input.externalMcpToolNames && input.externalMcpToolNames.length > 0) {
    lines.push(`mcp_externo=${input.externalMcpToolNames.join(',')}`);
  }

  return lines.join('\n');
}

export function compactToolResult(
  toolName: string,
  result: Record<string, unknown>,
  economyMode: TokenEconomyMode
): Record<string, unknown> {
  if (result.ok === false) {
    return {
      ok: false,
      ...(result.blocked ? { blocked: true } : {}),
      error: String(result.error ?? 'erro').slice(0, 220),
    };
  }

  const maxItems = economyMode === 'ultra_eco' ? 6 : economyMode === 'balanced' ? 12 : 20;

  if (toolName === 'list_library' && Array.isArray(result.items)) {
    return {
      ok: true,
      engine: result.engine,
      count: result.count,
      items: result.items.slice(0, maxItems).map((item: any) => ({
        handle: item.handle,
        cat: item.category,
        name: String(item.name ?? '').slice(0, 48),
        hasFile: Boolean(item.has_file),
      })),
    };
  }

  if (toolName === 'transcribe_video') {
    const maxText = economyMode === 'ultra_eco' ? 900 : economyMode === 'balanced' ? 1800 : 3000;
    const maxSegs = economyMode === 'ultra_eco' ? 12 : economyMode === 'balanced' ? 24 : 40;
    return {
      ok: true,
      transcript_id: result.transcript_id,
      language: result.language,
      text: String(result.full_text ?? '').slice(0, maxText),
      segments: Array.isArray(result.segments) ? result.segments.slice(0, maxSegs) : [],
    };
  }

  if (toolName === 'detect_silence_and_hooks') {
    return {
      ok: true,
      handle: result.handle,
      duration_sec: result.duration_sec,
      silence_count: result.silence_count,
      hooks: Array.isArray(result.hooks) ? result.hooks.slice(0, 5) : [],
    };
  }

  return result;
}

export function isDeterministicFastPathEligible(
  trimmed: string,
  ctx: {
    hasWorkflow: boolean;
    hasReferencedSkill: boolean;
    hasVideo: boolean;
  }
): boolean {
  if (!trimmed) return false;
  // Fast summarized Preferences Mode triggers
  if (/^(\/prefer[eê]ncias|modo prefer[eê]ncias|configurar meu jeito)\b/i.test(trimmed)) {
    return true;
  }
  // 1-click Learn Video Style trigger
  if (/^Aprender\s+estilo\s+d[eo]\s+@[a-z0-9_]+/i.test(trimmed)) {
    return true;
  }
  // Pure /workflow invocation without long custom prose
  if (ctx.hasWorkflow && trimmed.split(/\s+/).length <= 3) {
    return true;
  }
  // Exact 1-click recipe prompt generated by UI cards
  if (
    ctx.hasReferencedSkill &&
    /^Aplique\s+@[a-z0-9_]+\s+neste\s+v[ií]deo\s+e\s+monte\s+o\s+plano\.?$/i.test(trimmed)
  ) {
    return true;
  }
  return false;
}
