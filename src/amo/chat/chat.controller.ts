import { Hono } from "hono";

export function createChatController(): Hono {
  const app = new Hono();

  app.all("/webhook", (ctx) => ctx.text("OK", 200));
  app.all("/webhook/:scope_id", (ctx) => ctx.text("OK", 200));

  return app;
}
