import { LRUCache } from "lru-cache";

import { AmoService } from "../../amo/amo.service";
import { Config } from "../../core/config";
import { Logger } from "../../core/logger";
import { DbService } from "../../db/db.service";
import { MailService } from "../../mail/mail.service";
import { TelegramService } from "../../telegram/telegram.service";
import { humanizeDuration } from "../../utils/timestamp.function";
import { normalizePhone, SmsService } from "../sms.service";

export type GatewayWebhookPayload = {
  event?: string;
  payload?: {
    messageId?: string;
    phoneNumber?: string;
    sender?: string;
    recipient?: string;
    message?: string;
    simNumber?: number;
    sentAt?: string;
    deliveredAt?: string;
    failedAt?: string;
    receivedAt?: string;
    reason?: string;
  };
};

function escapeHtml(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

function parseEventTime(raw?: string): number | null {
  if (!raw) return null;
  const parsed = Date.parse(raw);
  return Number.isFinite(parsed) ? parsed : null;
}

export class GatewayWebhook {
  protected readonly logger: Logger = new Logger(GatewayWebhook.name);
  private readonly receivedDedup = new LRUCache<string, true>({ max: 100 });

  constructor(
    private readonly config: Config,
    private readonly amo: AmoService,
    private readonly sms: SmsService,
    private readonly db: DbService,
    private readonly telegram: TelegramService,
    private readonly mail: MailService,
  ) {}

  async handle(data: GatewayWebhookPayload): Promise<void> {
    const event = data?.event;
    const payload = data?.payload;

    if (!event || !payload) {
      this.logger.warn("SMS_GATEWAY_WEBHOOK, missing event or payload");
      return;
    }

    switch (event) {
      case "sms:sent":
        this.logger.log(`SMS_GATEWAY_WEBHOOK, event: sms:sent, id: ${payload.messageId ?? "unknown"}`);
        return;
      case "sms:delivered":
        await this.handleDelivered(payload);
        return;
      case "sms:failed":
        await this.handleFailed(payload);
        return;
      case "sms:received":
        await this.handleReceived(payload);
        return;
      default:
        this.logger.warn(`SMS_GATEWAY_WEBHOOK, unsupported event: ${event}`);
    }
  }

  private async handleDelivered(payload: NonNullable<GatewayWebhookPayload["payload"]>): Promise<void> {
    const messageId = payload.messageId;
    if (!messageId) {
      this.logger.warn("SMS_GATEWAY_WEBHOOK, sms:delivered without messageId");
      return;
    }

    const row = this.db.sms.getByMessageId("gateway", messageId);
    if (!row) {
      this.logger.warn(`SMS_GATEWAY_WEBHOOK, unknown messageId: ${messageId}`);
      return;
    }

    if (!this.db.sms.markFinalStatus("gateway", messageId, "delivered")) {
      return;
    }

    const deliveredMs = parseEventTime(payload.deliveredAt) ?? Date.now();
    const duration = humanizeDuration(deliveredMs - row.created_at);
    const simPart = payload.simNumber ? `SIM ${payload.simNumber}` : "";
    const meta = ["шлюз", simPart, duration].filter(Boolean).join(", ");
    const text = `✅ SMS доставлено (${meta})\nТекст: ${row.text}`;

    try {
      await this.amo.client.note.addNotes("leads", [
        {
          entity_id: row.lead_id,
          note_type: "common",
          params: { text },
        },
      ]);
      this.logger.log(`SMS_GATEWAY_WEBHOOK, lead_id: ${row.lead_id}, id: ${messageId}, status: delivered`);
    } catch (error) {
      this.logger.error(
        `SMS_GATEWAY_WEBHOOK_NOTE_ERROR, lead_id: ${row.lead_id}, id: ${messageId}, error: ${error.message}`,
        error.stack,
      );
    }

    await this.sms.recordSpending("СМС (Шлюз)", 0, new Date(deliveredMs));
  }

  private async handleFailed(payload: NonNullable<GatewayWebhookPayload["payload"]>): Promise<void> {
    const messageId = payload.messageId;
    if (!messageId) {
      this.logger.warn("SMS_GATEWAY_WEBHOOK, sms:failed without messageId");
      return;
    }

    const row = this.db.sms.getByMessageId("gateway", messageId);
    if (!row) {
      this.logger.warn(`SMS_GATEWAY_WEBHOOK, unknown messageId: ${messageId}`);
      return;
    }

    if (!this.db.sms.markFinalStatus("gateway", messageId, "failed")) {
      return;
    }

    const failedMs = parseEventTime(payload.failedAt) ?? Date.now();
    const duration = humanizeDuration(failedMs - row.created_at);
    const simPart = payload.simNumber ? `SIM ${payload.simNumber}` : "";
    const meta = ["шлюз", simPart, duration].filter(Boolean).join(", ");
    const reason = payload.reason?.trim() || "неизвестная ошибка";
    const noteText = `❌ SMS не доставлено (${meta})\nПричина: ${reason}\nТекст: ${row.text}`;

    try {
      await this.amo.client.note.addNotes("leads", [
        {
          entity_id: row.lead_id,
          note_type: "common",
          params: { text: noteText },
        },
      ]);
      this.logger.log(
        `SMS_GATEWAY_WEBHOOK, lead_id: ${row.lead_id}, id: ${messageId}, status: failed, reason: ${reason}`,
      );
    } catch (error) {
      this.logger.error(
        `SMS_GATEWAY_WEBHOOK_NOTE_ERROR, lead_id: ${row.lead_id}, id: ${messageId}, error: ${error.message}`,
        error.stack,
      );
    }

    const tgLines = [
      "❌ <b>SMS не доставлено</b> (шлюз)",
      `👤 ${this.buildLeadLink(row.lead_id, row.contact_name)}`,
      `📞 ${escapeHtml(row.phone)}`,
      `Причина: ${escapeHtml(reason)}`,
    ];

    try {
      await this.telegram.textToManager(tgLines.join("\n"));
    } catch (error) {
      this.logger.error(`SMS_GATEWAY_WEBHOOK_TG_ERROR, id: ${messageId}, error: ${error.message}`, error.stack);
    }
  }

  private async handleReceived(payload: NonNullable<GatewayWebhookPayload["payload"]>): Promise<void> {
    const rawPhone = String(payload.phoneNumber ?? payload.sender ?? "").trim();
    const message = typeof payload.message === "string" ? payload.message : "";

    if (!rawPhone || !message) {
      this.logger.warn("SMS_GATEWAY_WEBHOOK, sms:received without phone or message");
      return;
    }

    if (payload.messageId) {
      if (this.receivedDedup.has(payload.messageId)) {
        this.logger.log(`SMS_GATEWAY_WEBHOOK, duplicate sms:received ignored, id: ${payload.messageId}`);
        return;
      }
      this.receivedDedup.set(payload.messageId, true);
    }

    const phone = normalizePhone(rawPhone);
    const displayPhone = phone || rawPhone;
    const lastOut = phone ? this.db.sms.findLastByPhone(phone) : null;

    const sendNote = async () => {
      if (!lastOut) {
        this.logger.log(`SMS_GATEWAY_RECEIVED, unmatched, from: ${displayPhone}`);
        return;
      }

      const simPart = payload.simNumber ? `, SIM ${payload.simNumber}` : "";
      const noteText = `📩 Входящее SMS от ${displayPhone} (шлюз${simPart})\n${message}`;
      try {
        await this.amo.client.note.addNotes("leads", [
          {
            entity_id: lastOut.lead_id,
            note_type: "common",
            params: { text: noteText },
          },
        ]);
        this.logger.log(`SMS_GATEWAY_RECEIVED, lead_id: ${lastOut.lead_id}, from: ${displayPhone}`);
      } catch (error) {
        this.logger.error(
          `SMS_GATEWAY_RECEIVED_NOTE_ERROR, lead_id: ${lastOut.lead_id}, error: ${error.message}`,
          error.stack,
        );
      }
    };

    const sendTelegram = async () => {
      const tgLines = ["💬 <b>СМС</b>"];
      if (lastOut) {
        tgLines.push(`👤 ${this.buildLeadLink(lastOut.lead_id, lastOut.contact_name)}`);
      }
      tgLines.push(`📞 ${escapeHtml(displayPhone)}`);
      if (lastOut?.text) {
        tgLines.push(`← ${escapeHtml(lastOut.text)}`);
      }
      tgLines.push(`→ ${escapeHtml(message)}`);

      try {
        await this.telegram.textToManager(tgLines.join("\n"));
      } catch (error) {
        this.logger.error(`SMS_GATEWAY_RECEIVED_TG_ERROR, from: ${displayPhone}, error: ${error.message}`, error.stack);
      }
    };

    const sendEmail = async () => {
      try {
        await this.mail.incomingSms({
          phone: displayPhone,
          message,
          receivedAt: payload.receivedAt,
          simNumber: payload.simNumber,
          messageId: payload.messageId,
        });
      } catch (error) {
        this.logger.error(
          `SMS_GATEWAY_RECEIVED_MAIL_ERROR, from: ${displayPhone}, error: ${error.message}`,
          error.stack,
        );
      }
    };

    await Promise.allSettled([sendNote(), sendTelegram(), sendEmail()]);
  }

  private buildLeadLink(leadId: number, contactName: string): string {
    const domain = this.config.get<string>("AMO_DOMAIN");
    const label = escapeHtml(contactName.trim() || `Сделка #${leadId}`);
    return `<a href="https://${domain}/leads/detail/${leadId}">${label}</a>`;
  }
}
