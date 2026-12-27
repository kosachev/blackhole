import { AmoService } from "../../amo/amo.service";
import { Logger } from "../../core/logger";
import { DbService } from "../../db/db.service";
import { humanizeDuration } from "../../utils/timestamp.function";
import { describeRedSmsStatus, isRedSmsPendingStatus } from "../providers/redsms.provider";
import { SmsService } from "../sms.service";

export type RedSmsWebhookData = {
  uuid?: string;
  status?: string;
  status_time?: string | number;
  errCode?: string | number;
  to?: string;
  from?: string;
  text?: string;
  operator?: string;
  pool_operator_name?: string;
  price?: string | number;
};

export class StatusWebhook {
  protected readonly logger: Logger = new Logger(StatusWebhook.name);

  constructor(
    private readonly amo: AmoService,
    private readonly sms: SmsService,
    private readonly db: DbService,
  ) {}

  async handle(data: RedSmsWebhookData): Promise<void> {
    const uuid = data?.uuid;
    const status = data?.status;

    if (!uuid || !status) {
      this.logger.warn("REDSMS_WEBHOOK, no uuid or status in payload");
      return;
    }

    if (isRedSmsPendingStatus(status)) {
      this.logger.log(`REDSMS_WEBHOOK, uuid: ${uuid}, status: ${status}`);
      return;
    }

    const row = this.db.sms.getByMessageId("redsms", uuid);
    if (!row) {
      this.logger.warn(`REDSMS_WEBHOOK, unknown uuid: ${uuid}, to: ${data.to}`);
      return;
    }

    if (!this.db.sms.markFinalStatus("redsms", uuid, status)) {
      return;
    }

    const statusTime = +data.status_time || Math.round(Date.now() / 1000);
    const duration = humanizeDuration(statusTime * 1000 - row.created_at);
    const errCode = +data.errCode || 0;
    const operator = (data.operator || data.pool_operator_name || "").replaceAll('"', "").trim();
    const meta = ["REDSMS", operator, duration].filter(Boolean).join(", ");

    const text =
      status === "delivered"
        ? `✅ SMS доставлено (${meta})\nТекст: ${row.text}`
        : `❌ SMS: ${describeRedSmsStatus(status)} (${status})${errCode ? `, код ${errCode}` : ""} (${meta})`;

    try {
      await this.amo.client.note.addNotes("leads", [
        {
          entity_id: row.lead_id,
          note_type: "common",
          params: { text },
        },
      ]);

      this.logger.log(`REDSMS_WEBHOOK, lead_id: ${row.lead_id}, uuid: ${uuid}, status: ${status}, note: ${text}`);
    } catch (error) {
      this.logger.error(
        `REDSMS_WEBHOOK_ERROR, lead_id: ${row.lead_id}, uuid: ${uuid}, status: ${status}, error: ${error.message}`,
        error.stack,
      );
    }

    const description = operator ? `СМС ${operator} (REDSMS)` : "СМС (REDSMS)";
    await this.sms.recordSpending(description, +data.price || 0, new Date(statusTime * 1000));
  }
}
