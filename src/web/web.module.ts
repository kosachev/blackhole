import { ContactMergeService } from "./contact-merge.service";
import { DbUiAuthService } from "./db-ui-auth.service";
import { DbUiAuthGuard } from "./db-ui-auth.guard";
import { DbUiAuthController } from "./db-ui-auth.controller";
import { Module } from "@nestjs/common";
import { WebController } from "./web.controller";
import { StaticController } from "./static.controller";
import { PartialReturnService } from "./partial-return.service";
import { CdekPickupService } from "./cdek-pickup.service";
import { PrintPdfService } from "./print-pdf.service";
import { DeliveryPriceService } from "./delivery-price.service";
import { PVZPickerService } from "./pvz-picker.service";
import { PermitService } from "./permit.service";
import { AddressSanitizerService } from "./address-sanitizer.service";
import { ConfigModule } from "@nestjs/config";
import { CloneLeadService } from "./clone-lead.service";
import { FirstLeadInteractionService } from "./first-lead-interaction.service";
import { PaymentCancelService } from "./payment-cancel.service";
import { SmsUserScriptService } from "./sms.service";

import { DbUiController } from "./db-ui.controller";
import { DbUiService } from "./db-ui.service";

@Module({
  imports: [ConfigModule],
  providers: [
    DbUiAuthService,
    DbUiAuthGuard,
    DbUiService,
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
