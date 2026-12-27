import type { Server } from "bun";

import type { AmoService } from "../../src/amo/amo.service";
import { createApp } from "../../src/app";
import type { CdekWebhookCheckService } from "../../src/cdek/cdek-webhook-check.service";
import type { CdekService } from "../../src/cdek/cdek.service";
import { type AppContainer, type ContainerOverrides, createContainer } from "../../src/container";
import { Config, loadEnvFiles } from "../../src/core/config";
import type { DbService } from "../../src/db/db.service";
import type { GoogleSheetsService } from "../../src/google-sheets/google-sheets.service";
import type { MailService } from "../../src/mail/mail.service";
import type { TelegramService } from "../../src/telegram/telegram.service";
import type { RealtimeSocketData } from "../../src/web/realtime/realtime.service";
import type { DeliveryPriceService } from "../../src/web/shared/delivery-price.service";
import type { YandexDiskService } from "../../src/yandex-disk/yandex-disk.service";
import { createAmoServiceMock } from "../mocks/amo.mock";
import { createCdekServiceMock } from "../mocks/cdek.mock";
import { createDbServiceMock } from "../mocks/db.mock";
import { createGoogleSheetsServiceMock } from "../mocks/google-sheets.mock";
import { createMailServiceMock } from "../mocks/mail.mock";
import { createTelegramServiceMock } from "../mocks/telegram.mock";
import { createYandexDiskServiceMock } from "../mocks/yadisk.mock";

export type TestApp = {
  app: ReturnType<typeof createApp>;
  container: AppContainer;
  config: Config;
  listen: (port?: number | string, hostname?: string) => Promise<Server<RealtimeSocketData>>;
  close: () => Promise<void>;
};

export async function createTestApp(
  overrides: {
    db?: DbService;
    googleSheets?: GoogleSheetsService;
    enableCors?: boolean;
    services?: ContainerOverrides;
  } = {},
): Promise<TestApp> {
  loadEnvFiles([".env.prod", ".env.dev", ".env.example"]);
  const config = new Config();

  const container = createContainer(config, {
    amo: createAmoServiceMock() as unknown as AmoService,
    cdek: createCdekServiceMock() as unknown as CdekService,
    mail: createMailServiceMock() as unknown as MailService,
    db: overrides.db ?? (createDbServiceMock() as unknown as DbService),
    googleSheets: overrides.googleSheets ?? (createGoogleSheetsServiceMock() as unknown as GoogleSheetsService),
    yandexDisk: createYandexDiskServiceMock() as unknown as YandexDiskService,
    telegram: createTelegramServiceMock() as unknown as TelegramService,
    cdekWebhookCheck: {} as CdekWebhookCheckService,
    deliveryPrice: {} as DeliveryPriceService,
    ...overrides.services,
  });

  await container.init();
  const app = createApp(container, { cors: overrides.enableCors ?? false });
  let server: Server<RealtimeSocketData> | undefined;

  return {
    app,
    container,
    config,
    async listen(port: number | string = 0, hostname = "127.0.0.1") {
      server = Bun.serve({
        port: Number(port),
        hostname,
        fetch: (req, srv) => container.realtime.upgrade(req, srv, () => app.fetch(req, srv)),
        websocket: container.realtime.websocket,
      });
      await container.bootstrap();
      return server;
    },
    async close() {
      server?.stop(true);
      await container.close();
    },
  };
}
