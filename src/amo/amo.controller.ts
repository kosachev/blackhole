import { type Context, Hono } from "hono";

import type { AppContainer } from "../container";
import { background } from "../core/background";
import { parseFormUrlEncoded } from "../core/http";
import type { CallRequest } from "./call-request.service";
import type { Good, Order } from "./lead-create.service";

async function readAmoWebhookBody(ctx: Context): Promise<unknown> {
  const contentType = ctx.req.header("content-type")?.toLowerCase() ?? "";
  if (contentType.includes("application/json")) {
    return ctx.req.json();
  }
  if (contentType.includes("application/x-www-form-urlencoded")) {
    return parseFormUrlEncoded(await ctx.req.text());
  }
  return undefined;
}

export function createAmoController(c: AppContainer): Hono {
  const app = new Hono();

  app.post("/lead_status", async (ctx) => {
    const data = await readAmoWebhookBody(ctx);
    background(() => c.leadStatusWebhook.handle(data));
    return ctx.text("OK", 200);
  });

  app.post("/lead_add", async (ctx) => {
    const data = await readAmoWebhookBody(ctx);
    background(() => c.leadAddWebhook.handle(data, c.leadCreate));
    return ctx.text("OK", 200);
  });

  app.post("/lead_change", async (ctx) => {
    const data = await readAmoWebhookBody(ctx);
    background(() => c.leadChangeWebhook.handle(data, c.leadCreate));
    return ctx.text("OK", 200);
  });

  app.post("/lead_create", async (ctx) => {
    const data = await ctx.req.json<Order>();
    await c.leadCreate.leadCreateHandler(data);
    return ctx.text("OK", 201);
  });

  app.post("/good_emplace", async (ctx) => {
    const data = await ctx.req.json<Good>();
    await c.leadCreate.goodEmplaceHandler(data);
    return ctx.text("OK", 201);
  });

  app.post("/call_request", async (ctx) => {
    const data = await ctx.req.json<CallRequest>();
    await c.callRequest.callRequesthandler(data);
    return ctx.text("OK", 201);
  });

  return app;
}
