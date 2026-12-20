import { Global, Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";

import { AnalyticsController } from "./analytics.controller";
import { UtmService } from "./utm.service";

@Global()
@Module({
  imports: [ConfigModule],
  providers: [UtmService],
  controllers: [AnalyticsController],
  exports: [UtmService],
})
export class AnalyticsModule {}
