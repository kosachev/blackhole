import { type MiddlewareConsumer, Module, type NestModule } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { ScheduleModule } from "@nestjs/schedule";
import { AmoModule } from "./amo/amo.module";
import { CdekModule } from "./cdek/cdek.module";
import { CronModule } from "./cron/cron.module";
import { DbModule } from "./db/db.module";
import { GoogleSheetsModule } from "./google-sheets/google-sheets.module";
import { MailModule } from "./mail/mail.module";
import { WebModule } from "./web/web.module";
import { PDFModule } from "./pdf/pdf.module";
import { TelegramModule } from "./telegram/telegram.module";
import { YandexDiskModule } from "./yandex-disk/yandex-disk.module";
import { YandexMetrikaModule } from "./yandex-metrika/yandex-metrika.module";
import { LogViewerModule } from "./log-viewer/log-viewer.module";
import { LoggerMiddleware } from "./utils/logger.middleware";
import { PostModule } from "./post/post.module";
import { TildaModule } from "./tilda/tilda.module";
import { AnalyticsModule } from "./analytics/analytics.module";
import { TBankModule } from "./tbank/tbank.module";
import { SmsModule } from "./sms/sms.module";
import { RealtimeModule } from "./web/realtime/realtime.module";

@Module({
  imports: [
    CdekModule,
    AmoModule,
    ScheduleModule.forRoot(),
    ConfigModule.forRoot({
      envFilePath: [".env.prod", ".env.dev", ".env.example"],
      isGlobal: true,
    }),
    TildaModule,
    TBankModule,
    SmsModule,
    AnalyticsModule,
    TelegramModule,
    CronModule,
    MailModule,
    YandexDiskModule,
    YandexMetrikaModule,
    PDFModule,
    DbModule,
    RealtimeModule,
    GoogleSheetsModule,
    WebModule,
    PostModule,
    LogViewerModule,
  ],
  controllers: [],
  providers: [],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(LoggerMiddleware).forRoutes("*");
  }
}
