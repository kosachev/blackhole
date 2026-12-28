import { describe, expect, mock, test } from "bun:test";

import { AMO } from "../../src/amo/amo.constants";
import type { AmoService } from "../../src/amo/amo.service";
import { LeadCreateService, type Order } from "../../src/amo/lead-create.service";
import { LeadAddWebhook } from "../../src/amo/webhooks/lead-add.webhook";
import { LeadChangeWebhook } from "../../src/amo/webhooks/lead-change.webhook";
import type { AppContainer } from "../../src/container";
import { Config } from "../../src/core/config";
import type { TelegramService } from "../../src/telegram/telegram.service";
import { createTildaController } from "../../src/tilda/tilda.controller";
import { TildaService } from "../../src/tilda/tilda.service";

function setup() {
  const wait = mock(async (_ms: number) => {});
  const textToAdmin = mock(async (_message: string) => {});
  const textToManager = mock(async (_message: string) => {});
  const getLeadById = mock(async (): Promise<any> => ({ id: 5001, price: 10000, name: "Тильда 123" }));
  const updateLeadById = mock(async (_id: number, _patch: unknown) => ({ id: 5001 }));
  const getLinksByEntityId = mock(async (): Promise<any> => ({
    _embedded: { links: [{ to_entity_id: 901, metadata: { quantity: 2 } }] },
  }));
  const addComplex = mock(async (_leads: any[]) => [{ id: 5001 }]);
  const addLinksByEntityId = mock(async (_id: number, _type: string, _links: any[]): Promise<any> => ({
    _embedded: { links: [] },
  }));
  const addNotes = mock(async () => ({}));
  const getContacts = mock(async () => null);
  const getCatalogElementsByCatalogId = mock(async () => ({
    _embedded: {
      elements: [
        {
          id: 901,
          name: "Ботинки: 38",
          custom_fields_values: [{ field_id: AMO.CATALOG.CUSTOM_FIELD.PRICE, values: [{ value: "5000" }] }],
        },
      ],
    },
  }));
  const updateCatalogElements = mock(async () => ({
    _embedded: {
      elements: [{ id: 901, name: "Ботинки: 38" }],
    },
  }));
  const addCatalogElements = mock(async () => ({ _embedded: { elements: [] } }));

  const amo = {
    withErrors: (fn: () => Promise<unknown>) => fn(),
    client: {
      lead: { addComplex, getLeadById, updateLeadById },
      link: { addLinksByEntityId, getLinksByEntityId },
      note: { addNotes },
      contact: { getContacts },
      catalog: {
        getCatalogElementsByCatalogId,
        updateCatalogElements,
        addCatalogElements,
      },
    },
  } as unknown as AmoService;

  const config = new Config({ AMO_DOMAIN: "gerda.amocrm.ru" });
  const telegram = { textToAdmin, textToManager } as unknown as TelegramService;
  const service = new LeadCreateService(config, telegram, amo, wait);
  const args = [config, amo, {}, telegram] as unknown as ConstructorParameters<typeof LeadAddWebhook>;
  return {
    service,
    getLeadById,
    updateLeadById,
    textToManager,
    add: new LeadAddWebhook(...args),
    change: new LeadChangeWebhook(...args),
    wait,
    textToAdmin,
    getLinksByEntityId,
    updateCatalogElements,
    addComplex,
    addLinksByEntityId,
    addNotes,
    getContacts,
  };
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

describe("goods link recovery", () => {
  const item = { name: "Ботинки: 38", sku: "BOOT-38", price: 5000, quantity: 2 };
  const order = (): Order => ({
    name: "Тильда 123",
    number: 123,
    client: { name: "Тест", phone: "000" },
    goods: [{ ...item }],
    ad: {},
  });
  const linked = { _embedded: { links: [{ to_entity_id: 901 }] } };
  const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

  test("success requires no link lookup or timers", async () => {
    const m = setup();
    await m.service.leadCreateHandler(order());
    expect(m.getLeadById).not.toHaveBeenCalled();
    expect(m.wait).not.toHaveBeenCalled();
    expect(m.getLinksByEntityId).not.toHaveBeenCalled();
    expect(m.textToAdmin).not.toHaveBeenCalled();
  });

  test("Tilda receives OK before the first timer, lost response does not duplicate links", async () => {
    const m = setup();
    const timer = Promise.withResolvers<void>();
    m.wait.mockReturnValueOnce(timer.promise);
    m.addLinksByEntityId.mockRejectedValueOnce(new Error("ECONNRESET"));
    m.getLinksByEntityId.mockResolvedValueOnce(linked);
    const app = createTildaController({
      config: new Config({ TILDA_SECRET_KEY: "test-key" }),
      tilda: new TildaService(m.service, {} as never),
    } as AppContainer);
    const response = await app.request("/new_order", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        sigma: "test-key",
        Name: "Тест",
        Phone: "000",
        payment: { orderid: 123, amount: 10000, products: [item] },
      }),
    });
    expect(response.status).toBe(201);
    expect(await response.text()).toBe("OK");
    expect(m.wait).toHaveBeenCalledWith(5000);
    expect(m.getLinksByEntityId).not.toHaveBeenCalled();
    timer.resolve();
    await flush();
    expect(m.getLinksByEntityId).toHaveBeenCalledTimes(2);
    expect(m.addLinksByEntityId).toHaveBeenCalledTimes(1);
    expect(m.addComplex).toHaveBeenCalledTimes(1);
    expect(m.textToAdmin).not.toHaveBeenCalled();
  });

  test("only missing goods are resent and reported after three failures", async () => {
    const m = setup();
    const data = order();
    data.goods.push({ ...item, name: "<Шарф>", sku: "SC-1" });
    m.updateCatalogElements.mockResolvedValue({
      _embedded: {
        elements: [
          { id: 901, name: item.name },
          { id: 902, name: "<Шарф>" },
        ],
      },
    });
    m.addLinksByEntityId.mockRejectedValue(new Error("ECONNRESET"));
    m.getLinksByEntityId.mockResolvedValue(linked);
    await m.service.leadCreateHandler(data);
    await flush();
    expect(m.wait.mock.calls).toEqual([[5000], [15000], [30000]]);
    expect(m.addComplex).toHaveBeenCalledTimes(1);
    expect(m.addLinksByEntityId).toHaveBeenCalledTimes(4);
    for (const [id, , links] of m.addLinksByEntityId.mock.calls.slice(1)) {
      expect(id).toBe(5001);
      expect(links).toEqual([
        {
          to_entity_type: "catalog_elements",
          to_entity_id: 902,
          metadata: { catalog_id: AMO.CATALOG.GOODS, quantity: 2 },
        },
      ]);
    }
    expect(m.textToAdmin).toHaveBeenCalledTimes(1);
    const message = m.textToAdmin.mock.calls[0][0];
    for (const part of ["leads/detail/5001", "123", "&lt;Шарф&gt;", "SC-1", "902", "× 2", "ECONNRESET", "№3", "1/2"])
      expect(message).toContain(part);
    expect(message).not.toContain("BOOT-38");
    // A delayed change webhook sees just the first product. Preserve both items' budget.
    await m.change.handle({ leads: { update: [{ id: "5001", price: "20000" }] } }, m.service);
    expect(m.updateLeadById).not.toHaveBeenCalled();
    expect(m.addNotes).not.toHaveBeenCalled();
  });

  test("failed lookup immediately alerts admin without another timer, read or write", async () => {
    const m = setup();
    m.addLinksByEntityId.mockResolvedValue(null);
    m.getLinksByEntityId.mockRejectedValue(new Error("ETIMEDOUT"));
    await m.service.leadCreateHandler(order());
    await flush();
    expect(m.wait.mock.calls).toEqual([[5000]]);
    expect(m.getLinksByEntityId).toHaveBeenCalledTimes(1);
    expect(m.textToAdmin).toHaveBeenCalledTimes(1);
    expect(m.textToAdmin.mock.calls[0][0]).toContain("ETIMEDOUT");
    expect(m.textToAdmin.mock.calls[0][0]).toContain("повторы остановлены");
    expect(m.addLinksByEntityId).toHaveBeenCalledTimes(1);
    expect(m.textToAdmin.mock.calls[0][0]).toContain("проверьте вручную");
  });

  test("empty links permit a retry, success stops timers", async () => {
    const m = setup();
    m.addLinksByEntityId.mockResolvedValueOnce(null);
    m.getLinksByEntityId.mockResolvedValueOnce(null);
    await m.service.leadCreateHandler(order());
    await flush();
    expect(m.addLinksByEntityId).toHaveBeenCalledTimes(2);
    expect(m.wait).toHaveBeenCalledTimes(1);
    expect(m.textToAdmin).not.toHaveBeenCalled();
  });

  test("last POST succeeded despite a lost response", async () => {
    const m = setup();
    m.addLinksByEntityId.mockResolvedValue(null);
    m.getLinksByEntityId
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(linked);
    await m.service.leadCreateHandler(order());
    await flush();
    expect(m.getLinksByEntityId).toHaveBeenCalledTimes(5);
    expect(m.textToAdmin).not.toHaveBeenCalled();
  });

  const event = () => ({ leads: { add: [{ id: "5001", price: "10000", name: "Тильда 123" }] } });

  test("delayed links block partial repricing and notify both recipients only after budget repair", async () => {
    const m = setup();
    const timer = Promise.withResolvers<void>();
    m.wait.mockReturnValueOnce(timer.promise);
    m.addLinksByEntityId.mockResolvedValueOnce(null);
    m.getLinksByEntityId.mockResolvedValueOnce(null);
    m.getLeadById.mockResolvedValue({ id: 5001, price: 0, name: "Тильда 123" });
    await m.service.leadCreateHandler(order());
    const notification = m.add.handle(event(), m.service);
    await m.change.handle(event(), m.service);
    await Bun.sleep(4100);
    expect(m.getLinksByEntityId).not.toHaveBeenCalled();
    expect(m.textToManager).not.toHaveBeenCalled();
    expect(m.textToAdmin).not.toHaveBeenCalled();
    timer.resolve();
    await notification;
    expect(m.updateLeadById.mock.calls).toEqual([[5001, { price: 10000 }]]);
    for (const send of [m.textToAdmin, m.textToManager]) {
      expect(send).toHaveBeenCalledTimes(1);
      expect(send.mock.calls[0][0]).toContain("10000");
      expect(send.mock.calls[0][0]).toContain("Ботинки: 38");
    }
  });

  test("empty links preserve the original budget and exhausted retries suppress normal notifications", async () => {
    const empty = setup(),
      failed = setup();
    empty.getLinksByEntityId.mockResolvedValue(null);
    failed.addLinksByEntityId.mockResolvedValue(null);
    failed.getLinksByEntityId.mockResolvedValue({ _embedded: { links: [] } });
    await failed.service.leadCreateHandler(order());
    await flush();
    await Promise.all([
      empty.add.handle(event(), empty.service),
      failed.add.handle(event(), failed.service),
      empty.change.handle(event(), empty.service),
      failed.change.handle(event(), failed.service),
    ]);
    expect(empty.updateLeadById).not.toHaveBeenCalled();
    expect(empty.textToAdmin.mock.calls[0][0]).toContain("10000");
    expect(failed.updateLeadById).not.toHaveBeenCalled();
    expect(failed.textToAdmin).toHaveBeenCalledTimes(1);
    expect(failed.textToManager).not.toHaveBeenCalled();
  });

  test("recovered totals respect the current discount and skip unnecessary PATCH", async () => {
    const m = setup();
    m.addLinksByEntityId.mockResolvedValueOnce(null);
    m.getLeadById.mockResolvedValue({
      id: 5001,
      price: 9000,
      custom_fields_values: [{ field_id: AMO.CUSTOM_FIELD.DISCOUNT, values: [{ value: "10%" }] }],
    });
    await m.service.leadCreateHandler(order());
    expect((await m.service.linkResult(5001))?.data.price).toBe(9000);
    expect(m.updateLeadById).not.toHaveBeenCalled();
  });

  test("incomplete verification alerts admin without writing a partial budget", async () => {
    const m = setup();
    m.addLinksByEntityId.mockResolvedValueOnce(null);
    m.getLinksByEntityId.mockResolvedValueOnce(linked).mockResolvedValueOnce({ _embedded: { links: [] } });
    await m.service.leadCreateHandler(order());
    expect(await m.service.linkResult(5001)).toBeNull();
    expect(m.updateLeadById).not.toHaveBeenCalled();
    expect(m.textToAdmin.mock.calls[0][0]).toContain("бюджет");
  });
});
