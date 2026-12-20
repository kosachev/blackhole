import { Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Amo } from "@shevernitskiy/amo";
import { Cdek } from "cdek";

import { CdekService } from "../../cdek/cdek.service";
import { DbService } from "../../db/db.service";
import { GoogleSheetsService } from "../../google-sheets/google-sheets.service";
import { MailService } from "../../mail/mail.service";
import { PDFService } from "../../pdf/pdf.service";
import { TBankService } from "../../tbank/tbank.service";
import { TelegramService } from "../../telegram/telegram.service";
import { YandexDiskService } from "../../yandex-disk/yandex-disk.service";
import { YandexMetrikaService } from "../../yandex-metrika/yandex-metrika.service";
import { AmoService } from "../amo.service";

@Injectable()
export abstract class AbstractWebhook {
  protected readonly logger: Logger = new Logger(AmoService.name);
  protected readonly amo: Amo;
  protected readonly cdek: Cdek;

  constructor(
    protected readonly config: ConfigService,
    private readonly amo_service: AmoService,
    protected readonly cdek_service: CdekService,
    protected readonly telegram: TelegramService,
    protected readonly mail: MailService,
    protected readonly pdf: PDFService,
    protected readonly yadisk: YandexDiskService,
    protected readonly yametrika: YandexMetrikaService,
    protected readonly db: DbService,
    protected readonly googleSheets: GoogleSheetsService,
    protected readonly tbankService: TBankService,
  ) {
    this.amo = this.amo_service.client;
    this.cdek = this.cdek_service.client;
  }

  abstract handle(data: unknown): void | Promise<void>;
}
