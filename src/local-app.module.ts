import { Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";

import { DbModule } from "./db/db.module";
import { DbUiAuthController } from "./web/db-ui/auth/db-ui-auth.controller";
import { DbUiAuthGuard } from "./web/db-ui/auth/db-ui-auth.guard";
import { DbUiAuthService } from "./web/db-ui/auth/db-ui-auth.service";
import { DbUiRealtimeService } from "./web/db-ui/db-ui-realtime.service";
import { DbUiController } from "./web/db-ui/db-ui.controller";
import { DbUiService } from "./web/db-ui/db-ui.service";
import { RealtimeModule } from "./web/realtime/realtime.module";
import { DeliveryPriceService } from "./web/shared/delivery-price.service";
import { StaticController } from "./web/static/static.controller";

// Local reports require neither production configuration nor external integrations.
@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, envFilePath: [".env.dev"], expandVariables: false }),
    DbModule,
    RealtimeModule,
  ],
  controllers: [DbUiAuthController, DbUiController, StaticController],
  providers: [
    DbUiAuthService,
    DbUiAuthGuard,
    DbUiService,
    DbUiRealtimeService,
    { provide: DeliveryPriceService, useValue: { getCdekPriceAddition: () => 0 } },
  ],
})
export class LocalAppModule {}
