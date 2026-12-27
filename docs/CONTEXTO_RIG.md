# RIG — Harness de Orquestração de Vídeo por Agentes (BYOA)

## 1. Visão Geral
Você vai construir o **RIG**, uma aplicação web local (PC + Celular na mesma rede) de orquestração de edição e criação de vídeo controlada por agentes de IA (**BYOA — Bring Your Own Agent**).

O objetivo central do RIG é eliminar a fricção de configurar skills, JSONs, FFmpeg, Whisper e pipelines manuais: o usuário conecta o próprio agente (Claude, Gemini, OpenAI ou modelo local/Ollama), conversa normalmente no chat central e acompanha o agente e seus sub-agentes executando cada etapa de forma transparente.

---

## 2. Referência Visual Obrigatória
- Leia `docs/prototype.html` como referência funcional e visual principal.
- Consulte as imagens em `docs/refs/` para manter a proporção dos painéis e a hierarquia.
- **Estética:** Mesa de Corte Industrial / Editorial (referência: Factory, Claude, Scale).
  - **Proibido:** cara de "IA slop" (gradientes roxos, neon, brilho excessivo, botões mágicos vazios) e minimalismo branco genérico.
  - **Obrigatório:** bordas finas de 1px visíveis, blocos modulares bem definidos, alta densidade útil, tipografia **Inter** (interface) e **JetBrains Mono** (timecodes, tarefas, metadados e badges).
- **Temas e Cores (com troca em tempo real e persistência no banco):**
  - **Estúdio Escuro (Padrão):** Fundo `#0D0E10`, Painéis `#15171A`, Elevado `#1E2126`, Bordas `#2A2E35`, Texto `#F2F2F0`, Secundário `#8B919E`.
  - **Papel Quente (Alternativo estilo Claude):** Fundo `#F4F3EE`, Painéis `#EAE8E0`, Bordas `#DCDAD2`, Texto `#1C1B18`.
  - **Cores de Acento selecionáveis:** Laranja Sinal `#E85D2A` (padrão) + mais 4 opções (ex: Verde Técnico, Azul Cobalto, Âmbar, Vermelho Estúdio).

---

## 3. O Que Será Criado (Estrutura do Monorepo)

```text
rig/
├── docs/
│   ├── CONTEXTO_RIG.md
│   ├── prototype.html
│   └── refs/
├── data/
│   └── rig.sqlite               # Banco SQLite persistente
├── storage/
│   ├── uploads/                 # Vídeos brutos importados
│   ├── clips/                   # Cortes intermediários
│   ├── exports/                 # Vídeos finais renderizados
│   └── assets/                  # Gameplays, vozes, fontes e arquivos 2D
├── server/
│   ├── src/
│   │   ├── index.ts             # Servidor Express/Fastify (0.0.0.0) + WebSocket/SSE
│   │   ├── db/
│   │   │   ├── schema.ts        # Tabelas SQLite
│   │   │   └── index.ts         # Conexão e migrations
│   │   ├── routes/              # CRUD: conversas, biblioteca, preferências, fluxos, fila, settings
│   │   ├── agents/
│   │   │   ├── byoa.ts          # Conector unificado (OpenAI, Anthropic, Gemini, Ollama/Local)
│   │   │   ├── orchestrator.ts  # Agente principal + delegação para sub-agentes
│   │   │   └── tools.ts         # Ferramentas reais de vídeo expostas ao agente
│   │   ├── media/
│   │   │   ├── ffmpeg.ts        # Corte, silêncio, 9:16, legendas, exportação
│   │   │   ├── whisper.ts       # Transcrição local (whisper.cpp) ou via API
│   │   │   └── queueWorker.ts   # Worker real da fila de exportação em lote
│   │   └── integrations/
│   │       └── telegram.ts      # Bot do Telegram conectado ao motor local
│   └── package.json
└── client/
    ├── src/
    │   ├── App.tsx              # Layout principal, temas, roteamento de páginas
    │   ├── components/
    │   │   ├── TopBar.tsx       # Topo limpo (Seletor de Motor, Páginas, Tema/Cor, API, Status)
    │   │   ├── Sidebar.tsx      # Bibliotecas separadas por motor (recolhidas, máx. 5) + Conversas
    │   │   ├── LibraryModal.tsx # Pop-up (+ mais) com busca, prévia e inserção de @referencia
    │   │   ├── ChatWorkspace.tsx# Chat puro, @, /, tarefas inline, plano de aprovação, composer
    │   │   ├── RightPanel.tsx   # Preferências Salvas -> Preview Real -> Clipes/Cenas -> Fila em Lote
    │   │   └── MobileDrawer.tsx # Adaptação responsiva para celular
    │   └── pages/
    │       ├── WorkbenchPage.tsx
    │       ├── WorkflowsPage.tsx
    │       ├── AutomationsPage.tsx
    │       └── AgentsEnginePage.tsx
    └── package.json
```

---

## 4. Regras de Produto Obrigatórias

### 4.1. Dois Motores Independentes (Nunca misturar)
- **Modo Editor:**
  - Submodos: Editor Shorts, Clipador (lives/podcasts), Editor Longo.
  - Bibliotecas exclusivas: Vídeos Brutos, Clipes Gerados, Skills de Corte.
- **Modo Criador:**
  - Submodos: Roblox / Gameplay, Animação 2D, Storytelling.
  - Bibliotecas exclusivas: Assets & Gameplays, Vozes, Estilos, Skills de Criação.

### 4.2. Layout e Comportamento das Telas
- **Topo Limpo:** Canto superior esquerdo com seletor de motor (Modo Editor / Modo Criador com troca rápida). Centro/direita limpos: abas das páginas (Workbench, Fluxos, Automações, Agentes & Motor), seletor de tema/cor, Configurações, API e um ponto verde discreto indicando o status do motor (PC Local). Sem excesso de tags técnicas no cabeçalho.
- **Lateral Esquerda (Bibliotecas + Conversas):**
  - Mostra somente as bibliotecas do motor ativo.
  - Todas as bibliotecas começam recolhidas por padrão.
  - Ao abrir, mostra no máximo 5 itens. Se houver mais de 5, exibe `+ mais`, que abre o Pop-up da Biblioteca com busca, miniatura/info e botão para inserir o atalho `@nome_do_item` direto no chat.
  - Abaixo das bibliotecas: histórico de Conversas daquele motor + botão `+ Nova Conversa`.
- **Coluna Central (Chat Puro — Altura Total):**
  - Sem barra de áudio ou timeline embaixo tirando o foco da conversa.
  - Distinção visual clara entre `Você` e `Agente` (usar apenas o nome genérico `Agente`, sem exibir marca do modelo no cabeçalho da mensagem).
  - **Tarefas na Conversa:** As etapas executadas pelos sub-agentes aparecem em um bloco estruturado dentro da resposta do Agente (`✓ extrair_audio_wav`, `✓ whisper_transcribe`, `● gerando_preview_916`).
  - **Plano antes de Renderizar:** Antes de gastar processamento pesado, o agente apresenta o plano de cortes ou roteiro das cenas no chat com o botão `Aprovar e Renderizar`. Só após aprovação o job vai para a fila.
  - **Padrões maduros de IA:** Atalho `@` (puxar item da biblioteca), `/` (disparar fluxo salvo), microbotões de Copiar, Editar mensagem, Refazer e botão Parar geração.
  - **Rodapé do Composer:** Na esquerda, seletores `[ Modelo ▾ ]` e `[ Modo: ... ▾ ]`; na direita, botão de transição/troca e `[ ENVIAR ]`.
- **Painel Direito (Ordem fixa):**
  1. **Preferências Salvas:** O próprio agente pergunta e salva durante a conversa; o usuário só edita aqui se quiser mudar.
  2. **Preview do Vídeo:** Player real reproduzindo o arquivo gerado pelo motor.
  3. **Clipes / Cenas Detectadas:** Cards com `Aprovar` / `Revisar`.
  4. **Fila de Exportação em Lote:** Mostra múltiplos cortes renderizando em segundo plano (`2/5 concluídos`) sem travar o chat.
- **Mobile Responsivo:** Chat em tela cheia no centro; lateral esquerda vira menu deslizável; painel direito abre como gaveta por cima.

### 4.3. Páginas Extras
- **Fluxos:** Botão no chat para salvar uma conversa que deu certo como fluxo reutilizável (ex: `Podcast -> 3 Shorts -> Enviar no Telegram`), disparável via `/`.
- **Automações & Bots:** Configuração real do Bot do Telegram (enviar vídeo/link pelo Telegram -> motor no PC processa -> bot devolve prévia com botões `Aprovar` / `Ajustar`) + Webhooks/MCP.
- **Agentes & Motor:** Chaves BYOA (OpenAI, Anthropic, Gemini, Ollama/Local), lista de sub-agentes internos (Corte/Ritmo, Legenda, Roteiro/2D) e QR Code real com o IP local da máquina (`0.0.0.0`) para abrir o RIG no celular.

---

## 5. Persistência SQLite (`data/rig.sqlite`)
Criar tabelas reais para:
- `conversations` (`id`, `engine ['editor'|'creator']`, `title`, `submode`, `created_at`, `updated_at`)
- `messages` (`id`, `conversation_id`, `role`, `content`, `tasks_json`, `plan_json`, `plan_status`, `created_at`)
- `preferences` (`id`, `conversation_id`, `engine`, `key`, `value`, `updated_at`)
- `library_items` (`id`, `engine`, `category`, `name`, `handle [para @]`, `file_path`, `metadata_json`, `created_at`)
- `workflows` (`id`, `engine`, `name`, `slash_command`, `steps_json`, `created_at`)
- `render_queue` (`id`, `conversation_id`, `title`, `status`, `progress`, `input_path`, `output_path`, `params_json`, `created_at`)
- `settings` (`key`, `value` — tema, cor de acento, chaves BYOA, token Telegram, sub-agentes)

---

## 6. Ferramentas Reais Expostas ao Agente (`server/src/agents/tools.ts`)
O orquestrador deve expor estas ferramentas para qualquer modelo BYOA conectado:
- `save_preferences(preferences)` — Salva/atualiza preferências no painel direito.
- `transcribe_video(file_id)` — Extrai áudio e gera transcrição com timestamps (Whisper).
- `detect_silence_and_hooks(transcript_id, mode)` — Identifica silêncios e melhores ganchos.
- `propose_edit_plan(clips_or_scenes)` — Envia o plano para aprovação do usuário no chat antes de renderizar.
- `enqueue_render(job_params)` — Adiciona cortes/cenas aprovados na fila real do FFmpeg (corte, 9:16, legendas queimadas, exportação).
- `list_library(engine, category)` — Consulta arquivos, estilos e skills disponíveis.

---

## 7. Plano de Execução por Fases (Trava de "OK")
Execute uma fase por vez. Ao concluir cada fase, rode build/testes para garantir zero erros, informe como testar e PARE aguardando eu responder "OK" antes de seguir:
- **Fase 1 (Base + SQLite + API):** Criar monorepo (`client/` e `server/`), banco SQLite completo, endpoints REST, upload real de arquivos para `storage/` e servidor escutando em `0.0.0.0`.
- **Fase 2 (Frontend RIG completo):** Migrar fielmente `docs/prototype.html` para React conectado 100% à API real (temas, cores, motores separados, bibliotecas recolhidas com limite de 5 + modal `@`, chat com `@`/`/`/microbotões, painel direito e layout mobile).
- **Fase 3 (Motor de Vídeo + BYOA + Sub-agentes):** Conector BYOA real, orquestrador com sub-agentes e streaming de tarefas via SSE/WebSocket, trava de Plano antes de Renderizar, worker real com FFmpeg + Whisper e player reproduzindo os `.mp4` gerados.
- **Fase 4 (Fluxos + Bot do Telegram + QR Mobile):** Salvar/executar Fluxos via `/`, integração real com Bot do Telegram e QR Code real de pareamento na rede local.
