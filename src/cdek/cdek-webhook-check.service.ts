import { Config } from "../core/config";
import { Logger } from "../core/logger";
import type { Scheduler } from "../core/scheduler";
import { TelegramService } from "../telegram/telegram.service";
import { CdekService } from "./cdek.service";

export class CdekWebhookCheckService {
  private readonly logger = new Logger(CdekWebhookCheckService.name);

  private missingWebhooks?: string;

  constructor(
    private readonly config: Config,
    private readonly cdek: CdekService,
    private readonly telegram: TelegramService,
    private readonly scheduler?: Scheduler,
  ) {}

  onModuleInit() {
    void this.checkCdekWebhooks();
  }

  onApplicationBootstrap(): void {
    this.scheduler?.add("cdek_webhook_check", "*/10 * * * *", () => this.checkCdekWebhooks());
  }

  async checkCdekWebhooks() {
    try {
      const needed = [
        { url: `${this.config.get("BACKEND_BASE")}/cdek/webhook`, type: "ORDER_STATUS" },
        { url: `${this.config.get("BACKEND_BASE")}/cdek/webhook`, type: "PRINT_FORM" },
      ];

      const current = await this.cdek.client.getWebhooks();
      const missing = needed.filter(
        (need) => !current.some((curr) => curr.url === need.url && curr.type === need.type),
      );

      if (missing.length === 0) {
        this.missingWebhooks = undefined;
        return;
      }

      const missingMessage = missing.map((need) => `${need.type} - ${need.url}`).join("\n");

      if (this.missingWebhooks !== missingMessage) {
        this.missingWebhooks = missingMessage;
        this.logger.warn(`CDER_WEBHOOKS_CHECK, missing webhooks:${missing.length}`);
        await this.telegram.textToAdmin(`⚠️ СДЭК - вебхуки не найдены:\n${missingMessage}`);
      }
    } catch (error) {
      this.logger.error("Error checking CDEK webhooks:", error);
    }
  }
}
