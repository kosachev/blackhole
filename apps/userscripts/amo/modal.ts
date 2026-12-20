type MenuParams = {
  text: string;
  icon: string;
};

type InitParams = {
  width?: number;
  title?: string;
  menu?: MenuParams;
};

export class Modal {
  private width: number;
  private title: string | undefined;
  private menu: MenuParams | undefined;

  constructor(
    private tag: string,
    params?: InitParams,
  ) {
    this.width = params?.width ?? 500;
    this.title = params?.title;
    this.menu = params?.menu;
  }

  get id(): string {
    return `#modal${this.tag}`;
  }

  get el(): JQuery<HTMLElement> {
    return $(this.id);
  }

  get inner(): JQuery<HTMLElement> {
    return $(`#modalInner${this.tag}`);
  }

  initMenu(onOpen: () => void) {
    if (!this.menu) return;

    const { text, icon } = this.menu;
    const btnId = `modalOpenBtn${this.tag}`;
    const container = $("div.card-fields__top-name-more").find("ul");

    if (container.find(`#${btnId}`).length === 0) {
      container.append(`
        <li class="button-input__context-menu__item element__">
          <div id="${btnId}" class="button-input__context-menu__item__inner">
            <span class="button-input__context-menu__item__icon-container">${icon}</span>
            <span class="button-input__context-menu__item__text">${text}</span>
          </div>
        </li>`);
    }

    $(`#${btnId}`)
      .off("click")
      .on("click", (e) => {
        e.preventDefault();
        onOpen();
      });
  }

  create(content: string) {
    $("body").css("overflow", "hidden").attr("data-body-fixed", 1);
    $("body").append(`
      <div id="modal${this.tag}" class="modal modal-list userscript-modal">
        <div class="modal-backdrop"></div>
        <div class="modal-scroller custom-scroll">
          <div class="modal-body" style="width: ${this.width}px">
            <div class="overlay"><div class="loader"></div></div>
            <div class="modal-body__inner">
              <span class="modal-body__close">
                <button type="button" id="modalClose${this.tag}" class="close-button" aria-label="Закрыть">×</button>
              </span>
              ${this.title ? `<div class="modal-heading"><h2 class="modal-title">${this.title}</h2></div>` : ""}
              <div id="modalInner${this.tag}">${content}</div>
            </div>
          </div>
        </div>
      </div>`);

    $(`#modalClose${this.tag}`).on("click", () => this.close());
    $(`#modal${this.tag} .modal-backdrop`).on("click", () => this.close());
  }

  on(event: string, selector: string, handler: (e: JQuery.Event) => void) {
    this.el.on(event, selector, handler);
  }

  onSubmit(text: string, callback: CallableFunction) {
    this.inner.append(`
      <div class="modal-footer">
        <button id="modalButtonSubmit${this.tag}" type="button" class="btn btn-disabled" disabled>${text}</button>
      </div>`);

    const btn = $(`#modalButtonSubmit${this.tag}`);
    btn.on("click", async () => {
      if (btn.prop("disabled")) return;
      try {
        this.loading = true;
        await callback();
        this.loading = false;
        this.operationResult("✔ УСПЕШНО");
      } catch (err) {
        this.loading = false;
        console.error(err);
        this.operationResult("✘ ОШИБКА");
      }
      setTimeout(() => this.close(), 1000);
    });
  }

  operationResult(result: string) {
    this.el.html(`
      <div class="modal-scroller custom-scroll">
        <div class="modal-body" style="width: 250px">
          <div class="modal-body__inner" style="text-align: center;">
            <h2 class="head_2" style="font-size: 18pt;">${result}</h2>
          </div>
        </div>
      </div>`);
  }

  submitActive() {
    $(`#modalButtonSubmit${this.tag}`).attr("class", "btn btn-primary").prop("disabled", false);
  }

  submitInactive() {
    $(`#modalButtonSubmit${this.tag}`).attr("class", "btn btn-disabled").prop("disabled", true);
  }

  error(text: string) {
    this.operationResult(`✘ ${text}`);
    setTimeout(() => this.close(), 2000);
  }

  set loading(value: boolean) {
    this.el.find(".overlay").css("display", value ? "flex" : "none");
  }

  close() {
    $("body").attr("data-body-fixed", 0).attr("style", "");
    this.el.remove();
  }

  static get styles(): string {
    return /*css*/ `
      .userscript-modal {
        position: fixed !important; inset: 0; width: 100%; height: 100%; z-index: 9000;
        --muted: #566d80; --line: #dce5ed; --blue: #1566ba;
      }
      .userscript-modal .modal-backdrop { position: absolute; inset: 0; background: rgba(0, 0, 0, 0.5); z-index: 1; }
      .userscript-modal .modal-scroller {
        position: relative; z-index: 2; height: 100%; overflow-y: auto; pointer-events: none;
        display: flex; padding: 16px; box-sizing: border-box;
      }
      .userscript-modal .modal-body {
        display: block; position: relative; inset: auto; margin: auto; max-width: 100%; pointer-events: auto;
        box-sizing: border-box; padding: 24px; border-radius: 16px; border: 0;
        box-shadow: 0 16px 64px #162b4840; background: white;
        color: #1d3145; font: 14px/1.45 "PT Sans", Arial, sans-serif; text-align: left;
      }
      .userscript-modal button { cursor: pointer; font-family: inherit; }
      .userscript-modal button:focus-visible { outline: 2px solid #227bce; outline-offset: -2px; }
      .userscript-modal .close-button {
        position: absolute; right: 20px; top: 20px; color: #78889a; font: 22px/1 Arial;
        border: 0; padding: 0; background: transparent;
      }
      .userscript-modal .close-button:hover { color: #942f22; }
      .userscript-modal .modal-stack { display: grid; gap: 16px; grid-template-columns: minmax(0, 1fr); }
      .userscript-modal .modal-heading { display: flex; align-items: center; gap: 12px; padding-right: 22px; }
      .userscript-modal .modal-body__inner > .modal-heading { margin-bottom: 24px; }
      .userscript-modal .modal-symbol { flex: none; background: #eaf4ff; color: var(--blue); border-radius: 12px; padding: 10px; }
      .userscript-modal .modal-title { margin: 0; font-size: 21px; font-weight: 700; line-height: 1.25; }
      .userscript-modal .modal-muted { color: var(--muted); font-size: 13px; }
      .userscript-modal .modal-footer { margin-top: 20px; display: flex; justify-content: flex-end; align-items: center; gap: 10px; flex-wrap: wrap; }
      .userscript-modal .modal-stack > .modal-footer { margin-top: 0; }

      .userscript-modal .modal-note { border-radius: 10px; background: #fff6e5; color: #784718; padding: 13px 15px; }
      .userscript-modal .modal-error { background: #fff2ef; color: #942f22; overflow-wrap: anywhere; white-space: pre-line; }
      .userscript-modal .modal-error b { display: block; margin-bottom: 4px; }
      .userscript-modal .modal-retry { color: inherit; background: transparent; padding: 0; border: 0; text-decoration: underline; margin-top: 8px; font-size: 14px; }
      .userscript-modal .modal-empty { text-align: center; padding: 16px 0; }

      .userscript-modal .form-group { position: relative; margin-bottom: 12px; display: flex; flex-direction: column; }
      .userscript-modal .form-group label {
        position: absolute; top: -8px; left: 10px; background: #fff; padding: 0 4px;
        font-weight: 500; font-size: 12px; color: var(--muted); z-index: 1;
      }
      .userscript-modal .form-control {
        width: 100%; padding: 11px 12px; border: 1px solid var(--line); border-radius: 9px;
        font: inherit; color: inherit; box-sizing: border-box;
        transition: border-color 0.2s, box-shadow 0.2s;
      }
      .userscript-modal .form-control:focus { outline: none; border-color: #438edb; box-shadow: 0 0 0 3px rgba(76, 139, 247, 0.1); }
      .userscript-modal .form-group:focus-within label { color: var(--blue); }
      .userscript-modal input[type="date"].form-control,
      .userscript-modal input[type="time"].form-control { width: auto; min-width: 160px; align-self: flex-start; }
      .userscript-modal .modal-search { position: relative; }
      .userscript-modal .modal-search svg { position: absolute; left: 13px; top: 50%; transform: translateY(-50%); color: var(--muted); }
      .userscript-modal .modal-search input { padding-left: 40px; font-size: 15px; }

      .userscript-modal .btn {
        padding: 10px 16px; border-radius: 8px; font-size: 14px; font-weight: 600; border: none;
        transition: background 0.2s; display: inline-flex; align-items: center; justify-content: center;
      }
      .userscript-modal .btn-primary { background: var(--blue); color: white; }
      .userscript-modal .btn-primary:hover { background: #0c5199; }
      .userscript-modal .btn-default, .userscript-modal .btn-disabled { background: #edf2f7; color: #314860; }
      .userscript-modal .btn-default:hover { background: #e4e6e9; }
      .userscript-modal .btn-disabled { opacity: 0.6; cursor: not-allowed; }

      .userscript-modal .overlay {
        display: none; align-items: center; justify-content: center; position: absolute; inset: 0;
        background-color: rgba(255, 255, 255, 0.7); z-index: 9999; backdrop-filter: blur(2px); border-radius: inherit;
      }
      .userscript-modal .overlay .loader { border: 4px solid #f3f3f3; border-top-color: var(--blue); border-radius: 50%; width: 40px; height: 40px; animation: userscript-spin 1s linear infinite; }
      @keyframes userscript-spin { to { transform: rotate(360deg); } }
      @media (max-width: 480px) {
        .userscript-modal .modal-body { padding: 16px; }
        .userscript-modal .modal-title { font-size: 18px; }
      }
    `;
  }
}
