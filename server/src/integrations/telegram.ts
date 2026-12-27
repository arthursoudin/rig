export interface TelegramBotConfig {
  botToken: string;
  autoSendPreview: boolean;
  allowSlashWorkflows: boolean;
}

// TODO(Fase 4): Implementar integração real com Bot do Telegram conectado ao motor local.
export class TelegramIntegration {
  private active = false;

  isActive(): boolean {
    return this.active;
  }

  async start(_config: TelegramBotConfig): Promise<void> {
    throw new Error('Integração com Bot do Telegram será implementada na Fase 4.');
  }

  async stop(): Promise<void> {
    this.active = false;
  }
}
