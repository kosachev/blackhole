import type { ContactMergeService } from "../../../src/web/userscripts/services/contact-merge.service";
import { BACKEND_BASE_URL, deleteAmoEntity } from "../common";
import { Plugin } from "./plugin";
import { Modal } from "./modal";

type Preview = Awaited<ReturnType<ContactMergeService["preview"]>>;
type Candidate = Awaited<ReturnType<ContactMergeService["candidates"]>>[number];
type Transfer = Awaited<ReturnType<ContactMergeService["execute"]>>;

export class ContactMerge extends Plugin {
  private modal = new Modal("ContactMerge", {
    width: 560,
    menu: { icon: "🔗", text: "Объединить с заказом" },
  });
  private disposed = false;

  constructor(leadId: number) {
    super(leadId);
    this.modal.initMenu(() => this.open());
  }

  style() {
    return `
      #modalInnerContactMerge .cm-list { max-height: 38vh; overflow-y: auto; display: grid; gap: 8px; }
      #modalInnerContactMerge .cm-item {
        display: grid; grid-template-columns: minmax(0,1fr) auto 8px; align-items: center; gap: 14px;
        padding: 13px 16px; font-size: 15px; line-height: 1.45; color: inherit; background: white;
        border: 1px solid var(--line); border-radius: 10px; text-align: left; width: 100%;
      }
      #modalInnerContactMerge .cm-item:hover { border-color: #70aff0; background: #f4f9ff; }
      #modalInnerContactMerge .cm-item::after { content: ""; width: 7px; height: 7px; border: solid var(--blue); border-width: 2px 2px 0 0; transform: rotate(45deg); }
      #modalInnerContactMerge .cm-item span { display: block; overflow-wrap: anywhere; }
      #modalInnerContactMerge .cm-person { padding: 16px; background: #f4f8fc; border-radius: 10px; overflow-wrap: anywhere; }
      #modalInnerContactMerge .cm-fields { max-height: 30vh; overflow: auto; margin-top: 10px; }
      #modalInnerContactMerge .cm-field { display: grid; grid-template-columns: 35% 1fr; gap: 12px; border-top: 1px solid var(--line); padding: 7px 0; }
      @media (max-width: 480px) {
        #modalInnerContactMerge .cm-item { padding: 10px; gap: 8px; }
      }
    `;
  }

  destructor() {
    this.disposed = true;
    $("#modalOpenBtnContactMerge").closest("li").remove();
    if (this.modal.el.length) this.modal.close();
  }

  private open() {
    if (this.modal.el.length || this.disposed) return;
    this.modal.create("");
    const root = this.modal.inner.addClass("modal-stack");
    const source = this.lead_id;
    const heading = (title: string, subtitle: string) => {
      root.empty().append(`
        <div class="modal-heading">
          <svg class="modal-symbol" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
            <path d="M10 13a5 5 0 0 0 7.5.5l4-4a5 5 0 0 0-7-7L12 5M14 11a5 5 0 0 0-7.5-.5l-4 4a5 5 0 0 0 7 7L12 19"/>
          </svg>
          <div><div class="modal-title"></div><div class="modal-muted"></div></div>
        </div>`);
      root.find(".modal-title").text(title);
      root.find(".modal-muted").text(subtitle);
    };
    let active = false;
    let transferring = false;
    let orderId = 0;
    let keepBoth = false;
    let deleting = false;
    let previous: { oldId: number; newId: number } | undefined;
    const request = async (path: string, data?: object) => {
      const noConfirmation =
        path === ""
          ? " Перенос мог выполниться частично. Удаление не запускали. Проверьте обе сделки перед повторной попыткой."
          : "";
      const response = await fetch(`${BACKEND_BASE_URL}/web/contact_merge${path}`, {
        method: data ? "POST" : "GET",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
        cache: "no-store",
        redirect: "error",
      }).catch(() => {
        throw new Error(
          "Нет связи с сервером объединения. Проверьте подключение к сети." + noConfirmation,
        );
      });
      const result = await response.json().catch(() => null);
      if (!response.ok || !result) {
        const message =
          response.status === 409 && typeof result?.message === "string" && result.message;
        throw new Error(
          message ||
            `Сервер объединения не вернул ожидаемый ответ (HTTP ${response.status}).${noConfirmation}`,
        );
      }
      return result;
    };
    const run = async (fn: () => Promise<void>) => {
      if (active || this.disposed) return;
      active = true;
      root.find(".modal-error").remove();
      this.modal.loading = true;
      try {
        await fn();
      } catch (error) {
        if (!root[0].isConnected) return;
        if (transferring) heading("Проверьте результат", `Исходная сделка №${source}`);
        const alert = $('<div class="modal-note modal-error" role="alert">').append(
          $("<b>").text(
            transferring
              ? `Заказ №${orderId}`
              : orderId
                ? `Перенос в заказ №${orderId} не начат`
                : "Не удалось загрузить заказы",
          ),
          $("<div>").text(
            error instanceof Error ? error.message : "Не удалось получить ответ от amoCRM.",
          ),
        );
        root.find(".modal-heading").after(alert);
        const actions = $('<div class="modal-footer">').appendTo(alert);
        if (!transferring) {
          actions.append(
            $('<button class="modal-retry">Повторить проверку</button>').on("click", () => run(fn)),
          );
        } else {
          actions.append(
            $('<button class="btn btn-default">Закрыть</button>').on("click", () =>
              this.modal.close(),
            ),
          );
        }
        if (orderId && !keepBoth && !deleting) {
          const target = orderId;
          actions.append(
            $('<button class="btn btn-primary">Добавить без удаления</button>').on("click", () =>
              run(() => preview(target, true)),
            ),
          );
        }
      } finally {
        active = false;
        if (root[0]?.isConnected) this.modal.loading = false;
      }
    };
    const execute = async (target: number, plan: Preview) => {
      if (
        location.hostname !== "gerda.amocrm.ru" ||
        !root[0].isConnected ||
        Number(location.pathname.split("/")[3]) !== source
      )
        throw new Error(`Откройте исходную сделку №${source} и заново выберите заказ.`);
      this.modal.el.find(".modal-backdrop").off("click");
      this.modal.el.find(".modal-body__close").hide();
      transferring = true;
      heading("Переносим данные", "Не закрывайте страницу до завершения операции.");
      previous = { oldId: plan.oldId, newId: plan.newId };
      const result: Transfer = await request("", {
        source,
        target,
        revision: plan.revision,
        keepBoth: plan.keepBoth,
        previous: plan.keepBoth ? previous : undefined,
      });
      if (
        result.keepBoth !== plan.keepBoth ||
        result.source !== source ||
        result.target !== target ||
        result.revision !== plan.revision ||
        result.oldId !== plan.oldId ||
        result.newId !== plan.newId ||
        plan.oldId === plan.newId ||
        source === target ||
        !root[0].isConnected
      ) {
        throw new Error(
          "Ответ сервера не совпал с предпросмотром. Удаление не запускали. Проверьте обе сделки и контакты.",
        );
      }
      if (plan.keepBoth) {
        if (!this.disposed) window.location.href = `/leads/detail/${target}`;
        return;
      }
      deleting = true;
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
        const details =
          {
            http_401: "Обновите страницу и проверьте вход в amoCRM.",
            http_403: "Попросите администратора проверить права на удаление.",
            rejected: "amoCRM вернула ошибку при удалении.",
            no_job: "amoCRM не вернула номер задания на удаление.",
            unconfirmed: "amoCRM не подтвердила завершение удаления.",
            network: "Не удалось получить ответ от amoCRM.",
          }[reason] || `Ошибка amoCRM (HTTP ${reason.slice(5)}).`;
        const state =
          stage === "contacts"
            ? `Проверьте, удалён ли старый контакт №${plan.oldId}. Удаление исходной сделки №${source} не запускали.`
            : `Старый контакт №${plan.oldId} удалён. Проверьте, удалена ли исходная сделка №${source}.`;
        throw new Error(`Данные перенесены. ${details}\n${state}\nНе повторяйте объединение.`);
      }
      await report("done").catch(() =>
        console.error("USERSCRIPT_CONTACT_MERGE_REPORT_ERROR", source, target),
      );
      if (!this.disposed) window.location.href = `/leads/detail/${target}`;
    };
    const preview = async (target: number, preserve = false) => {
      if (transferring) {
        transferring = false;
        this.modal.el.find(".modal-body__close").show();
        this.modal.el.find(".modal-backdrop").on("click", () => this.modal.close());
        start();
      }
      orderId = target;
      keepBoth = preserve;
      if (!preserve) previous = undefined;
      const plan: Preview = await request("/preview", { source, target, keepBoth, previous });
      if (plan.keepBoth !== keepBoth)
        throw new Error("Сервер не подтвердил способ переноса. Обновите страницу.");
      const { customer, leadIds, newId, oldId } = plan;
      heading(
        keepBoth ? "Сохранить оба контакта" : "Проверьте контакт",
        `Шаг 2 из 2 · Заказ №${target}`,
      );
      const info = $('<div class="cm-person">').appendTo(root);
      info.append(
        $("<b>").text(customer.name),
        $('<div class="modal-muted">').text(
          `Контакт №${newId} станет основным · Сделок:\u00a0${leadIds.length}`,
        ),
      );
      const fields = $('<div class="cm-fields">').appendTo(info);
      const row = (label: string, value: string) => {
        fields.append(
          $('<div class="cm-field">').append(
            $('<span class="modal-muted">').text(label),
            $("<span>").text(value),
          ),
        );
      };
      for (const field of customer.fields) {
        const values = field.values.map(({ value }) =>
          typeof value === "object" ? JSON.stringify(value) : value,
        );
        row(field.field_name || `Поле №${field.field_id}`, values.join(", "));
      }
      if (customer.tags.length) row("Теги", customer.tags.map((t) => t.name).join(", "));
      root.append(
        $('<div class="modal-note">').text(
          keepBoth
            ? `Проверьте чат у контакта №${newId}. Заполним его данными контакта №${oldId} и сделаем основным только в заказе №${target}. Оба контакта останутся в заказе. Сохраним исходную сделку №${source} и теги «Объединить».`
            : `Убедитесь, что у контакта №${newId} есть нужный чат. После переноса удалим старый контакт №${oldId} и сделку №${source}. История сообщений может остаться в удалённой сделке.`,
        ),
        $('<div class="modal-footer">').append(
          $('<button class="btn btn-default">Назад</button>').on("click", showList),
          $('<button class="btn btn-primary">')
            .text(keepBoth ? "Сохранить оба контакта" : "Объединить и удалить")
            .on("click", () => run(() => execute(target, plan))),
        ),
      );
    };
    let items: Candidate[];
    const start = () => heading("Выберите заказ", `Шаг 1 из 2 · Исходная сделка №${source}`);
    const showList = () => {
      orderId = 0;
      keepBoth = false;
      previous = undefined;
      start();
      const box = $(`<div class="modal-search">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/></svg>
        <input class="form-control" type="search" aria-label="Поиск заказа" placeholder="Имя, телефон или ID сделки">
      </div>`).appendTo(root);
      const search = box.find("input");
      const list = $('<div class="cm-list">').appendTo(root);
      const direct = $('<button class="btn btn-default" type="button">').hide().appendTo(root);
      const empty = $('<div class="modal-empty modal-muted">').appendTo(root);
      root.append(
        $('<div class="modal-muted">').text(
          "В списке заказы с тегом «Объединить» из 100 последних изменённых сделок. Для другого заказа введите полный ID сделки.",
        ),
      );
      for (const item of items) {
        const date = new Date(item.date * 1000).toLocaleDateString("ru-RU");
        const price = (item.price ?? 0).toLocaleString("ru-RU") + " ₽";
        $('<button type="button" class="cm-item">')
          .append(
            $("<div>").append(
              $("<b>").text(item.name),
              $('<span class="modal-muted">').text(item.phone || "Телефон не указан"),
            ),
            $('<div style="text-align:right">').append(
              $("<b>").text(price),
              $('<span class="modal-muted">').text(`№${item.id} · ${date}`),
            ),
          )
          .on("click", () => run(() => preview(item.id)))
          .appendTo(list);
      }
      const clean = (s: string) => s.toLowerCase().replace(/[\s()+-]/g, "");
      search
        .on("input", () => {
          const query = String(search.val())
            .trim()
            .replace(/^[№#]\s*/, "");
          let visible = 0;
          list.children().each((_, el) => {
            const matches = clean(el.textContent).includes(clean(query));
            if (matches) visible++;
            $(el).toggle(matches);
          });
          const id = Number(query);
          empty
            .text(query ? "Совпадений в списке нет" : "Нет других заказов с тегом «Объединить»")
            .toggle(!visible);
          list.toggle(visible > 0);
          direct.hide().off("click");
          if (
            /^[1-9]\d*$/.test(query) &&
            Number.isSafeInteger(id) &&
            id !== source &&
            !items.some((item) => item.id === id)
          ) {
            empty.hide();
            direct
              .text(`Проверить сделку №${id}`)
              .show()
              .on("click", () => run(() => preview(id)));
          }
        })
        .trigger("input");
      search.trigger("focus");
    };
    start();
    void run(async () => {
      items = await request(`?source=${source}`);
      showList();
    });
  }
}
