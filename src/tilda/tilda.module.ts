import { Global, Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";

import { TildaController } from "./tilda.controller";
import { TildaService } from "./tilda.service";

@Global()
@Module({
  imports: [ConfigModule],
  providers: [TildaService],
  controllers: [TildaController],
  exports: [TildaService],
})
export class TildaModule {}
