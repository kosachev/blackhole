import { Config } from "../core/config";
import { Logger } from "../core/logger";
import type { Scheduler } from "../core/scheduler";
import { DbService } from "../db/db.service";
import type { SmsProviderName } from "../db/sms.table";
import { GoogleSheetsService } from "../google-sheets/google-sheets.service";
import { TelegramService } from "../telegram/telegram.service";
import { stringDate } from "../utils/timestamp.function";
import { SmsGatewayProvider } from "./providers/gateway.provider";
import { RedSmsProvider } from "./providers/redsms.provider";

export { describeRedSmsStatus, isRedSmsPendingStatus, SMS_STATUS_DESCRIPTION } from "./providers/redsms.provider";

const FALLBACK_ALERT_COOLDOWN_MS = 10 * 60 * 1000;
const SMS_RETENTION_LIMIT = 1000;

export type SendSmsParams = {
  leadId: number;
  to: string;
  text: string;
  contactId?: number;
  contactName?: string;
  provider?: SmsProviderName;
};

export type SendSmsResult = {
  uuid: string;
  provider: SmsProviderName;
};

export function normalizePhone(raw: unknown): string {
  const value = String(raw ?? "").trim();
  if (!/^[+\d\s().-]+$/.test(value)) return "";
  let digits = value.replace(/\D/g, "");
  if (digits.length === 11 && digits[0] === "8") digits = "7" + digits.slice(1);
  else if (digits.length === 10 && !value.startsWith("+")) digits = "7" + digits;
  return /^[1-9]\d{9,14}$/.test(digits) ? "+" + digits : "";
}

export class SmsService {
  protected readonly logger: Logger = new Logger(SmsService.name);
  readonly gateway: SmsGatewayProvider;
  readonly redsms: RedSmsProvider;
  private lastFallbackAlertAt = 0;

  constructor(
    private readonly config: Config,
    private readonly db: DbService,
    private readonly googleSheets: GoogleSheetsService,
    private readonly telegram: TelegramService,
    private readonly scheduler?: Scheduler,
  ) {
    this.gateway = new SmsGatewayProvider(this.config);
    this.redsms = new RedSmsProvider(this.config);
  }

  onApplicationBootstrap(): void {
    this.scheduler?.add("sms_cleanup", "0 4 * * *", () => this.pruneOldSms());
  }

  pruneOldSms(limit = SMS_RETENTION_LIMIT): number {
    const deleted = this.db.sms.prune(limit);
    if (deleted > 0) {
      this.logger.log(`SMS_CLEANUP, deleted: ${deleted}`);
    }
    return deleted;
  }

  async send(params: SendSmsParams): Promise<SendSmsResult> {
    const requested = params.provider ?? "gateway";

    if (requested === "gateway" && this.gateway.isConfigured()) {
      try {
        const result = await this.gateway.send(params.to, params.text);
        this.saveOutgoing(params, "gateway", result.uuid);
        this.logger.log(
          `USERSCRIPT_SMS, provider: gateway, lead_id: ${params.leadId}, uuid: ${result.uuid}, to: ${params.to}, state: ${result.state}`,
        );
        return { uuid: result.uuid, provider: "gateway" };
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        this.logger.warn(`SMS_GATEWAY_FALLBACK, lead_id: ${params.leadId}, to: ${params.to}, reason: ${reason}`);
        this.notifyGatewayFallback(reason);
      }
    }

    const result = await this.redsms.send(params.to, params.text);
    this.saveOutgoing(params, "redsms", result.uuid);
    this.logger.log(
      `USERSCRIPT_SMS, provider: redsms, lead_id: ${params.leadId}, uuid: ${result.uuid}, to: ${params.to}, status: ${result.status}`,
    );
    return { uuid: result.uuid, provider: "redsms" };
  }

  async recordSpending(description: string, amount: number, date: Date): Promise<void> {
    try {
      this.db.spendings.addSpendings([{ date: Math.floor(date.getTime() / 1000), description, amount }]);
    } catch (error) {
      this.logger.error(`SMS_SPENDINGS_DB_ERROR, description: ${description}, error: ${error.message}`, error.stack);
    }

    await this.googleSheets.spendings
      .addSpendings([{ date: stringDate(date), description, amount }])
      .catch((error) =>
        this.logger.error(`SMS_SPENDINGS_GS_ERROR, description: ${description}, error: ${error.message}`, error.stack),
      );
  }

  private saveOutgoing(params: SendSmsParams, provider: SmsProviderName, messageId: string): void {
    this.db.sms.add({
      message_id: messageId,
      provider,
      phone: params.to,
      text: params.text,
      lead_id: params.leadId,
      contact_id: params.contactId ?? null,
      contact_name: params.contactName ?? "",
      status: "pending",
      created_at: Date.now(),
    });
  }

  private notifyGatewayFallback(reason: string): void {
    const now = Date.now();
    if (now - this.lastFallbackAlertAt < FALLBACK_ALERT_COOLDOWN_MS) return;
    this.lastFallbackAlertAt = now;

    const text = `⚠️ SMS шлюз недоступен (${reason}). Отправка переключена на REDSMS.`;
    void this.telegram
      .textToAdmin(text)
      .catch((error) => this.logger.error(`SMS_GATEWAY_ALERT_ERROR, error: ${error.message}`, error.stack));
  }
}
