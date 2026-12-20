import { Global, Module } from "@nestjs/common";

import { TelegramController } from "./telegram.controller";
import { TelegramService } from "./telegram.service";

@Global()
@Module({
  providers: [TelegramService],
  controllers: [TelegramController],
  exports: [TelegramService],
})
export class TelegramModule {}
