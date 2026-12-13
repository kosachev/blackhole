import { BadRequestException, Injectable, Logger, NotFoundException } from "@nestjs/common";
import { AMO } from "../amo/amo.constants";
import { AmoService } from "../amo/amo.service";
import { humanizeDuration, timestampToDateTimeString } from "../utils/timestamp.function";
import { UtmService } from "../analytics/utm.service";

export type RequestFirstTimeInteraction = {
  leadId: number;
  contactId?: number;
  entityType?: "leads" | "contacts";
  userName: string;
  userId: number;
  dateCreate: number;
  channel: string;
  source?: string;
  ym_client_id?: string;
};

const FIELD_MAP = {
  utm: AMO.CUSTOM_FIELD.AD_UTM,
  utm_yclid: AMO.CUSTOM_FIELD.AD_YD_YCLID,
  utm_campaign_name: AMO.CUSTOM_FIELD.AD_UTM_CAMPAIGN_NAME,
  utm_refferer: AMO.CUSTOM_FIELD.AD_UTM_REFFERER,
  utm_refferertype: AMO.CUSTOM_FIELD.AD_UTM_REFFERER_TYPE,
  utm_device_type: AMO.CUSTOM_FIELD.AD_DEVICE_TYPE,
  utm_region: AMO.CUSTOM_FIELD.AD_UTM_REGION,
  utm_source: AMO.CUSTOM_FIELD.AD_UTM_SOURCE,
  utm_group: AMO.CUSTOM_FIELD.AD_UTM_GROUP,
  utm_medium: AMO.CUSTOM_FIELD.AD_UTM_MEDIUM,
  utm_content: AMO.CUSTOM_FIELD.AD_UTM_CONTENT,
  utm_campaign: AMO.CUSTOM_FIELD.AD_UTM_CAMPAIGN,
  utm_term: AMO.CUSTOM_FIELD.AD_UTM_TERM,
  user_agent: AMO.CUSTOM_FIELD.AD_USER_AGENT,
} as const;

@Injectable()
export class FirstLeadInteractionService {
  protected readonly logger: Logger = new Logger(FirstLeadInteractionService.name);

  constructor(
    private readonly amo: AmoService,
    private readonly utmService: UtmService,
  ) {}

  async handler(data: RequestFirstTimeInteraction) {
    if (!Number.isFinite(data.dateCreate) || data.dateCreate >= Date.now()) {
      throw new BadRequestException("Invalid data");
    }

    if (!Number.isSafeInteger(data.leadId) || data.leadId <= 0) {
      throw new BadRequestException("Invalid leadId");
    }

    if (data.contactId !== undefined && (!Number.isSafeInteger(data.contactId) || data.contactId <= 0)) {
      throw new BadRequestException("Invalid contactId");
    }

    if (data.entityType !== undefined && data.entityType !== "leads" && data.entityType !== "contacts") {
      throw new BadRequestException("Invalid entityType");
    }

    const managers: readonly number[] = [AMO.USER.MANAGER1, AMO.USER.MANAGER2, AMO.USER.MANAGER3];
    const isManager = managers.includes(data.userId);

    const now = timestampToDateTimeString(Date.now());
    const tti = humanizeDuration(Date.now() - data.dateCreate);

    const tags_to_add = this.generateTags(data);
    const custom_fields_values = this.generateCustomFields(data);
    let text = `⏳ Первое взаимодействие: пользователь ${data.userName}, время ${now}, реакция ${tti}`;
    if (data.ym_client_id) text += `\nYM ClientID: ${data.ym_client_id}`;
    if (data.source) text += `\nИсточник: ${data.source}`;

    const target = await this.resolveTarget(data);
    const contactIdForUpdate =
      data.contactId ?? (target.entityType === "contacts" ? target.entityId : undefined);

    const updates: Promise<unknown>[] = [];

    if (target.isLead) {
      updates.push(
        this.amo.client.lead.updateLeadById(target.entityId, {
          tags_to_add,
          custom_fields_values,
          ...(isManager ? { responsible_user_id: data.userId } : {}),
        }),
      );
    }

    if (isManager && contactIdForUpdate !== undefined) {
      updates.push(
        this.amo.client.contact.updateContactById(contactIdForUpdate, {
          responsible_user_id: data.userId,
        }),
      );
    }

    updates.push(
      this.amo.client.note.addNotes(target.entityType, [
        {
          entity_id: target.entityId,
          note_type: "common",
          params: { text },
        },
      ]),
    );

    await Promise.all(updates);

    this.logger.log(
      `USERSCRIPT_FLI, lead_id: ${data.leadId}, user_name: ${data.userName}, tti: ${tti}, date_create: ${timestampToDateTimeString(data.dateCreate)}`,
    );
  }

  private async resolveTarget(
    data: RequestFirstTimeInteraction,
  ): Promise<
    | { entityType: "leads"; entityId: number; isLead: true }
    | { entityType: "contacts"; entityId: number; isLead: false }
  > {
    if (data.entityType === "contacts") {
      return { entityType: "contacts", entityId: data.contactId ?? data.leadId, isLead: false };
    }

    if (data.entityType === "leads") {
      return { entityType: "leads", entityId: data.leadId, isLead: true };
    }

    if (data.contactId === undefined || data.leadId !== data.contactId) {
      return { entityType: "leads", entityId: data.leadId, isLead: true };
    }

    const lead = await this.amo.client.lead.getLeadById(data.leadId).catch(() => null);
    if (lead) {
      return { entityType: "leads", entityId: data.leadId, isLead: true };
    }

    const contact = await this.amo.client.contact.getContactById(data.contactId).catch(() => null);
    if (contact) {
      this.logger.warn(
        `USERSCRIPT_FLI_ENTITY_MISMATCH, lead_id equals contact_id: ${data.leadId}, note target: contacts/${data.contactId}`,
      );
      return { entityType: "contacts", entityId: data.contactId, isLead: false };
    }

    throw new NotFoundException("Lead and contact not found");
  }

  private generateTags(data: RequestFirstTimeInteraction): { id: number }[] {
    const tags = [];
    if (data.channel === "whatsapp") tags.push(AMO.TAG.WHATSAPP);
    if (data.source === "gerdacollection") tags.push(AMO.TAG.TILDA);
    if (data.source === "Gerda") tags.push(AMO.TAG.SITE);

    return tags.map((item) => ({ id: item }));
  }

  private generateCustomFields(data: RequestFirstTimeInteraction) {
    const now = timestampToDateTimeString(Date.now());

    const customFields: { field_id: number; values: { value: string }[] }[] = [
      {
        field_id: AMO.CUSTOM_FIELD.FIRST_TIME_INTERACTION,
        values: [{ value: now }],
      },
    ];

    if (data.ym_client_id) {
      customFields.push({
        field_id: AMO.CUSTOM_FIELD.AD_YM_CLIENT_ID,
        values: [{ value: data.ym_client_id }],
      });

      const utm = this.utmService.get(data.ym_client_id);

      let device_type: string | undefined;

      if (utm) {
        for (const item of utm.split("&")) {
          const [key, value] = item.split("=");
          if (key in FIELD_MAP) {
            if (key === "utm_device_type") {
              device_type = value;
              continue;
            }

            if (key === "user_agent" && device_type === undefined) {
              device_type = value.includes("Mobile") ? "mobile" : "desktop";
            }

            customFields.push({
              field_id: FIELD_MAP[key],
              values: [{ value: decodeURIComponent(value) }],
            });
          }
        }
      }

      if (device_type) {
        customFields.push({
          field_id: AMO.CUSTOM_FIELD.AD_DEVICE_TYPE,
          values: [{ value: device_type }],
        });
      }
    }

    return customFields;
  }
}
