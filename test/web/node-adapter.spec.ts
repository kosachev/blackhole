import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { NestNodeApplication } from "@nestjs/platform-node";
import type { Server } from "node:http";
import { YandexDiskService } from "../../src/yandex-disk/yandex-disk.service";
import { createTestApp } from "../helpers/create-test-app";

describe("Node adapter", () => {
  let app: NestNodeApplication;
  let base: string;

  beforeAll(async () => {
    const result = await createTestApp({ enableCors: true });
    app = result.app;
    const config = result.moduleRef.get(ConfigService);
    config.set("DB_UI_PASSWORD_HASH", await Bun.password.hash("test-only-password"));
    config.set("DB_UI_TOKEN_SECRET", "test-only-signing-secret-with-32-bytes");
    const server = (await app.listen(0, "127.0.0.1")) as Server;
    const address = server.address();
    base = `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}`;
  });

  afterAll(async () => {
    await app.close();
  });

  test("runs on the node adapter", () => {
    expect(app.getHttpAdapter().getType()).toBe("node");
  });

  describe("static assets", () => {
    test("serves the report page as html", async () => {
      const res = await fetch(`${base}/public/db-ui.html`);
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toBe("text/html; charset=utf-8");
      expect(await res.text()).toContain("KPI менеджеров");
    });

    test("answers HEAD requests used by the userscript update check", async () => {
      const res = await fetch(`${base}/public/gerda_userscript.js`, { method: "HEAD" });
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toContain("text/javascript");
    });

    test("matches routes case-sensitively", async () => {
      const res = await fetch(`${base}/Public/db-ui.html`);
      expect(res.status).toBe(404);
    });
  });

  describe("controllers", () => {
    test("rejects unauthenticated report requests with the filter payload", async () => {
      const res = await fetch(`${base}/web/db_ui/kpi`);
      expect(res.status).toBe(401);
      const body = (await res.json()) as Record<string, unknown>;
      expect(body).toMatchObject({ statusCode: 401, path: "/web/db_ui/kpi" });
      expect(typeof body["timestamp"]).toBe("string");
    });

    test("answers webhooks early through the AutoOkResponse interceptor", async () => {
      const res = await fetch(`${base}/amo/lead_status`, { method: "POST" });
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toContain("text/plain");
      expect(await res.text()).toBe("OK");
    });

    test("returns a user script with the script content type", async () => {
      const res = await fetch(`${base}/public/shop_userscript.js`);
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toContain("text/javascript");
      expect((await res.text()).length).toBeGreaterThan(0);
    });

    test("streams a pdf through @Res()", async () => {
      const yadisk = app.get(YandexDiskService) as unknown as {
        getDownloadUrl: (url: string) => Promise<string>;
      };
      yadisk.getDownloadUrl = async () => "https://mock.invalid/file.pdf";
      const realFetch = globalThis.fetch.bind(globalThis);
      const fetchSpy = spyOn(globalThis, "fetch").mockResolvedValue(
        new Response(new Uint8Array([1, 2, 3]), { status: 200 }),
      );
      try {
        const url = `${base}/web/print_pdf?url=${encodeURIComponent("https://yadi.sk/d/test")}`;
        const res = await realFetch(url);
        expect(res.status).toBe(200);
        expect(res.headers.get("content-type")).toBe("application/pdf");
        expect(new Uint8Array(await res.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));
      } finally {
        fetchSpy.mockRestore();
      }
    });
  });

  describe("body parsers", () => {
    const post = (body: string) =>
      fetch(`${base}/amo/lead_status`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body,
      });

    test("rejects malformed json", async () => {
      expect((await post("{bad json")).status).toBe(400);
    });

    test("rejects prototype pollution payloads", async () => {
      expect((await post('{"__proto__":{"polluted":true}}')).status).toBe(400);
    });

    test("keeps the express body size limit", async () => {
      expect((await post(JSON.stringify({ data: "x".repeat(150_000) }))).status).toBe(413);
    });
  });

  describe("middleware and cors", () => {
    test("adds cors headers", async () => {
      const res = await fetch(`${base}/public/db-ui.html`, {
        headers: { origin: "https://example.test" },
      });
      expect(res.headers.get("access-control-allow-origin")).toBe("*");
    });

    test("logs requests with ip, status and response time", async () => {
      const debug = spyOn(Logger.prototype, "debug").mockImplementation(() => {});
      try {
        await fetch(`${base}/web/db_ui/kpi`);
        const entry = await findLoggedRequest(debug.mock.calls, "/web/db_ui/kpi");
        expect(entry).toBeDefined();
        expect(entry["data"].request.ip).toBeTruthy();
        expect(entry["data"].response.statusCode).toBe(401);
        expect(entry["data"].response.responseTime).toBeGreaterThanOrEqual(0);
      } finally {
        debug.mockRestore();
      }
    });

    test("skips logging the userscript HEAD check", async () => {
      const debug = spyOn(Logger.prototype, "debug").mockImplementation(() => {});
      try {
        await fetch(`${base}/public/db-ui.html`, { method: "HEAD" });
        await Bun.sleep(100);
        const headCalls = debug.mock.calls.filter(
          ([entry]) => entry?.data?.request?.method === "HEAD",
        );
        expect(headCalls).toHaveLength(0);
      } finally {
        debug.mockRestore();
      }
    });
  });

  describe("server sent events", () => {
    const file = `node-adapter-${process.pid}.log`;
    const path = join(process.cwd(), "logs", file);

    test("streams log lines and drops the watcher on disconnect", async () => {
      await mkdir(join(process.cwd(), "logs"), { recursive: true });
      await writeFile(path, "adapter-sse-line\n");
      const controller = new AbortController();
      try {
        const res = await fetch(
          `${base}/log_viewer/tail?file=${encodeURIComponent(file)}&preload=true`,
          { signal: controller.signal },
        );
        expect(res.status).toBe(200);
        expect(res.headers.get("content-type")).toContain("text/event-stream");
        const reader = res.body!.getReader();
        const { value } = await reader.read();
        expect(new TextDecoder().decode(value)).toContain("data: adapter-sse-line");
        await reader.cancel();
      } finally {
        controller.abort();
        await Bun.sleep(50);
        await rm(path, { force: true });
      }
    });
  });
});

async function findLoggedRequest(
  calls: unknown[][],
  originalUrl: string,
  timeout = 1000,
): Promise<Record<string, any> | undefined> {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const entry = calls
      .map(([value]) => value as Record<string, any> | undefined)
      .find((value) => value?.data?.request?.originalUrl === originalUrl);
    if (entry) return entry;
    await Bun.sleep(10);
  }
  return undefined;
}
