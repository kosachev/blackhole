import type { ContactMergeService } from "../../../src/web/contact-merge.service";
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
      #modalContactMerge .modal-scroller { display: flex; padding: 16px; box-sizing: border-box; }
      #modalContactMerge .modal-body {
        position: relative; inset: auto !important; margin: auto !important; max-width: 100%;
        box-sizing: border-box; padding: 24px; border-radius: 16px; border: 0;
        box-shadow: 0 16px 64px #162b4840; background: white;
      }
      #modalContactMerge .close-button { right: 20px; top: 20px; color: #78889a; font: 22px/1 Arial; }
      #modalInnerContactMerge {
        color: #1d3145; font: 14px/1.45 "PT Sans", Arial, sans-serif; text-align: left;
        display: grid; gap: 16px; grid-template-columns: minmax(0, 1fr);
        --muted: #566d80; --line: #dce5ed; --blue: #1566ba;
      }
      #modalInnerContactMerge button { cursor: pointer; font-family: inherit; }
      #modalInnerContactMerge button:focus-visible { outline: 2px solid #227bce; outline-offset: -2px; }
      #modalInnerContactMerge .cm-heading { display: flex; align-items: center; gap: 12px; padding-right: 22px; }
      #modalInnerContactMerge .cm-symbol { background: #eaf4ff; color: var(--blue); border-radius: 12px; padding: 10px; }
      #modalInnerContactMerge .cm-title { font-weight: 700; font-size: 21px; line-height: 1.25; }
      #modalInnerContactMerge .cm-muted { color: var(--muted); font-size: 13px; }
      #modalInnerContactMerge .cm-search { position: relative; }
      #modalInnerContactMerge .cm-search svg { position: absolute; left: 13px; top: 12px; color: var(--muted); }
      #modalInnerContactMerge input { padding: 11px 12px 11px 40px; font-size: 15px; border-color: var(--line); border-radius: 9px; }
      #modalInnerContactMerge input:focus { border-color: #438edb; }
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
      #modalInnerContactMerge .cm-actions { display: flex; justify-content: flex-end; gap: 10px; flex-wrap: wrap; }
      #modalInnerContactMerge .btn { border-radius: 8px; padding: 10px 16px; }
      #modalInnerContactMerge .btn-primary { background: var(--blue); }
      #modalInnerContactMerge .btn-primary:hover { background: #0c5199; }
      #modalInnerContactMerge .btn-default { background: #edf2f7; color: #314860; }
      #modalInnerContactMerge .cm-note { border-radius: 10px; background: #fff6e5; color: #784718; padding: 13px 15px; }
      #modalInnerContactMerge .cm-error { background: #fff2ef; color: #942f22; overflow-wrap: anywhere; }
      #modalInnerContactMerge .cm-error b { display: block; margin-bottom: 4px; }
      #modalInnerContactMerge .cm-retry { color: inherit; background: transparent; padding: 0; border: 0; text-decoration: underline; margin-top: 8px; font-size: 14px; }
      #modalInnerContactMerge .cm-empty { text-align: center; padding: 16px 0; }
      @media (max-width: 480px) {
        #modalContactMerge .modal-body { padding: 16px; }
        #modalInnerContactMerge .cm-item { padding: 10px; gap: 8px; }
        #modalInnerContactMerge .cm-title { font-size: 18px; }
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
    this.modal.el.find(".close-button").text("×").attr("aria-label", "Закрыть");
    const root = this.modal.inner;
    const source = this.lead_id;
    const heading = (title: string, subtitle: string) => {
      root.empty().append(`
        <div class="cm-heading">
          <svg class="cm-symbol" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
            <path d="M10 13a5 5 0 0 0 7.5.5l4-4a5 5 0 0 0-7-7L12 5M14 11a5 5 0 0 0-7.5-.5l-4 4a5 5 0 0 0 7 7L12 19"/>
          </svg>
          <div><div class="cm-title"></div><div class="cm-muted"></div></div>
        </div>`);
      root.find(".cm-title").text(title);
      root.find(".cm-muted").text(subtitle);
    };
    let active = false;
    let transferring = false;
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
      root.find(".cm-error").remove();
      this.modal.loading = true;
      try {
        await fn();
      } catch (error) {
        if (!root[0].isConnected) return;
        if (transferring) heading("Проверьте результат", `Сделка из чата №${source}`);
        const alert = $('<div class="cm-note cm-error" role="alert">').append(
          $("<b>").text(transferring ? "Объединение не подтверждено" : "Объединение не начато"),
          $("<div>").text(error instanceof Error ? error.message : "Ошибка amoCRM"),
        );
        root.find(".cm-heading").after(alert);
        if (!transferring) {
          alert.append(
            $('<button class="cm-retry">Повторить проверку</button>').on("click", () => run(fn)),
          );
        } else {
          root.append(
            $('<div class="cm-actions">').append(
              $('<button class="btn btn-default">Закрыть</button>').on("click", () =>
                this.modal.close(),
              ),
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
        throw new Error("Откройте исходную сделку");
      this.modal.el.find(".modal-backdrop, .modal-body__close").off("click");
      this.modal.el.find(".modal-body__close").hide();
      transferring = true;
      heading("Переносим данные", "Не закрывайте страницу до завершения операции.");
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
      const messenger = /^telegram$/i.test(channel) ? "Telegram" : channel || "Чат";
      heading("Проверьте контакт", `Шаг 2 из 2 · Заказ №${target}`);
      const info = $('<div class="cm-person">').appendTo(root);
      info.append(
        $("<b>").text(customer.name),
        $('<div class="cm-muted">').text(
          `${messenger} · Контакт №${newId} станет основным · Сделок: ${leadIds.length}`,
        ),
      );
      const fields = $('<div class="cm-fields">').appendTo(info);
      const row = (label: string, value: string) => {
        fields.append(
          $('<div class="cm-field">').append(
            $('<span class="cm-muted">').text(label),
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
        $('<div class="cm-note">').text(
          `После переноса удалим старый контакт №${oldId} и сделку из чата №${source}. История сообщений может остаться в удалённой сделке.`,
        ),
        $('<div class="cm-actions">').append(
          $('<button class="btn btn-default">Назад</button>').on("click", showList),
          $('<button class="btn btn-primary">Объединить и удалить</button>').on("click", () =>
            run(() => execute(target, plan)),
          ),
        ),
      );
    };
    let items: Candidate[];
    const start = () => heading("Выберите заказ", `Шаг 1 из 2 · Сделка из чата №${source}`);
    const showList = () => {
      start();
      const box = $(`<div class="cm-search">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/></svg>
        <input class="form-control" type="search" aria-label="Поиск заказа" placeholder="Имя, телефон или ID сделки">
      </div>`).appendTo(root);
      const search = box.find("input");
      const list = $('<div class="cm-list">').appendTo(root);
      const direct = $('<button class="btn btn-default" type="button">').hide().appendTo(root);
      const empty = $('<div class="cm-empty cm-muted">').appendTo(root);
      root.append(
        $('<div class="cm-muted">').text(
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
              $('<span class="cm-muted">').text(item.phone || "Телефон не указан"),
            ),
            $('<div style="text-align:right">').append(
              $("<b>").text(price),
              $('<span class="cm-muted">').text(`№${item.id} · ${date}`),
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
