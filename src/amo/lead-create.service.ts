import type { CustomFieldsValue, Tag } from "@shevernitskiy/amo";

import { background } from "../core/background";
import { Config } from "../core/config";
import { BadRequestException, InternalServerErrorException } from "../core/http";
import { Logger } from "../core/logger";
import { TelegramService } from "../telegram/telegram.service";
import { AMO } from "./amo.constants";
import { AmoService } from "./amo.service";
import type { RequestAddCatalogElement, RequestUpdateCatalogElement } from "./amo.types";
import { LeadHelper } from "./helpers/lead.helper";

export type Good = {
  name: string;
  sku: string;
  price: number;
  quantity: number;
  weight?: number;
};

export type Order = {
  name: string;
  number?: number;
  responsible_user?: "ADMIN" | "MANAGER1" | "MANAGER2";
  delivery_type?: "PICKUP" | "COURIER_OUTSIDE_MKAD" | "COURIER" | "CDEK" | "POST";
  delivery_cost?: number;
  comment?: string;
  tag?: ("SITE" | "TILDA")[];
  location?: {
    city?: string;
    street?: string;
    house?: string;
    apartment?: string;
    zip?: string;
  };
  client: {
    name: string;
    phone: string;
    email?: string;
    tz?: string;
  };
  goods: Good[];
  ad?: {
    utm?: string;
    ym_counter?: string;
    ym_client_id?: string;
    yclid?: string;
    first_visit?: string;
    utm_campaign_name?: string;
    utm_refferer?: string;
    utm_refferertype?: string;
    device_type?: string;
    utm_region?: string;
    utm_source?: string;
    utm_group?: string;
    utm_medium?: string;
    utm_content?: string;
    utm_campaign?: string;
    utm_term?: string;
    user_agent?: string;
  };
};

const DELIVERY_TYPE_MAP = {
  PICKUP: "Самовывоз",
  COURIER_OUTSIDE_MKAD: "Курьером (Московская область)",
  COURIER: "Курьером (в пределах МКАД)",
  CDEK: "Экспресс по России",
  POST: "Почта России",
} as const;

const TAG_MAP = {
  SITE: AMO.TAG.SITE,
  TILDA: AMO.TAG.TILDA,
} as const;

const RESPONSIBLE_USER_MAP = {
  ADMIN: AMO.USER.ADMIN,
  MANAGER1: AMO.USER.MANAGER1,
  MANAGER2: AMO.USER.MANAGER2,
} as const;

const FIELD_MAP = {
  number: AMO.CUSTOM_FIELD.ORDER_ID,
  delivery_type: AMO.CUSTOM_FIELD.DELIVERY_TYPE,
  delivery_cost: AMO.CUSTOM_FIELD.DELIVERY_COST,
  comment: AMO.CUSTOM_FIELD.COMMENT_CLIENT,

  // location
  city: AMO.CUSTOM_FIELD.CITY,
  street: AMO.CUSTOM_FIELD.STREET,
  house: AMO.CUSTOM_FIELD.BUILDING,
  apartment: AMO.CUSTOM_FIELD.FLAT,
  zip: AMO.CUSTOM_FIELD.INDEX,

  // client
  phone: AMO.CONTACT.PHONE,
  email: AMO.CONTACT.EMAIL,
  tz: AMO.CONTACT.TZ,
  client_city: AMO.CONTACT.CITY,
  client_address: AMO.CONTACT.ADDRESS,

  // ad
  utm: AMO.CUSTOM_FIELD.AD_UTM,
  ym_counter: AMO.CUSTOM_FIELD.AD_COUNTER,
  ym_client_id: AMO.CUSTOM_FIELD.AD_YM_CLIENT_ID,
  yclid: AMO.CUSTOM_FIELD.AD_YD_YCLID,
  first_visit: AMO.CUSTOM_FIELD.AD_FIRST_VISIT,
  utm_campaign_name: AMO.CUSTOM_FIELD.AD_UTM_CAMPAIGN_NAME,
  utm_refferer: AMO.CUSTOM_FIELD.AD_UTM_REFFERER,
  utm_refferertype: AMO.CUSTOM_FIELD.AD_UTM_REFFERER_TYPE,
  device_type: AMO.CUSTOM_FIELD.AD_DEVICE_TYPE,
  utm_region: AMO.CUSTOM_FIELD.AD_UTM_REGION,
  utm_source: AMO.CUSTOM_FIELD.AD_UTM_SOURCE,
  utm_group: AMO.CUSTOM_FIELD.AD_UTM_GROUP,
  utm_medium: AMO.CUSTOM_FIELD.AD_UTM_MEDIUM,
  utm_content: AMO.CUSTOM_FIELD.AD_UTM_CONTENT,
  utm_campaign: AMO.CUSTOM_FIELD.AD_UTM_CAMPAIGN,
  utm_term: AMO.CUSTOM_FIELD.AD_UTM_TERM,
  user_agent: AMO.CUSTOM_FIELD.AD_USER_AGENT,

  // goods
  sku: AMO.CATALOG.CUSTOM_FIELD.SKU,
  price: AMO.CATALOG.CUSTOM_FIELD.PRICE,
  quantity: AMO.CATALOG.CUSTOM_FIELD.QUANTITY,
  weight: AMO.CATALOG.CUSTOM_FIELD.WEIGHT,
} as const;

type CatalogGood = Good & { id: number };

function linkErrorReason(error: unknown): string {
  const message = error instanceof Error ? error.message : "";
  return message.match(/\b(?:E[A-Z_]{4,}|[45]\d\d)\b/)?.[0] ?? "нет подтверждения";
}

export class LeadCreateService {
  protected readonly logger: Logger = new Logger(LeadCreateService.name);

  // undefined = normal flow, null = failed, LeadHelper = verified retry.
  private readonly linking = new Map<number, Promise<LeadHelper | null | undefined>>();
  private readonly completed = new Map<
    number,
    { result: LeadHelper | null; expected: Pick<CatalogGood, "id" | "quantity">[] }
  >();

  linkResult(id: number) {
    return this.linking.get(id) ?? this.completed.get(id)?.result;
  }

  isLinking(id: number) {
    return this.linking.has(id);
  }

  canReprice(id: number, lead: LeadHelper) {
    if (this.isLinking(id) || lead.totalPrice() <= 0) return false;
    const entry = this.completed.get(id);
    if (!entry || entry.result) return true;
    if (
      !entry.expected.length ||
      !entry.expected.every((g) => Number(lead.goods.get(g.id)?.quantity) === Number(g.quantity))
    )
      return false;
    this.completed.delete(id);
    return true;
  }

  constructor(
    private readonly config: Config,
    private readonly telegram: TelegramService,
    private readonly amo: AmoService,
    private readonly wait: (ms: number) => Promise<void> = async (ms) => Bun.sleep(ms),
  ) {}

  async goodEmplaceHandler(data: Good) {
    if (!data.sku || isNaN(data.price) || isNaN(data.quantity)) {
      this.logger.error("GOOD_EMPLACE, failed to create good, bad data");
      throw new BadRequestException("ERROR");
    }

    try {
      await this.addOrUpdateGoods([data]);
    } catch (err) {
      this.logger.error(`GOOD_EMPLACE, failed to create good`);
      throw new InternalServerErrorException(err);
    }
    this.logger.log(`GOOD_EMPLACE, sku: ${data.sku}, name: ${data.name}`);
  }

  async leadCreateHandler(data: Order) {
    this.logger.log(`LEAD_CREATE, name: ${data.name}`);

    const errors = this.validateRequieredFields(data);
    if (errors) {
      this.logger.error(`LEAD_CREATE, failed to create lead, validation errors: ${errors}`);
      throw new BadRequestException(errors);
    }

    const contact_id = await this.findContactByPhone(data.client.phone);
    const goods_with_id = await this.addOrUpdateGoods(data.goods);
    const price = data.goods.reduce((acc, good) => acc + good.price * good.quantity, 0);

    if (!data.ad?.device_type && data.ad?.user_agent) {
      data.ad.device_type = data.ad.user_agent.includes("Mobile") ? "mobile" : "desktop";
    }

    if (!data.ad?.device_type) {
      data.ad.device_type = "desktop";
    }

    const note: string[] = this.truncateOrderStrings(data);

    // TODO: its better to not use responsible_user on incoming data, but for now it's ok
    const responsible_user_id = RESPONSIBLE_USER_MAP[data.responsible_user] ?? AMO.USER.MANAGER1;

    const lead = await this.amo.client.lead.addComplex([
      {
        name: data.name,
        price: price,
        status_id: AMO.STATUS.CLAIM,
        tags_to_add: this.valuesToTags(data.tag),
        responsible_user_id,
        custom_fields_values: [
          ...this.deliveryTypeToCf(data.delivery_type),
          ...this.valuesToCf({
            number: data.number,
            delivery_cost: data.delivery_cost,
            comment: data.comment,
          }),
          ...this.valuesToCf(data.location),
          ...this.valuesToCf(data.ad),
        ],
        _embedded: {
          contacts: [
            contact_id
              ? {
                  id: contact_id,
                  responsible_user_id,
                }
              : {
                  name: data.client.name,
                  responsible_user_id,
                  custom_fields_values: this.valuesToCf({
                    phone: data.client.phone,
                    email: data.client.email,
                    tz: data.client.tz,
                    client_city: data.location?.city,
                    client_address:
                      [data.location?.street, data.location?.house, data.location?.apartment, data.location?.zip]
                        .filter((part) => Boolean(part))
                        .join(", ") ?? "",
                  }),
                },
          ],
        },
      },
    ]);

    if (!lead || lead.length < 1) {
      this.logger.error("LEAD_CREATE, failed to create lead");
      throw new InternalServerErrorException("Failed to create lead");
    }

    const leadId = Number(lead[0].id);
    // Register before the first POST: even its response can arrive after LEAD_ADD.
    const done = Promise.withResolvers<LeadHelper | null | undefined>();
    this.linking.set(leadId, done.promise);
    try {
      await this.attachGoods(leadId, goods_with_id);
      this.linking.delete(leadId);
      done.resolve(undefined);
    } catch (error) {
      // The deal already exists. Never wait for retries in the webhook.
      background(
        async () => {
          let result: LeadHelper | null = null;
          try {
            if (await this.recoverGoodsLinks(leadId, data.number, goods_with_id, error)) {
              result = await this.verifyBudget(leadId, goods_with_id, price);
            }
          } finally {
            // Cover late webhook deliveries without retaining orders indefinitely.
            this.completed.set(leadId, {
              result,
              expected: goods_with_id.map(({ id, quantity }) => ({ id, quantity })),
            });
            setTimeout(() => this.completed.delete(leadId), 300_000).unref();
            this.linking.delete(leadId);
            done.resolve(result);
          }
        },
        () => this.logger.error(`LEAD_LINK_BACKGROUND_FAILED lead_id=${leadId}`),
      );
      if (note.length) {
        background(
          () => this.addOrderNote(leadId, note),
          () => this.logger.error(`LEAD_NOTE_FAILED lead_id=${leadId}`),
        );
      }
      return;
    }

    await this.addOrderNote(leadId, note);
    this.logger.log(`LEAD_CREATE, success, lead_id: ${leadId}, price: ${price}`);
  }

  private async attachGoods(leadId: number, goods: CatalogGood[]): Promise<void> {
    const result = await this.amo.withErrors(() =>
      this.amo.client.link.addLinksByEntityId(
        leadId,
        "leads",
        goods.map((good) => ({
          to_entity_id: good.id,
          to_entity_type: "catalog_elements",
          metadata: { catalog_id: AMO.CATALOG.GOODS, quantity: good.quantity },
        })),
      ),
    );
    if (!result) throw new Error("Missing link response");
  }

  private async missingGoods(leadId: number, goods: CatalogGood[]): Promise<CatalogGood[]> {
    // In strict mode only a no-content response is mapped to null by AmoService.
    const result = await this.amo.withErrors(() =>
      this.amo.client.link.getLinksByEntityId(leadId, "leads", {
        filter: (filter) => filter.single("to_catalog_id", AMO.CATALOG.GOODS),
      }),
    );
    const links = result === null ? [] : result._embedded.links;
    const ids = new Set(links.map((link) => link.to_entity_id));
    return goods.filter((good) => !ids.has(good.id));
  }

  private async recoverGoodsLinks(
    leadId: number,
    order: number | undefined,
    goods: CatalogGood[],
    error: unknown,
  ): Promise<boolean> {
    const history: string[] = [];
    const record = (event: string, failed = false) => {
      history.push(event);
      const line = `LEAD_LINK lead_id=${leadId} order=${order ?? "-"} ${event}`;
      if (failed) this.logger.error(line);
      else this.logger.log(line);
    };
    record(`Сделка создана. Привязка не подтверждена (${linkErrorReason(error)})`, true);
    let pending = goods;
    const delays = [5, 15, 30];
    let confirmed = false;
    // The last read verifies a possibly lost POST response without another write.
    for (let index = 0; index <= delays.length; index++) {
      const finalCheck = index === delays.length;
      const attempt = finalCheck ? "Итоговая проверка" : `№${index + 1} (+${delays[index]} с)`;
      if (!finalCheck) await this.wait(delays[index] * 1000);
      try {
        pending = await this.missingGoods(leadId, pending);
      } catch (err) {
        record(`${attempt}: проверка не удалась (${linkErrorReason(err)}), повторы остановлены`, true);
        break;
      }
      if (!pending.length) {
        record(`${attempt}: все товары уже привязаны`);
        return true;
      }
      const status = `${attempt}: привязано ${goods.length - pending.length}/${goods.length}`;
      if (finalCheck) {
        record(status);
        confirmed = true;
        break;
      }
      try {
        await this.attachGoods(leadId, pending);
        record(`${status}, остальные привязаны успешно`);
        return true;
      } catch (err) {
        record(`${status}, повторная привязка не подтверждена (${linkErrorReason(err)})`, true);
      }
    }
    await this.notifyMissingGoods(leadId, order, pending, history, confirmed);
    return false;
  }

  private async verifyBudget(id: number, expected: CatalogGood[], original: number): Promise<LeadHelper | null> {
    try {
      return await this.amo.withErrors(async () => {
        const lead = await LeadHelper.createFromId(this.amo.client, id, { load_goods: true });
        if (
          lead.data.id !== id ||
          !expected.length ||
          !expected.every((g) => Number(lead.goods.get(g.id)?.quantity) === Number(g.quantity)) ||
          [...lead.goods.values()].some((g) => !(g.price > 0))
        ) {
          throw new Error("Unconfirmed goods");
        }
        const total = lead.totalPrice() - lead.discountAmount();
        if (!Number.isFinite(total) || total < 0) throw new Error("Invalid price");
        if (lead.data.price !== total) {
          const updated = await this.amo.client.lead.updateLeadById(id, { price: total });
          if (!updated) throw new Error("Missing price response");
          lead.data.price = total;
        }
        this.logger.log(`LEAD_LINK_BUDGET lead_id=${id} original=${original} total=${total}`);
        return lead;
      });
    } catch (error) {
      this.logger.error(`LEAD_LINK_BUDGET_FAILED lead_id=${id} reason=${linkErrorReason(error)}`);
      await this.telegram.textToAdmin(
        `⚠️ <a href="https://${this.config.get<string>("AMO_DOMAIN")}/leads/detail/${id}">Сделка №${id}</a>: после повтора не удалось подтвердить состав и бюджет. Исходная сумма ${original} ₽. Проверьте вручную.`,
      );
      return null;
    }
  }

  private async notifyMissingGoods(
    leadId: number,
    order: number | undefined,
    pending: CatalogGood[],
    history: string[],
    confirmed: boolean,
  ) {
    const title = confirmed ? "Не привязаны" : "Связь не подтверждена, проверьте вручную";
    const event = confirmed ? "LEAD_LINK_EXHAUSTED" : "LEAD_LINK_CHECK_FAILED";
    this.logger.error(`${event} lead_id=${leadId} goods=${pending.map((g) => g.id).join(",")}`);
    const header =
      `⚠️ <a href="https://${this.config.get<string>("AMO_DOMAIN")}/leads/detail/${leadId}">Сделка №${leadId}</a>` +
      (order ? `, заказ №${Bun.escapeHTML(String(order))}` : "");
    let message = [header, ...history, title].join("\n");
    for (const good of pending) {
      const row = Bun.escapeHTML(
        `• ${good.name.slice(0, 250)} · ${good.sku?.slice(0, 100) || "без артикула"} · ID ${good.id} × ${good.quantity}`,
      );
      if (message.length + row.length > 4000) {
        await this.telegram.textToAdmin(message);
        message = header + "\n" + title;
      }
      message += "\n" + row;
    }
    await this.telegram.textToAdmin(message);
  }

  private async addOrderNote(leadId: number, note: string[]) {
    if (note.length > 0) {
      await this.amo.client.note.addNotes("leads", [
        {
          entity_id: leadId,
          note_type: "common",
          params: {
            text: note.join("\n"),
          },
        },
      ]);
    }
  }

  private async findContactByPhone(phone: string): Promise<number | undefined> {
    const res = await this.amo.client.contact.getContacts({
      query: phone,
    });
    if (res && res._embedded?.contacts?.length > 0) {
      return res._embedded?.contacts[0].id;
    }
  }

  private async addOrUpdateGoods(goods: Good[]): Promise<CatalogGood[]> {
    const amo_goods = await Promise.all(
      goods.map((good) =>
        this.amo.client.catalog.getCatalogElementsByCatalogId(AMO.CATALOG.GOODS, {
          query: good.sku,
        }),
      ),
    );

    const add_goods: RequestAddCatalogElement[] = [];
    const update_goods: RequestUpdateCatalogElement[] = [];

    for (let i = 0; i < amo_goods.length; i++) {
      const amo_good = amo_goods[i];
      const good = goods[i];

      if (amo_good && amo_good._embedded?.elements?.length > 0) {
        update_goods.push({
          name: good.name,
          id: amo_good._embedded?.elements[0].id,
          custom_fields_values: this.valuesToCf({
            price: good.price.toString(),
            weight:
              good.weight?.toString() ??
              amo_good._embedded?.elements[0].custom_fields_values?.find(
                (item) => item.field_id === AMO.CATALOG.CUSTOM_FIELD.WEIGHT,
              )?.values[0].value,
          }),
        });
      } else {
        add_goods.push({
          name: good.name,
          custom_fields_values: this.valuesToCf({
            sku: good.sku,
            price: good.price.toString(),
            quantity: "0",
            weight: good.weight?.toString(),
          }),
        });
      }
    }

    const promises = [];
    if (add_goods.length > 0) {
      promises.push(this.amo.client.catalog.addCatalogElements(AMO.CATALOG.GOODS, add_goods));
    }
    if (update_goods.length > 0) {
      promises.push(this.amo.client.catalog.updateCatalogElements(AMO.CATALOG.GOODS, update_goods));
    }

    let res = await Promise.all(promises);

    if (res.includes(null)) {
      this.logger.error("LEAD_CREATE, failed to add or update some goods");
      res = res.filter((r) => r !== null);
    }

    const out: CatalogGood[] = [];
    for (const method of res) {
      for (const el of method._embedded?.elements) {
        const matched = goods.find((good) => good.name === el.name);
        if (matched) {
          out.push({
            ...matched,
            id: el.id,
          });
        }
      }
    }

    return out;
  }

  private validateRequieredFields(data: Order): string | undefined {
    const errors: string[] = [];

    if (!data.name) {
      errors.push("name");
    }
    if (!data.client?.name) {
      errors.push("client.name");
    }
    if (!data.client?.phone) {
      errors.push("client.phone");
    }
    if (!data.goods || !Array.isArray(data.goods) || data.goods.length === 0) {
      errors.push("goods");
    } else {
      for (const good of data.goods) {
        if (!good.name) {
          errors.push("good.name");
        }
        if (!good.sku) {
          errors.push("good.sku");
        }
        if (!good.price) {
          errors.push("good.price");
        }
        if (!good.quantity) {
          errors.push("good.quantity");
        }
      }
    }

    return errors.length > 0 ? `missing requiered fields: ${errors.join(", ")}` : undefined;
  }

  private valuesToCf(values?: Record<string, any>): CustomFieldsValue[] {
    const out: CustomFieldsValue[] = [];
    if (!values) return out;

    for (const [key, value] of Object.entries(values)) {
      if (!Object.hasOwn(FIELD_MAP, key) || value === undefined) continue;
      out.push({
        field_id: FIELD_MAP[key],
        values: [{ value: value.toString() }],
      });
    }

    return out;
  }

  private valuesToTags(tags?: string[]): Partial<Tag>[] {
    const out: Partial<Tag>[] = [];

    if (tags && Array.isArray(tags)) {
      for (const tag of tags) {
        if (!Object.hasOwn(TAG_MAP, tag)) continue;
        out.push({ id: TAG_MAP[tag] });
      }
    }

    return out;
  }

  private deliveryTypeToCf(delivery_type?: string): CustomFieldsValue[] {
    const out: CustomFieldsValue[] = [];

    if (delivery_type && Object.hasOwn(DELIVERY_TYPE_MAP, delivery_type)) {
      out.push({
        field_id: AMO.CUSTOM_FIELD.DELIVERY_TYPE,
        values: [{ value: DELIVERY_TYPE_MAP[delivery_type] }],
      });
    }

    return out;
  }

  private stripPhone(phone: string): string {
    return phone.replace(/\D/g, "");
  }

  private truncateOrderStrings(data: Order): string[] {
    const longFields: string[] = [];

    function traverse(obj: any): void {
      if (!obj || typeof obj !== "object") {
        return;
      }

      for (const key of Object.keys(obj)) {
        if (key === "goods") {
          continue;
        }

        const value = obj[key];

        if (typeof value === "string") {
          if (value.length > 250) {
            longFields.push(`${key}: ${value}`);
            obj[key] = value.slice(0, 250);
          }
        } else if (typeof value === "object" && value !== null) {
          traverse(value);
        }
      }
    }

    traverse(data);
    return longFields;
  }
}
