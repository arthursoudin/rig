import { useMemo, useState } from 'react';
import {
  Check,
  Film,
  Layers,
  MessageSquare,
  SlidersHorizontal,
  Sparkles,
  Wrench,
} from 'lucide-react';
import {
  isVideoItem,
  type CaptionSize,
  type EngineId,
  type LearnedStyleBlueprint,
  type LibraryItem,
} from '../api/client';

export interface PreferencesBatchPayload {
  tipo_corte: string;
  legenda: string;
  tamanho_legenda: CaptionSize;
  efeitos: string;
  formato: string;
  audio_lufs: string;
}

interface PreferencesModeCardProps {
  activeEngine: EngineId;
  libraryItems: LibraryItem[];
  compact?: boolean;
  onSavePreferencesBatch: (prefs: PreferencesBatchPayload) => Promise<void>;
  onStartPreferencesChat: () => void;
  onLearnVideoStyle: (payload: {
    file_id?: string;
    style_name?: string;
  }) => Promise<{ blueprint: LearnedStyleBlueprint } | null>;
  onForgeSkill: (payload: {
    name: string;
    source_memory_key?: string;
    preset?: Record<string, unknown>;
    description?: string;
  }) => Promise<LibraryItem | null>;
  onUseHandle?: (handle: string) => void;
}

const CUT_OPTIONS = [
  { value: 'Natural (pouca edição)', label: 'Natural' },
  { value: 'Moderado (jump cuts)', label: 'Jump Cuts' },
  { value: 'Highlight rápido', label: 'Highlight' },
] as const;

const CAPTION_OPTIONS = [
  { value: 'Off', label: 'Off' },
  { value: 'Limpa (whisper_clean)', label: 'Limpa' },
  { value: 'Destaque (kinetic_highlight)', label: 'Destaque' },
] as const;

const CAPTION_SIZE_OPTIONS: ReadonlyArray<{ value: CaptionSize; label: string }> = [
  { value: 'sm', label: 'P' },
  { value: 'md', label: 'M' },
  { value: 'lg', label: 'G' },
];

const EFFECT_OPTIONS = [
  { value: 'Nenhum (natural)', label: 'Natural' },
  { value: 'Cinema hairline', label: 'Cinema' },
  { value: 'Highlight slash', label: 'Slash' },
  { value: 'Tipografia cinética', label: 'Tipografia' },
] as const;

const FORMAT_OPTIONS = ['9:16', '16:9', '1:1', 'original'] as const;

export function PreferencesModeCard({
  activeEngine,
  libraryItems,
  compact = false,
  onSavePreferencesBatch,
  onStartPreferencesChat,
  onLearnVideoStyle,
  onForgeSkill,
  onUseHandle,
}: PreferencesModeCardProps) {
  const [cutType, setCutType] = useState<string>(CUT_OPTIONS[0].value);
  const [captionType, setCaptionType] = useState<string>(CAPTION_OPTIONS[1].value);
  const [captionSize, setCaptionSize] = useState<CaptionSize>('md');
  const [effectsType, setEffectsType] = useState<string>(EFFECT_OPTIONS[0].value);
  const [format, setFormat] = useState<string>(activeEngine === 'editor' ? '9:16' : '9:16');
  const [loudnorm, setLoudnorm] = useState(true);
  const [skillName, setSkillName] = useState('');
  const [savingPrefs, setSavingPrefs] = useState(false);
  const [forgingPref, setForgingPref] = useState(false);
  const [savedPrefsFeedback, setSavedPrefsFeedback] = useState(false);

  const videoItems = useMemo(
    () => libraryItems.filter((item) => isVideoItem(item) && item.file_path),
    [libraryItems]
  );
  const [selectedVideoId, setSelectedVideoId] = useState<string>('');
  const [learnStyleName, setLearnStyleName] = useState('');
  const [analyzing, setAnalyzing] = useState(false);
  const [blueprint, setBlueprint] = useState<LearnedStyleBlueprint | null>(null);
  const [forgingLearned, setForgingLearned] = useState(false);
  const [materializedHandle, setMaterializedHandle] = useState<string | null>(null);

  const effectiveVideoId = selectedVideoId || videoItems[0]?.id || '';

  async function handleSavePrefs() {
    setSavingPrefs(true);
    try {
      await onSavePreferencesBatch({
        tipo_corte: cutType,
        legenda: captionType,
        tamanho_legenda: captionSize,
        efeitos: effectsType,
        formato: format,
        audio_lufs: loudnorm ? 'on' : 'off',
      });
      setSavedPrefsFeedback(true);
      setTimeout(() => setSavedPrefsFeedback(false), 1800);
    } finally {
      setSavingPrefs(false);
    }
  }

  async function handleForgeFromPrefs() {
    const cleanName = skillName.trim() || `Meu Jeito ${activeEngine === 'editor' ? 'Editor' : 'Criador'}`;
    setForgingPref(true);
    try {
      await onSavePreferencesBatch({
        tipo_corte: cutType,
        legenda: captionType,
        tamanho_legenda: captionSize,
        efeitos: effectsType,
        formato: format,
        audio_lufs: loudnorm ? 'on' : 'off',
      });
      const created = await onForgeSkill({
        name: cleanName,
        description: `Preferências: ${cutType} | legenda ${captionType} (${captionSize}) | ${effectsType} | ${format}`,
      });
      if (created && onUseHandle) {
        onUseHandle(created.handle);
      }
    } finally {
      setForgingPref(false);
    }
  }

  async function handleAnalyzeVideo() {
    if (!effectiveVideoId) return;
    setAnalyzing(true);
    setMaterializedHandle(null);
    try {
      const res = await onLearnVideoStyle({
        file_id: effectiveVideoId,
        style_name: learnStyleName.trim() || undefined,
      });
      if (res?.blueprint) {
        setBlueprint(res.blueprint);
      }
    } finally {
      setAnalyzing(false);
    }
  }

  async function handleForgeFromBlueprint() {
    if (!blueprint) return;
    setForgingLearned(true);
    try {
      const created = await onForgeSkill({
        name: blueprint.name,
        source_memory_key: blueprint.styleKey,
        preset: blueprint.suggestedPreset,
        description: `${blueprint.subagentFindings.cuts} | ${blueprint.subagentFindings.effects}`,
      });
      if (created) {
        setMaterializedHandle(created.handle);
      }
    } finally {
      setForgingLearned(false);
    }
  }

  const chipClass = (active: boolean) =>
    `px-2 py-1 rounded-[4px] border font-mono-tech text-[10px] cursor-pointer transition-colors ${
      active
        ? 'border-accent bg-accent-soft text-accent'
        : 'border-subtle bg-base text-sec hover:text-main hover:border-strong'
    }`;

  return (
    <div className={compact ? 'space-y-2' : 'grid grid-cols-1 md:grid-cols-2 gap-3'}>
      {/* CARD 1: MODO PREFERÊNCIAS */}
      <div className="rounded-[5px] border border-subtle bg-panel p-3 space-y-2.5">
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="flex items-center gap-1.5">
              <SlidersHorizontal size={12} className="text-accent" />
              <span className="font-mono-tech text-[10px] uppercase tracking-wide font-semibold text-main">
                Modo Preferências
              </span>
            </div>
            <p className="text-[11px] text-sec mt-0.5">
              Defina seu jeito em 1 clique — sem várias rodadas de perguntas.
            </p>
          </div>
          <button
            type="button"
            onClick={onStartPreferencesChat}
            className="btn-tactile !py-1 !px-2 font-mono-tech text-[10px] shrink-0"
            title="Enviar checklist curto de 4 linhas no chat"
          >
            <MessageSquare size={11} />
            <span>Resumo IA</span>
          </button>
        </div>

        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-mono-tech text-[10px] text-mut w-16 shrink-0">Corte</span>
            {CUT_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => setCutType(opt.value)}
                className={chipClass(cutType === opt.value)}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-mono-tech text-[10px] text-mut w-16 shrink-0">Legenda</span>
            {CAPTION_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => setCaptionType(opt.value)}
                className={chipClass(captionType === opt.value)}
              >
                {opt.label}
              </button>
            ))}
            {captionType !== 'Off' && (
              <div className="inline-flex items-center gap-1 ml-1 pl-1.5 border-l border-subtle">
                <span className="font-mono-tech text-[10px] text-mut">Tam:</span>
                {CAPTION_SIZE_OPTIONS.map((sz) => (
                  <button
                    key={sz.value}
                    type="button"
                    onClick={() => setCaptionSize(sz.value)}
                    className={chipClass(captionSize === sz.value)}
                  >
                    {sz.label}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-mono-tech text-[10px] text-mut w-16 shrink-0">Visual</span>
            {EFFECT_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => setEffectsType(opt.value)}
                className={chipClass(effectsType === opt.value)}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-mono-tech text-[10px] text-mut w-16 shrink-0">Formato</span>
            {FORMAT_OPTIONS.map((fmt) => (
              <button
                key={fmt}
                type="button"
                onClick={() => setFormat(fmt)}
                className={chipClass(format === fmt)}
              >
                {fmt}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setLoudnorm((prev) => !prev)}
              className={chipClass(loudnorm)}
            >
              {loudnorm ? '✓ ' : '+ '}-14 LUFS
            </button>
          </div>
        </div>

        <div className="pt-1.5 border-t border-subtle flex flex-wrap items-center gap-1.5">
          <input
            type="text"
            value={skillName}
            onChange={(e) => setSkillName(e.target.value)}
            placeholder="Nome se virar skill (opcional)"
            className="rig-input flex-1 min-w-[140px] !py-1 text-[11px]"
          />
          <button
            type="button"
            disabled={savingPrefs}
            onClick={() => void handleSavePrefs()}
            className="btn-accent !py-1 !px-2.5 font-mono-tech text-[10px]"
          >
            {savedPrefsFeedback ? <Check size={11} /> : null}
            <span>{savedPrefsFeedback ? 'Salvo' : savingPrefs ? 'Salvando...' : 'Salvar Preferências'}</span>
          </button>
          <button
            type="button"
            disabled={forgingPref}
            onClick={() => void handleForgeFromPrefs()}
            className="btn-tactile !py-1 !px-2 font-mono-tech text-[10px]"
            title="Materializar uma @skill reutilizável sob demanda"
          >
            <Wrench size={11} />
            <span>{forgingPref ? 'Criando...' : 'Criar Skill (@...)'}</span>
          </button>
        </div>
      </div>

      {/* CARD 2: APRENDER COM VÍDEO (SUB-AGENTES) */}
      {!compact && (
        <div className="rounded-[5px] border border-subtle bg-panel p-3 space-y-2.5">
          <div>
            <div className="flex items-center gap-1.5">
              <Layers size={12} className="text-accent" />
              <span className="font-mono-tech text-[10px] uppercase tracking-wide font-semibold text-main">
                Aprender com Vídeo (Sub-Agentes)
              </span>
            </div>
            <p className="text-[11px] text-sec mt-0.5">
              Aprendizes de cortes, efeitos e áudio extraem hábitos leves (0 tokens). A skill só nasce quando você chamar.
            </p>
          </div>

          {videoItems.length === 0 ? (
            <div className="rounded-[4px] border border-dashed border-strong bg-base/60 p-3 text-[11px] text-mut flex items-center gap-2">
              <Film size={14} className="shrink-0" />
              <span>Envie ou arraste um vídeo primeiro para os sub-agentes estudarem seu estilo.</span>
            </div>
          ) : (
            <div className="space-y-2">
              <select
                value={effectiveVideoId}
                onChange={(e) => setSelectedVideoId(e.target.value)}
                aria-label="Escolher vídeo de referência"
                className="rig-input w-full !py-1.5 font-mono-tech text-[11px]"
              >
                {videoItems.map((vid) => (
                  <option key={vid.id} value={vid.id}>
                    @{vid.handle} — {vid.name}
                  </option>
                ))}
              </select>

              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={learnStyleName}
                  onChange={(e) => setLearnStyleName(e.target.value)}
                  placeholder="Nome do hábito (ex.: Estilo Vlog)"
                  className="rig-input flex-1 min-w-0 !py-1 text-[11px]"
                />
                <button
                  type="button"
                  disabled={analyzing}
                  onClick={() => void handleAnalyzeVideo()}
                  className="btn-accent !py-1 !px-2.5 font-mono-tech text-[10px] shrink-0"
                >
                  <Sparkles size={11} />
                  <span>{analyzing ? 'Analisando...' : 'Analisar'}</span>
                </button>
              </div>
            </div>
          )}

          {blueprint && (
            <div className="rounded-[4px] border border-subtle bg-elevated p-2.5 space-y-1.5 text-[11px]">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono-tech text-[10px] font-semibold text-main truncate">
                  Hábito salvo: {blueprint.styleKey}
                </span>
                <span className="font-mono-tech text-[9px] text-sec shrink-0">Memória Longa</span>
              </div>
              <div className="text-[10px] text-sec leading-snug space-y-0.5">
                <div>
                  <span className="font-mono-tech text-main">Cortes:</span> {blueprint.subagentFindings.cuts}
                </div>
                <div>
                  <span className="font-mono-tech text-main">Efeitos:</span> {blueprint.subagentFindings.effects}
                </div>
                <div>
                  <span className="font-mono-tech text-main">Áudio:</span> {blueprint.subagentFindings.audio}
                </div>
              </div>
              <div className="pt-1 flex flex-wrap items-center gap-1.5">
                {materializedHandle ? (
                  <button
                    type="button"
                    onClick={() => onUseHandle?.(materializedHandle)}
                    className="btn-tactile !py-1 !px-2 font-mono-tech text-[10px] !border-accent !text-accent"
                  >
                    Usar @{materializedHandle}
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={forgingLearned}
                    onClick={() => void handleForgeFromBlueprint()}
                    className="btn-tactile !py-1 !px-2 font-mono-tech text-[10px]"
                  >
                    <Wrench size={11} />
                    <span>
                      {forgingLearned
                        ? 'Criando...'
                        : `Criar Skill sob demanda (@${blueprint.styleKey})`}
                    </span>
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
