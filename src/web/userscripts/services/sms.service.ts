import { BadRequestException, InternalServerErrorException } from "../../../core/http";
import { Logger } from "../../../core/logger";
import type { SmsProviderName } from "../../../db/sms.table";
import { normalizePhone, type SendSmsResult, SmsService } from "../../../sms/sms.service";

export type RequestSms = {
  lead_id: number;
  phone: string;
  text: string;
  contact_id?: number;
  contact_name?: string;
  provider?: SmsProviderName;
};

export class SmsUserScriptService {
  protected readonly logger: Logger = new Logger(SmsUserScriptService.name);

  constructor(private readonly sms: SmsService) {}

  async handler(data: RequestSms): Promise<SendSmsResult> {
    const phone = normalizePhone(data?.phone);
    const text = (data?.text ?? "").trim();
    const provider = data?.provider;

    if (
      !Number.isFinite(data?.lead_id) ||
      data.lead_id <= 0 ||
      !phone ||
      !text ||
      (provider !== undefined && provider !== "gateway" && provider !== "redsms")
    ) {
      throw new BadRequestException("Invalid data");
    }

    const contactId =
      Number.isSafeInteger(data?.contact_id) && (data.contact_id as number) > 0 ? data.contact_id : undefined;
    const contactName = typeof data?.contact_name === "string" ? data.contact_name.trim() : "";

    try {
      return await this.sms.send({
        leadId: data.lead_id,
        to: phone,
        text,
        contactId,
        contactName,
        provider,
      });
    } catch (error) {
      this.logger.error(
        `USERSCRIPT_SMS_ERROR, lead_id: ${data.lead_id}, to: ${phone}, error: ${error.message}`,
        error.stack,
      );
      throw new InternalServerErrorException(error.message);
    }
  }
}
