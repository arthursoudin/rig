import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type Database from 'better-sqlite3';
import type { AgentOrchestrator } from '../agents/orchestrator.js';
import { resolveSafeStoragePath } from '../config.js';
import { isFfmpegAvailable } from '../media/ffmpeg.js';
import type { EventBus } from '../services/events.js';
import { readRawSettings } from '../services/settingsStore.js';
import type { RenderJob } from '../types.js';

export interface TelegramActivityEntry {
  id: string;
  direction: 'in' | 'out';
  chatId: number;
  text: string;
  timestamp: string;
}

export interface TelegramBotStatus {
  active: boolean;
  configured: boolean;
  enabled: boolean;
  botUsername: string;
  lastError: string | null;
  recentActivity: TelegramActivityEntry[];
}

export interface TelegramIntegrationOptions {
  db: Database.Database;
  storageDir: string;
  events: EventBus;
  orchestrator: AgentOrchestrator;
  apiBaseUrl?: string;
  pollTimeoutSec?: number;
}

interface TgUpdate {
  update_id: number;
  message?: {
    message_id: number;
    chat: { id: number; type: string };
    text?: string;
    caption?: string;
    video?: { file_id: string; file_name?: string; mime_type?: string };
    audio?: { file_id: string; file_name?: string; mime_type?: string };
    document?: { file_id: string; file_name?: string; mime_type?: string };
  };
  callback_query?: {
    id: string;
    data?: string;
    message?: { chat: { id: number }; message_id: number };
  };
}

function normalizeHandle(raw: string): string {
  const cleaned = raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);
  return cleaned || 'telegram_video';
}

export class TelegramIntegration {
  private readonly db: Database.Database;
  private readonly storageDir: string;
  private readonly events: EventBus;
  private readonly orchestrator: AgentOrchestrator;
  private readonly apiBaseUrl: string;
  private readonly pollTimeoutSec: number;

  private active = false;
  private currentToken = '';
  private currentUsername = '';
  private lastError: string | null = null;
  private pollAbort: AbortController | null = null;
  private offset = 0;
  private activity: TelegramActivityEntry[] = [];
  private chatConversations = new Map<number, string>();
  private jobToChat = new Map<string, number>();
  private unsubscribeQueue: (() => void) | null = null;
  private dispatchedJobEvents = new Set<string>();

  constructor(options: TelegramIntegrationOptions) {
    this.db = options.db;
    this.storageDir = options.storageDir;
    this.events = options.events;
    this.orchestrator = options.orchestrator;
    this.apiBaseUrl = (
      options.apiBaseUrl ||
      process.env.RIG_TELEGRAM_API_BASE ||
      'https://api.telegram.org'
    ).replace(/\/+$/, '');
    this.pollTimeoutSec = options.pollTimeoutSec ?? 20;

    this.unsubscribeQueue = this.events.on('queue:updated', (payload) => {
      void this.handleQueueUpdated(payload);
    });
  }

  isActive(): boolean {
    return this.active;
  }

  getStatus(): TelegramBotStatus {
    const settings = readRawSettings(this.db);
    return {
      active: this.active,
      configured: Boolean(settings.telegram.botToken),
      enabled: settings.telegram.enabled,
      botUsername: this.currentUsername || settings.telegram.botUsername,
      lastError: this.lastError,
      recentActivity: [...this.activity].slice(-20),
    };
  }

  private pushActivity(direction: 'in' | 'out', chatId: number, text: string): void {
    this.activity.push({
      id: crypto.randomUUID(),
      direction,
      chatId,
      text: text.slice(0, 280),
      timestamp: new Date().toISOString(),
    });
    if (this.activity.length > 20) {
      this.activity = this.activity.slice(-20);
    }
  }

  async testToken(token: string): Promise<{
    ok: boolean;
    username?: string;
    firstName?: string;
    message: string;
  }> {
    const clean = token.trim();
    if (!clean) {
      return { ok: false, message: 'Informe um BOT_TOKEN válido do @BotFather.' };
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    timer.unref?.();

    try {
      const res = await fetch(`${this.apiBaseUrl}/bot${clean}/getMe`, {
        signal: controller.signal,
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        description?: string;
        result?: { username?: string; first_name?: string };
      };
      if (!res.ok || !json.ok) {
        return {
          ok: false,
          message: json.description || `HTTP ${res.status} ao validar token no Telegram.`,
        };
      }
      return {
        ok: true,
        username: json.result?.username,
        firstName: json.result?.first_name,
        message: `Bot conectado: @${json.result?.username || json.result?.first_name || 'bot'}.`,
      };
    } catch (err) {
      return {
        ok: false,
        message:
          (err as Error)?.name === 'AbortError'
            ? 'Tempo limite excedido ao contatar API do Telegram.'
            : err instanceof Error
              ? err.message
              : 'Erro ao validar token.',
      };
    } finally {
      clearTimeout(timer);
    }
  }

  async syncFromSettings(): Promise<void> {
    const settings = readRawSettings(this.db);
    const { enabled, botToken, botUsername } = settings.telegram;

    if (!enabled || !botToken.trim()) {
      await this.stopPollingOnly();
      this.lastError = null;
      return;
    }

    if (this.active && this.currentToken === botToken.trim()) {
      return;
    }

    await this.stopPollingOnly();
    this.currentToken = botToken.trim();
    this.currentUsername = botUsername;
    this.lastError = null;

    const check = await this.testToken(this.currentToken);
    if (!check.ok) {
      this.lastError = check.message;
      this.active = false;
      return;
    }
    if (check.username) {
      this.currentUsername = check.username;
    }

    this.active = true;
    const abort = new AbortController();
    this.pollAbort = abort;
    void this.pollLoop(this.currentToken, abort.signal);
  }

  async stop(): Promise<void> {
    await this.stopPollingOnly();
    if (this.unsubscribeQueue) {
      this.unsubscribeQueue();
      this.unsubscribeQueue = null;
    }
  }

  private async stopPollingOnly(): Promise<void> {
    this.active = false;
    this.pollAbort?.abort();
    this.pollAbort = null;
  }

  private async pollLoop(token: string, signal: AbortSignal): Promise<void> {
    while (!signal.aborted && this.active) {
      try {
        const url = `${this.apiBaseUrl}/bot${token}/getUpdates?timeout=${this.pollTimeoutSec}&offset=${this.offset}`;
        const res = await fetch(url, { signal });
        if (!res.ok) {
          this.lastError = `getUpdates HTTP ${res.status}`;
          await new Promise((r) => setTimeout(r, 2500));
          continue;
        }
        const json = (await res.json()) as {
          ok?: boolean;
          result?: TgUpdate[];
        };
        this.lastError = null;
        if (json.ok && Array.isArray(json.result)) {
          for (const update of json.result) {
            this.offset = Math.max(this.offset, update.update_id + 1);
            await this.handleUpdate(token, update);
          }
        }
      } catch (err) {
        if (signal.aborted || (err as Error)?.name === 'AbortError') break;
        this.lastError = err instanceof Error ? err.message : 'Erro no polling Telegram.';
        await new Promise((r) => setTimeout(r, 2500));
      }
    }
  }

  private async tgCall(
    token: string,
    method: string,
    body: Record<string, unknown>
  ): Promise<void> {
    try {
      await fetch(`${this.apiBaseUrl}/bot${token}/${method}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
    } catch (err) {
      this.lastError = err instanceof Error ? err.message : `Erro em ${method}`;
    }
  }

  private async sendMessage(
    token: string,
    chatId: number,
    text: string,
    replyMarkup?: Record<string, unknown>
  ): Promise<void> {
    this.pushActivity('out', chatId, text);
    await this.tgCall(token, 'sendMessage', {
      chat_id: chatId,
      text: text.slice(0, 4000),
      ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
    });
  }

  private async sendVideoPreview(
    token: string,
    chatId: number,
    job: RenderJob
  ): Promise<void> {
    if (!job.output_path) return;
    const fullPath = resolveSafeStoragePath(this.storageDir, job.output_path);
    if (!fullPath || !fs.existsSync(fullPath)) return;

    try {
      const bytes = fs.readFileSync(fullPath);
      const form = new FormData();
      form.append('chat_id', String(chatId));
      form.append('caption', `Prévia pronta: ${job.title}`);
      form.append(
        'reply_markup',
        JSON.stringify({
          inline_keyboard: [
            [
              { text: '✅ Aprovar', callback_data: `job_approve:${job.id}` },
              { text: '✏️ Ajustar', callback_data: `job_revise:${job.id}` },
            ],
          ],
        })
      );
      form.append(
        'video',
        new Blob([bytes], { type: 'video/mp4' }),
        path.basename(fullPath)
      );

      this.pushActivity('out', chatId, `[Vídeo enviado] ${job.title}`);
      await fetch(`${this.apiBaseUrl}/bot${token}/sendVideo`, {
        method: 'POST',
        body: form,
      });
    } catch (err) {
      this.lastError = err instanceof Error ? err.message : 'Erro ao enviar vídeo no Telegram.';
    }
  }

  private getOrCreateConversation(chatId: number, preferredEngine: 'editor' | 'creator'): string {
    const existingId = this.chatConversations.get(chatId);
    if (existingId) {
      const row = this.db
        .prepare(`SELECT id FROM conversations WHERE id = ?`)
        .get(existingId);
      if (row) return existingId;
    }

    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const submode = preferredEngine === 'editor' ? 'shorts' : 'roblox';
    this.db
      .prepare(
        `INSERT INTO conversations (id, engine, title, submode, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(id, preferredEngine, `Telegram #${chatId}`, submode, now, now);
    this.chatConversations.set(chatId, id);
    this.events.emit('conversation:updated', { action: 'created', id });
    return id;
  }

  private async downloadMediaToLibrary(
    token: string,
    fileId: string,
    fileName: string | undefined,
    mimeType: string | undefined
  ): Promise<{ id: string; handle: string }> {
    const infoRes = await fetch(
      `${this.apiBaseUrl}/bot${token}/getFile?file_id=${encodeURIComponent(fileId)}`
    );
    const infoJson = (await infoRes.json()) as {
      ok?: boolean;
      result?: { file_path?: string };
    };
    if (!infoJson.ok || !infoJson.result?.file_path) {
      throw new Error('Telegram não retornou o caminho do arquivo.');
    }

    const dlRes = await fetch(
      `${this.apiBaseUrl}/file/bot${token}/${infoJson.result.file_path}`
    );
    if (!dlRes.ok) {
      throw new Error(`Falha ao baixar mídia do Telegram (HTTP ${dlRes.status}).`);
    }

    const buf = Buffer.from(await dlRes.arrayBuffer());
    const uploadsDir = path.join(this.storageDir, 'uploads');
    fs.mkdirSync(uploadsDir, { recursive: true });
    const ext = path.extname(fileName || infoJson.result.file_path) || '.mp4';
    const baseName = path.basename(fileName || 'telegram_video', ext);
    const storedName = `${Date.now()}-${crypto.randomUUID().slice(0, 8)}-${normalizeHandle(baseName)}${ext}`;
    const fullPath = path.join(uploadsDir, storedName);
    fs.writeFileSync(fullPath, buf);

    const id = crypto.randomUUID();
    const baseHandle = normalizeHandle(baseName);
    let handle = baseHandle;
    let suffix = 2;
    while (
      this.db
        .prepare(`SELECT 1 FROM library_items WHERE engine = 'editor' AND handle = ?`)
        .get(handle)
    ) {
      handle = `${baseHandle}_${suffix}`;
      suffix += 1;
    }

    const relativePath = path.posix.join('uploads', storedName);
    this.db
      .prepare(
        `INSERT INTO library_items (id, engine, category, name, handle, file_path, metadata_json, created_at)
         VALUES (?, 'editor', 'raw_videos', ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        baseName,
        handle,
        relativePath,
        JSON.stringify({
          mimeType: mimeType || 'video/mp4',
          sizeBytes: buf.byteLength,
          source: 'telegram',
        }),
        new Date().toISOString()
      );

    this.events.emit('library:updated', { action: 'uploaded', id });
    return { id, handle };
  }

  private async handleUpdate(token: string, update: TgUpdate): Promise<void> {
    if (update.callback_query) {
      await this.handleCallback(token, update.callback_query);
      return;
    }

    const msg = update.message;
    if (!msg) return;
    const chatId = msg.chat.id;
    const settings = readRawSettings(this.db);

    const media = msg.video || msg.document || msg.audio;
    if (media) {
      try {
        this.pushActivity('in', chatId, `[Mídia recebida] ${msg.caption || media.file_name || ''}`);
        const saved = await this.downloadMediaToLibrary(
          token,
          media.file_id,
          media.file_name,
          media.mime_type
        );
        await this.sendMessage(
          token,
          chatId,
          `Mídia salva na biblioteca do Modo Editor como @${saved.handle}.`
        );
        if (msg.caption?.trim()) {
          const convId = this.getOrCreateConversation(chatId, 'editor');
          const res = await this.orchestrator.runChat({
            conversationId: convId,
            content: `${msg.caption.trim()} @${saved.handle}`,
          });
          await this.sendAgentResult(token, chatId, convId, res.agentMessage);
        }
      } catch (err) {
        await this.sendMessage(
          token,
          chatId,
          `Erro ao importar mídia: ${err instanceof Error ? err.message : 'erro desconhecido'}`
        );
      }
      return;
    }

    const text = (msg.text || '').trim();
    if (!text) return;
    this.pushActivity('in', chatId, text);

    if (text === '/start' || text === '/ajuda') {
      await this.sendMessage(
        token,
        chatId,
        [
          'RIG Controle Remoto pronto.',
          'Comandos disponíveis:',
          '/status — fila e hardware local',
          '/fluxos — lista fluxos salvos',
          '/ajuda — esta mensagem',
          'Envie um vídeo ou descreva o corte para iniciar.',
        ].join('\n')
      );
      return;
    }

    if (text === '/status') {
      const counts = this.db
        .prepare(
          `SELECT status, COUNT(*) AS n FROM render_queue GROUP BY status`
        )
        .all() as Array<{ status: string; n: number }>;
      const map = Object.fromEntries(counts.map((c) => [c.status, c.n]));
      const hasFfmpeg = await isFfmpegAvailable();
      await this.sendMessage(
        token,
        chatId,
        [
          `RIG Status • Motor ativo: ${settings.active_engine}`,
          `FFmpeg: ${hasFfmpeg ? 'OK' : 'ausente'}`,
          `Fila: ${map.queued ?? 0} na fila | ${map.processing ?? 0} processando | ${map.completed ?? 0} concluídos`,
        ].join('\n')
      );
      return;
    }

    if (text === '/fluxos') {
      const wfs = this.db
        .prepare(`SELECT slash_command, name, engine FROM workflows ORDER BY slash_command ASC`)
        .all() as Array<{ slash_command: string; name: string; engine: string }>;
      const lines =
        wfs.length > 0
          ? wfs.map((w) => `${w.slash_command} — ${w.name} (${w.engine})`)
          : ['Nenhum fluxo cadastrado.'];
      await this.sendMessage(token, chatId, lines.join('\n'));
      return;
    }

    if (text.startsWith('/') && !settings.telegram.allowSlashWorkflows) {
      await this.sendMessage(
        token,
        chatId,
        'O disparo de /fluxos pelo celular está desativado em Automações.'
      );
      return;
    }

    try {
      const convId = this.getOrCreateConversation(chatId, settings.active_engine);
      const res = await this.orchestrator.runChat({
        conversationId: convId,
        content: text,
      });
      await this.sendAgentResult(token, chatId, convId, res.agentMessage);
    } catch (err) {
      await this.sendMessage(
        token,
        chatId,
        `Erro ao processar comando: ${err instanceof Error ? err.message : 'erro interno'}`
      );
    }
  }

  private async sendAgentResult(
    token: string,
    chatId: number,
    conversationId: string,
    agentMessage: { id: string; content: string; plan: unknown | null }
  ): Promise<void> {
    if (agentMessage.plan) {
      await this.sendMessage(token, chatId, agentMessage.content, {
        inline_keyboard: [
          [
            {
              text: '✅ Aprovar e Renderizar',
              callback_data: `approve:${conversationId}:${agentMessage.id}`,
            },
            {
              text: '✏️ Ajustar',
              callback_data: `revise:${conversationId}:${agentMessage.id}`,
            },
          ],
        ],
      });
    } else {
      await this.sendMessage(token, chatId, agentMessage.content);
    }
  }

  private async handleCallback(
    token: string,
    cb: NonNullable<TgUpdate['callback_query']>
  ): Promise<void> {
    const data = cb.data || '';
    const chatId = cb.message?.chat.id;

    if (data.startsWith('approve:')) {
      const [, convId, msgId] = data.split(':');
      try {
        const result = this.orchestrator.approvePlan({
          conversationId: convId,
          messageId: msgId,
        });
        if (chatId) {
          for (const job of result.jobs) {
            this.jobToChat.set(job.id, chatId);
          }
        }
        await this.tgCall(token, 'answerCallbackQuery', {
          callback_query_id: cb.id,
          text: `${result.jobs.length} item(s) enviados para a fila!`,
        });
        if (chatId) {
          await this.sendMessage(
            token,
            chatId,
            `Plano aprovado! ${result.jobs.length} job(s) na fila do FFmpeg.`
          );
        }
      } catch (err) {
        await this.tgCall(token, 'answerCallbackQuery', {
          callback_query_id: cb.id,
          text: err instanceof Error ? err.message : 'Erro ao aprovar',
        });
      }
      return;
    }

    if (data.startsWith('revise:')) {
      const [, , msgId] = data.split(':');
      this.db
        .prepare(`UPDATE messages SET plan_status = 'revised' WHERE id = ?`)
        .run(msgId);
      this.events.emit('conversation:updated', { action: 'message_updated', messageId: msgId });
      await this.tgCall(token, 'answerCallbackQuery', {
        callback_query_id: cb.id,
        text: 'Marcado para ajuste.',
      });
      if (chatId) {
        await this.sendMessage(token, chatId, 'Envie os ajustes desejados para o plano.');
      }
      return;
    }

    if (data.startsWith('job_approve:') || data.startsWith('job_revise:')) {
      const isApprove = data.startsWith('job_approve:');
      const jobId = data.split(':')[1];
      const nextReview = isApprove ? 'approved' : 'needs_revision';
      this.db
        .prepare(`UPDATE render_queue SET review_status = ?, updated_at = ? WHERE id = ?`)
        .run(nextReview, new Date().toISOString(), jobId);
      this.events.emit('queue:updated', { action: 'updated', id: jobId });
      await this.tgCall(token, 'answerCallbackQuery', {
        callback_query_id: cb.id,
        text: isApprove ? 'Clipe aprovado!' : 'Clipe marcado para revisão.',
      });
    }
  }

  private async handleQueueUpdated(payload: unknown): Promise<void> {
    if (!payload || typeof payload !== 'object') return;
    const job = (payload as { job?: RenderJob }).job;
    if (!job || (job.status !== 'completed' && job.status !== 'failed')) return;

    const dedupeKey = `${job.id}:${job.status}`;
    if (this.dispatchedJobEvents.has(dedupeKey)) return;
    this.dispatchedJobEvents.add(dedupeKey);

    const settings = readRawSettings(this.db);

    // 1. Send Telegram video preview if job originated from Telegram
    const chatId = this.jobToChat.get(job.id);
    if (
      chatId &&
      this.active &&
      this.currentToken &&
      settings.telegram.autoSendPreview &&
      job.status === 'completed'
    ) {
      await this.sendVideoPreview(this.currentToken, chatId, job);
    }

    // 2. Dispatch non-blocking JSON webhook if configured
    const webhookUrl = settings.connectors.webhookUrl?.trim();
    if (webhookUrl) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      timer.unref?.();
      try {
        await fetch(webhookUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            event: `render.${job.status}`,
            timestamp: new Date().toISOString(),
            job: {
              id: job.id,
              title: job.title,
              engine: job.engine,
              status: job.status,
              output_url: job.output_url,
              error_message: job.error_message,
            },
          }),
          signal: controller.signal,
        });
      } catch {
        // Never break render loop on webhook failure
      } finally {
        clearTimeout(timer);
      }
    }
  }
}
