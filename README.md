# RIG — Harness de Orquestração de Vídeo por Agentes (BYOA)

Aplicação web local (**PC + Celular na mesma rede**) para orquestração de edição e criação de vídeo controlada por agentes de IA (**Bring Your Own Agent** — Claude, Gemini, OpenAI ou Ollama/Local).

Consulte a especificação completa em [docs/CONTEXTO_RIG.md](docs/CONTEXTO_RIG.md) e as referências visuais em `docs/refs/`.

## Status das Fases

- [x] **Fase 1 — Base + SQLite + API:** Monorepo (`server/` + `client/`), schema SQLite (`data/rig.sqlite`), API REST completa, isolamento estrito entre **Modo Editor** e **Modo Criador**, upload multipart real para `storage/`, streaming HTTP `Range` (`206`), SSE (`/api/events`) e servidor escutando em `0.0.0.0:4080`.
- [x] **Fase 2 — Frontend RIG completo:** Workbench (3 colunas + mobile drawers), Bibliotecas isoladas recolhidas (máx. 5 + modal `@`), Chat puro (`@`, `/`, tarefas inline, plano de aprovação, microbotões), Painel Direito em ordem fixa, Fluxos, Automações e Agentes & Motor conectados 100% à API real + SSE.
- [x] **Fase 3 — Motor de Vídeo + BYOA + Sub-agentes:** Conector BYOA real (`OpenAI`, `Anthropic`, `Gemini`, `Ollama/Local`), 6 ferramentas de vídeo executáveis, orquestrador com streaming SSE (`agent:stream`), trava de Plano antes de Renderizar, transcrição Whisper (`whisper-cli` / Python / API OpenAI) e worker real de fila em lote com FFmpeg (`9:16` / `16:9` / `1:1`, detecção de silêncio e player MP4).
- [x] **Fase 4 — Fluxos + Bot do Telegram + QR Mobile + Contas BYOA / OpenCode:** Endpoint `POST /api/workflows/:id/run`, Bot do Telegram real com long-polling (mídia, `/status`, `/fluxos`, botões inline `Aprovar`/`Ajustar` e envio automático da prévia `.mp4`), dispatcher de webhooks, QR Code real de pareamento na rede LAN (`GET /api/system/qr`), modo **Conta (CLI)** para **Claude** (`claude`), **Gemini** (`gemini`) e **ChatGPT** (`codex`), e suporte completo ao **OpenCode** (CLI `opencode run` e servidor local porta `4096`).
- [x] **Harness Pro (Motion Graphics, Memória, Skills, MCP Bidirecional & UX para Iniciantes):**
  - **Motion Graphics & Edição Real FFmpeg:** `hook_banner`, `lower_third`, `callout_badge`, `chapter_card` e legendas palavra-por-palavra animadas (`.ass` / `libass`), barra de progresso animada, **jump cuts reais** (remoção de silêncios via `trim`/`atrim` + `concat`), normalização **`loudnorm` (-14 LUFS)**, ducking de trilha (`sidechaincompress`), detecção automática de encoder GPU/CPU, miniaturas JPEG e extração de frames.
  - **Áudio TTS & Watch Folder:** Narração TTS real (`openai-tts`, `edge-tts` ou `espeak-ng`) e importação automática de vídeos soltos em `storage/uploads/`.
  - **Memória de Longo Prazo & Timelines Versionadas:** Tabela `memories` com escopo (`editor`/`creator`/`global`), fixação (*pin*) e injeção automática no orquestrador; tabela `timelines` com histórico e restauração de versões (EDL).
  - **12 Skills & Estilos Prontos:** Pacote curado (`STARTER_SKILLS`) injetando prompts e presets diretamente no plano (com botão de restauração na biblioteca e cartões de 1 clique no chat vazio).
  - **MCP Bidirecional:** O RIG expõe seu **Servidor MCP Nativo** via HTTP (`POST /api/mcp`) e stdio (`node server/dist/mcp/stdio.js`), além de atuar como **Cliente MCP** conectando servidores externos em **Automações & Bots**.
  - **UX para Iniciantes:** Guia em 3 passos no chat vazio, drag-and-drop de vídeos direto na conversa e chips clicáveis no cartão de aprovação antes de renderizar.
- [x] **Craft Anti-Slop, Velocidade & Economia de Tokens:**
  - **Motion Graphics Sem Cara de IA:** 5 temas tipográficos sem blocos retos pesados (`none`, `kinetic_type`, `cinema_hairline`, `highlight_slash` com fita chanfrada diagonal e `broadcast_lower`), fontes do sistema (`Liberation Sans`, `Liberation Serif`, `Liberation Mono`) e legendas refinadas (`whisper_clean`, `kinetic_highlight`).
  - **FFmpeg Mais Rápido & Mais Humano:** Atalho lossless **stream-copy** (`encoder: 'copy'`) quando não há filtros/re-framing, modo **Rascunho 720p** (`draft` / `standard` / `master`), worker paralelo (`maxConcurrency`), cache LRU de `silencedetect`, jump cuts com **respiro natural** (`speechPadSec`) + micro-fades de 15ms sem estalo, `punchInCuts` (zoom alternado 1.07x exato em dimensões pares) e presets de cor (`natural`, `clean_punch`, `film_warm`, `moody_cinema`).
  - **12 Skills Calibradas (Sem Clichês):** 7 de edição (incluindo `edicao_invisivel` / Pouca Edição, `highlight_cirurgico` e `vlog_cinema`) + 5 de criação.
  - **Motor de Economia de Tokens:** 3 modos (`ultra_eco`, `balanced`, `quality`) com **Prompt Caching** Anthropic (`cache_control: ephemeral`), **pre-flight FFmpeg local** antes do LLM, **poda dinâmica de ferramentas** (`selectToolsForTurn`), compactação de histórico/saídas, **Zero-Token Fast-Path** (0 tokens em receitas 1-clique/fluxos no modo `ultra_eco`) e telemetria real de uso (`tok` / `% cache` / tempo) no cabeçalho genérico `Agente`.
- [x] **Sub-Agentes Aprendizes, Skills Sob Demanda & Modo Preferências:**
  - **6 Sub-Agentes:** os 3 de execução + **`Aprendiz de Cortes & Ritmo`** (`scene` + `silencedetect`), **`Aprendiz de Efeitos & Visual`** (`signalstats`) e **`Construtor de Skills (Sob Demanda)`** (`Lazy Forge`).
  - **Aprender com Vídeo (`POST /api/library/learn-video`):** Extrai cadência, silêncios, luminância, saturação, temperatura e volume (0 tokens) e salva um hábito leve na **Memória Longa** sem poluir a biblioteca.
  - **Skills Sob Demanda (`POST /api/library/forge-skill`):** A skill `@handle` só é materializada quando você clica em **Criar Skill** ou chama `@<habito>` no chat (Lazy Auto-Forge).
  - **Modo Preferências Rápido (`/preferencias`):** Novo card para definir corte, legenda + tamanho (**`P / M / G`** -> escala real no `.ass`), visual e formato em 1 clique ou via checklist resumido de 4 linhas no chat.
- [x] **Monitor ao Vivo & Fusão Google Flow (SceneBuilder + Ingredients):**
  - **Monitor ao Vivo (`render:live` via SSE):** Acompanhe a edição no painel direito com frames reais, ticker de etapas (`preparando` → `cortando_silencios` → `aplicando_camera_cor` → `queimando_motion` → `codificando`), timecode, FPS, velocidade, comparador **`Editado` / `Original`** e HUD discreto de movimento/cor/tema.
  - **Câmera Cinematográfica Real (FFmpeg):** `static`, `dolly_in` (`zoompan`), `pan_left`, `pan_right` e `handheld` com `setsar=1`.
  - **Ingredientes & Gerador de Design (`flowStudio.ts` / `POST /api/library/flow-asset`):** Gera `storyboard_frame`, `ingredient`, `title_card` e `moodboard` (usa Gemini image API quando configurado ou **SVG editorial anti-slop local** com 0 tokens).
  - **Último Frame & SceneBuilder:** `POST /api/queue/:id/capture-frame` salva o frame final como `@ingrediente`, `POST /api/queue/stitch` costura múltiplos clipes concluídos (`cut` ou `fade` 0.2s) em um master único e **Automações & Bots > Hub MCP** traz o preset rápido **Google Flow MCP**.
- [x] **Pro-Bridge & HUD Simples/Pro (Linha de Montagem Profissional):**
  - **HUD Simples / Pro no Topo:** Começa limpo no modo **Simples** (4 chaves em português claro no plano + `Cortar pelo Texto` + `Exportar FCPXML`) e libera todos os controles avançados (SceneBuilder, Flow, Economia de Tokens, FPS, Look/Motion) no modo **Pro**.
  - **Exportação Editável (FCPXML 1.10 & OpenTimelineIO):** Exporte o corte base direto para **DaVinci Resolve**, **Premiere Pro** ou **Final Cut** (`GET /api/queue/export-timeline`, `GET /api/timelines/:id/export` e `POST /api/transcripts/:id/apply-cuts`).
  - **Cortar pelo Texto + Detector de Bad Takes/Muletas:** Modal clicável para riscar trechos, marcar retakes/muletas PT-BR/EN em 1 clique e renderizar ou baixar FCPXML (funciona com Whisper ou em modo offline por VAD de áudio com 0 tokens).
  - **Auto-Reframe, Contact Sheet 3×2 & Voz de Estúdio:** Detecção horizontal de foco (`visionEngine.ts` / Pillow YCbCr + movimento) para `16:9` → `9:16`, grade 3×2 multimodal (`inspect_video_frames`), limpeza de voz (`highpass` + `afftdn` + compressor antes do `loudnorm`), **Overlays PNG comerciais 2×** (`commercialOverlay.ts` com fallback `.ass`) e busca/importação de **B-Roll** (biblioteca local ou API Pexels opcional).
  - **Zero Atrito & Higiene:** `LICENSE` MIT, `Dockerfile` + `docker-compose.yml`, script de diagnóstico `npm run setup` (`scripts/setup.mjs`) e limpeza automática (GC) de frames temporários `storage/assets/live-*`.
- [x] **Visão Real Multimodal & Auto-Reframe Dinâmico (Fase 10):**
  - **Grades com Timecode Injetadas no Orquestrador:** Gera contact sheets `3×2` (`balanced`) ou `4×3` (`quality`) com selos `MM:SS` queimados e envia os pixels reais (`base64`) para Claude, Gemini e OpenAI tanto no pré-voo quanto ao chamar `inspect_video_frames`.
  - **Modo "Assistir Vídeo" (Gemini API):** Transcodifica proxy leve `360p` / `2 fps` (`generateVideoProxy`) para o Gemini assistir a gestos, ritmo e reações com baixo consumo.
  - **Auto-Reframe Dinâmico por Trecho:** `detectDynamicReframeTrack` calcula keyframes por segundo (OpenCV Haar quando instalado ou saliência Pillow suavizada por EMA) e gera pan horizontal suave em `9:16` / `1:1` via expressão FFmpeg (`buildDynamicCropXExpr`).

## Estrutura do Monorepo

```text
rig/
├── docs/           # Especificação (CONTEXTO_RIG.md) e referências visuais (refs/)
├── scripts/        # setup.mjs (Setup Doctor local)
├── data/           # Banco SQLite persistente (rig.sqlite)
├── storage/        # uploads/, clips/, exports/, assets/
├── server/         # API Express + SQLite + SSE + MCP (porta padrão 4080, host 0.0.0.0)
└── client/         # Frontend Vite + React + TypeScript
```

## Como Rodar Localmente (PC + Celular na mesma rede)

### Opção 1 — Docker (1 comando, tudo incluso)

```bash
docker compose up --build
```

### Opção 2 — Instalação Local

#### Pré-requisitos e Diagnóstico
- Node.js `>= 20` (recomendado Node 22 LTS)
- `ffmpeg` / `ffprobe` (com `libass` e `afftdn` para legendas e Voz de Estúdio)
- Opcional: `python3` + `python3-pil` (Auto-Reframe & Overlays PNG comerciais 2×)

```bash
npm run setup     # verifica Node, FFmpeg, Pillow, CLIs e cria pastas
npm install
npm run build
npm start         # API + UI em http://0.0.0.0:4080
```

O servidor exibe os endereços locais e da rede LAN (ex.: `http://192.168.x.x:4080`) para acessar do PC e do celular na mesma rede.

### Rodar em Modo Desenvolvimento

Em dois terminais:

```bash
npm run dev:server   # API + SSE em http://0.0.0.0:4080
npm run dev:client   # Vite dev server em http://0.0.0.0:5173 (proxy /api -> :4080)
```

### Rodar Testes Automatizados

```bash
npm test
```

## Endpoints Principais da API

| Recurso | Rotas |
| :--- | :--- |
| Saúde & Sistema | `GET /api/health`, `GET /api/system/status`, `GET /api/system/qr`, `GET /api/events` (SSE) |
| Conversas & Mensagens | `GET/POST /api/conversations`, `GET/PATCH/DELETE /api/conversations/:id`, `POST /api/conversations/:id/chat`, `POST /api/conversations/:id/abort`, `POST /api/conversations/:id/messages/:messageId/approve-plan` |
| Biblioteca, Flow & B-Roll | `GET/POST /api/library`, `POST /api/library/upload`, `POST /api/library/seed-skills`, `POST /api/library/learn-video`, `POST /api/library/forge-skill`, `POST /api/library/flow-asset`, `POST /api/library/broll-search`, `POST /api/library/broll-import`, `GET/PATCH/DELETE /api/library/:id`, `GET /api/library/:id/file` (com `Range`) |
| Transcrição & Cortes | `GET /api/transcripts`, `POST /api/transcripts/generate`, `POST /api/transcripts/:id/apply-cuts` |
| Preferências & Memória | `GET/PUT /api/preferences`, `PATCH/DELETE /api/preferences/:id`, `GET/POST /api/memories`, `PATCH/DELETE /api/memories/:id` |
| Timelines (EDL/FCPXML) | `GET/POST /api/timelines`, `GET /api/timelines/:id/export?format=fcpxml\|otio`, `POST /api/timelines/:id/restore` |
| Fluxos | `GET/POST /api/workflows`, `POST /api/workflows/:id/run`, `POST /api/workflows/from-conversation/:conversationId`, `GET/PATCH/DELETE /api/workflows/:id` |
| Fila de Renderização | `GET/POST /api/queue`, `GET /api/queue/export-timeline?format=fcpxml\|otio`, `POST /api/queue/stitch`, `POST /api/queue/:id/capture-frame`, `GET/PATCH/DELETE /api/queue/:id` |
| MCP & Integrações | `POST /api/mcp` (JSON-RPC 2.0), `GET /api/integrations/mcp/config`, `POST /api/integrations/mcp/discover`, `GET /api/integrations/telegram/status`, `POST /api/integrations/telegram/test`, `POST /api/integrations/webhook/test` |
| Configurações | `GET/PATCH /api/settings` |

## Conectar Claude Code / OpenCode / Codex via MCP

Copie o snippet pronto em **Automações & Bots > Hub MCP**, ou aponte seu cliente para:
- **HTTP:** `http://127.0.0.1:4080/api/mcp`
- **stdio:** `node <caminho-do-rig>/server/dist/mcp/stdio.js`
