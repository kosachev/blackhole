import { BACKEND_BASE_URL, card, contactId, fieldValue, mainUserId } from "../common";
import { AMO } from "../../../src/amo/amo.constants";

type RequestData = {
  leadId: number;
  contactId?: number;
  entityType: "leads" | "contacts";
  userName: string;
  userId: number;
  dateCreate: number;
  channel: string;
  source?: string;
  ym_client_id?: string;
};

const userSourcePattern =
  // oxlint-disable-next-line no-useless-escape
  /Обращение\s+с\s+сайта\s+(?<site>[^,]+?)(?:[,\.\s]*клиент[:\s-]*(?<client>\d+))/u;

import { Plugin } from "./plugin";

export class FirstLeadInteraction extends Plugin {
  readonly BACKEND_URL = `${BACKEND_BASE_URL}/web/first_lead_interaction`;

  constructor(
    lead_id: number,
    private readonly entityType: "leads" | "contacts" = "leads",
  ) {
    super(lead_id);
    console.debug("FIRST LEAD INTERACTION LOADED", lead_id);

    this.check();
  }

  destructor() {
    console.debug("FIRST LEAD INTERACTION DESTRUCTOR", this.lead_id);
  }

  check() {
    if (this.entityType === "leads") {
      const fti = fieldValue(AMO.CUSTOM_FIELD.FIRST_TIME_INTERACTION);
      if (fti !== "") return;
    } else {
      const responsible_id = mainUserId();
      if (
        responsible_id !== "" &&
        responsible_id !== "0" &&
        responsible_id !== AMO.USER.ADMIN.toString()
      ) {
        return;
      }
    }

    const dateCreate =
      Math.floor(
        card().notes.notes.models.filter(
          (item) => item.attributes.type === 1 && item.attributes.object_type.code === "event",
        )[0]?.attributes?.date_create,
      ) * 1000;
    console.debug("FIRST LEAD INTERACTION date create", dateCreate);

    if (isNaN(dateCreate)) return;
    if (card().user.id == AMO.USER.ADMIN) {
      console.debug("FIRST LEAD INTERACTION, ADMIN USER, SKIP ");
      return;
    }

    const userSourceMessage = Array.from(
      document.querySelectorAll(".feed-note__message_paragraph").values(),
    )
      .find((item) => item.textContent?.match(userSourcePattern) !== null)
      ?.textContent.match(userSourcePattern);

    const card_id = Number(card()?.id);
    const entity_id =
      Number.isSafeInteger(card_id) && card_id > 0 ? card_id : this.lead_id;
    const raw_contact_id =
      this.entityType === "contacts" ? entity_id : Number(contactId().val());
    const contact_id =
      Number.isSafeInteger(raw_contact_id) && raw_contact_id > 0 ? raw_contact_id : undefined;
    const data = {
      leadId: entity_id,
      ...(contact_id !== undefined ? { contactId: contact_id } : {}),
      entityType: this.entityType,
      userName: card().user.name,
      userId: card().user.id,
      dateCreate,
      channel: userSourceMessage?.groups?.site ? "whatsapp" : "unknown",
      source: userSourceMessage?.groups?.site,
      ym_client_id: userSourceMessage?.groups?.client,
    } satisfies RequestData;

    this.sendRequest(data);
  }

  async sendRequest(data: RequestData) {
    console.debug("SEND DATA FIRST LEAD INTERACTION", data);

    try {
      const res = await fetch(this.BACKEND_URL, {
        method: "POST",
        headers: { "Content-type": "application/json" },
        body: JSON.stringify(data),
      });

      if (!res.ok) {
        throw Error("FIRST LEAD INTERACTION ERROR, failed send data to backend");
      }
    } catch (err) {
      console.error("FIRST LEAD INTERACTION ERROR", err);
    }
  }
}
