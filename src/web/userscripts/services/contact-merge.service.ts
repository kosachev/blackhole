import { createHash } from "node:crypto";
import { ConflictException, Injectable, Logger } from "@nestjs/common";
import type { ResponseGetContactById as Contact } from "@shevernitskiy/amo/src/api/contact/types";
import type { ResponseGetLeadById as Lead } from "@shevernitskiy/amo/src/api/lead/types";
import { AmoService } from "../../../amo/amo.service";

export type MergeRequest = {
  source: number;
  target: number;
  revision?: string;
  keepBoth?: boolean;
  previous?: { oldId: number; newId: number };
};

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

function amoFailure(stage: string, status: number) {
  const operation = {
    list: "загрузить список заказов",
    preview: "проверить сделки и контакты",
    prepare: "повторно проверить сделки и контакты",
    update: "сохранить и проверить данные нового контакта",
    link: "назначить новый контакт основным во всех сделках",
    unlink: "открепить старый контакт от всех сделок",
    verify: "проверить старый контакт после переноса",
    tag: "снять тег «Объединить» с заказа",
  }[stage.split("_")[0]];
  const reason = {
    400: "amoCRM отклонила данные. Проверьте заполнение полей.",
    401: "Нужно восстановить доступ интеграции к amoCRM. Обратитесь к администратору.",
    403: "amoCRM запретила операцию. Обратитесь к администратору для проверки прав.",
    404: "Запись не найдена в amoCRM. Проверьте, доступны ли обе сделки и контакты.",
    429: "Превышен лимит запросов amoCRM. Подождите несколько минут.",
  }[status];
  return `Не удалось ${operation}. ${reason || "Ошибка связи с amoCRM или обработки ответа."}`;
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
  check(name, `У контакта №${old.id} не заполнено ФИО. Укажите его в карточке контакта заказа.`);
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
  check(
    actual.name?.trim() === expected.name,
    `ФИО контакта №${actual.id} отличается от предпросмотра.`,
  );
  const missingTag = expected.tags.find((t) => !actual._embedded.tags?.some((a) => a.id === t.id));
  check(!missingTag, `В контакте №${actual.id} не сохранился тег №${missingTag?.id}.`);
  for (const field of expected.fields) {
    const name = field.field_name?.replace(/\s+/g, " ").trim().slice(0, 80);
    const label = name ? `«${name}»` : `№${field.field_id}`;
    const saved = actual.custom_fields_values?.find((f) => f.field_id === field.field_id);
    check(
      field.values.every((v) =>
        saved?.values?.some(
          (a) =>
            JSON.stringify(a.value) === JSON.stringify(v.value) &&
            (!v.enum_id || a.enum_id === v.enum_id),
        ),
      ),
      `В контакте №${actual.id} не все значения поля ${label} совпадают с предпросмотром.`,
    );
  }
}

@Injectable()
export class ContactMergeService {
  private readonly logger = new Logger(ContactMergeService.name);
  private busy = false;

  constructor(private readonly amo: AmoService) {}

  async candidates(source: number) {
    check(validId(source), "Не удалось определить номер исходной сделки. Откройте её заново.");
    return this.run({ source, target: 0 }, "list", async () => {
      const { lead, contact } = this.amo.client;
      const from = await lead.getLeadById(source);
      check(from, `Исходная сделка №${source} недоступна. Проверьте номер и права доступа.`);
      const tag = mergeTag(from);
      check(validId(tag), `Добавьте тег «Объединить» в исходную сделку №${source} и сохраните её.`);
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

  private async prepare({ source, target, keepBoth = false, previous }: MergeRequest) {
    check(typeof keepBoth === "boolean", "Заново выберите способ переноса.");
    check(validId(source), "Не удалось определить номер исходной сделки. Откройте её заново.");
    check(validId(target), "Введите полный номер заказа в amoCRM.");
    check(source !== target, `Вы выбрали саму исходную сделку №${source}. Выберите другой заказ.`);
    const { lead, contact } = this.amo.client;
    const pair = await lead.getLeads({
      filter: (f) => f.multi("id", [source, target]),
      with: ["contacts", "catalog_elements"],
    });
    const from = pair?._embedded.leads.find((l) => l.id === source);
    const to = pair?._embedded.leads.find((l) => l.id === target);
    check(from, `Исходная сделка №${source} недоступна. Проверьте номер и права доступа.`);
    check(to, `Заказ №${target} не найден или недоступен. Проверьте номер и права доступа.`);
    const tag = mergeTag(to);
    check(validId(tag), `Добавьте тег «Объединить» в заказ №${target} и сохраните его.`);
    check(
      mergeTag(from) === tag,
      `В исходной сделке №${source} нужен тот же тег «Объединить», что и в заказе №${target}.`,
    );

    if (!keepBoth) {
      const issues = [];
      const count = from._embedded.contacts?.length ?? 0;
      if (!count) issues.push("Нет контакта. Нужен один контакт с чатом.");
      if (count > 1) issues.push(`Привязано контактов — ${count}. Должен быть только один.`);
      if (from.price) issues.push("Бюджет сделки не равен нулю.");
      if (from._embedded.catalog_elements?.length) {
        issues.push(
          `Есть товары или элементы каталога — ${from._embedded.catalog_elements.length}.`,
        );
      }
      check(
        !issues.length,
        `Исходную сделку №${source} нельзя удалить автоматически.\n• ${issues.join("\n• ")}\nПроверьте, что открыли сделку из чата. Можно добавить контакт в заказ и сохранить обе сделки.`,
      );
    }
    const newId = from._embedded.contacts?.find((c) => c.is_main)?.id;
    const mainId = to._embedded.contacts?.find((c) => c.is_main)?.id;
    const alreadyMain = keepBoth && mainId === newId && !!previous;
    const oldId = alreadyMain ? previous.oldId : mainId;
    if (keepBoth && previous) {
      check(
        previous.newId === newId && previous.oldId === oldId,
        "Основные контакты изменились. Откройте обе сделки и проверьте контакты.",
      );
      check(
        to._embedded.contacts?.some((c) => c.id === oldId),
        `Старый контакт уже откреплён от заказа №${target}. Проверьте результат переноса вручную.`,
      );
    }
    check(validId(newId), `Назначьте основной контакт в исходной сделке №${source}.`);
    check(
      validId(oldId),
      `В заказе №${target} нет основного контакта. Назначьте его и сохраните заказ.`,
    );
    check(
      newId !== oldId,
      `В обеих сделках уже один и тот же основной контакт №${newId}. Перенос не нужен.`,
    );
    const ids = [oldId, newId];
    const contacts = await contact.getContacts({
      filter: (f) => f.multi("id", ids),
      with: ["leads", "customers", "catalog_elements"],
    });
    const old = contacts?._embedded.contacts.find((c) => c.id === oldId);
    const fresh = contacts?._embedded.contacts.find((c) => c.id === newId);
    check(
      old && !old.is_deleted,
      `Контакт №${oldId} из заказа №${target} удалён или недоступен. Проверьте заказ.`,
    );
    check(
      fresh && !fresh.is_deleted,
      `Контакт №${newId} из исходной сделки №${source} удалён или недоступен. Проверьте сделку.`,
    );
    const linked = old._embedded.leads?.map((l) => l.id);
    check(
      linked?.includes(target),
      `У контакта №${oldId} нет связи с заказом №${target}. Обновите карточку заказа.`,
    );
    const leadIds = keepBoth ? [target] : linked.sort((a, b) => a - b);
    check(
      leadIds.every(validId),
      `Не удалось определить номера всех сделок контакта №${oldId}. Обратитесь к администратору.`,
    );
    check(
      !leadIds.includes(source),
      `Контакт №${oldId} из заказа также связан с исходной сделкой №${source}. Проверьте обе карточки.`,
    );
    check(
      fresh._embedded.leads?.some((l) => l.id === source),
      `Контакт №${newId} больше не привязан к исходной сделке №${source}. Обновите карточку сделки.`,
    );
    if (!keepBoth) this.checkOtherLinks(old, newId);
    const customer = mergeContact(old, fresh);
    const revision = createHash("sha256")
      .update(
        JSON.stringify([
          source,
          target,
          oldId,
          newId,
          keepBoth,
          alreadyMain,
          from.updated_at,
          to.updated_at,
          old.updated_at,
          fresh.updated_at,
          leadIds,
          customer,
          tag,
        ]),
      )
      .digest("hex");
    return {
      old,
      alreadyMain,
      plan: { oldId, newId, tag, leadIds, customer, revision, keepBoth },
    };
  }

  private checkOtherLinks(contact: Contact, newId: number) {
    const { companies, customers, catalog_elements } = contact._embedded;
    const issues = [];
    if (companies?.length) issues.push(`Связанных компаний — ${companies.length}.`);
    if (customers?.length) issues.push(`Карточек «Покупатель» — ${customers.length}.`);
    if (catalog_elements?.length) issues.push(`Элементов каталога — ${catalog_elements.length}.`);
    if (contact.closest_task_at) issues.push("Есть незавершённая задача.");
    if (!issues.length) return;
    const action =
      contact.closest_task_at && issues.length === 1
        ? `Откройте задачу в карточке контакта. Если она ещё актуальна, перенесите её на контакт №${newId}.`
        : `Откройте карточку контакта и вручную перенесите нужные связи${contact.closest_task_at ? " и задачи" : ""} на контакт №${newId}.`;
    throw new ConflictException(
      `Контакт №${contact.id} нельзя удалить автоматически.\n• ${issues.join("\n• ")}\n${action}`,
    );
  }

  preview(data: MergeRequest) {
    return this.run(data, "preview", async () => (await this.prepare(data)).plan);
  }

  async execute(data: MergeRequest) {
    check(
      !this.busy,
      "Уже выполняется объединение. Дождитесь его завершения и заново выберите заказ.",
    );
    this.busy = true;
    try {
      return await this.run(data, "prepare", async (log) => {
        const { old, plan, alreadyMain } = await this.prepare(data);
        const { oldId, newId, tag, leadIds, customer, revision } = plan;
        log.details = `old_contact_id: ${oldId}, new_contact_id: ${newId}, leads: ${leadIds.length}`;
        check(
          revision === data.revision,
          "После предпросмотра данные сделок или контактов изменились. Заново выберите заказ и проверьте данные.",
        );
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
        check(updated?.id === newId, `amoCRM не подтвердила обновление контакта №${newId}.`);
        const savedContact = await contact.getContactById(newId);
        check(
          savedContact?.id === newId,
          `Не удалось проверить сохранённые данные контакта №${newId}.`,
        );
        verifyContact(savedContact, customer);

        const resultIds = {
          source: data.source,
          target: data.target,
          oldId,
          newId,
          revision,
          keepBoth: plan.keepBoth,
        };
        // Verify all batches before unlinking even one old contact.
        for (let i = 0; i < leadIds.length; i += 50) {
          const batch = leadIds.slice(i, i + 50);
          log.stage = `link_${i}`;
          if (!alreadyMain)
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
          if (plan.keepBoth) {
            const contacts = saved?._embedded.leads.find((l) => l.id === data.target)?._embedded
              .contacts;
            check(
              contacts?.some((c) => c.id === oldId),
              `Не удалось подтвердить, что контакт №${oldId} остался в заказе №${data.target}.`,
            );
          }
          const failed = batch.find(
            (id) =>
              !saved?._embedded.leads.some(
                (l) =>
                  l.id === id && l._embedded.contacts?.some((c) => c.id === newId && c.is_main),
              ),
          );
          check(
            !failed,
            `Не удалось подтвердить, что контакт №${newId} стал основным в сделке №${failed}. Старый контакт №${oldId} не открепляли.`,
          );
        }
        if (plan.keepBoth) {
          this.logger.log(
            `USERSCRIPT_CONTACT_MERGE, source: ${data.source}, target: ${data.target}, ${log.details}, mode: keep_both`,
          );
          return resultIds;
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
        const leads = remaining?._embedded.leads;
        check(
          remaining?.id === oldId && Array.isArray(leads),
          `Не удалось проверить оставшиеся сделки контакта №${oldId}.`,
        );
        check(
          !leads.length,
          `Контакт №${oldId} всё ещё связан со сделкой №${leads[0]?.id}. Осталось связей со сделками — ${leads.length}.`,
        );
        this.checkOtherLinks(remaining, newId);
        check(
          remaining.first_name === old.first_name &&
            remaining.last_name === old.last_name &&
            remaining.name === old.name &&
            JSON.stringify(filledFields(remaining)) === JSON.stringify(filledFields(old)) &&
            JSON.stringify(remaining._embedded.tags) === JSON.stringify(old._embedded.tags),
          `Во время переноса изменились ФИО, поля или теги контакта №${oldId}. Сравните его с контактом №${newId}.`,
        );
        log.stage = "tag";
        const result = await lead.updateLeadById(data.target, { tags_to_delete: [{ id: tag }] });
        check(
          result?.id === data.target,
          `Не удалось подтвердить снятие тега «Объединить» с заказа №${data.target}.`,
        );
        return resultIds;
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
    const mode = data?.keepBoth === true ? "mode: keep_both, " : "";
    try {
      return await this.amo.withErrors(() => fn(log));
    } catch (error) {
      const status =
        Number(error?.response?.status) || Number(/^(\d{3}) /.exec(error?.message)?.[1]) || 0;
      const reason =
        error instanceof ConflictException ? error.message : amoFailure(log.stage, status);
      const code =
        error?.response?.["validation-errors"]?.[0]?.errors?.[0]?.code ?? error?.constructor?.name;
      this.logger.error(
        `USERSCRIPT_CONTACT_MERGE_ERROR, ${ids}, ${mode}${log.details ? log.details + ", " : ""}stage: ${log.stage}, status: ${status}, error: ${reason.replace(/\s+/g, " ")}, code: ${/^[\w.-]{1,60}$/.test(code ?? "") ? code : "-"}`,
      );
      if (stage !== "prepare") throw new ConflictException(reason);
      if (log.stage === "prepare") throw new ConflictException(`Перенос не начат. ${reason}`);
      throw new ConflictException(
        `${reason}\nУдаление не запускали. Часть изменений могла сохраниться. Проверьте заказ №${data.target} и контакты перед повторной попыткой.`,
      );
    }
  }
}
