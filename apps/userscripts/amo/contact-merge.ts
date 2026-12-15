import type { ContactMergeService } from "../../../src/web/contact-merge.service";
import { BACKEND_BASE_URL, deleteAmoEntity } from "../common";
import { Plugin } from "./plugin";
import { Modal } from "./modal";

type Preview = Awaited<ReturnType<ContactMergeService["preview"]>>;
type Candidate = Awaited<ReturnType<ContactMergeService["candidates"]>>[number];
type Transfer = Awaited<ReturnType<ContactMergeService["execute"]>>;

export class ContactMerge extends Plugin {
  private modal = new Modal("ContactMerge", {
    title: "Объединить с заказом",
    menu: { icon: "🔗", text: "Объединить с заказом" },
  });
  private disposed = false;

  constructor(leadId: number) {
    super(leadId);
    this.modal.initMenu(() => this.open());
  }

  destructor() {
    this.disposed = true;
    $("#modalOpenBtnContactMerge").closest("li").remove();
    if (this.modal.el.length) this.modal.close();
  }

  private open() {
    if (this.modal.el.length || this.disposed) return;
    this.modal.create("Загружаем заказы…");
    const root = this.modal.inner;
    let active = false;
    const request = async (path: string, data?: object) => {
      const response = await fetch(`${BACKEND_BASE_URL}/web/contact_merge${path}`, {
        method: data ? "POST" : "GET",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
        cache: "no-store",
        redirect: "error",
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.message || "Не удалось выполнить объединение");
      return result;
    };
    const run = async (fn: () => Promise<void>) => {
      if (active || this.disposed) return;
      active = true;
      this.modal.loading = true;
      try {
        await fn();
      } catch (error) {
        root
          .empty()
          .append($("<p>").text(error instanceof Error ? error.message : "Ошибка amoCRM"));
        root.append(
          $('<button class="btn btn-default">Закрыть</button>').on("click", () =>
            this.modal.close(),
          ),
        );
      } finally {
        active = false;
        if (root[0]?.isConnected) this.modal.loading = false;
      }
    };
    const source = this.lead_id;
    const execute = async (target: number, plan: Preview) => {
      if (
        location.hostname !== "gerda.amocrm.ru" ||
        !root[0].isConnected ||
        Number(location.pathname.split("/")[3]) !== source
      )
        throw new Error("Откройте исходную сделку");
      this.modal.el.find(".modal-backdrop, .modal-body__close").off("click");
      this.modal.el.find(".modal-body__close").hide();
      root.text("Переносим данные. Не закрывайте страницу.");
      const result: Transfer = await request("", { source, target, revision: plan.revision });
      if (
        result.source !== source ||
        result.target !== target ||
        result.revision !== plan.revision ||
        result.oldId !== plan.oldId ||
        result.newId !== plan.newId ||
        plan.oldId === plan.newId ||
        source === target ||
        !root[0].isConnected
      ) {
        throw new Error("Проверьте результат переноса. Удаление не запущено.");
      }
      const report = async (stage: string, reason?: string) => {
        await request("/result", {
          source,
          target,
          oldId: plan.oldId,
          newId: plan.newId,
          count: plan.leadIds.length,
          stage,
          reason,
        });
      };
      let stage: "contacts" | "leads" = "contacts";
      try {
        await deleteAmoEntity(source, stage, plan.oldId);
        stage = "leads";
        await deleteAmoEntity(source, stage, source);
      } catch (error) {
        const reason = /^(http_\d{3}|rejected|no_job|unconfirmed)$/.test(error?.message)
          ? error.message
          : "network";
        await report(stage, reason).catch(() =>
          console.error("USERSCRIPT_CONTACT_MERGE_ERROR", source, target, stage),
        );
        const entity =
          stage === "contacts"
            ? `контакта №${plan.oldId}. Сделку из чата не удаляли`
            : `сделки №${source}`;
        throw new Error(`Данные перенесены в заказ №${target}. Проверьте удаление ${entity}.`);
      }
      await report("done").catch(() =>
        console.error("USERSCRIPT_CONTACT_MERGE_REPORT_ERROR", source, target),
      );
      if (!this.disposed) window.location.href = `/leads/detail/${target}`;
    };
    const preview = async (target: number) => {
      const plan: Preview = await request("/preview", { source, target });
      const { customer, leadIds, newId, oldId, channel } = plan;
      root.empty().append($("<h3>").text(`Заказ №${target} · Контакт №${newId} · ${channel}`));
      const info = $("<div>")
        .css({ maxHeight: "35vh", overflow: "auto", overflowWrap: "anywhere" })
        .appendTo(root);
      info.append($("<b>").text(customer.name));
      for (const field of customer.fields) {
        const values = field.values.map(({ value }) =>
          typeof value === "object" ? JSON.stringify(value) : value,
        );
        info.append(
          $("<div>").text(`${field.field_name || field.field_id} — ${values.join(", ")}`),
        );
      }
      if (customer.tags.length)
        info.append($("<div>").text(`Теги — ${customer.tags.map((t) => t.name).join(", ")}`));
      root.append(
        $("<p>").text(
          `Сделок для замены основного контакта — ${leadIds.length}. Будут удалены контакт №${oldId} и сделка из чата №${source}. История сообщений может остаться в удалённой сделке.`,
        ),
      );
      root.append($('<button class="btn btn-default">Назад</button>').on("click", showList));
      root.append(
        $('<button class="btn btn-primary">Объединить и удалить</button>').on("click", () =>
          run(() => execute(target, plan)),
        ),
      );
    };
    let items: Candidate[];
    const showList = () => {
      root.empty();
      root.append(
        $("<p>").text(
          items.length
            ? "Заказы с тегом «Объединить» среди 100 последних изменённых сделок."
            : "Среди 100 последних изменённых сделок нет других заказов с тегом «Объединить».",
        ),
      );
      const search = $(
        '<input class="form-control" placeholder="Имя, телефон или ID сделки amoCRM">',
      ).appendTo(root);
      const direct = $('<button class="btn btn-default" type="button">')
        .hide()
        .appendTo(root);
      root.append($("<small>").text("Если заказа нет в списке, введите полный ID сделки amoCRM."));
      const list = $("<div>").css({ maxHeight: "45vh", overflow: "auto" }).appendTo(root);
      for (const item of items) {
        const date = new Date(item.date * 1000).toLocaleDateString("ru-RU");
        $("<button>")
          .addClass("btn btn-default")
          .css({ display: "block", width: "100%", height: "auto", whiteSpace: "normal" })
          .text(`№${item.id} · ${item.name} · ${item.phone} · ${item.price} ₽ · ${date}`)
          .on("click", () => run(() => preview(item.id)))
          .appendTo(list);
      }
      const clean = (s: string) => s.toLowerCase().replace(/[\s()+-]/g, "");
      search.on("input", () => {
        const query = String(search.val()).trim().replace(/^[№#]\s*/, "");
        list.children().each((_, el) => {
          $(el).toggle(clean(el.textContent).includes(clean(query)));
        });
        const id = Number(query);
        direct.hide().off("click");
        if (/^[1-9]\d*$/.test(query) && Number.isSafeInteger(id) && id !== source &&
            !items.some((item) => item.id === id)) {
          direct.text(`Проверить сделку №${id}`).show().on("click", () => run(() => preview(id)));
        }
      });
    };
    void run(async () => {
      items = await request(`?source=${source}`);
      showList();
    });
  }
}
