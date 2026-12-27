import { Hono } from "hono";

import type { AppContainer } from "../../../container";
import { getClientIp } from "../../../core/http-logger";

export function createDbUiAuthController(c: AppContainer): Hono {
  const app = new Hono();

  app.post("/login", async (ctx) => {
    const body = await ctx.req.json<{ password?: unknown }>().catch(() => null);
    const result = await c.dbUiAuth.login(body?.password, getClientIp(ctx));
    ctx.header("Cache-Control", "no-store");
    return ctx.json(result, 200);
  });

  return app;
}
