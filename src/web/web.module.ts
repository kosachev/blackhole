import { Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";

import { DbUiAuthController } from "./db-ui/auth/db-ui-auth.controller";
import { DbUiAuthGuard } from "./db-ui/auth/db-ui-auth.guard";
import { DbUiAuthService } from "./db-ui/auth/db-ui-auth.service";
import { DbUiRealtimeService } from "./db-ui/db-ui-realtime.service";
import { DbUiController } from "./db-ui/db-ui.controller";
import { DbUiService } from "./db-ui/db-ui.service";
import { RealtimeModule } from "./realtime/realtime.module";
import { DeliveryPriceService } from "./shared/delivery-price.service";
import { StaticController } from "./static/static.controller";
import { AddressSanitizerService } from "./userscripts/services/address-sanitizer.service";
import { CdekPickupService } from "./userscripts/services/cdek-pickup.service";
import { CloneLeadService } from "./userscripts/services/clone-lead.service";
import { ContactMergeService } from "./userscripts/services/contact-merge.service";
import { FirstLeadInteractionService } from "./userscripts/services/first-lead-interaction.service";
import { PartialReturnService } from "./userscripts/services/partial-return.service";
import { PaymentCancelService } from "./userscripts/services/payment-cancel.service";
import { PermitService } from "./userscripts/services/permit.service";
import { PrintPdfService } from "./userscripts/services/print-pdf.service";
import { PVZPickerService } from "./userscripts/services/pvz-picker.service";
import { SmsUserScriptService } from "./userscripts/services/sms.service";
import { WebController } from "./userscripts/web.controller";

@Module({
  imports: [ConfigModule, RealtimeModule],
  providers: [
    DbUiAuthService,
    DbUiAuthGuard,
    DbUiService,
    DbUiRealtimeService,
    PartialReturnService,
    CdekPickupService,
    PrintPdfService,
    DeliveryPriceService,
    PVZPickerService,
    PermitService,
    AddressSanitizerService,
    CloneLeadService,
    ContactMergeService,
    FirstLeadInteractionService,
    PaymentCancelService,
    SmsUserScriptService,
  ],
  controllers: [DbUiAuthController, WebController, StaticController, DbUiController],
})
export class WebModule {}
