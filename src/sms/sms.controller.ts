import { Hono } from "hono";

import type { AppContainer } from "../container";
import { background } from "../core/background";
import { verifyGatewaySignature } from "./providers/gateway.provider";
import type { GatewayWebhookPayload } from "./webhooks/gateway.webhook";
import type { RedSmsWebhookData } from "./webhooks/status.webhook";

export function createSmsController(c: AppContainer): Hono {
  const app = new Hono();

  app.post("/webhook", async (ctx) => {
    const data = (await ctx.req.parseBody()) as RedSmsWebhookData;
    background(() => c.smsStatusWebhook.handle(data));
    return ctx.text("OK", 200);
  });

  app.post("/gateway/webhook", async (ctx) => {
    const rawBody = await ctx.req.text();
    const secret = c.config.get<string>("SMS_GATEWAY_WEBHOOK_SECRET");

    if (secret) {
      const valid = verifyGatewaySignature(
        rawBody,
        ctx.req.header("x-signature"),
        ctx.req.header("x-timestamp"),
        secret,
      );
      if (!valid) {
        return ctx.json({ ok: false, error: "Invalid signature" }, 401);
      }
    }

    const data = JSON.parse(rawBody) as GatewayWebhookPayload;
    background(() => c.smsGatewayWebhook.handle(data));
    return ctx.json({ ok: true }, 200);
  });

  return app;
}
