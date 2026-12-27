import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { createApp } from "./app";
import { createContainer } from "./container";
import { Config, loadEnvFiles } from "./core/config";
import { configureLogger, getAppLogger, Logger } from "./core/logger";

loadEnvFiles([".env.prod", ".env.dev", ".env.example"]);

const config = new Config();
configureLogger({ level: config.get("LOG_LEVEL") ?? "debug", dirname: "logs" });
const logger = new Logger("App");

logger.log(`Version: ${typeof VERSION === "undefined" ? "development" : VERSION}`);
logger.log(`Mode: ${config.get("NODE_ENV")}`);

const container = createContainer(config);
await container.init();
const app = createApp(container, { cors: true });

const isProd = config.get("NODE_ENV") === "production";
const port = Number(config.get("PORT") ?? 6969);
const hostname = isProd ? "0.0.0.0" : "localhost";
const tls = isProd
  ? {
      key: readFileSync(resolve(process.cwd(), config.getOrThrow("SSL_KEY_PATH"))),
      cert: readFileSync(resolve(process.cwd(), config.getOrThrow("SSL_CERT_PATH"))),
    }
  : undefined;

const server = Bun.serve({
  port,
  hostname,
  tls,
  idleTimeout: 120,
  fetch: (req, srv) => container.realtime.upgrade(req, srv, () => app.fetch(req, srv)),
  websocket: container.realtime.websocket,
});

await container.bootstrap();
logger.log(`Listening on ${server.url}`);

process.on("unhandledRejection", (reason) => {
  logger.error("Unhandled rejection", reason instanceof Error ? (reason.stack ?? reason.message) : reason);
});

process.on("uncaughtException", (error) => {
  logger.error("Uncaught exception", error.stack ?? error.message);
});

let closing = false;
async function shutdown(): Promise<void> {
  if (closing) return;
  closing = true;
  server.stop(true);
  await container.close();
  await getAppLogger().close();
  process.exit(0);
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
