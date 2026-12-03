import "reflect-metadata";
import { resolve } from "node:path";
import { readFileSync } from "node:fs";
import { NestFactory } from "@nestjs/core";
import { type NestNodeApplication, NodeAdapter } from "@nestjs/platform-node";
import { AppLogger } from "./utils/app-logger.service";
import { GlobalExceptionFilter } from "./utils/global-exception.filter";

const local = process.argv.includes("--local");
const rootModule = local
  ? (await import("./local-app.module")).LocalAppModule
  : (await import("./app.module")).AppModule;

console.log(`[Init] Version: ${typeof VERSION === "undefined" ? "development" : VERSION}`);
console.log(`[Init] Mode: ${local ? "local HTTP (database UI only)" : process.env["NODE_ENV"]}`);

const timestamp_tz = () => new Date().toLocaleString("ru-RU", { timeZone: "Europe/Moscow" });

const app = await NestFactory.create<NestNodeApplication>(rootModule, new NodeAdapter(), {
  httpsOptions:
    !local && process.env["NODE_ENV"] === "production"
      ? {
          key: readFileSync(resolve(process.cwd(), process.env["SSL_KEY_PATH"])),
          cert: readFileSync(resolve(process.cwd(), process.env["SSL_CERT_PATH"])),
        }
      : undefined,
  logger: new AppLogger({
    level: process.env["LOG_LEVEL"] ?? "debug",
    dirname: "logs",
  }),
});

app.useGlobalFilters(new GlobalExceptionFilter());
app.enableCors();

const port = process.env["PORT"] ?? 6969;
if (local) {
  await app.listen(port, "127.0.0.1");
  console.log(`[Init] Database UI: ${await app.getUrl()}/public/db-ui.html`);
} else {
  await app.listen(port);
}
