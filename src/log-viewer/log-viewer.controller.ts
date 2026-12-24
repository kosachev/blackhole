import { Hono } from "hono";
import { streamSSE } from "hono/streaming";

import type { AppContainer } from "../container";

export function createLogViewerController(c: AppContainer): Hono {
  const app = new Hono();

  app.get("/tail", (ctx) => {
    const server = ctx.env as { timeout?: (req: Request, seconds: number) => void } | undefined;
    server?.timeout?.(ctx.req.raw, 0);
    const file = ctx.req.query("file");
    const preloadRaw = ctx.req.query("preload");
    const preload = preloadRaw === undefined ? true : preloadRaw !== "false";
    return streamSSE(ctx, (stream) => c.logViewer.tail(stream, file, preload));
  });

  return app;
}
