import type { Socket } from "bun";

export type ImapClientOptions = {
  host: string;
  port: number;
  user: string;
  pass: string;
  secure?: boolean;
  rejectUnauthorized?: boolean;
  timeoutMs?: number;
  onError?: (error: Error) => void;
  onClose?: () => void;
};

type LineWaiter = {
  match: (line: string) => boolean;
  resolve: (line: string) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
};

const DEFAULT_TIMEOUT_MS = 30_000;
const MAX_QUEUED_LINES = 64;

export function encodeImapUtf7(value: string): string {
  let out = "";
  const nonAsciiBytes: number[] = [];

  const flush = () => {
    if (nonAsciiBytes.length === 0) return;
    const base64 = Buffer.from(nonAsciiBytes).toString("base64").replaceAll("/", ",").replace(/=+$/, "");
    out += `&${base64}-`;
    nonAsciiBytes.length = 0;
  };

  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code >= 0x20 && code <= 0x7e) {
      flush();
      out += code === 0x26 ? "&-" : value[i];
    } else {
      nonAsciiBytes.push((code >> 8) & 0xff, code & 0xff);
    }
  }
  flush();
  return out;
}

function quoteImap(value: string): string {
  return `"${value.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;
}

export class ImapClient {
  usable = false;

  private socket?: Socket<undefined>;
  private buffer = "";
  private tagSeq = 0;
  private waiter?: LineWaiter;
  private readonly lineQueue: string[] = [];
  private readonly pendingWrites: Buffer[] = [];
  private queue: Promise<void> = Promise.resolve();
  private closed = false;

  constructor(private readonly options: ImapClientOptions) {}

  async connect(): Promise<void> {
    this.closed = false;
    this.buffer = "";
    this.lineQueue.length = 0;
    this.pendingWrites.length = 0;

    const greetingPromise = this.waitLine((line) => /^\* (OK|PREAUTH|BYE)\b/i.test(line));
    greetingPromise.catch(() => {});

    try {
      const secure = this.options.secure ?? true;
      this.socket = await Bun.connect({
        hostname: this.options.host,
        port: this.options.port,
        tls: secure ? { rejectUnauthorized: this.options.rejectUnauthorized ?? false } : undefined,
        socket: {
          data: (_socket, chunk) => this.handleData(chunk),
          drain: (socket) => this.flushWrites(socket),
          close: () => this.handleDisconnect(),
          end: () => this.handleDisconnect(),
          error: (_socket, error) => this.handleError(error),
          connectError: (_socket, error) => this.handleError(error),
        },
      });

      const greeting = await greetingPromise;
      if (/^\* BYE\b/i.test(greeting)) {
        throw new Error(`IMAP server rejected connection: ${greeting}`);
      }
      if (!/^\* PREAUTH\b/i.test(greeting)) {
        const tag = this.nextTag();
        const replyPromise = this.waitTagged(tag);
        this.write(`${tag} LOGIN ${quoteImap(this.options.user)} ${quoteImap(this.options.pass)}\r\n`);
        const reply = await replyPromise;
        if (!reply.startsWith(`${tag} OK`)) {
          throw new Error(`IMAP LOGIN failed: ${reply}`);
        }
      }
      this.usable = true;
    } catch (error) {
      this.close();
      throw error;
    }
  }

  append(mailbox: string, message: Buffer | string, flags: string[] = []): Promise<void> {
    return this.enqueue(async () => {
      if (!this.usable || !this.socket) {
        throw new Error("IMAP connection is not available");
      }
      const raw = Buffer.isBuffer(message) ? message : Buffer.from(message, "utf8");
      const tag = this.nextTag();
      const encodedMailbox = quoteImap(encodeImapUtf7(mailbox));
      const flagPart = flags.length > 0 ? ` (${flags.join(" ")})` : "";

      const continuationPromise = this.waitLine((line) => line.startsWith("+") || line.startsWith(`${tag} `));
      this.write(`${tag} APPEND ${encodedMailbox}${flagPart} {${raw.byteLength}}\r\n`);

      const continuation = await continuationPromise;
      if (!continuation.startsWith("+")) {
        throw new Error(`IMAP APPEND failed: ${continuation}`);
      }

      const replyPromise = this.waitTagged(tag);
      this.write(Buffer.concat([raw, Buffer.from("\r\n")]));

      const reply = await replyPromise;
      if (!reply.startsWith(`${tag} OK`)) {
        throw new Error(`IMAP APPEND failed: ${reply}`);
      }
    });
  }

  async logout(): Promise<void> {
    if (!this.socket) {
      this.usable = false;
      return;
    }
    this.usable = false;
    try {
      await this.enqueue(async () => {
        if (!this.socket) return;
        const tag = this.nextTag();
        const replyPromise = this.waitTagged(tag);
        this.write(`${tag} LOGOUT\r\n`);
        await replyPromise.catch(() => undefined);
      });
    } finally {
      this.close();
    }
  }

  close(): void {
    this.usable = false;
    this.closed = true;
    this.pendingWrites.length = 0;
    this.rejectWaiter(new Error("IMAP connection closed"));
    const socket = this.socket;
    this.socket = undefined;
    socket?.end();
  }

  private nextTag(): string {
    return `A${++this.tagSeq}`;
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queue.then(task, task);
    this.queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private write(data: string | Buffer): void {
    if (!this.socket) {
      throw new Error("IMAP socket is not connected");
    }
    const chunk = Buffer.isBuffer(data) ? data : Buffer.from(data, "utf8");
    if (this.pendingWrites.length > 0) {
      this.pendingWrites.push(chunk);
      return;
    }
    const written = this.socket.write(chunk);
    if (written < chunk.byteLength) {
      this.pendingWrites.push(chunk.subarray(written));
    }
  }

  private flushWrites(socket: Socket<undefined>): void {
    while (this.pendingWrites.length > 0) {
      const head = this.pendingWrites[0];
      const written = socket.write(head);
      if (written < head.byteLength) {
        this.pendingWrites[0] = head.subarray(written);
        return;
      }
      this.pendingWrites.shift();
    }
  }

  private handleData(chunk: Buffer | Uint8Array): void {
    this.buffer += Buffer.from(chunk).toString("utf8");
    while (true) {
      const idx = this.buffer.indexOf("\n");
      if (idx === -1) break;
      const line = this.buffer.slice(0, idx).replace(/\r$/, "");
      this.buffer = this.buffer.slice(idx + 1);
      this.dispatchLine(line);
    }
  }

  private dispatchLine(line: string): void {
    if (this.waiter && this.waiter.match(line)) {
      const current = this.waiter;
      this.waiter = undefined;
      clearTimeout(current.timer);
      current.resolve(line);
      return;
    }
    if (this.lineQueue.length >= MAX_QUEUED_LINES) {
      this.lineQueue.shift();
    }
    this.lineQueue.push(line);
  }

  private waitTagged(tag: string): Promise<string> {
    const prefix = `${tag} `;
    return this.waitLine((line) => line.startsWith(prefix));
  }

  private waitLine(match: (line: string) => boolean): Promise<string> {
    const queuedIndex = this.lineQueue.findIndex(match);
    if (queuedIndex !== -1) {
      const [line] = this.lineQueue.splice(queuedIndex, 1);
      return Promise.resolve(line);
    }

    return new Promise<string>((resolve, reject) => {
      const timeoutMs = this.options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
      const timer = setTimeout(() => {
        if (this.waiter?.reject === reject) {
          this.waiter = undefined;
        }
        this.close();
        reject(new Error(`IMAP command timed out after ${timeoutMs}ms`));
      }, timeoutMs);
      this.waiter = { match, resolve, reject, timer };
    });
  }

  private rejectWaiter(error: Error): void {
    if (!this.waiter) return;
    const current = this.waiter;
    this.waiter = undefined;
    clearTimeout(current.timer);
    current.reject(error);
  }

  private handleError(error: Error): void {
    this.usable = false;
    this.socket = undefined;
    this.pendingWrites.length = 0;
    this.rejectWaiter(error);
    if (!this.closed) {
      this.options.onError?.(error);
    }
  }

  private handleDisconnect(): void {
    this.usable = false;
    this.socket = undefined;
    this.pendingWrites.length = 0;
    this.rejectWaiter(new Error("IMAP connection closed"));
    if (!this.closed) {
      this.options.onClose?.();
    }
  }
}
