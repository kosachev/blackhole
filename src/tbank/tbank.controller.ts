import { Hono } from "hono";

import type { AppContainer } from "../container";
import { background } from "../core/background";

export function createTBankController(c: AppContainer): Hono {
  const app = new Hono();

  app.post("/payment", async (ctx) => {
    const data = await ctx.req.json<any>();
    background(() => c.notificationPaymentWebhook.handler(data));
    return ctx.text("OK", 200);
  });

  return app;
}
