import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { HookEventPayload } from '@shared/types';

const MAX_BODY_BYTES = 1024 * 1024;

export interface EventServerOptions {
  host?: string;
  port: number;
  onEvent: (payload: HookEventPayload) => void;
  getStateSnapshot?: () => unknown;
}

function sendJson(res: http.ServerResponse, statusCode: number, body: unknown): void {
  const text = JSON.stringify(body);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(text)
  });
  res.end(text);
}

function readBody(req: http.IncomingMessage, maxBytes: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let settled = false;

    req.on('data', (chunk: Buffer) => {
      if (settled) return;
      total += chunk.length;
      if (total > maxBytes) {
        settled = true;
        reject(Object.assign(new Error('Payload too large'), { code: 'PAYLOAD_TOO_LARGE' }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks).toString('utf8'));
    });

    req.on('error', (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    });
  });
}

export class EventServer {
  private readonly host: string;
  private requestedPort: number;
  private readonly onEvent: (payload: HookEventPayload) => void;
  private readonly getStateSnapshot?: () => unknown;
  private server: http.Server | null = null;
  private startedAt = 0;
  private eventCount = 0;
  private listening = false;
  private lastError: string | null = null;

  constructor(options: EventServerOptions) {
    this.host = options.host ?? '127.0.0.1';
    this.requestedPort = options.port;
    this.onEvent = options.onEvent;
    this.getStateSnapshot = options.getStateSnapshot;
  }

  getAddress(): { host: string; port: number } | null {
    if (!this.server) return null;
    const addr = this.server.address() as AddressInfo | null;
    if (!addr) return null;
    return { host: addr.address, port: addr.port };
  }

  getStatus(): { listening: boolean; port: number; error: string | null; eventCount: number } {
    const addr = this.getAddress();
    return {
      listening: this.listening,
      port: addr?.port ?? this.requestedPort,
      error: this.lastError,
      eventCount: this.eventCount
    };
  }

  start(): Promise<{ host: string; port: number }> {
    if (this.server) {
      const addr = this.getAddress();
      if (addr) return Promise.resolve(addr);
    }

    this.startedAt = Date.now();
    this.lastError = null;

    return new Promise((resolve, reject) => {
      const srv = http.createServer(async (req, res) => {
        const reqUrl = new URL(req.url || '/', `http://${this.host}:${this.requestedPort || 80}`);

        if (req.method === 'GET' && reqUrl.pathname === '/health') {
          const addr = this.getAddress();
          sendJson(res, 200, {
            ok: true,
            port: addr?.port ?? this.requestedPort,
            eventCount: this.eventCount,
            uptimeMs: Date.now() - this.startedAt
          });
          return;
        }

        if (req.method === 'GET' && reqUrl.pathname === '/state') {
          sendJson(res, 200, this.getStateSnapshot ? this.getStateSnapshot() : { ok: true });
          return;
        }

        if (req.method === 'POST' && reqUrl.pathname === '/events') {
          let body = '';
          try {
            body = await readBody(req, MAX_BODY_BYTES);
          } catch (err) {
            const code = (err as { code?: string }).code;
            sendJson(res, code === 'PAYLOAD_TOO_LARGE' ? 413 : 400, { ok: false, error: 'read_failed' });
            return;
          }

          let payload: HookEventPayload;
          try {
            const parsed = JSON.parse(body);
            if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || !parsed.hookEventName) {
              sendJson(res, 400, { ok: false, error: 'invalid_payload' });
              return;
            }
            payload = parsed as HookEventPayload;
          } catch {
            sendJson(res, 400, { ok: false, error: 'invalid_json' });
            return;
          }

          this.eventCount += 1;
          try {
            this.onEvent(payload);
          } catch (err) {
            console.error('[EventServer] onEvent error:', err);
          }
          sendJson(res, 200, { ok: true });
          return;
        }

        sendJson(res, 404, { ok: false, error: 'not_found' });
      });

      srv.once('error', (err: Error) => {
        this.listening = false;
        this.lastError = err.message;
        reject(err);
      });
      srv.listen(this.requestedPort, this.host, () => {
        this.server = srv;
        this.listening = true;
        this.lastError = null;
        const addr = srv.address() as AddressInfo;
        this.requestedPort = addr.port;
        resolve({ host: addr.address, port: addr.port });
      });
    });
  }

  stop(): Promise<void> {
    const srv = this.server;
    this.server = null;
    this.listening = false;
    if (!srv) return Promise.resolve();
    return new Promise((resolve) => {
      srv.close(() => resolve());
    });
  }
}
