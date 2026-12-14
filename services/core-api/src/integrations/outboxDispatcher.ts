import type { Response } from 'express';
import { signWebhookPayload } from './hmac.js';

export interface OutboxMessage {
  id: number;
  topic: string;
  payload: unknown;
  createdAt: string;
  attempts: number;
  delivered: boolean;
}

export interface WebhookSubscription {
  id: string;
  source: string;
  targetUrl: string;
}

export type WebhookPoster = (
  url: string,
  body: string,
  headers: Record<string, string>
) => Promise<boolean>;

const defaultPoster: WebhookPoster = async (url, body, headers) => {
  try {
    const res = await fetch(url, { method: 'POST', headers, body });
    return res.ok;
  } catch {
    return false;
  }
};

export class OutboxDispatcher {
  private seq = 0;
  readonly queue: OutboxMessage[] = [];
  readonly subscriptions: WebhookSubscription[] = [];
  private readonly sseClients = new Set<Response>();

  constructor(
    private readonly hmacSecret: string,
    private readonly poster: WebhookPoster = defaultPoster
  ) {}

  addSubscription(sub: WebhookSubscription) {
    this.subscriptions.push(sub);
  }

  addSseClient(res: Response) {
    this.sseClients.add(res);
    res.on('close', () => {
      this.sseClients.delete(res);
    });
  }

  enqueue(topic: string, payload: unknown): OutboxMessage {
    this.seq += 1;
    const msg: OutboxMessage = {
      id: this.seq,
      topic,
      payload,
      createdAt: new Date().toISOString(),
      attempts: 0,
      delivered: false
    };
    this.queue.push(msg);

    const sseLine = `id: ${msg.id}\nevent: ${topic}\ndata: ${JSON.stringify(payload)}\n\n`;
    for (const client of this.sseClients) {
      client.write(sseLine);
    }
    return msg;
  }

  async flushPending(maxAttempts = 3): Promise<{ delivered: number; failed: number }> {
    let delivered = 0;
    let failed = 0;

    for (const msg of this.queue) {
      if (msg.delivered || msg.attempts >= maxAttempts) continue;
      if (this.subscriptions.length === 0) {
        msg.delivered = true;
        delivered += 1;
        continue;
      }

      const body = JSON.stringify({
        eventId: msg.id,
        topic: msg.topic,
        createdAt: msg.createdAt,
        payload: msg.payload
      });
      const ts = Math.floor(Date.now() / 1000).toString();
      const sig = signWebhookPayload(this.hmacSecret, ts, body);
      const headers = {
        'Content-Type': 'application/json',
        'X-Nirai-Timestamp': ts,
        'X-Nirai-Signature': sig
      };

      let allOk = true;
      for (const sub of this.subscriptions) {
        const ok = await this.poster(sub.targetUrl, body, headers);
        if (!ok) allOk = false;
      }

      msg.attempts += 1;
      if (allOk) {
        msg.delivered = true;
        delivered += 1;
      } else {
        failed += 1;
      }
    }

    return { delivered, failed };
  }
}
