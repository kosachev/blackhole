import { Hono } from "hono";

import type { AppContainer } from "../container";
import { background } from "../core/background";
import type { RedSmsWebhookData } from "./webhooks/status.webhook";

export function createSmsController(c: AppContainer): Hono {
  const app = new Hono();

  app.post("/webhook", async (ctx) => {
    const data = (await ctx.req.parseBody()) as RedSmsWebhookData;
    background(() => c.smsStatusWebhook.handle(data));
    return ctx.text("OK", 200);
  });

  return app;
}
