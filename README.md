# RIG — Harness de Orquestração de Vídeo por Agentes (BYOA)

Aplicação web local (**PC + Celular na mesma rede**) para orquestração de edição e criação de vídeo controlada por agentes de IA (**Bring Your Own Agent** — Claude, Gemini, OpenAI ou Ollama/Local).

Consulte a especificação completa em [docs/CONTEXTO_RIG.md](docs/CONTEXTO_RIG.md) e as referências visuais em `docs/refs/`.

## Status das Fases

- [x] **Fase 1 — Base + SQLite + API:** Monorepo (`server/` + `client/`), schema SQLite (`data/rig.sqlite`), API REST completa, isolamento estrito entre **Modo Editor** e **Modo Criador**, upload multipart real para `storage/`, streaming HTTP `Range` (`206`), SSE (`/api/events`) e servidor escutando em `0.0.0.0:4080`.
- [x] **Fase 2 — Frontend RIG completo:** Workbench (3 colunas + mobile drawers), Bibliotecas isoladas recolhidas (máx. 5 + modal `@`), Chat puro (`@`, `/`, tarefas inline, plano de aprovação, microbotões), Painel Direito em ordem fixa, Fluxos, Automações e Agentes & Motor conectados 100% à API real + SSE.
- [x] **Fase 3 — Motor de Vídeo + BYOA + Sub-agentes:** Conector BYOA real (`OpenAI`, `Anthropic`, `Gemini`, `Ollama/Local`), 6 ferramentas de vídeo executáveis, orquestrador com streaming SSE (`agent:stream`), trava de Plano antes de Renderizar, transcrição Whisper (`whisper-cli` / Python / API OpenAI) e worker real de fila em lote com FFmpeg (`9:16` / `16:9` / `1:1`, detecção de silêncio e player MP4).
- [x] **Fase 4 — Fluxos + Bot do Telegram + QR Mobile + Contas BYOA / OpenCode:** Endpoint `POST /api/workflows/:id/run`, Bot do Telegram real com long-polling (mídia, `/status`, `/fluxos`, botões inline `Aprovar`/`Ajustar` e envio automático da prévia `.mp4`), dispatcher de webhooks, QR Code real de pareamento na rede LAN (`GET /api/system/qr`), modo **Conta (CLI)** para **Claude** (`claude`), **Gemini** (`gemini`) e **ChatGPT** (`codex`), e suporte completo ao **OpenCode** (CLI `opencode run` e servidor local porta `4096`).

## Estrutura do Monorepo

```text
rig/
├── docs/           # Especificação (CONTEXTO_RIG.md) e referências visuais (refs/)
├── data/           # Banco SQLite persistente (rig.sqlite)
├── storage/        # uploads/, clips/, exports/, assets/
├── server/         # API Express + SQLite + SSE (porta padrão 4080, host 0.0.0.0)
└── client/         # Frontend Vite + React + TypeScript
```

## Como Rodar Localmente (PC + Celular na mesma rede)

### Pré-requisitos
- Node.js `>= 20` (recomendado Node 22 LTS)
- npm `>= 10`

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

## Endpoints Principais da API (Fase 1)

| Recurso | Rotas |
| :--- | :--- |
| Saúde & Sistema | `GET /api/health`, `GET /api/system/status`, `GET /api/events` (SSE) |
| Conversas & Mensagens | `GET/POST /api/conversations`, `GET/PATCH/DELETE /api/conversations/:id`, `GET/POST /api/conversations/:id/messages`, `PATCH/DELETE /api/conversations/:id/messages/:messageId` |
| Biblioteca & Upload | `GET/POST /api/library`, `POST /api/library/upload` (`multipart/form-data`), `GET/PATCH/DELETE /api/library/:id`, `GET /api/library/:id/file` (com `Range`) |
| Preferências | `GET/PUT /api/preferences`, `PATCH/DELETE /api/preferences/:id` |
| Fluxos | `GET/POST /api/workflows`, `POST /api/workflows/from-conversation/:conversationId`, `GET/PATCH/DELETE /api/workflows/:id` |
| Fila de Renderização | `GET/POST /api/queue`, `GET/PATCH/DELETE /api/queue/:id` |
| Configurações | `GET/PATCH /api/settings` |
