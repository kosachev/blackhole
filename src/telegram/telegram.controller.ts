import { Hono } from "hono";

import type { AppContainer } from "../container";
import type { TelegramService } from "./telegram.service";

export function createTelegramController(c: AppContainer): Hono {
  const app = new Hono();

  app.post("/webhook", async (ctx) => {
    const update = await ctx.req.json<Parameters<TelegramService["bot"]["handleUpdate"]>[0]>();
    await c.telegram.bot.handleUpdate(update);
    return ctx.text("", 200);
  });

  return app;
}
