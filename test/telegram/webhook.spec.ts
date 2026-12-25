import { afterAll, beforeAll, describe, expect, mock, test } from "bun:test";

import type { Server } from "bun";
import { Hono } from "hono";
import type { Bot } from "node-telegram-bot-api";

import type { AppContainer } from "../../src/container";
import { createTelegramController } from "../../src/telegram/telegram.controller";
import type { TelegramService } from "../../src/telegram/telegram.service";

describe("Telegram webhook", () => {
  const handleUpdate = mock(async (_update: unknown) => {});
  let server: Server<unknown>;
  let base: string;

  beforeAll(() => {
    const bot = { handleUpdate } as unknown as Bot;
    const app = new Hono();
    app.route("/telegram", createTelegramController({ telegram: { bot } as TelegramService } as AppContainer));
    server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: app.fetch });
    base = `http://127.0.0.1:${server.port}`;
  });

  afterAll(() => {
    server.stop(true);
  });

  test("answers the webhook with an empty 200 after handling the update", async () => {
    const update = { update_id: 1 };
    const res = await fetch(`${base}/telegram/webhook`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(update),
    });
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("");
    expect(handleUpdate).toHaveBeenCalledTimes(1);
    expect(handleUpdate.mock.calls[0][0]).toEqual(update);
  });
});
