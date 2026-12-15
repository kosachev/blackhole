import { createHash } from "node:crypto";
import { ConflictException, Injectable, Logger } from "@nestjs/common";
import type { ResponseGetContactById as Contact } from "@shevernitskiy/amo/src/api/contact/types";
import type { ResponseGetLeadById as Lead } from "@shevernitskiy/amo/src/api/lead/types";
import { AmoService } from "../amo/amo.service";

export type MergeRequest = { source: number; target: number; revision?: string };

export type MergeResult = MergeRequest & {
  oldId: number;
  newId: number;
  count: number;
  stage: "done" | "contacts" | "leads";
  reason?: string;
};

const validId = (id: number) => Number.isSafeInteger(id) && id > 0;
const mergeTag = (lead: Lead) =>
  lead?._embedded.tags?.find((tag) => tag.name.trim().toLowerCase() === "объединить")?.id;

function check(ok: unknown, reason: string): asserts ok {
  if (!ok) throw new ConflictException(reason);
}

function filledFields(contact: Contact) {
  return (contact.custom_fields_values ?? [])
    .map((field) => ({
      ...field,
      values: field.values?.filter((v) => v.value != null && String(v.value).trim() !== ""),
    }))
    .filter((field) => field.values?.length);
}

export function mergeContact(old: Contact, fresh: Contact) {
  const name = old.name?.trim();
  check(name, "У контакта заказа нет ФИО");
  const result = new Map(filledFields(fresh).map((field) => [field.field_id, field]));
  for (const field of filledFields(old)) {
    const code = field.field_code;
    if (code === "PHONE" || code === "EMAIL") {
      const values = [...field.values, ...(result.get(field.field_id)?.values ?? [])];
      const seen = new Set<string>();
      field.values = values.filter(({ value }) => {
        const raw = String(value).trim().toLowerCase();
        const key = code === "PHONE" ? raw.replace(/[()\s+-]/g, "") : raw;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    }
    result.set(field.field_id, field);
  }
  const tags = [...(fresh._embedded.tags ?? []), ...(old._embedded.tags ?? [])];
  return {
    name,
    first_name: old.first_name || (!old.last_name ? name : ""),
    last_name: old.last_name || "",
    tags: [...new Map(tags.map(({ id, name }) => [id, { id, name }])).values()],
    fields: [...result.values()],
  };
}

function verifyContact(actual: Contact, expected: ReturnType<typeof mergeContact>) {
  check(actual?.name?.trim() === expected.name, "ФИО не сохранено");
  check(
    expected.tags.every((t) => actual._embedded.tags?.some((a) => a.id === t.id)),
    "Потерян тег",
  );
  for (const field of expected.fields) {
    const saved = actual.custom_fields_values?.find((f) => f.field_id === field.field_id);
    check(
      field.values.every((v) =>
        saved?.values?.some(
          (a) =>
            JSON.stringify(a.value) === JSON.stringify(v.value) &&
            (!v.enum_id || a.enum_id === v.enum_id),
        ),
      ),
      `Не сохранено поле ${field.field_id}`,
    );
  }
}

@Injectable()
export class ContactMergeService {
  private readonly logger = new Logger(ContactMergeService.name);
  private busy = false;

  constructor(private readonly amo: AmoService) {}

  async candidates(source: number) {
    check(validId(source), "Некорректная сделка");
    return this.run({ source, target: 0 }, "list", async () => {
      const { lead, contact } = this.amo.client;
      const tag = mergeTag(await lead.getLeadById(source));
      check(validId(tag), "У сделки из чата нет тега «Объединить»");
      const limit = 100;
      // Older orders can be tagged today. Filter the latest updates locally.
      const page = await lead.getLeads({
        limit,
        order: { param: "updated_at", type: "desc" },
        with: ["contacts"],
      });
      const items = (page?._embedded.leads ?? []).filter(
        (l) => l.id !== source && mergeTag(l) === tag,
      );
      const main = (l: Lead) => l._embedded.contacts?.find((c) => c.is_main)?.id;
      const ids = [...new Set(items.map(main).filter(validId))];
      const contacts = ids.length
        ? await contact.getContacts({ filter: (f) => f.multi("id", ids), limit })
        : null;
      return items.map((item) => {
        const customer = contacts?._embedded.contacts.find((c) => c.id === main(item));
        const phone =
          customer?.custom_fields_values?.find((f) => f.field_code === "PHONE")?.values?.[0]
            ?.value ?? "";
        return {
          id: item.id,
          name: customer?.name || item.name,
          phone,
          price: item.price,
          date: item.created_at,
        };
      });
    });
  }

  private async prepare({ source, target }: MergeRequest) {
    check(validId(source) && validId(target) && source !== target, "Проверьте номера сделок");
    const { lead, contact } = this.amo.client;
    const pair = await lead.getLeads({
      filter: (f) => f.multi("id", [source, target]),
      with: ["contacts", "catalog_elements"],
    });
    const from = pair?._embedded.leads.find((l) => l.id === source);
    const to = pair?._embedded.leads.find((l) => l.id === target);
    const tag = mergeTag(to);
    check(validId(tag) && mergeTag(from) === tag, "Проверьте теги обеих сделок");
    check(
      from._embedded.contacts?.length === 1 &&
        !from.price &&
        !from._embedded.catalog_elements?.length,
      "Проверьте состав сделки из чата",
    );
    const newId = from._embedded.contacts.find((c) => c.is_main)?.id;
    const oldId = to._embedded.contacts?.find((c) => c.is_main)?.id;
    check(validId(newId) && validId(oldId) && newId !== oldId, "Проверьте основные контакты");
    const ids = [oldId, newId];
    const contacts = await contact.getContacts({
      filter: (f) => f.multi("id", ids),
      with: ["leads", "customers", "catalog_elements"],
    });
    const old = contacts?._embedded.contacts.find((c) => c.id === oldId);
    const fresh = contacts?._embedded.contacts.find((c) => c.id === newId);
    check(old && fresh && !old.is_deleted && !fresh.is_deleted, "Контакт недоступен");
    const leadIds = old._embedded.leads?.map((l) => l.id).sort((a, b) => a - b);
    check(
      leadIds?.includes(target) && leadIds.every(validId) && !leadIds.includes(source),
      "Связи изменились",
    );
    check(
      fresh._embedded.leads?.some((l) => l.id === source),
      "Новый контакт больше не привязан к исходной сделке.",
    );
    this.checkOtherLinks(old);
    const chat = await this.findChat(source, oldId, newId, fresh._embedded.leads.length);
    const customer = mergeContact(old, fresh);
    const revision = createHash("sha256")
      .update(
        JSON.stringify([
          source,
          target,
          oldId,
          newId,
          from.updated_at,
          to.updated_at,
          old.updated_at,
          fresh.updated_at,
          leadIds,
          customer,
          chat.chat_id,
          tag,
        ]),
      )
      .digest("hex");
    return {
      old,
      fresh,
      plan: { oldId, newId, tag, leadIds, customer, revision, channel: chat.origin },
    };
  }

  private async findChat(source: number, oldId: number, newId: number, leadCount: number) {
    const { talk, contact } = this.amo.client;
    const ids = [oldId, newId];
    const page = await talk.getTalks({ filter: (f) => f.multi("contact_id", ids), limit: 250 });
    const talks = page?._embedded.talks ?? [];
    check(
      !page?._links?.next,
      "Не удалось проверить все беседы контактов. Объединение остановлено.",
    );
    check(
      !talks.some((t) => Number(t.contact_id) === oldId),
      "Проверьте беседы старого контакта. Автоматическое удаление недоступно.",
    );
    const own = talks.filter((t) => Number(t.contact_id) === newId && t.chat_id);
    const match = own.find(
      (t) => Number(t.entity_id) === source && ["lead", "leads"].includes(t.entity_type),
    );
    if (match) return match;

    // A chat belongs to the contact even when a closed talk has no lead reference.
    const response = await contact.getContactToChat({ contact_id: ids });
    const links = response?._embedded.chats ?? [];
    check(
      !links.some((c) => Number(c.contact_id) === oldId),
      "У старого контакта есть чат. Проверьте его перед объединением.",
    );
    const chats = links.filter((c) => Number(c.contact_id) === newId && c.chat_id);
    const chat_id = chats[0]?.chat_id;
    check(
      leadCount === 1 &&
        chats.length === 1 &&
        own.every(
          (t) =>
            t.chat_id === chat_id &&
            t.entity_type !== "customer" &&
            (!t.entity_id || Number(t.entity_id) === source),
        ),
      `Не удалось подтвердить чат контакта №${newId} в сделке №${source}. Проверьте привязку чата и доступ интеграции к каналу.`,
    );
    return { chat_id, origin: own.find((t) => t.chat_id === chat_id)?.origin || "Чат" };
  }

  private checkOtherLinks(contact: Contact) {
    const links = contact._embedded;
    check(
      !links.companies?.length &&
        !links.customers?.length &&
        !links.catalog_elements?.length &&
        !contact.closest_task_at,
      "Есть другие связи или задачи старого контакта",
    );
  }

  preview(data: MergeRequest) {
    return this.run(data, "preview", async () => (await this.prepare(data)).plan);
  }

  async execute(data: MergeRequest) {
    check(!this.busy, "Уже выполняется объединение");
    this.busy = true;
    try {
      return await this.run(data, "prepare", async (log) => {
        const { old, plan } = await this.prepare(data);
        const { oldId, newId, tag, leadIds, customer, revision } = plan;
        log.details = `old_contact_id: ${oldId}, new_contact_id: ${newId}, leads: ${leadIds.length}`;
        check(revision === data.revision, "Данные изменились, откройте предпросмотр заново");
        const { contact, link, lead } = this.amo.client;
        log.stage = "update";
        const { name, first_name, last_name, tags, fields } = customer;
        const updated = await contact.updateContactById(newId, {
          name,
          first_name,
          last_name,
          _embedded: { tags: tags.map(({ id }) => ({ id })) },
          custom_fields_values: fields.map(({ field_id, values }) => ({ field_id, values })),
        });
        check(updated?.id === newId, "Контакт не обновлён");
        const savedContact = await contact.getContactById(newId);
        check(savedContact?.id === newId, "Не подтверждён ID нового контакта");
        verifyContact(savedContact, customer);

        // Verify all batches before unlinking even one old contact.
        for (let i = 0; i < leadIds.length; i += 50) {
          const batch = leadIds.slice(i, i + 50);
          log.stage = `link_${i}`;
          await link.addLinksByEntityType(
            "leads",
            batch.map((entity_id) => ({
              entity_id,
              to_entity_type: "contacts",
              to_entity_id: newId,
              metadata: { is_main: true },
            })),
          );
          const saved = await lead.getLeads({
            filter: (f) => f.multi("id", batch),
            with: ["contacts"],
            limit: 50,
          });
          check(
            batch.every((id) =>
              saved?._embedded.leads.some(
                (l) =>
                  l.id === id && l._embedded.contacts?.some((c) => c.id === newId && c.is_main),
              ),
            ),
            "Не подтверждён основной контакт",
          );
        }
        for (let i = 0; i < leadIds.length; i += 50) {
          log.stage = `unlink_${i}`;
          await link.deleteLinksByEntityType(
            "leads",
            leadIds.slice(i, i + 50).map((entity_id) => ({
              entity_id,
              to_entity_type: "contacts",
              to_entity_id: oldId,
            })),
          );
        }
        log.stage = "verify";
        const remaining = await contact.getContactById(oldId, {
          with: ["leads", "customers", "catalog_elements"],
        });
        check(
          remaining?.id === oldId && remaining._embedded.leads?.length === 0,
          "Остались связи со сделками",
        );
        this.checkOtherLinks(remaining);
        check(
          remaining.first_name === old.first_name &&
            remaining.last_name === old.last_name &&
            remaining.name === old.name &&
            JSON.stringify(filledFields(remaining)) === JSON.stringify(filledFields(old)) &&
            JSON.stringify(remaining._embedded.tags) === JSON.stringify(old._embedded.tags),
          "Старый контакт изменился во время переноса",
        );
        log.stage = "tag";
        const result = await lead.updateLeadById(data.target, { tags_to_delete: [{ id: tag }] });
        check(result?.id === data.target, "Тег не снят");
        return { source: data.source, target: data.target, oldId, newId, revision };
      });
    } finally {
      this.busy = false;
    }
  }

  // The browser is the only party that sees the result of the two session-bound deletes.
  report(data: MergeResult) {
    const { source, target, oldId, newId, count, stage, reason } = data;
    check(
      [source, target, oldId, newId, count].every(validId) &&
        ["done", "contacts", "leads"].includes(stage),
      "Некорректный результат",
    );
    const ids = `source: ${source}, target: ${target}, old_contact_id: ${oldId}, new_contact_id: ${newId}, leads: ${count}`;
    if (stage === "done") {
      this.logger.log(`USERSCRIPT_CONTACT_MERGE, ${ids}`);
    } else {
      const code =
        typeof reason === "string" &&
        /^(http_\d{3}|rejected|no_job|unconfirmed|network)$/.test(reason)
          ? reason
          : "unknown";
      this.logger.error(
        `USERSCRIPT_CONTACT_MERGE_ERROR, ${ids}, stage: delete_${stage}, old_contact_deleted: ${stage === "leads" ? "yes" : "unknown"}, error: ${code}`,
      );
    }
    return { ok: true };
  }

  private async run<T>(
    data: MergeRequest,
    stage: string,
    fn: (log: { stage: string; details: string }) => Promise<T>,
  ) {
    const ids = `source: ${validId(data?.source) ? data.source : 0}, target: ${validId(data?.target) ? data.target : 0}`;
    const log = { stage, details: "" };
    try {
      return await this.amo.withErrors(() => fn(log));
    } catch (error) {
      const reason = error instanceof ConflictException ? error.message : "Ошибка amoCRM";
      const status =
        Number(error.response?.status) || Number(/^(\d{3}) /.exec(error.message)?.[1]) || 0;
      const code =
        error.response?.["validation-errors"]?.[0]?.errors?.[0]?.code ?? error.constructor?.name;
      this.logger.error(
        `USERSCRIPT_CONTACT_MERGE_ERROR, ${ids}, ${log.details ? log.details + ", " : ""}stage: ${log.stage}, status: ${status}, error: ${reason}, code: ${/^[\w.-]{1,60}$/.test(code ?? "") ? code : "-"}`,
      );
      throw new ConflictException(reason);
    }
  }
}
