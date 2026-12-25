import { describe, expect, mock, test } from "bun:test";

import { AMO } from "../../src/amo/amo.constants";
import type { AmoService } from "../../src/amo/amo.service";
import { LeadCreateService, type Order } from "../../src/amo/lead-create.service";
import { Config } from "../../src/core/config";
import type { TelegramService } from "../../src/telegram/telegram.service";

function setup() {
  const addComplex = mock(async (_leads: any[]) => [{ id: 5001 }]);
  const addLinksByEntityId = mock(async () => ({ _embedded: { links: [] } }));
  const addNotes = mock(async () => ({}));
  const getContacts = mock(async () => null);
  const getCatalogElementsByCatalogId = mock(async () => ({
    _embedded: {
      elements: [{ id: 901, name: "Ботинки: 38", custom_fields_values: [] }],
    },
  }));
  const updateCatalogElements = mock(async () => ({
    _embedded: {
      elements: [{ id: 901, name: "Ботинки: 38" }],
    },
  }));
  const addCatalogElements = mock(async () => ({ _embedded: { elements: [] } }));

  const amo = {
    client: {
      lead: { addComplex },
      link: { addLinksByEntityId },
      note: { addNotes },
      contact: { getContacts },
      catalog: {
        getCatalogElementsByCatalogId,
        updateCatalogElements,
        addCatalogElements,
      },
    },
  } as unknown as AmoService;

  const service = new LeadCreateService(
    new Config({ AMO_DOMAIN: "gerda.amocrm.ru" }),
    { textToAdmin: mock(async () => {}) } as unknown as TelegramService,
    amo,
  );

  return { service, addComplex, addLinksByEntityId, addNotes, getContacts };
}

describe("LeadCreateService", () => {
  test("creates lead with formatted client_address skipping empty location parts", async () => {
    const { service, addComplex, addLinksByEntityId, addNotes } = setup();
    const order: Order = {
      name: "Заказ #100",
      number: 100,
      delivery_type: "CDEK",
      delivery_cost: 350,
      location: {
        city: "Москва",
        street: "Тверская",
        house: "10",
        apartment: "",
        zip: "125009",
      },
      client: {
        name: "Иван Иванов",
        phone: "+7 (999) 123-45-67",
        email: "ivan@example.test",
      },
      goods: [{ name: "Ботинки: 38", sku: "BOOT-38", price: 10000, quantity: 2 }],
      ad: {
        utm_source: "yandex",
        user_agent: "Mozilla/5.0 Mobile",
      },
    };

    await service.leadCreateHandler(order);

    expect(addComplex).toHaveBeenCalledTimes(1);
    const created = addComplex.mock.calls[0][0][0];
    expect(created.name).toBe("Заказ #100");
    expect(created.price).toBe(20000);
    expect(created.status_id).toBe(AMO.STATUS.CLAIM);

    const contactFields = created._embedded.contacts[0].custom_fields_values;
    expect(contactFields).toContainEqual({
      field_id: AMO.CONTACT.ADDRESS,
      values: [{ value: "Тверская, 10, 125009" }],
    });
    expect(contactFields).toContainEqual({
      field_id: AMO.CONTACT.CITY,
      values: [{ value: "Москва" }],
    });

    expect(addLinksByEntityId).toHaveBeenCalledTimes(1);
    expect(addNotes).not.toHaveBeenCalled();
  });

  test("truncates strings longer than 250 characters and records original values in a note", async () => {
    const { service, addComplex, addNotes } = setup();
    const longComment = "А".repeat(260);
    const order: Order = {
      name: "Заказ #101",
      comment: longComment,
      client: {
        name: "Пётр Петров",
        phone: "+7 999 000 00 00",
      },
      goods: [{ name: "Ботинки: 38", sku: "BOOT-38", price: 5000, quantity: 1 }],
      ad: {},
    };

    await service.leadCreateHandler(order);

    const created = addComplex.mock.calls[0][0][0];
    const commentField = created.custom_fields_values.find(
      (field: { field_id: number }) => field.field_id === AMO.CUSTOM_FIELD.COMMENT_CLIENT,
    );
    expect(commentField.values[0].value).toHaveLength(250);
    expect(addNotes).toHaveBeenCalledTimes(1);
  });
});
