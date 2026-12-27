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
  - **10 Skills & Estilos Prontos:** Pacote curado (`STARTER_SKILLS`) injetando prompts e presets diretamente no plano (com botão de restauração na biblioteca e cartões de 1 clique no chat vazio).
  - **MCP Bidirecional:** O RIG expõe seu **Servidor MCP Nativo** via HTTP (`POST /api/mcp`) e stdio (`node server/dist/mcp/stdio.js`), além de atuar como **Cliente MCP** conectando servidores externos em **Automações & Bots**.
  - **UX para Iniciantes:** Guia em 3 passos no chat vazio, drag-and-drop de vídeos direto na conversa e chips clicáveis (`Jump Cuts`, `Motion Graphics`, `Legendas Dinâmicas`, `Barra de Progresso`, `Áudio -14 LUFS`) no cartão de aprovação antes de renderizar.

## Estrutura do Monorepo

```text
rig/
├── docs/           # Especificação (CONTEXTO_RIG.md) e referências visuais (refs/)
├── data/           # Banco SQLite persistente (rig.sqlite)
├── storage/        # uploads/, clips/, exports/, assets/
├── server/         # API Express + SQLite + SSE + MCP (porta padrão 4080, host 0.0.0.0)
└── client/         # Frontend Vite + React + TypeScript
```

## Como Rodar Localmente (PC + Celular na mesma rede)

### Pré-requisitos
- Node.js `>= 20` (recomendado Node 22 LTS)
- npm `>= 10`
- `ffmpeg` / `ffprobe` (com `libass` para motion graphics e legendas animadas)

### Instalação e Build

```bash
npm install
npm run build
```

### Rodar em Modo Produção (Servidor único em `0.0.0.0:4080`)

```bash
npm start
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
| Biblioteca & Upload | `GET/POST /api/library`, `POST /api/library/upload` (`multipart/form-data`), `POST /api/library/seed-skills`, `GET/PATCH/DELETE /api/library/:id`, `GET /api/library/:id/file` (com `Range`) |
| Preferências & Memória | `GET/PUT /api/preferences`, `PATCH/DELETE /api/preferences/:id`, `GET/POST /api/memories`, `PATCH/DELETE /api/memories/:id` |
| Timelines (EDL) | `GET/POST /api/timelines`, `POST /api/timelines/:id/restore` |
| Fluxos | `GET/POST /api/workflows`, `POST /api/workflows/:id/run`, `POST /api/workflows/from-conversation/:conversationId`, `GET/PATCH/DELETE /api/workflows/:id` |
| Fila de Renderização | `GET/POST /api/queue`, `GET/PATCH/DELETE /api/queue/:id` |
| MCP & Integrações | `POST /api/mcp` (JSON-RPC 2.0), `GET /api/integrations/mcp/config`, `POST /api/integrations/mcp/discover`, `GET /api/integrations/telegram/status`, `POST /api/integrations/telegram/test`, `POST /api/integrations/webhook/test` |
| Configurações | `GET/PATCH /api/settings` |

## Conectar Claude Code / OpenCode / Codex via MCP

Copie o snippet pronto em **Automações & Bots > Hub MCP**, ou aponte seu cliente para:
- **HTTP:** `http://127.0.0.1:4080/api/mcp`
- **stdio:** `node <caminho-do-rig>/server/dist/mcp/stdio.js`
