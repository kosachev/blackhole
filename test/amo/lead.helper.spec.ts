import { describe, expect, test } from "bun:test";

import type { Amo } from "@shevernitskiy/amo";

import { AMO } from "../../src/amo/amo.constants";
import { LeadHelper } from "../../src/amo/helpers/lead.helper";

describe("LeadHelper", () => {
  test("createFromWebhook parses fields, extracts metadata, strips raw keys, and tracks mutations", async () => {
    const webhookPayload = {
      leads: {
        status: [
          {
            id: "12345",
            name: "Сделка #12345",
            status_id: String(AMO.STATUS.SENT),
            old_status_id: String(AMO.STATUS.DELIVERY),
            pipeline_id: String(AMO.PIPELINE.MAIN),
            account_id: "777",
            price: "15000",
            responsible_user_id: String(AMO.USER.MANAGER1),
            custom_fields: [
              { id: String(AMO.CUSTOM_FIELD.CITY), values: [{ value: "Москва" }] },
              {
                id: String(AMO.CUSTOM_FIELD.DELIVERY_TIME),
                values: [{ value: "10:00" }, { value: "14:00" }],
              },
            ],
            tags: [{ id: String(AMO.TAG.SITE), name: "SITE" }],
          },
        ],
      },
    };

    const helper = await LeadHelper.createFromWebhook({} as Amo, webhookPayload);

    expect(helper.data.id).toBe(12345);
    expect(helper.data.status_id).toBe(AMO.STATUS.SENT);
    expect(helper.data.price).toBe(15000);
    expect(helper.old_status_id).toBe(String(AMO.STATUS.DELIVERY) as unknown as number);
    expect(helper.account_id).toBe("777" as unknown as number);

    expect("old_status_id" in helper.data).toBe(false);
    expect("account_id" in helper.data).toBe(false);
    expect("custom_fields" in helper.data).toBe(false);
    expect("tags" in helper.data).toBe(false);

    expect(helper.custom_fields.get(AMO.CUSTOM_FIELD.CITY)).toBe("Москва");
    expect(helper.tags.has(AMO.TAG.SITE)).toBe(true);
    expect(helper.to_save).toBe(false);

    helper.data.price = 16000;
    expect(helper.to_save).toBe(true);
    expect(helper.data.price).toBe(16000);

    helper.to_save = false;
    helper.custom_fields.set(AMO.CUSTOM_FIELD.STREET, "Арбат");
    expect(helper.to_save).toBe(true);
    expect(helper.custom_fields.get(AMO.CUSTOM_FIELD.STREET)).toBe("Арбат");

    helper.to_save = false;
    helper.tags.add(AMO.TAG.TILDA);
    expect(helper.to_save).toBe(true);
    expect(helper.tags.has(AMO.TAG.TILDA)).toBe(true);
  });
});
