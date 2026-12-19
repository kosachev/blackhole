import { Global, Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";

import { AmoController } from "./amo.controller";
import { AmoService } from "./amo.service";
import { CallRequestService } from "./call-request.service";
import { ChatController } from "./chat/chat.controller";
import { LeadCreateService } from "./lead-create.service";
import { VisitReminderService } from "./visit-reminder.service";
import { LeadAddWebhook } from "./webhooks/lead-add.webhook";
import { LeadChangeWebhook } from "./webhooks/lead-change.webhook";
import { LeadStatusWebhook } from "./webhooks/lead-status.webhook";

@Global()
@Module({
  imports: [ConfigModule],
  providers: [
    AmoService,
    LeadStatusWebhook,
    LeadAddWebhook,
    LeadChangeWebhook,
    VisitReminderService,
    LeadCreateService,
    CallRequestService,
  ],
  controllers: [AmoController, ChatController],
  exports: [AmoService, LeadCreateService, CallRequestService],
})
export class AmoModule {}
