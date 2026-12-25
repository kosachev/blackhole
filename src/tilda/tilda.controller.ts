import { Hono } from "hono";

import type { AppContainer } from "../container";
import { ForbiddenException, parseFormUrlEncoded } from "../core/http";

export function createTildaController(c: AppContainer): Hono {
  const app = new Hono();

  app.post("/new_order", async (ctx) => {
    const contentType = ctx.req.header("content-type")?.toLowerCase() ?? "";
    const data: any = contentType.includes("application/json")
      ? await ctx.req.json()
      : parseFormUrlEncoded(await ctx.req.text());

    if (data?.["test"] === "test") return ctx.text("OK", 201);

    if (data?.["sigma"] !== c.config.get("TILDA_SECRET_KEY")) {
      throw new ForbiddenException("Unouthorized, wrong secret key");
    }

    const headers = Object.fromEntries(ctx.req.raw.headers.entries()) as unknown as Headers;
    await c.tilda.handler(data, headers);
    return ctx.text("OK", 201);
  });

  return app;
}
