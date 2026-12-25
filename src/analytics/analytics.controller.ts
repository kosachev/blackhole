import { Hono } from "hono";

import type { AppContainer } from "../container";
import type { UtmEntry } from "./utm.service";

export function createAnalyticsController(c: AppContainer): Hono {
  const app = new Hono();

  app.post("/utm", async (ctx) => {
    const data = await ctx.req.json<UtmEntry>();
    c.utm.add(data);
    return ctx.text("OK", 201);
  });

  app.get("/utm", (ctx) => ctx.json(c.utm.listToString(), 200));

  return app;
}
