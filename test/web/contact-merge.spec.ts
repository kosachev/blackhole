import { describe, expect, mock, test } from "bun:test";
import { ContactMergeService } from "../../src/web/contact-merge.service";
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
  const talks = [
    { contact_id: 1, entity_id: 10, entity_type: "lead", chat_id: "chat", origin: "telegram" },
  ];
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
      getContactToChat: mock(async () => ({
        _embedded: { chats: [{ contact_id: 1, chat_id: "chat" }] },
      })),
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
    talk: {
      getTalks: mock(async (_params: { filter: (f: object) => void }) => ({ _embedded: { talks } })),
    },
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
  const logger = { log: mock(() => {}), error: mock(() => {}) };
  Object.assign(service, { logger });
  const preview = () => service.preview(pair);
  const execute = async () => service.execute({ ...pair, revision: (await preview()).revision });
  return { client, old, source, talks, service, preview, execute, logger };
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
    await expect(preview()).rejects.toThrow("теги обеих сделок");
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

  test("queries only the new contact and ignores old talks during preview and execution", async () => {
    const { client, talks, execute } = setup();
    const single = mock((_key: string, _id: number) => {});
    client.talk.getTalks.mockImplementation(async ({ filter }) => {
      filter({ single });
      return { _embedded: { talks } };
    });
    talks.push({ ...talks[0], contact_id: 2, chat_id: "old", entity_id: 30 });
    expect(await execute()).toMatchObject({ oldId: 2, newId: 1 });
    expect(single.mock.calls).toEqual([["contact_id", 1], ["contact_id", 1]]);
    expect(client.contact.getContactToChat).not.toHaveBeenCalled();
  });

  test("old talks alone cannot confirm a chat for the new contact", async () => {
    const { client, talks, preview } = setup();
    talks[0].contact_id = 2;
    client.contact.getContactToChat.mockResolvedValueOnce({
      _embedded: { chats: [{ contact_id: 2, chat_id: "old" }] },
    });
    await expect(preview()).rejects.toThrow("подтвердить чат");
    expect(client.contact.updateContactById).not.toHaveBeenCalled();
  });

  test("matches closed talks with serialized IDs without extra requests", async () => {
    const { preview, client, talks } = setup();
    Object.assign(talks[0], {
      status: "closed",
      entity_type: "leads",
      contact_id: "1",
      entity_id: "10",
    });
    expect((await preview()).channel).toBe("telegram");
    expect(client.contact.getContactToChat).not.toHaveBeenCalled();
  });

  test("checks the direct chat link when a closed talk lost its deal reference", async () => {
    const { preview, client, talks } = setup();
    Object.assign(talks[0], { status: "closed", entity_type: null, entity_id: null });
    expect((await preview()).channel).toBe("telegram");
    expect(client.contact.getContactToChat).toHaveBeenCalledWith({ contact_id: [1] });
    expect(client.contact.updateContactById).not.toHaveBeenCalled();
  });

  test("accepts a verified contact chat without a talk and refuses a changed chat on execute", async () => {
    const { preview, client, service, talks } = setup();
    talks.length = 0;
    const { revision } = await preview();
    client.contact.getContactToChat.mockResolvedValueOnce({
      _embedded: { chats: [{ contact_id: 1, chat_id: "other" }] },
    });
    await expect(service.execute({ ...pair, revision })).rejects.toThrow("изменились");
    expect(client.contact.updateContactById).not.toHaveBeenCalled();
  });

  test("requires a new contact chat and ignores unrelated links", async () => {
    const { preview, client, talks } = setup();
    talks.length = 0;
    client.contact.getContactToChat.mockResolvedValueOnce({ _embedded: { chats: [] } });
    await expect(preview()).rejects.toThrow("подтвердить чат");
    client.contact.getContactToChat.mockResolvedValueOnce({
      _embedded: {
        chats: [
          { contact_id: 2, chat_id: "old" },
          { contact_id: 1, chat_id: "chat" },
        ],
      },
    });
    expect((await preview()).newId).toBe(1);
    expect(client.contact.updateContactById).not.toHaveBeenCalled();
  });

  test("does not infer the chat from a different deal or multiple channels", async () => {
    const { preview, client, talks } = setup();
    talks[0].entity_id = 99;
    await expect(preview()).rejects.toThrow("подтвердить чат");
    talks.length = 0;
    client.contact.getContactToChat.mockResolvedValueOnce({
      _embedded: {
        chats: [
          { contact_id: 1, chat_id: "one" },
          { contact_id: 1, chat_id: "two" },
        ],
      },
    });
    await expect(preview()).rejects.toThrow("подтвердить чат");
    expect(client.contact.updateContactById).not.toHaveBeenCalled();
  });

  test("does not detach if a single lead did not switch", async () => {
    const { client, execute } = setup();
    client.link.addLinksByEntityType.mockImplementation(async () => {});
    await expect(execute()).rejects.toThrow("основной контакт");
    expect(client.link.deleteLinksByEntityType).not.toHaveBeenCalled();
  });

  test("refuses deletion when a link remains", async () => {
    const { client, execute } = setup();
    client.link.deleteLinksByEntityType.mockImplementation(async () => {});
    await expect(execute()).rejects.toThrow("Остались связи");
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
    await expect(preview()).rejects.toThrow("состав");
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
