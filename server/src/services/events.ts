import type { Request, Response } from 'express';

interface SseClient {
  id: number;
  res: Response;
  heartbeat: NodeJS.Timeout;
}

export type EventListener = (payload: unknown) => void;

export class EventBus {
  private clients = new Map<number, SseClient>();
  private listeners = new Map<string, Set<EventListener>>();
  private nextId = 1;

  on(event: string, listener: EventListener): () => void {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    set.add(listener);
    return () => {
      set?.delete(listener);
      if (set && set.size === 0) {
        this.listeners.delete(event);
      }
    };
  }

  subscribe(req: Request, res: Response): void {
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const id = this.nextId++;
    const heartbeat = setInterval(() => {
      if (!res.writableEnded) {
        res.write(': keepalive\n\n');
      }
    }, 25_000);
    heartbeat.unref?.();

    const client: SseClient = { id, res, heartbeat };
    this.clients.set(id, client);

    this.writeEvent(res, 'connected', {
      clientId: id,
      timestamp: new Date().toISOString(),
    });

    req.on('close', () => {
      this.removeClient(id);
    });
  }

  emit(event: string, payload: unknown): void {
    for (const [id, client] of this.clients.entries()) {
      if (client.res.writableEnded) {
        this.removeClient(id);
        continue;
      }
      this.writeEvent(client.res, event, payload);
    }

    const set = this.listeners.get(event);
    if (set) {
      for (const listener of set) {
        try {
          listener(payload);
        } catch (err) {
          console.error(`[RIG EventBus listener error on "${event}"]`, err);
        }
      }
    }
  }

  getClientCount(): number {
    return this.clients.size;
  }

  closeAll(): void {
    for (const client of this.clients.values()) {
      clearInterval(client.heartbeat);
      if (!client.res.writableEnded) {
        client.res.end();
      }
    }
    this.clients.clear();
  }

  private writeEvent(res: Response, event: string, payload: unknown): void {
    res.write(`event: ${event}\n`);
    res.write(`data: ${JSON.stringify(payload)}\n\n`);
  }

  private removeClient(id: number): void {
    const client = this.clients.get(id);
    if (!client) return;
    clearInterval(client.heartbeat);
    this.clients.delete(id);
  }
}
