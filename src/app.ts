import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { cors } from "hono/cors";

import { createAmoController } from "./amo/amo.controller";
import { createChatController } from "./amo/chat/chat.controller";
import { createAnalyticsController } from "./analytics/analytics.controller";
import { createCdekController } from "./cdek/cdek.controller";
import type { AppContainer } from "./container";
import { handleHttpError } from "./core/http";
import { httpLogger } from "./core/http-logger";
import { createLogViewerController } from "./log-viewer/log-viewer.controller";
import { createSmsController } from "./sms/sms.controller";
import { createTBankController } from "./tbank/tbank.controller";
import { createTelegramController } from "./telegram/telegram.controller";
import { createTildaController } from "./tilda/tilda.controller";
import { createDbUiAuthController } from "./web/db-ui/auth/db-ui-auth.controller";
import { createDbUiController } from "./web/db-ui/db-ui.controller";
import { createStaticController } from "./web/static/static.controller";
import { createWebController } from "./web/userscripts/web.controller";

const MAX_BODY_SIZE = 100 * 1024;

export function createApp(c: AppContainer, options: { cors?: boolean } = {}): Hono {
  const app = new Hono();

  app.onError(handleHttpError);
  app.notFound((ctx) => {
    const path = `${ctx.req.path}${new URL(ctx.req.url).search}`;
    return ctx.json({ statusCode: 404, timestamp: new Date().toISOString(), path }, 404);
  });

  if (options.cors) {
    app.use("*", cors({ origin: "*" }));
  }
  app.use("*", httpLogger);
  app.use(
    "*",
    bodyLimit({
      maxSize: MAX_BODY_SIZE,
      onError: (ctx) => {
        const path = `${ctx.req.path}${new URL(ctx.req.url).search}`;
        return ctx.json({ statusCode: 413, timestamp: new Date().toISOString(), path }, 413);
      },
    }),
  );

  app.route("/amo/chat", createChatController());
  app.route("/amo", createAmoController(c));
  app.route("/analytics", createAnalyticsController(c));
  app.route("/cdek", createCdekController(c));
  app.route("/sms", createSmsController(c));
  app.route("/tbank", createTBankController(c));
  app.route("/tilda", createTildaController(c));
  app.route("/telegram", createTelegramController(c));
  app.route("/log_viewer", createLogViewerController(c));
  app.route("/public", createStaticController(c));
  app.route("/web/db_ui", createDbUiAuthController(c));
  app.route("/web/db_ui", createDbUiController(c));
  app.route("/web", createWebController(c));

  return app;
}
