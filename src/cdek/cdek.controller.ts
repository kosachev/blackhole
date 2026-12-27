import { Hono } from "hono";

import type { AppContainer } from "../container";
import { background } from "../core/background";
import { Logger } from "../core/logger";

const logger = new Logger("CdekController");

export function createCdekController(c: AppContainer): Hono {
  const app = new Hono();
  const executionTime = Date.now();

  app.post("/webhook", async (ctx) => {
    const data = await ctx.req.json<any>();
    background(
      async () => {
        switch (data?.type) {
          case "ORDER_STATUS":
            await c.orderStatusWebhook.handle(data);
            break;
          case "PRINT_FORM":
            await c.printFormWebhook.handle(data);
            break;
          case "DOWNLOAD_PHOTO":
            await c.downloadPhotoWebhook.handle(data);
            break;
          case "PREALERT_CLOSED":
            await c.prealertCloseWebhook.handle(data);
            break;
        }
      },
      (error) => logger.error(`Error processing webhook ${data?.type}:`, error),
    );
    return ctx.text("OK", 201);
  });

  app.get("/execution_time", (ctx) => ctx.json(executionTime, 200));

  app.get("/registry_check", async (ctx) => {
    const result = await c.cdekRegistryCheck.handler(ctx.req.query("date"));
    return ctx.json(result, 200);
  });

  return app;
}
