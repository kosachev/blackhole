import { afterAll, beforeAll, describe, expect, mock, test } from "bun:test";
import type { Server } from "node:http";

import { type NestNodeApplication, NodeAdapter } from "@nestjs/platform-node";
import { Test } from "@nestjs/testing";
import type { Bot } from "grammy";

import { TelegramController } from "../../src/telegram/telegram.controller";
import { TelegramService } from "../../src/telegram/telegram.service";

describe("Telegram webhook", () => {
  const handleUpdate = mock(async (_update: unknown) => {});
  let app: NestNodeApplication;
  let base: string;

  beforeAll(async () => {
    const bot = {
      isRunning: () => false,
      init: async () => {},
      handleUpdate,
    } as unknown as Bot;
    const moduleRef = await Test.createTestingModule({
      controllers: [TelegramController],
      providers: [{ provide: TelegramService, useValue: { bot } }],
    }).compile();
    app = moduleRef.createNestApplication<NestNodeApplication>(new NodeAdapter());
    const server = (await app.listen(0, "127.0.0.1")) as Server;
    const address = server.address();
    base = `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}`;
  });

  afterAll(async () => {
    await app.close();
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
