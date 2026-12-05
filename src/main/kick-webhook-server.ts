// The local end of the user's tunnel for Kick webhooks (power-user chats).
// Listens on 127.0.0.1 only; the user's tunnel (Cloudflare Tunnel, ngrok)
// forwards Kick's deliveries here. Every delivery is checked by
// KickChatReader.handleWebhook (Kick's signature), so anything else that
// reaches the port is refused.

import http from 'node:http';

/** Kick's chat events are small; anything bigger isn't a delivery. */
const MAX_BODY_BYTES = 256 * 1024;

export type WebhookHandler = (headers: http.IncomingHttpHeaders, body: string) => number;

export class KickWebhookServer {
  private server: http.Server | null = null;

  constructor(
    readonly host: string,
    readonly port: number,
  ) {}

  get listening(): boolean {
    return this.server?.listening === true;
  }

  get boundPort(): number | null {
    const address = this.server?.address();
    return address && typeof address !== 'string' ? address.port : null;
  }

  /** Starts listening. Resolves to an error message when the port can't be used. */
  start(handler: WebhookHandler): Promise<string | null> {
    if (this.server) return Promise.resolve(null);
    const server = http.createServer((req, res) => {
      if (req.method !== 'POST') {
        res.writeHead(405, { Allow: 'POST' }).end();
        return;
      }
      const chunks: Buffer[] = [];
      let size = 0;
      req.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size > MAX_BODY_BYTES) {
          res.writeHead(413).end();
          req.destroy();
          return;
        }
        chunks.push(chunk);
      });
      req.on('end', () => {
        if (res.writableEnded) return;
        let status = 500;
        try {
          status = handler(req.headers, Buffer.concat(chunks).toString('utf8'));
        } catch {
          status = 500;
        }
        res.writeHead(status).end();
      });
    });
    server.requestTimeout = 15_000;
    this.server = server;
    return new Promise((resolve) => {
      server.once('error', (err: NodeJS.ErrnoException) => {
        this.server = null;
        resolve(
          err.code === 'EADDRINUSE'
            ? `Port ${this.port} is already in use, so DGGr can’t receive Kick chat. Close the program using it and turn Kick chat off and on again.`
            : `DGGr couldn’t open port ${this.port} for Kick chat (${err.code ?? err.message}).`,
        );
      });
      server.listen(this.port, this.host, () => resolve(null));
    });
  }

  stop(): void {
    this.server?.close();
    this.server = null;
  }
}
