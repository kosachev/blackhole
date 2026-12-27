import { randomUUID } from "node:crypto";

import type { Server, ServerWebSocket, WebSocketHandler } from "bun";
import { HTTPException } from "hono/http-exception";

import { Logger } from "../../core/logger";
import type {
  RealtimeAuthenticator,
  RealtimeEndpointHandle,
  RealtimeRequestHandler,
  RealtimeRequestHandlerOptions,
  RealtimeTopicOptions,
} from "./realtime.types";

const PROTOCOL_VERSION = 1;
const MAX_PAYLOAD = 256 * 1024;
const AUTH_TIMEOUT_MS = 5000;
const HEARTBEAT_INTERVAL_MS = 30000;
const MAX_SUBSCRIPTIONS = 100;
const RATE_WINDOW_MS = 1000;
const RATE_LIMIT = 100;
const WS_OPEN = 1;

type HandlerEntry = {
  handler: RealtimeRequestHandler;
  options?: RealtimeRequestHandlerOptions;
};

type EndpointState = {
  path: string;
  authenticate: RealtimeAuthenticator;
  handlers: Map<string, HandlerEntry>;
  topics: Map<string, RealtimeTopicOptions>;
};

export type RealtimeSocketData = {
  endpoint: EndpointState;
  client?: ClientState;
};

type ClientState = {
  id: string;
  socket: ServerWebSocket<RealtimeSocketData>;
  endpoint: EndpointState;
  scope: unknown;
  authenticated: boolean;
  alive: boolean;
  subscriptions: Set<string>;
  authTimer?: ReturnType<typeof setTimeout>;
  rateWindowStart: number;
  rateCount: number;
};

export class RealtimeService {
  private readonly logger = new Logger(RealtimeService.name);
  private readonly endpoints = new Map<string, EndpointState>();
  private readonly clients = new Set<ClientState>();
  private heartbeat?: ReturnType<typeof setInterval>;

  readonly websocket: WebSocketHandler<RealtimeSocketData> = {
    maxPayloadLength: MAX_PAYLOAD,
    idleTimeout: 0,
    sendPings: false,
    open: (ws) => this.accept(ws),
    message: (ws, raw) => {
      if (typeof raw !== "string") {
        ws.close(1003, "Binary messages are not supported");
        return;
      }
      const client = ws.data.client;
      if (client) this.handleMessage(client, raw);
    },
    pong: (ws) => {
      if (ws.data.client) ws.data.client.alive = true;
    },
    close: (ws) => {
      const client = ws.data.client;
      if (client) this.removeClient(client);
    },
  };

  registerEndpoint(path: string, authenticate: RealtimeAuthenticator): RealtimeEndpointHandle {
    if (!path.startsWith("/")) throw new Error("Realtime endpoint path must start with /");
    if (this.endpoints.has(path)) throw new Error(`Realtime endpoint already registered: ${path}`);
    const endpoint: EndpointState = {
      path,
      authenticate,
      handlers: new Map(),
      topics: new Map(),
    };
    this.endpoints.set(path, endpoint);
    return {
      registerHandler: (method, handler, options) => {
        if (endpoint.handlers.has(method)) {
          throw new Error(`Realtime handler already registered: ${method}`);
        }
        endpoint.handlers.set(method, { handler, options });
      },
      registerTopic: (topic, options) => {
        if (endpoint.topics.has(topic)) {
          throw new Error(`Realtime topic already registered: ${topic}`);
        }
        endpoint.topics.set(topic, options ?? {});
      },
      publish: (topic, data) => this.publishEndpoint(endpoint, topic, data),
    };
  }

  publish(endpointPath: string, topic: string, data: unknown): void {
    const endpoint = this.endpoints.get(endpointPath);
    if (!endpoint) throw new Error(`Realtime endpoint is not registered: ${endpointPath}`);
    this.publishEndpoint(endpoint, topic, data);
  }

  upgrade(
    req: Request,
    server: Server<RealtimeSocketData>,
    fallback: () => Response | Promise<Response>,
  ): Response | Promise<Response> | undefined {
    if (req.method !== "GET" || req.headers.get("upgrade")?.toLowerCase() !== "websocket") {
      return fallback();
    }
    let pathname: string;
    try {
      pathname = new URL(req.url).pathname;
    } catch {
      return new Response("Bad Request", { status: 400 });
    }
    const endpoint = this.endpoints.get(pathname);
    if (!endpoint) {
      return new Response("Not Found", { status: 404 });
    }
    if (!this.isAllowedOrigin(req)) {
      return new Response("Forbidden", { status: 403 });
    }
    if (server.upgrade(req, { data: { endpoint } })) {
      return undefined;
    }
    return new Response("WebSocket upgrade failed", { status: 400 });
  }

  start(): void {
    if (this.heartbeat) return;
    this.heartbeat = setInterval(() => this.checkHeartbeat(), HEARTBEAT_INTERVAL_MS);
    this.heartbeat.unref?.();
  }

  shutdown(): void {
    if (this.heartbeat) {
      clearInterval(this.heartbeat);
      this.heartbeat = undefined;
    }
    for (const client of this.clients) {
      if (client.authTimer) clearTimeout(client.authTimer);
      client.socket.terminate();
    }
    this.clients.clear();
  }

  private publishEndpoint(endpoint: EndpointState, topic: string, data: unknown): void {
    const options = endpoint.topics.get(topic);
    if (!options) throw new Error(`Realtime topic is not registered: ${topic}`);
    for (const client of this.clients) {
      if (client.endpoint !== endpoint || !client.authenticated) continue;
      if (!client.subscriptions.has(topic)) continue;
      let payload = data;
      if (options.filter) {
        try {
          payload = options.filter(client.scope, data);
        } catch (error) {
          this.logger.error(
            `Realtime filter failed for topic ${topic}: ${error instanceof Error ? error.message : String(error)}`,
          );
          continue;
        }
        if (payload === undefined) continue;
      }
      this.send(client, { v: PROTOCOL_VERSION, type: "event", topic, data: payload });
    }
  }

  private isAllowedOrigin(request: Request): boolean {
    const origin = request.headers.get("origin");
    if (!origin) return true;
    const host = request.headers.get("host");
    if (!host) return false;
    try {
      return new URL(origin).host === host;
    } catch {
      return false;
    }
  }

  private accept(socket: ServerWebSocket<RealtimeSocketData>): void {
    const client: ClientState = {
      id: randomUUID(),
      socket,
      endpoint: socket.data.endpoint,
      scope: null,
      authenticated: false,
      alive: true,
      subscriptions: new Set(),
      rateWindowStart: Date.now(),
      rateCount: 0,
    };
    socket.data.client = client;
    this.clients.add(client);
    client.authTimer = setTimeout(() => {
      if (!client.authenticated && socket.readyState === WS_OPEN) {
        socket.close(4408, "Authentication timeout");
      }
    }, AUTH_TIMEOUT_MS);
  }

  private removeClient(client: ClientState): void {
    if (client.authTimer) clearTimeout(client.authTimer);
    this.clients.delete(client);
  }

  private checkHeartbeat(): void {
    for (const client of this.clients) {
      if (!client.alive) {
        client.socket.terminate();
        continue;
      }
      client.alive = false;
      try {
        client.socket.ping();
      } catch {
        client.socket.terminate();
      }
    }
  }

  private handleMessage(client: ClientState, raw: string): void {
    const now = Date.now();
    if (now - client.rateWindowStart >= RATE_WINDOW_MS) {
      client.rateWindowStart = now;
      client.rateCount = 0;
    }
    client.rateCount++;
    if (client.rateCount > RATE_LIMIT) {
      this.sendError(client, undefined, "TOO_MANY_REQUESTS", "Too many messages");
      client.socket.close(1008, "Rate limit exceeded");
      return;
    }
    let message: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(raw);
      if (!isRecord(parsed)) throw new Error("Message must be an object");
      message = parsed;
    } catch {
      this.sendError(client, undefined, "BAD_REQUEST", "Invalid message");
      return;
    }
    const id = typeof message.id === "string" ? message.id : undefined;
    if (message.v !== PROTOCOL_VERSION) {
      this.sendError(client, id, "BAD_REQUEST", "Unsupported protocol version");
      return;
    }
    if (!client.authenticated) {
      if (message.type !== "auth") {
        this.sendError(client, id, "UNAUTHORIZED", "Authentication required");
        client.socket.close(4401, "Authentication required");
        return;
      }
      if (!id) {
        this.sendError(client, undefined, "BAD_REQUEST", "Message id is required");
        return;
      }
      void this.authenticate(client, message.token, id);
      return;
    }
    switch (message.type) {
      case "request":
        void this.handleRequest(client, message, id);
        break;
      case "subscribe":
        this.handleSubscribe(client, message, id);
        break;
      case "unsubscribe":
        this.handleUnsubscribe(client, message, id);
        break;
      case "ping":
        this.send(client, {
          v: PROTOCOL_VERSION,
          type: "pong",
          ts: typeof message.ts === "number" ? message.ts : null,
        });
        break;
      default:
        this.sendError(client, id, "BAD_REQUEST", "Unknown message type");
    }
  }

  private async authenticate(client: ClientState, token: unknown, id: string): Promise<void> {
    if (typeof token !== "string" || token.length === 0 || token.length > 16000) {
      this.failAuth(client, id, 401);
      return;
    }
    try {
      const scope = await client.endpoint.authenticate(token);
      if (!this.clients.has(client) || client.socket.readyState !== WS_OPEN) return;
      client.scope = scope;
      client.authenticated = true;
      if (client.authTimer) clearTimeout(client.authTimer);
      this.send(client, {
        v: PROTOCOL_VERSION,
        id,
        type: "response",
        ok: true,
        data: { ready: true },
      });
    } catch (error) {
      this.failAuth(client, id, getHttpStatus(error));
    }
  }

  private failAuth(client: ClientState, id: string, status: number): void {
    if (client.socket.readyState !== WS_OPEN) return;
    this.sendError(client, id, "UNAUTHORIZED", "Authentication failed");
    client.socket.close(status === 503 ? 1013 : 4401, "Authentication failed");
  }

  private async handleRequest(
    client: ClientState,
    message: Record<string, unknown>,
    id: string | undefined,
  ): Promise<void> {
    if (!id) {
      this.sendError(client, undefined, "BAD_REQUEST", "Message id is required");
      return;
    }
    if (typeof message.method !== "string" || message.method.length === 0) {
      this.sendError(client, id, "BAD_REQUEST", "Method is required");
      return;
    }
    const entry = client.endpoint.handlers.get(message.method);
    if (!entry) {
      this.sendError(client, id, "UNKNOWN_METHOD", "Unknown method");
      return;
    }
    if (entry.options?.authorize && !entry.options.authorize(client.scope)) {
      this.sendError(client, id, "FORBIDDEN", "Forbidden");
      return;
    }
    try {
      const data = await entry.handler({ scope: client.scope, connectionId: client.id }, message.payload);
      if (!this.clients.has(client)) return;
      this.send(client, {
        v: PROTOCOL_VERSION,
        id,
        type: "response",
        ok: true,
        data: data === undefined ? null : data,
      });
    } catch (error) {
      const status = getHttpStatus(error);
      const code =
        status === 400 ? "BAD_REQUEST" : status === 403 ? "FORBIDDEN" : status === 404 ? "NOT_FOUND" : "INTERNAL";
      if (code === "INTERNAL") {
        this.logger.error(
          `Realtime handler ${message.method} failed: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
      const text = code === "INTERNAL" ? "Internal error" : error instanceof Error ? error.message : "Request failed";
      this.sendError(client, id, code, text);
    }
  }

  private handleSubscribe(client: ClientState, message: Record<string, unknown>, id: string | undefined): void {
    if (!id) {
      this.sendError(client, undefined, "BAD_REQUEST", "Message id is required");
      return;
    }
    if (typeof message.topic !== "string" || message.topic.length === 0) {
      this.sendError(client, id, "BAD_REQUEST", "Topic is required");
      return;
    }
    const options = client.endpoint.topics.get(message.topic);
    if (!options) {
      this.sendError(client, id, "UNKNOWN_TOPIC", "Unknown topic");
      return;
    }
    if (options.authorize && !options.authorize(client.scope)) {
      this.sendError(client, id, "FORBIDDEN", "Forbidden");
      return;
    }
    if (!client.subscriptions.has(message.topic) && client.subscriptions.size >= MAX_SUBSCRIPTIONS) {
      this.sendError(client, id, "TOO_MANY_SUBSCRIPTIONS", "Too many subscriptions");
      return;
    }
    client.subscriptions.add(message.topic);
    this.sendResponse(client, id, { topic: message.topic });
  }

  private handleUnsubscribe(client: ClientState, message: Record<string, unknown>, id: string | undefined): void {
    if (!id) {
      this.sendError(client, undefined, "BAD_REQUEST", "Message id is required");
      return;
    }
    if (typeof message.topic !== "string" || message.topic.length === 0) {
      this.sendError(client, id, "BAD_REQUEST", "Topic is required");
      return;
    }
    client.subscriptions.delete(message.topic);
    this.sendResponse(client, id, { topic: message.topic });
  }

  private sendResponse(client: ClientState, id: string, data: unknown): void {
    this.send(client, { v: PROTOCOL_VERSION, id, type: "response", ok: true, data });
  }

  private sendError(client: ClientState, id: string | undefined, code: string, message: string): void {
    this.send(client, {
      v: PROTOCOL_VERSION,
      ...(id ? { id } : {}),
      type: "response",
      ok: false,
      error: { code, message },
    });
  }

  private send(client: ClientState, message: unknown): void {
    if (client.socket.readyState !== WS_OPEN) return;
    try {
      client.socket.send(JSON.stringify(message));
    } catch (error) {
      this.logger.debug(`Realtime send error: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function getHttpStatus(error: unknown): number {
  if (error instanceof HTTPException) return error.status;
  return 500;
}
