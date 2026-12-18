import { describe, expect, mock, test } from "bun:test";
import { ContactMergeService } from "../../src/web/userscripts/services/contact-merge.service";
import { deleteAmoEntity } from "../../apps/userscripts/common";

const pair = { source: 10, target: 20 };

function setup() {
  const tags = [{ id: 8, name: "Объединить" }];
  const lead = (id: number, main: number) => ({
    id,
    price: id === 10 ? 0 : 500,
    _embedded: { tags, contacts: [{ id: main, is_main: true }] },
  });
  const old = {
    id: 2,
    name: "Тест Тестов",
    first_name: "Тест",
    last_name: "Тестов",
    _embedded: { tags, leads: [{ id: 20 }, { id: 30 }] },
    custom_fields_values: [
      { field_id: 1, field_code: "PHONE", values: [{ value: "+7 (000) 000-00-00", enum_id: 1 }] },
      { field_id: 2, values: [{ value: false }] },
      { field_id: 3, values: [{ value: 0 }] },
      { field_id: 4, values: [{ value: "" }] },
    ],
  };
  const fresh = {
    id: 1,
    name: "@nick",
    _embedded: { tags: [{ id: 7, name: "MAX" }], leads: [{ id: 10 }] },
    custom_fields_values: [
      { field_id: 1, field_code: "PHONE", values: [{ value: "70000000000" }, { value: "123" }] },
      { field_id: 2, values: [{ value: true }] },
      { field_id: 4, values: [{ value: "keep" }] },
    ],
  };
  const source = lead(10, 1);
  const target = lead(20, 2);
  let linked = false;
  let unlinked = false;
  let saved: any;
  const client = {
    lead: {
      getLeadById: mock(async () => source),
      getLeads: mock(async () => ({
        _embedded: {
          leads: linked ? old._embedded.leads.map((l) => lead(l.id, 1)) : [target, source],
        },
      })),
      updateLeadById: mock(async () => ({ id: 20 })),
    },
    contact: {
      getContactToChat: mock(),
      getContacts: mock(async () => ({ _embedded: { contacts: [fresh, old] } })),
      updateContactById: mock(async (id: number, values: object) => {
        saved = { id, ...values };
        return { id };
      }),
      getContactById: mock(async (id: number) =>
        id === 1
          ? saved
          : { ...old, _embedded: { tags, leads: unlinked ? [] : old._embedded.leads } },
      ),
    },
    talk: { getTalks: mock() },
    link: {
      addLinksByEntityType: mock(async () => {
        linked = true;
      }),
      deleteLinksByEntityType: mock(async () => {
        unlinked = true;
      }),
    },
  };
  const service = new ContactMergeService({ client, withErrors: (fn) => fn() } as any);
  const logger = { log: mock(() => {}), error: mock((_message: string) => {}) };
  Object.assign(service, { logger });
  const preview = () => service.preview(pair);
  const execute = async () => service.execute({ ...pair, revision: (await preview()).revision });
  return { client, old, fresh, source, target, service, preview, execute, logger };
}

describe("contact merge", () => {
  test("lists tagged leads without a key and excludes the source", async () => {
    const { service, client } = setup();
    await expect(service.candidates(0)).rejects.toThrow();
    expect(client.lead.getLeadById).not.toHaveBeenCalled();
    const list = await service.candidates(10);
    expect(list.map((v) => v.id)).toEqual([20]);
  });

  test("finds a tagged order at position 100 without fetching another page", async () => {
    const { service, client, source } = setup();
    const page = {
      _links: { next: { href: "next" } },
      _embedded: {
        leads: [
          ...Array.from({ length: 98 }, (_, i) => ({
            ...source,
            id: 30 + i,
            _embedded: { ...source._embedded, tags: [] },
          })),
          source,
          { ...source, id: 20 },
        ],
      },
    };
    client.lead.getLeads.mockResolvedValueOnce(page);
    expect((await service.candidates(10)).map((item) => item.id)).toEqual([20]);
    expect(client.lead.getLeads).toHaveBeenCalledTimes(1);
    expect(client.lead.getLeads).toHaveBeenCalledWith({
      limit: 100,
      order: { param: "updated_at", type: "desc" },
      with: ["contacts"],
    });
  });

  test("skips contact lookup if the current lead is the only tagged lead", async () => {
    const { service, client, source } = setup();
    client.lead.getLeads.mockResolvedValueOnce({ _embedded: { leads: [source] } });
    expect(await service.candidates(10)).toEqual([]);
    expect(client.contact.getContacts).not.toHaveBeenCalled();
  });

  test("a direct ID still requires the order tag before preview", async () => {
    const { preview, client, source } = setup();
    const other = { ...source, id: 20, _embedded: { ...source._embedded, tags: [] } };
    client.lead.getLeads.mockResolvedValueOnce({ _embedded: { leads: [source, other] } });
    await expect(preview()).rejects.toThrow("тег «Объединить» в заказ №20");
    expect(client.contact.updateContactById).not.toHaveBeenCalled();
  });

  test("preview is read-only, preserves extra values, old name, zero and false", async () => {
    const { preview, client } = setup();
    const { customer } = await preview();
    expect(customer.name).toBe("Тест Тестов");
    expect(customer.tags.map((t) => t.id)).toEqual([7, 8]);
    expect(customer.fields.find((f) => f.field_id === 1).values.map((v) => v.value)).toEqual([
      "+7 (000) 000-00-00",
      "123",
    ]);
    expect(customer.fields.find((f) => f.field_id === 2).values[0].value).toBe(false);
    expect(customer.fields.find((f) => f.field_id === 3).values[0].value).toBe(0);
    expect(customer.fields.find((f) => f.field_id === 4).values[0].value).toBe("keep");
    expect(client.contact.updateContactById).not.toHaveBeenCalled();
  });

  test("keeps the order contact, buyer, source and other orders when copying", async () => {
    const { old, source, target, client, service, logger } = setup();
    Object.assign(old._embedded, { customers: [{ id: 8 }] });
    await expect(service.preview(pair)).rejects.toThrow("Покупатель");
    source.price = 100;
    Object.assign(source._embedded, { catalog_elements: [{ id: 9 }] });
    const data = { ...pair, keepBoth: true };
    const plan = await service.preview(data);
    expect(plan.leadIds).toEqual([20]);
    expect(plan.customer.name).toBe(old.name);
    expect(client.contact.updateContactById).not.toHaveBeenCalled();
    client.link.addLinksByEntityType.mockImplementation(async () => {
      target._embedded.contacts = [
        { id: 1, is_main: true },
        { id: 2, is_main: false },
      ];
    });
    const result = await service.execute({ ...data, revision: plan.revision });
    expect(result).toMatchObject({ keepBoth: true, oldId: 2, newId: 1 });
    expect(client.contact.updateContactById).toHaveBeenCalledWith(
      1,
      expect.objectContaining({
        name: old.name,
        custom_fields_values: expect.arrayContaining([
          expect.objectContaining({
            field_id: 1,
            values: expect.arrayContaining([old.custom_fields_values[0].values[0]]),
          }),
        ]),
      }),
    );
    expect(client.link.addLinksByEntityType).toHaveBeenCalledWith("leads", [
      { entity_id: 20, to_entity_type: "contacts", to_entity_id: 1, metadata: { is_main: true } },
    ]);
    expect(client.link.deleteLinksByEntityType).not.toHaveBeenCalled();
    expect(client.lead.updateLeadById).not.toHaveBeenCalled();
    expect(logger.log).toHaveBeenCalledTimes(1);
  });

  test("a keep-both preview cannot be used for a destructive merge or vice versa", async () => {
    const { service, client } = setup();
    for (const keepBoth of [true, false]) {
      const { revision } = await service.preview({ ...pair, keepBoth });
      await expect(service.execute({ ...pair, keepBoth: !keepBoth, revision })).rejects.toThrow(
        "изменились",
      );
    }
    expect(client.contact.updateContactById).not.toHaveBeenCalled();
  });

  test("requires verification of both contacts before reporting success", async () => {
    const { service, logger, client } = setup();
    const data = { ...pair, keepBoth: true };
    const { revision } = await service.preview(data);
    await expect(service.execute({ ...data, revision })).rejects.toThrow("контакт №2 остался");
    expect(logger.log).not.toHaveBeenCalled();
    expect(client.link.deleteLinksByEntityType).not.toHaveBeenCalled();
  });

  test("recovers after the main contact changed, only for the pair still linked to the order", async () => {
    const { service, target, client } = setup();
    const data = { ...pair, keepBoth: true, previous: { oldId: 2, newId: 1 } };
    target._embedded.contacts = [
      { id: 1, is_main: true },
      { id: 2, is_main: false },
    ];
    const { revision } = await service.preview(data);
    await service.execute({ ...data, revision });
    expect(client.link.addLinksByEntityType).not.toHaveBeenCalled();
    expect(client.link.deleteLinksByEntityType).not.toHaveBeenCalled();
    target._embedded.contacts.pop();
    await expect(service.preview(data)).rejects.toThrow("уже откреплён");
  });

  test("batches links, verifies, removes tag and logs once", async () => {
    const { execute, client, logger, service } = setup();
    expect(await execute()).toMatchObject({ oldId: 2, newId: 1, ...pair });
    expect(client.link.addLinksByEntityType).toHaveBeenCalledWith(
      "leads",
      [20, 30].map((entity_id) => ({
        entity_id,
        to_entity_type: "contacts",
        to_entity_id: 1,
        metadata: { is_main: true },
      })),
    );
    expect(client.link.deleteLinksByEntityType).toHaveBeenCalledTimes(1);
    expect(client.lead.updateLeadById).toHaveBeenCalledWith(20, { tags_to_delete: [{ id: 8 }] });
    expect(logger.log).not.toHaveBeenCalled();
    service.report({ ...pair, oldId: 2, newId: 1, count: 2, stage: "done" });
    expect(logger.log).toHaveBeenCalledTimes(1);
  });

  test("rejects stale previews before any writes", async () => {
    const { old, preview, service, client } = setup();
    const { revision } = await preview();
    old.name = "Другое ФИО";
    await expect(service.execute({ ...pair, revision })).rejects.toThrow("изменились");
    expect(client.contact.updateContactById).not.toHaveBeenCalled();
  });

  test("preview and execution do not query talks or chats", async () => {
    const { client, preview, service } = setup();
    const plan = await preview();
    expect(plan).not.toHaveProperty("channel");
    await service.execute({ ...pair, revision: plan.revision });
    expect(client.talk.getTalks).not.toHaveBeenCalled();
    expect(client.contact.getContactToChat).not.toHaveBeenCalled();
  });

  test("still requires the retained contact to be linked to the source", async () => {
    const { fresh, preview, client } = setup();
    fresh._embedded.leads = [{ id: 99 }];
    await expect(preview()).rejects.toThrow("не привязан к исходной сделке");
    expect(client.contact.updateContactById).not.toHaveBeenCalled();
  });

  test("distinguishes a missing order, missing main contact and a shared contact", async () => {
    const { client, preview, source, target } = setup();
    client.lead.getLeads.mockResolvedValueOnce({ _embedded: { leads: [source] } });
    await expect(preview()).rejects.toThrow("Заказ №20 не найден");
    target._embedded.contacts = [];
    await expect(preview()).rejects.toThrow("В заказе №20 нет основного контакта");
    target._embedded.contacts = source._embedded.contacts;
    await expect(preview()).rejects.toThrow("один и тот же основной контакт №1");
    expect(client.contact.getContacts).not.toHaveBeenCalled();
  });

  test("reports all unsafe source details together before loading contacts", async () => {
    const { source, client, preview, logger } = setup();
    source.price = 500;
    source._embedded.contacts.push({ id: 3, is_main: false });
    Object.assign(source._embedded, { catalog_elements: [{ id: 4 }] });
    await expect(preview()).rejects.toThrow(/сделку №10.*контактов — 2.*Бюджет.*товары.*— 1/s);
    expect(client.contact.getContacts).not.toHaveBeenCalled();
    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(logger.error.mock.calls[0][0]).not.toMatch(/[\r\n]/);
  });

  test("lists each blocking relation on the order contact without extra requests", async () => {
    const { old, client, preview } = setup();
    Object.assign(old._embedded, {
      companies: [{ id: 6 }],
      customers: [{ id: 7 }, { id: 8 }],
      catalog_elements: [{ id: 9 }],
    });
    Object.assign(old, { closest_task_at: 1700000000 });
    await expect(preview()).rejects.toThrow(
      /Контакт №2.*компаний — 1.*«Покупатель» — 2.*каталога — 1.*незавершённая задача/s,
    );
    expect(client.contact.getContacts).toHaveBeenCalledTimes(1);
    expect(client.contact.updateContactById).not.toHaveBeenCalled();
  });

  test("identifies a task without suggesting unrelated links exist", async () => {
    const { old, preview, logger } = setup();
    Object.assign(old, { closest_task_at: 1700000000 });
    await expect(preview()).rejects.toThrow("Есть незавершённая задача");
    expect(logger.error.mock.calls[0][0]).not.toMatch(/компаний|каталога|Покупатель/);
  });

  test("stops before writing if a task appeared on the old contact after preview", async () => {
    const { old, preview, client, service } = setup();
    const { revision } = await preview();
    Object.assign(old, { closest_task_at: 1700000000 });
    await expect(service.execute({ ...pair, revision })).rejects.toThrow(
      /Перенос не начат.*контакт №2.*незавершённая задача/is,
    );
    expect(client.contact.updateContactById).not.toHaveBeenCalled();
  });

  test("does not detach if a single lead did not switch", async () => {
    const { client, execute } = setup();
    client.link.addLinksByEntityType.mockImplementation(async () => {});
    await expect(execute()).rejects.toThrow("контакт №1 стал основным в сделке №20");
    expect(client.link.deleteLinksByEntityType).not.toHaveBeenCalled();
  });

  test("refuses deletion when a link remains", async () => {
    const { client, execute } = setup();
    client.link.deleteLinksByEntityType.mockImplementation(async () => {});
    await expect(execute()).rejects.toThrow(/Контакт №2.*сделкой №20.*Удаление не запускали/s);
    expect(client.lead.updateLeadById).not.toHaveBeenCalled();
  });

  test("partial field update stops before linking", async () => {
    const { client, execute } = setup();
    client.contact.getContactById.mockImplementation(async () => ({ id: 1, name: "@nick" }));
    await expect(execute()).rejects.toThrow("ФИО");
    expect(client.link.addLinksByEntityType).not.toHaveBeenCalled();
  });

  test("checks two batches for 51 leads, without per-lead reads", async () => {
    const { old, execute, client } = setup();
    old._embedded.leads = Array.from({ length: 51 }, (_, n) => ({ id: n + 20 }));
    await execute();
    expect(client.link.addLinksByEntityType).toHaveBeenCalledTimes(2);
    expect(client.link.deleteLinksByEntityType).toHaveBeenCalledTimes(2);
    expect(client.lead.getLeads).toHaveBeenCalledTimes(4);
  });

  test("refuses a second simultaneous merge", async () => {
    const { service, preview } = setup();
    const data = { ...pair, revision: (await preview()).revision };
    const pending = service.execute(data);
    await expect(service.execute(data)).rejects.toThrow("Уже выполняется");
    expect(await pending).toMatchObject(pair);
  });

  test("rejects orders in the source position", async () => {
    const { source, preview, client } = setup();
    source.price = 100;
    await expect(preview()).rejects.toThrow("Бюджет сделки не равен нулю");
    expect(client.contact.updateContactById).not.toHaveBeenCalled();
  });

  test("reports a failed browser job without logging arbitrary client text", () => {
    const { service, logger } = setup();
    service.report({
      ...pair,
      oldId: 2,
      newId: 1,
      count: 2,
      stage: "leads",
      reason: "secret\\nsecret",
    });
    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(logger.error.mock.calls)).not.toContain("secret");
    expect(JSON.stringify(logger.error.mock.calls)).toContain("delete_leads");
  });

  test("gives a safe API error for permission failures after writes", async () => {
    const { client, execute, logger } = setup();
    client.link.deleteLinksByEntityType.mockRejectedValueOnce({
      response: { status: 403, detail: "private" },
    });
    await expect(execute()).rejects.toThrow(
      /открепить старый контакт.*проверки прав.*Удаление не запускали/s,
    );
    expect(client.lead.updateLeadById).not.toHaveBeenCalled();
    expect(JSON.stringify(logger.error.mock.calls)).not.toContain("private");
  });

  test("identifies an unsaved field without disclosing its value", async () => {
    const { old, execute, client, logger } = setup();
    Object.assign(old.custom_fields_values[0], { field_name: "Телефон" });
    const read = client.contact.getContactById.getMockImplementation();
    client.contact.getContactById.mockImplementationOnce(async (id) => ({
      ...(await read(id)),
      custom_fields_values: [],
    }));
    await expect(execute()).rejects.toThrow(/контакте №1.*поля «Телефон»/);
    expect(JSON.stringify(logger.error.mock.calls)).not.toContain("+7");
    expect(client.link.addLinksByEntityType).not.toHaveBeenCalled();
  });

  test("API error logs once without raw body and releases lock", async () => {
    const { execute, logger, client } = setup();
    client.contact.updateContactById.mockRejectedValueOnce(new Error("secret\nsecret"));
    await expect(execute()).rejects.toThrow("amoCRM");
    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(logger.error.mock.calls)).not.toContain("secret");
    expect(await execute()).toMatchObject(pair);
  });
});

test("internal amo action targets one ID, checks job errors and never deletes target order", async () => {
  const previous = globalThis.fetch;
  const replies = [
    { set: { data: [{ job_id: 9 }] } },
    { status: { data: [{ status: 3, processed_count: 1, total: 1 }] } },
    { set: { data: [{ job_id: 10 }] } },
    { status: { data: [{ status: 3, processed_count: 1, total: 1, errors: [{ count: 1 }] }] } },
  ];
  const fetchMock = mock(async (_url: string, _init: RequestInit) =>
    Response.json({ response: { multiactions: replies.shift() } }),
  );
  globalThis.fetch = fetchMock as any;
  try {
    await deleteAmoEntity(10, "contacts", 2);
    const [url, options] = fetchMock.mock.calls[0];
    expect(url).toEndWith("/ajax/v1/multiactions/set");
    expect(options.method).toBe("POST");
    const body = options.body as URLSearchParams;
    expect(body.get("request[multiactions][add][0][ids][]")).toBe("2");
    expect(body.get("request[multiactions][add][0][entity_type]")).toBe("1");
    expect(fetchMock.mock.calls[1][1].method).toBe("GET");
    await expect(deleteAmoEntity(10, "leads", 10)).rejects.toThrow("unconfirmed");
    await expect(deleteAmoEntity(10, "leads", 20)).rejects.toThrow("ID");
    expect(fetchMock).toHaveBeenCalledTimes(4);
  } finally {
    globalThis.fetch = previous;
  }
});
