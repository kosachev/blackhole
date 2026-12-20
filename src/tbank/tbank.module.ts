import { Global, Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";

import { TelegramModule } from "../telegram/telegram.module";
import { TBankReceiptStatusCheckService } from "./tbank-receipt-status-check.service";
import { TBankController } from "./tbank.controller";
import { TBankService } from "./tbank.service";
import { NotificationPaymentWebhook } from "./webhooks/notification-payment.webhook";

@Global()
@Module({
  imports: [ConfigModule, TelegramModule],
  providers: [TBankService, NotificationPaymentWebhook, TBankReceiptStatusCheckService],
  controllers: [TBankController],
  exports: [TBankService, TBankReceiptStatusCheckService],
})
export class TBankModule {}
