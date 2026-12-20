import { Global, Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";

import { CdekDeltaService } from "./cdek-delta.service";
import { CdekPvzCheckService } from "./cdek-pvz-check.service";
import { CdekRegistryCheckService } from "./cdek-registry-check.service";
import { CdekStuckCheckService } from "./cdek-stuck-check.service";
import { CdekWebhookCheckService } from "./cdek-webhook-check.service";
import { CdekController } from "./cdek.controller";
import { CdekService } from "./cdek.service";
import { DownloadPhotoWebhook } from "./webhooks/download-photo.webhook";
import { OrderStatusWebhook } from "./webhooks/order-status.webhook";
import { PrealertCloseWebhook } from "./webhooks/prealert-close.webhook";
import { PrintFormWebhook } from "./webhooks/print-form.webhook";

@Global()
@Module({
  imports: [ConfigModule],
  providers: [
    CdekService,
    CdekDeltaService,
    OrderStatusWebhook,
    DownloadPhotoWebhook,
    PrealertCloseWebhook,
    PrintFormWebhook,
    CdekPvzCheckService,
    CdekRegistryCheckService,
    CdekStuckCheckService,
    CdekWebhookCheckService,
  ],
  controllers: [CdekController],
  exports: [CdekService, CdekDeltaService, CdekStuckCheckService],
})
export class CdekModule {}
