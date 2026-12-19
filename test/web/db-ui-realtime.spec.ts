import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { ConfigService } from "@nestjs/config";
import type { NestNodeApplication } from "@nestjs/platform-node";
import type { Server } from "node:http";
import { WebSocket as NodeWebSocket } from "ws";
import { RealtimeService } from "../../src/web/realtime/realtime.service";
import { DbUiAuthService } from "../../src/web/db-ui/auth/db-ui-auth.service";
import { createTestApp } from "../helpers/create-test-app";

type Message = Record<string, any>;

type TestClient = {
  ws: NodeWebSocket;
  send: (message: unknown) => void;
  next: (predicate?: (message: Message) => boolean, timeout?: number) => Promise<Message>;
  closed: Promise<{ code: number; reason: string }>;
  close: () => void;
};

function connect(url: string, options?: { origin?: string }): Promise<TestClient> {
  return new Promise((resolve, reject) => {
    const ws = new NodeWebSocket(url, options);
    const queue: Message[] = [];
    const waiters: Array<{
      predicate: (message: Message) => boolean;
      resolve: (message: Message) => void;
      reject: (error: Error) => void;
      timer: number;
    }> = [];
    let closedResolve: (value: { code: number; reason: string }) => void = () => {};
    const closed = new Promise<{ code: number; reason: string }>((resolveClosed) => {
      closedResolve = resolveClosed;
    });
    ws.on("message", (raw) => {
      let message: Message;
      try {
        message = JSON.parse(raw.toString()) as Message;
      } catch {
        return;
      }
      const index = waiters.findIndex((waiter) => waiter.predicate(message));
      if (index >= 0) {
        const [waiter] = waiters.splice(index, 1);
        clearTimeout(waiter.timer);
        waiter.resolve(message);
        return;
      }
      queue.push(message);
    });
    ws.on("close", (code, reason) => {
      closedResolve({ code, reason: reason.toString() });
      for (const waiter of waiters.splice(0)) {
        clearTimeout(waiter.timer);
        waiter.reject(new Error(`Socket closed before expected message: ${code}`));
      }
    });
    ws.once("error", reject);
    ws.once("open", () => {
      resolve({
        ws,
        send: (message) => ws.send(JSON.stringify(message)),
        next: (predicate = () => true, timeout = 2000) => {
          const queuedIndex = queue.findIndex(predicate);
          if (queuedIndex >= 0) return Promise.resolve(queue.splice(queuedIndex, 1)[0]);
          return new Promise<Message>((resolveMessage, rejectMessage) => {
            const timer = setTimeout(() => {
              const index = waiters.findIndex((waiter) => waiter.resolve === resolveMessage);
              if (index >= 0) waiters.splice(index, 1);
              rejectMessage(new Error("Timed out waiting for realtime message"));
            }, timeout) as unknown as number;
            waiters.push({ predicate, resolve: resolveMessage, reject: rejectMessage, timer });
          });
        },
        closed,
        close: () => ws.close(),
      });
    });
  });
}

function waitForClose(ws: NodeWebSocket): Promise<{ code: number; reason: string }> {
  return new Promise((resolve) => {
    ws.once("close", (code, reason) => resolve({ code, reason: reason.toString() }));
  });
}

async function authenticate(client: TestClient, token: string): Promise<void> {
  const id = `auth-${Date.now()}-${Math.random()}`;
  client.send({ v: 1, id, type: "auth", token });
  const response = await client.next((message) => message.id === id);
  expect(response).toMatchObject({ ok: true, type: "response" });
}

describe("DB UI realtime", () => {
  let app: NestNodeApplication;
  let base: string;
  let auth: DbUiAuthService;
  let realtime: RealtimeService;

  beforeAll(async () => {
    const result = await createTestApp({ enableCors: true });
    app = result.app;
    const config = result.moduleRef.get(ConfigService);
    config.set("DB_UI_PASSWORD_HASH", await Bun.password.hash("test-only-password"));
    config.set("DB_UI_TOKEN_SECRET", "test-only-signing-secret-with-32-bytes");
    const server = (await app.listen(0, "127.0.0.1")) as Server;
    const address = server.address();
    const port = typeof address === "object" && address ? address.port : 0;
    base = `ws://127.0.0.1:${port}`;
    auth = result.moduleRef.get(DbUiAuthService);
    realtime = result.moduleRef.get(RealtimeService);
  });

  afterAll(async () => {
    await app.close();
  });

  test("requires authentication before handling messages", async () => {
    const client = await connect(`${base}/web/db_ui/ws`);
    const closed = waitForClose(client.ws);
    client.send({ v: 1, id: "1", type: "request", method: "demo.history" });
    expect(await client.next()).toMatchObject({
      type: "response",
      ok: false,
      error: { code: "UNAUTHORIZED" },
    });
    expect(await closed).toMatchObject({ code: 4401 });
  });

  test("rejects invalid tokens and closes the connection", async () => {
    const client = await connect(`${base}/web/db_ui/ws`);
    const closed = waitForClose(client.ws);
    client.send({ v: 1, id: "auth", type: "auth", token: "not-a-valid-token" });
    expect(await client.next()).toMatchObject({
      type: "response",
      ok: false,
      error: { code: "UNAUTHORIZED" },
    });
    expect(await closed).toMatchObject({ code: 4401 });
  });

  test("supports authenticated requests, broadcasts, subscriptions and history", async () => {
    const { token: tokenA } = await auth.login("test-only-password", "ip-a");
    const { token: tokenB } = await auth.login("test-only-password", "ip-b");
    const clientA = await connect(`${base}/web/db_ui/ws`);
    const clientB = await connect(`${base}/web/db_ui/ws`);
    try {
      await authenticate(clientA, tokenA);
      await authenticate(clientB, tokenB);

      clientA.send({ v: 1, id: "sub-a", type: "subscribe", topic: "db_ui.demo" });
      clientB.send({ v: 1, id: "sub-b", type: "subscribe", topic: "db_ui.demo" });
      expect(await clientA.next((message) => message.id === "sub-a")).toMatchObject({ ok: true });
      expect(await clientB.next((message) => message.id === "sub-b")).toMatchObject({ ok: true });

      clientA.send({ v: 1, id: "send-a", type: "request", method: "demo.send", payload: { text: "hello" } });
      const response = await clientA.next((message) => message.id === "send-a");
      expect(response).toMatchObject({
        ok: true,
        data: { text: "hello", author: "admin" },
      });
      const eventA = await clientA.next((message) => message.type === "event");
      const eventB = await clientB.next((message) => message.type === "event");
      expect(eventA).toMatchObject({ topic: "db_ui.demo", data: { text: "hello" } });
      expect(eventB).toMatchObject({ topic: "db_ui.demo", data: { text: "hello" } });

      clientB.send({ v: 1, id: "history", type: "request", method: "demo.history" });
      const history = await clientB.next((message) => message.id === "history");
      expect(history).toMatchObject({ ok: true });
      expect(history.data).toHaveLength(1);
      expect(history.data[0]).toMatchObject({ text: "hello", author: "admin" });
    } finally {
      clientA.close();
      clientB.close();
    }
  });

  test("rejects invalid messages and unknown methods without closing", async () => {
    const { token } = await auth.login("test-only-password", "ip-validation");
    const client = await connect(`${base}/web/db_ui/ws`);
    try {
      await authenticate(client, token);
      client.ws.send("not-json");
      expect(await client.next()).toMatchObject({
        type: "response",
        ok: false,
        error: { code: "BAD_REQUEST" },
      });
      client.send({ v: 1, id: "unknown", type: "request", method: "missing.method" });
      expect(await client.next((message) => message.id === "unknown")).toMatchObject({
        ok: false,
        error: { code: "UNKNOWN_METHOD" },
      });
      client.send({ v: 1, id: "empty", type: "request", method: "demo.send", payload: { text: "   " } });
      expect(await client.next((message) => message.id === "empty")).toMatchObject({
        ok: false,
        error: { code: "BAD_REQUEST" },
      });
    } finally {
      client.close();
    }
  });

  test("guests cannot subscribe to or call admin-only demo methods", async () => {
    const token = auth.issueGuest("1110687", ["1110687"], null);
    const client = await connect(`${base}/web/db_ui/ws`);
    try {
      await authenticate(client, token);
      client.send({ v: 1, id: "sub", type: "subscribe", topic: "db_ui.demo" });
      expect(await client.next((message) => message.id === "sub")).toMatchObject({
        ok: false,
        error: { code: "FORBIDDEN" },
      });
      client.send({ v: 1, id: "history", type: "request", method: "demo.history" });
      expect(await client.next((message) => message.id === "history")).toMatchObject({
        ok: false,
        error: { code: "FORBIDDEN" },
      });
    } finally {
      client.close();
    }
  });

  test("rejects cross-origin upgrades", async () => {
    await expect(
      connect(`${base}/web/db_ui/ws`, { origin: "https://evil.example" }),
    ).rejects.toThrow();
  });

  test("filters published topic payloads per connection scope", async () => {
    const handle = realtime.registerEndpoint("/test/ws", (token) => ({ name: token }));
    handle.registerTopic("scoped", {
      authorize: () => true,
      filter: (scope, data) => ((scope as { name: string }).name === "allowed" ? data : undefined),
    });
    const allowed = await connect(`${base}/test/ws`);
    const filtered = await connect(`${base}/test/ws`);
    try {
      await authenticate(allowed, "allowed");
      await authenticate(filtered, "other");
      allowed.send({ v: 1, id: "sub-a", type: "subscribe", topic: "scoped" });
      filtered.send({ v: 1, id: "sub-b", type: "subscribe", topic: "scoped" });
      expect(await allowed.next((message) => message.id === "sub-a")).toMatchObject({ ok: true });
      expect(await filtered.next((message) => message.id === "sub-b")).toMatchObject({ ok: true });

      realtime.publish("/test/ws", "scoped", { secret: "yes" });
      expect(await allowed.next((message) => message.type === "event")).toMatchObject({
        topic: "scoped",
        data: { secret: "yes" },
      });
      await expect(filtered.next((message) => message.type === "event", 50)).rejects.toThrow("Timed out");
      filtered.send({ v: 1, id: "ping", type: "ping", ts: 1 });
      expect(await filtered.next((message) => message.type === "pong")).toMatchObject({ type: "pong" });
      expect(filtered.ws.readyState).toBe(NodeWebSocket.OPEN);
    } finally {
      allowed.close();
      filtered.close();
    }
  });
});
