export type RealtimeStatus = "idle" | "connecting" | "authenticating" | "ready" | "reconnecting";

type RealtimeClientOptions = {
  path?: string;
  onAuthError?: (message: string) => void;
};

type PendingRequest = {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: number;
};

type EventHandler = (data: unknown) => void;
type ReadyHandler = (reconnected: boolean) => void;
type StatusHandler = (status: RealtimeStatus) => void;

export class RealtimeClient {
  private statusValue: RealtimeStatus = "idle";
  private token = "";
  private socket: WebSocket | null = null;
  private authId: string | null = null;
  private nextId = 1;
  private readonly pending = new Map<string, PendingRequest>();
  private readonly subscriptions = new Map<string, Set<EventHandler>>();
  private readonly readyHandlers = new Set<ReadyHandler>();
  private readonly statusHandlers = new Set<StatusHandler>();
  private reconnectTimer: number | null = null;
  private reconnectAttempt = 0;
  private intentional = false;
  private connectedBefore = false;
  private disconnectReason = "";
  private readonly wsPath: string;
  private readonly onOnline: () => void;

  constructor(private readonly options: RealtimeClientOptions = {}) {
    this.wsPath = options.path ?? "/web/db_ui/ws";
    this.onOnline = () => {
      if (!this.token || this.intentional) return;
      if (this.statusValue === "ready" || this.statusValue === "connecting" || this.statusValue === "authenticating") {
        return;
      }
      this.reconnectNow();
    };
    window.addEventListener("online", this.onOnline);
  }

  get status(): RealtimeStatus {
    return this.statusValue;
  }

  get lastError(): string {
    return this.disconnectReason;
  }

  destroy(): void {
    this.disconnect();
    window.removeEventListener("online", this.onOnline);
  }

  reconnect(): void {
    if (!this.token) return;
    this.intentional = false;
    this.disconnectReason = "";
    this.reconnectAttempt = 0;
    this.closeSocket();
    this.reconnectNow();
  }

  connect(token: string): void {
    if (!token) return;
    this.rejectPending(new Error("Соединение перезапущено"));
    this.closeSocket();
    this.clearReconnect();
    this.token = token;
    this.intentional = false;
    this.disconnectReason = "";
    this.reconnectAttempt = 0;
    this.connectedBefore = false;
    this.setStatus("connecting");
    this.open();
  }

  disconnect(): void {
    this.intentional = true;
    this.token = "";
    this.clearReconnect();
    this.rejectPending(new Error("Соединение закрыто"));
    this.closeSocket();
    this.setStatus("idle");
  }

  request<T = unknown>(method: string, payload?: unknown, timeoutMs = 15000): Promise<T> {
    if (this.statusValue !== "ready" || !this.socket || this.socket.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error("WebSocket не подключён"));
    }
    const id = String(this.nextId++);
    return new Promise<T>((resolve, reject) => {
      const timer = window.setTimeout(() => {
        this.pending.delete(id);
        reject(new Error("Таймаут запроса"));
      }, timeoutMs);
      this.pending.set(id, { resolve: resolve as (value: unknown) => void, reject, timer });
      this.send({ v: 1, id, type: "request", method, payload });
    });
  }

  subscribe(topic: string, handler: EventHandler): () => void {
    let handlers = this.subscriptions.get(topic);
    const isNew = !handlers;
    if (!handlers) {
      handlers = new Set();
      this.subscriptions.set(topic, handlers);
    }
    handlers.add(handler);
    if (isNew && this.statusValue === "ready") this.sendSubscribe(topic);
    return () => {
      const current = this.subscriptions.get(topic);
      if (!current) return;
      current.delete(handler);
      if (current.size === 0) {
        this.subscriptions.delete(topic);
        if (this.statusValue === "ready") {
          this.send({ v: 1, id: String(this.nextId++), type: "unsubscribe", topic });
        }
      }
    };
  }

  onReady(handler: ReadyHandler): () => void {
    this.readyHandlers.add(handler);
    return () => this.readyHandlers.delete(handler);
  }

  onStatus(handler: StatusHandler): () => void {
    this.statusHandlers.add(handler);
    handler(this.statusValue);
    return () => this.statusHandlers.delete(handler);
  }

  private open(): void {
    if (!this.token) return;
    this.clearReconnect();
    if (this.statusValue !== "reconnecting") this.setStatus("connecting");
    const url = `${location.protocol === "https:" ? "wss:" : "ws:"}//${location.host}${this.wsPath}`;
    const socket = new WebSocket(url);
    this.socket = socket;
    socket.onopen = () => {
      if (this.socket !== socket) return;
      this.setStatus("authenticating");
      const id = String(this.nextId++);
      this.authId = id;
      this.send({ v: 1, id, type: "auth", token: this.token });
    };
    socket.onmessage = (event) => {
      if (this.socket !== socket) return;
      this.handleMessage(typeof event.data === "string" ? event.data : "");
    };
    socket.onclose = (event) => {
      if (this.socket !== socket) return;
      this.socket = null;
      this.authId = null;
      this.rejectPending(new Error("Соединение потеряно"));
      if (this.intentional || !this.token) {
        this.setStatus("idle");
        return;
      }
      if (event.code === 4401) {
        this.token = "";
        this.disconnectReason = "Сессия WebSocket недействительна.";
        this.setStatus("idle");
        this.options.onAuthError?.("Сессия WebSocket недействительна.");
        return;
      }
      this.disconnectReason = event.reason
        ? `Разрыв (${event.code}): ${event.reason}`
        : event.code === 1006
          ? "Сервер WebSocket недоступен (код 1006)."
          : `Соединение закрыто (код ${event.code}).`;
      this.scheduleReconnect();
    };
  }

  private handleMessage(raw: string): void {
    let message: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return;
      message = parsed as Record<string, unknown>;
    } catch {
      return;
    }
    if (message["type"] === "response") {
      const id = typeof message["id"] === "string" ? message["id"] : null;
      if (id !== null && id === this.authId) {
        this.authId = null;
        if (message["ok"] === true) this.onAuthenticated();
        else {
          this.token = "";
          this.closeSocket();
          this.setStatus("idle");
          this.options.onAuthError?.("Не удалось авторизовать WebSocket.");
        }
        return;
      }
      if (id === null) return;
      const pending = this.pending.get(id);
      if (!pending) return;
      window.clearTimeout(pending.timer);
      this.pending.delete(id);
      if (message["ok"] === true) {
        pending.resolve(message["data"]);
      } else {
        const error = message["error"];
        const text =
          error && typeof error === "object" && typeof (error as Record<string, unknown>)["message"] === "string"
            ? ((error as Record<string, unknown>)["message"] as string)
            : "Ошибка запроса";
        pending.reject(new Error(text));
      }
      return;
    }
    if (message["type"] === "event") {
      const topic = typeof message["topic"] === "string" ? message["topic"] : "";
      const handlers = this.subscriptions.get(topic);
      if (!handlers) return;
      for (const handler of handlers) {
        try {
          handler(message["data"]);
        } catch {}
      }
    }
  }

  private onAuthenticated(): void {
    const reconnected = this.connectedBefore;
    this.connectedBefore = true;
    this.reconnectAttempt = 0;
    this.disconnectReason = "";
    this.setStatus("ready");
    for (const topic of this.subscriptions.keys()) this.sendSubscribe(topic);
    for (const handler of this.readyHandlers) {
      try {
        handler(reconnected);
      } catch {}
    }
  }

  private sendSubscribe(topic: string): void {
    this.send({ v: 1, id: String(this.nextId++), type: "subscribe", topic });
  }

  private send(message: unknown): void {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) return;
    try {
      this.socket.send(JSON.stringify(message));
    } catch {}
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer !== null) return;
    this.setStatus("reconnecting");
    const delay = Math.min(30000, 1000 * 2 ** this.reconnectAttempt) + Math.floor(Math.random() * 300);
    this.reconnectAttempt++;
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      this.open();
    }, delay);
  }

  private reconnectNow(): void {
    this.clearReconnect();
    this.open();
  }

  private clearReconnect(): void {
    if (this.reconnectTimer === null) return;
    window.clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
  }

  private rejectPending(error: Error): void {
    for (const pending of this.pending.values()) {
      window.clearTimeout(pending.timer);
      pending.reject(error);
    }
    this.pending.clear();
  }

  private closeSocket(): void {
    this.authId = null;
    const socket = this.socket;
    this.socket = null;
    if (!socket) return;
    socket.onopen = null;
    socket.onmessage = null;
    socket.onclose = null;
    socket.onerror = null;
    if (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING) {
      socket.close();
    }
  }

  private setStatus(status: RealtimeStatus): void {
    if (this.statusValue === status) return;
    this.statusValue = status;
    for (const handler of this.statusHandlers) {
      try {
        handler(status);
      } catch {}
    }
  }
}
