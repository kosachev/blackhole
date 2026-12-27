import { AMO } from "../../../src/amo/amo.constants";
import { renderCode128Svg } from "./lib/code128";
import { Plugin } from "./plugin";

const TILDA_SEARCH_URL = "https://search.tildacdn.com/search/";
const TILDA_PROJECT_ID = "12856381";
const CACHE_STORAGE_KEY = "gerda_tilda_product_cache";
const MAX_CACHE_ENTRIES = 100;
const FOUND_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const NOT_FOUND_TTL_MS = 60 * 60 * 1000;

const LINK_ICON_SVG = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>`;
const BARCODE_ICON_SVG = `<svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M2 4h2v16H2zm4 0h1v16H6zm3 0h3v16H9zm5 0h1v16h-1zm3 0h2v16h-2zm4 0h1v16h-1z"/></svg>`;
const COPY_ICON_SVG = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="8" width="12" height="15" rx="2"/><path d="M15 8V5a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h5"/></svg>`;
const CHECK_ICON_SVG = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 12 4 4L19 6"/></svg>`;

export type TildaSearchPage = {
  pageurl?: string;
  title?: string;
  product?: {
    img?: string;
    price?: string;
    priceold?: string;
    sku?: string;
    title?: string;
  };
};

export type TildaSearchResponse = {
  pages?: TildaSearchPage[];
};

export type ProductPreviewData = {
  url: string;
  img: string;
  title: string;
  price: string;
  priceOld?: string;
};

type CacheEntry = {
  data: ProductPreviewData | null;
  ts: number;
};

type LinkState = "idle" | "loading" | "found" | "not-found" | "error";

type ResolveResult = {
  status: "found" | "not-found" | "error";
  data: ProductPreviewData | null;
};

type CacheOptions = {
  maxEntries?: number;
  foundTtlMs?: number;
  notFoundTtlMs?: number;
  now?: () => number;
};

type BarcodeModalState = {
  host: HTMLDivElement;
  trigger: HTMLButtonElement;
  controller: AbortController;
};

function isHttpUrl(url?: string): url is string {
  return typeof url === "string" && /^https?:\/\//i.test(url);
}

function formatPrice(raw?: string): string {
  if (!raw) return "";
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) return "";
  return `${Math.round(value).toLocaleString("ru-RU")} ₽`;
}

function formatOldPrice(priceRaw?: string, oldRaw?: string): string | undefined {
  if (!oldRaw) return undefined;
  const price = Number(priceRaw);
  const oldPrice = Number(oldRaw);
  if (!Number.isFinite(oldPrice) || oldPrice <= 0) return undefined;
  if (Number.isFinite(price) && oldPrice <= price) return undefined;
  return `${Math.round(oldPrice).toLocaleString("ru-RU")} ₽`;
}

export function parseTildaProduct(sku: string, response: TildaSearchResponse): ProductPreviewData | null {
  const pages = Array.isArray(response?.pages) ? response.pages : [];
  const normalizedSku = sku.trim().toLowerCase();
  const page =
    pages.find((item) => item.product?.sku?.trim().toLowerCase() === normalizedSku && isHttpUrl(item.pageurl)) ??
    pages.find((item) => item.product && isHttpUrl(item.pageurl));

  if (!page || !isHttpUrl(page.pageurl)) return null;

  return {
    url: page.pageurl,
    img: isHttpUrl(page.product?.img) ? page.product.img : "",
    title: page.product?.title?.trim() || page.title?.trim() || "",
    price: formatPrice(page.product?.price),
    priceOld: formatOldPrice(page.product?.price, page.product?.priceold),
  };
}

export function createProductCache(storage: Pick<Storage, "getItem" | "setItem">, options: CacheOptions = {}) {
  const maxEntries = options.maxEntries ?? MAX_CACHE_ENTRIES;
  const foundTtlMs = options.foundTtlMs ?? FOUND_TTL_MS;
  const notFoundTtlMs = options.notFoundTtlMs ?? NOT_FOUND_TTL_MS;
  const now = options.now ?? (() => Date.now());

  function read(): Record<string, CacheEntry> {
    try {
      const raw = storage.getItem(CACHE_STORAGE_KEY);
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }

  function write(entries: Record<string, CacheEntry>) {
    try {
      storage.setItem(CACHE_STORAGE_KEY, JSON.stringify(entries));
    } catch {}
  }

  function normalizeKey(sku: string) {
    return sku.trim().toUpperCase();
  }

  return {
    get(sku: string): { hit: true; data: ProductPreviewData | null } | { hit: false } {
      const key = normalizeKey(sku);
      const entries = read();
      const entry = entries[key];
      if (!entry || typeof entry.ts !== "number") return { hit: false };

      const ttl = entry.data ? foundTtlMs : notFoundTtlMs;
      if (now() - entry.ts > ttl) {
        delete entries[key];
        write(entries);
        return { hit: false };
      }

      delete entries[key];
      entries[key] = entry;
      write(entries);
      return { hit: true, data: entry.data };
    },

    set(sku: string, data: ProductPreviewData | null) {
      const key = normalizeKey(sku);
      const entries = read();
      delete entries[key];
      entries[key] = { data, ts: now() };

      const keys = Object.keys(entries);
      while (keys.length > maxEntries) {
        const oldest = keys.shift();
        if (oldest !== undefined) delete entries[oldest];
      }
      write(entries);
    },

    remove(sku: string) {
      const key = normalizeKey(sku);
      const entries = read();
      if (!(key in entries)) return;
      delete entries[key];
      write(entries);
    },
  };
}

async function fetchTildaProduct(sku: string): Promise<ProductPreviewData | null> {
  const params = new URLSearchParams({
    p: TILDA_PROJECT_ID,
    q: sku,
    page: "1",
    hs: "50",
    st: "s",
  });
  const res = await fetch(`${TILDA_SEARCH_URL}?${params}`);
  if (!res.ok) throw new Error(`tilda_http_${res.status}`);
  const json = (await res.json()) as TildaSearchResponse;
  return parseTildaProduct(sku, json);
}

async function copyText(text: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.style.position = "fixed";
  textarea.style.opacity = "0";
  document.body.appendChild(textarea);
  textarea.select();
  try {
    if (!document.execCommand("copy")) throw new Error("copy_failed");
  } finally {
    textarea.remove();
  }
}

function readProductName(nameEl: HTMLElement): string {
  const parts: string[] = [];
  for (const node of nameEl.childNodes) {
    if (node instanceof Element && node.classList.contains("gerda-copy-name")) continue;
    parts.push(node.textContent ?? "");
  }
  return parts.join("").trim();
}

export class Product extends Plugin {
  private readonly GOODS_LIST_SELECTOR = `div[id="${AMO.CATALOG.GOODS}"].linked-form-holder.js-cf-group-wrapper.catalog_elements-in_card`;
  private readonly cache = createProductCache(localStorage);
  private readonly inFlight = new Map<string, Promise<ProductPreviewData | null>>();
  private observers: MutationObserver[] = [];
  private observedGoodsList: HTMLElement | null = null;
  private goodsObserver: MutationObserver | null = null;
  private hoveredLink: HTMLAnchorElement | null = null;
  private popover: HTMLDivElement | null = null;
  private barcodeModal: BarcodeModalState | null = null;
  private destroyed = false;

  constructor(lead_id: number) {
    super(lead_id);
    if (!lead_id) return;
    this.setupObserver();
  }

  destructor() {
    this.destroyed = true;
    for (const observer of this.observers) {
      observer.disconnect();
    }
    this.observers = [];
    this.goodsObserver?.disconnect();
    this.goodsObserver = null;
    this.observedGoodsList = null;
    this.hoveredLink = null;
    this.inFlight.clear();
    this.popover?.remove();
    this.popover = null;
    this.closeBarcodeModal();
    $(`${this.GOODS_LIST_SELECTOR} .gerda-sku-actions, ${this.GOODS_LIST_SELECTOR} .gerda-copy-name`).remove();
  }

  style() {
    return `
      .catalog-fields__container-item--sku {
        flex-direction: column;
        align-items: flex-start;
      }
      .gerda-sku-actions {
        display: flex;
        align-items: center;
        gap: 4px;
        margin-top: 3px;
      }
      .gerda-shop-link,
      .gerda-barcode-btn {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        padding: 2px;
        border: 0;
        border-radius: 4px;
        background: transparent;
        color: #868e96;
        cursor: pointer;
        text-decoration: none;
        transition: color 0.15s ease, opacity 0.15s ease, background-color 0.15s ease;
      }
      .gerda-shop-link:hover,
      .gerda-barcode-btn:hover {
        background-color: rgba(0, 0, 0, 0.06);
      }
      .gerda-barcode-btn:hover {
        color: #212529;
      }
      .gerda-shop-link--loading {
        color: #868e96;
        opacity: 0.45;
        cursor: progress;
      }
      .gerda-shop-link--found {
        color: #2f9e44;
      }
      .gerda-shop-link--not-found,
      .gerda-shop-link--error {
        color: #e03131;
      }
      .gerda-copy-name {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 20px;
        height: 20px;
        margin-left: 4px;
        padding: 2px;
        border: 0;
        border-radius: 4px;
        background: transparent;
        color: #868e96;
        cursor: pointer;
        vertical-align: middle;
        transition: color 0.15s ease, background-color 0.15s ease;
      }
      .gerda-copy-name:hover {
        background-color: rgba(0, 0, 0, 0.06);
        color: #212529;
      }
      .gerda-copy-name--copied {
        color: #2f9e44;
      }
      #gerda-product-preview {
        position: fixed;
        z-index: 99999;
        width: 230px;
        padding: 8px;
        background: #fff;
        border: 1px solid #dee2e6;
        border-radius: 8px;
        box-shadow: 0 8px 24px rgba(0, 0, 0, 0.16);
        pointer-events: none;
        font-family: "PT Sans", Arial, sans-serif;
      }
      .gerda-product-preview__img {
        display: block;
        width: 100%;
        max-height: 280px;
        object-fit: contain;
        border-radius: 5px;
        background: #f8f9fa;
      }
      .gerda-product-preview__title {
        margin-top: 6px;
        font-size: 12px;
        line-height: 1.35;
        color: #212529;
      }
      .gerda-product-preview__price {
        margin-top: 4px;
        display: flex;
        align-items: baseline;
        gap: 6px;
        font-size: 13px;
        font-weight: 700;
        color: #212529;
      }
      .gerda-product-preview__price-old {
        font-size: 11px;
        font-weight: 400;
        color: #868e96;
        text-decoration: line-through;
      }
    `;
  }

  private setupObserver() {
    const syncGoodsList = () => {
      const goodsList = $(this.GOODS_LIST_SELECTOR).get(0);
      if (!goodsList || goodsList === this.observedGoodsList) return;
      this.observeGoodsList(goodsList);
    };

    syncGoodsList();

    const host =
      $("div.card-fields__linked-block.js-linked_elements_wrapper").get(0) ?? document.getElementById("card_holder");
    if (!host) return;

    const watcher = new MutationObserver(syncGoodsList);
    watcher.observe(host, { childList: true, subtree: host.id === "card_holder" });
    this.observers.push(watcher);
  }

  private observeGoodsList(goodsList: HTMLElement) {
    this.goodsObserver?.disconnect();
    this.observedGoodsList = goodsList;
    this.decorateRows(goodsList);
    this.goodsObserver = new MutationObserver(() => this.decorateRows(goodsList));
    this.goodsObserver.observe(goodsList, { childList: true, subtree: true, characterData: true });
  }

  private decorateRows(root: HTMLElement) {
    this.decorateSkuCells(root);
    this.decorateNameCells(root);
  }

  private decorateSkuCells(root: HTMLElement) {
    const cells = root.querySelectorAll<HTMLElement>(".catalog-fields__container-item--sku");
    for (const cell of cells) {
      const sku = cell.querySelector("p.catalog-fields__text--sku")?.textContent?.trim() ?? "";
      const existing = cell.querySelector<HTMLDivElement>(".gerda-sku-actions");

      if (!sku) {
        existing?.remove();
        continue;
      }
      if (existing && existing.dataset.sku === sku) continue;
      existing?.remove();

      const actions = document.createElement("div");
      actions.className = "gerda-sku-actions";
      actions.dataset.sku = sku;
      actions.append(this.createLink(sku), this.createBarcodeButton(sku));
      cell.appendChild(actions);
    }
  }

  private decorateNameCells(root: HTMLElement) {
    const names = root.querySelectorAll<HTMLElement>("p.catalog-fields__text--name");
    for (const nameEl of names) {
      if (nameEl.querySelector(".gerda-copy-name")) continue;
      if (!readProductName(nameEl)) continue;
      nameEl.appendChild(this.createCopyNameButton(nameEl));
    }
  }

  private createLink(sku: string): HTMLAnchorElement {
    const link = document.createElement("a");
    link.className = "gerda-shop-link";
    link.dataset.sku = sku;
    link.innerHTML = LINK_ICON_SVG;

    const cached = this.cache.get(sku);
    if (cached.hit) {
      this.applyState(link, cached.data ? "found" : "not-found", cached.data);
    } else {
      this.applyState(link, "idle", null);
    }

    link.addEventListener("mouseenter", () => {
      this.hoveredLink = link;
      void this.handleHover(link, sku);
    });

    link.addEventListener("mouseleave", () => {
      if (this.hoveredLink === link) this.hoveredLink = null;
      this.hidePopover();
    });

    link.addEventListener("click", (event) => {
      event.stopPropagation();
      if (link.dataset.state === "found" && link.getAttribute("href")) return;
      event.preventDefault();
      const forceRefresh = link.dataset.state === "not-found" || link.dataset.state === "error";
      void this.handleClick(link, sku, forceRefresh);
    });

    return link;
  }

  private createBarcodeButton(sku: string): HTMLButtonElement {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "gerda-barcode-btn";
    button.title = "Показать штрихкод артикула";
    button.setAttribute("aria-label", "Показать штрихкод артикула");
    button.innerHTML = BARCODE_ICON_SVG;

    for (const eventName of ["pointerdown", "mousedown", "dblclick"]) {
      button.addEventListener(eventName, (event) => event.stopPropagation());
    }
    button.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      this.openBarcodeModal(sku, button);
    });

    return button;
  }

  private createCopyNameButton(nameEl: HTMLElement): HTMLButtonElement {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "gerda-copy-name";
    button.title = "Копировать название";
    button.setAttribute("aria-label", "Копировать название");
    button.innerHTML = COPY_ICON_SVG;

    let resetTimer: number | undefined;

    for (const eventName of ["pointerdown", "mousedown", "dblclick"]) {
      button.addEventListener(eventName, (event) => event.stopPropagation());
    }
    button.addEventListener(
      "click",
      (event) => {
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();
        const text = readProductName(nameEl);
        if (!text) return;

        void copyText(text)
          .then(() => {
            if (this.destroyed || !button.isConnected) return;
            button.innerHTML = CHECK_ICON_SVG;
            button.classList.add("gerda-copy-name--copied");
            button.title = "Скопировано";
            window.clearTimeout(resetTimer);
            resetTimer = window.setTimeout(() => {
              if (this.destroyed || !button.isConnected) return;
              button.innerHTML = COPY_ICON_SVG;
              button.classList.remove("gerda-copy-name--copied");
              button.title = "Копировать название";
            }, 1200);
          })
          .catch((error) => {
            button.title = "Не удалось скопировать";
            console.error("Failed to copy product name", error);
          });
      },
      true,
    );

    return button;
  }

  private openBarcodeModal(sku: string, trigger: HTMLButtonElement) {
    this.closeBarcodeModal();

    const host = document.createElement("div");
    host.id = "gerda-barcode-popup";
    const shadow = host.attachShadow({ mode: "open" });
    shadow.innerHTML = `
      <style>
        :host { all: initial; }
        dialog {
          position: relative;
          color-scheme: light;
          background: #fff;
          color: #111;
          border: 0;
          border-radius: 14px;
          padding: 20px 24px;
          box-sizing: border-box;
          width: max-content;
          max-width: calc(100vw - 32px);
          max-height: calc(100vh - 32px);
          margin: auto;
          overflow: auto;
          box-shadow: 0 18px 70px rgba(0, 0, 0, 0.4);
          font: 15px/1.45 Arial, sans-serif;
          text-align: center;
        }
        dialog::backdrop { background: rgba(0, 0, 0, 0.45); }
        #close {
          position: absolute;
          top: 10px;
          right: 10px;
          font: inherit;
          line-height: 1;
          color: #58616a;
          background: transparent;
          border: 0;
          border-radius: 6px;
          padding: 4px 7px;
          cursor: pointer;
        }
        #close:hover { background: #f1f3f5; color: #111; }
        #close:focus-visible { outline: 2px solid #1691ff; }
        .barcode { margin-top: 8px; overflow: auto; background: #fff; }
        .barcode svg { display: block; margin: auto; max-width: none; }
        .error { margin: 8px 0 0; max-width: 480px; color: #aa1923; }
      </style>
      <dialog aria-label="Штрихкод артикула">
        <button type="button" id="close" aria-label="Закрыть">✕</button>
        <div class="barcode"></div>
        <p class="error" role="alert" hidden></p>
      </dialog>
    `;

    const dialog = shadow.querySelector<HTMLDialogElement>("dialog")!;
    const container = shadow.querySelector<HTMLDivElement>(".barcode")!;
    const errorEl = shadow.querySelector<HTMLParagraphElement>(".error")!;
    const closeBtn = shadow.querySelector<HTMLButtonElement>("#close")!;
    const controller = new AbortController();

    this.barcodeModal = { host, trigger, controller };

    try {
      container.innerHTML = renderCode128Svg(sku);
    } catch (error) {
      errorEl.textContent = error instanceof Error ? error.message : "Не удалось построить штрихкод.";
      errorEl.hidden = false;
    }

    closeBtn.addEventListener("click", () => this.closeBarcodeModal());
    dialog.addEventListener("cancel", (event) => {
      event.preventDefault();
      this.closeBarcodeModal();
    });
    dialog.addEventListener("click", (event) => {
      if (event.target !== dialog) return;
      const rect = dialog.getBoundingClientRect();
      if (
        event.clientX < rect.left ||
        event.clientX > rect.right ||
        event.clientY < rect.top ||
        event.clientY > rect.bottom
      ) {
        this.closeBarcodeModal();
      }
    });
    dialog.addEventListener("keydown", (event) => event.stopPropagation());
    window.addEventListener("popstate", () => this.closeBarcodeModal(), { signal: controller.signal });

    document.body.appendChild(host);
    dialog.showModal();
  }

  private closeBarcodeModal() {
    if (!this.barcodeModal) return;
    const { host, trigger, controller } = this.barcodeModal;
    this.barcodeModal = null;
    controller.abort();
    host.remove();
    if (trigger.isConnected) trigger.focus({ preventScroll: true });
  }

  private applyState(link: HTMLAnchorElement, state: LinkState, data: ProductPreviewData | null) {
    link.dataset.state = state;
    link.className = `gerda-shop-link gerda-shop-link--${state}`;

    if (state === "found" && data) {
      link.href = data.url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.removeAttribute("title");
      return;
    }

    link.removeAttribute("href");
    link.removeAttribute("target");
    link.removeAttribute("rel");

    if (state === "loading") {
      link.title = "Поиск товара...";
    } else if (state === "not-found") {
      link.title = "Товар не найден на сайте (клик — повторить)";
    } else if (state === "error") {
      link.title = "Ошибка поиска (клик — повторить)";
    } else {
      link.title = "Наведите для превью / кликните для перехода";
    }
  }

  private syncMatchingLinks(sku: string, state: LinkState, data: ProductPreviewData | null) {
    const normalizedSku = sku.trim().toUpperCase();
    const links = (this.observedGoodsList ?? document).querySelectorAll<HTMLAnchorElement>("a.gerda-shop-link");
    for (const item of links) {
      if (item.dataset.sku?.trim().toUpperCase() === normalizedSku) {
        this.applyState(item, state, data);
      }
    }
  }

  private async resolveProduct(sku: string, forceRefresh: boolean): Promise<ResolveResult> {
    const key = sku.trim().toUpperCase();
    if (forceRefresh) {
      this.cache.remove(key);
    } else {
      const cached = this.cache.get(key);
      if (cached.hit) {
        return { status: cached.data ? "found" : "not-found", data: cached.data };
      }
    }

    let request = this.inFlight.get(key);
    if (!request) {
      request = fetchTildaProduct(sku)
        .then((data) => {
          this.cache.set(key, data);
          return data;
        })
        .finally(() => {
          this.inFlight.delete(key);
        });
      this.inFlight.set(key, request);
    }

    try {
      const data = await request;
      return { status: data ? "found" : "not-found", data };
    } catch (error) {
      console.error("Failed to search Tilda product", sku, error);
      return { status: "error", data: null };
    }
  }

  private async handleHover(link: HTMLAnchorElement, sku: string) {
    const cached = this.cache.get(sku);
    if (cached.hit) {
      this.applyState(link, cached.data ? "found" : "not-found", cached.data);
      if (cached.data && this.hoveredLink === link) {
        this.showPopover(link, cached.data);
      }
      return;
    }

    this.applyState(link, "loading", null);
    const result = await this.resolveProduct(sku, false);
    if (this.destroyed || !link.isConnected) return;

    this.syncMatchingLinks(sku, result.status, result.data);
    if (result.status === "found" && result.data && this.hoveredLink === link) {
      this.showPopover(link, result.data);
    }
  }

  private async handleClick(link: HTMLAnchorElement, sku: string, forceRefresh: boolean) {
    this.applyState(link, "loading", null);
    const result = await this.resolveProduct(sku, forceRefresh);
    if (this.destroyed || !link.isConnected) return;

    this.syncMatchingLinks(sku, result.status, result.data);
    if (result.status === "found" && result.data) {
      if (this.hoveredLink === link) this.showPopover(link, result.data);
      window.open(result.data.url, "_blank", "noopener,noreferrer");
    }
  }

  private showPopover(anchor: HTMLElement, product: ProductPreviewData) {
    if (!this.popover) {
      this.popover = document.createElement("div");
      this.popover.id = "gerda-product-preview";
      document.body.appendChild(this.popover);
    }

    const popover = this.popover;
    popover.replaceChildren();

    if (product.img) {
      const img = document.createElement("img");
      img.className = "gerda-product-preview__img";
      img.src = product.img;
      img.alt = product.title;
      img.onload = () => {
        if (this.hoveredLink === anchor && this.popover?.style.display !== "none") {
          this.positionPopover(anchor);
        }
      };
      popover.appendChild(img);
    }

    if (product.title) {
      const title = document.createElement("div");
      title.className = "gerda-product-preview__title";
      title.textContent = product.title;
      popover.appendChild(title);
    }

    if (product.price) {
      const priceRow = document.createElement("div");
      priceRow.className = "gerda-product-preview__price";
      const current = document.createElement("span");
      current.textContent = product.price;
      priceRow.appendChild(current);

      if (product.priceOld) {
        const old = document.createElement("span");
        old.className = "gerda-product-preview__price-old";
        old.textContent = product.priceOld;
        priceRow.appendChild(old);
      }
      popover.appendChild(priceRow);
    }

    popover.style.display = "block";
    this.positionPopover(anchor);
  }

  private positionPopover(anchor: HTMLElement) {
    if (!this.popover) return;
    const margin = 8;
    const gap = 10;
    const anchorRect = anchor.getBoundingClientRect();
    const popRect = this.popover.getBoundingClientRect();

    let left = anchorRect.right + gap;
    if (left + popRect.width > window.innerWidth - margin) {
      left = Math.max(margin, anchorRect.left - popRect.width - gap);
    }

    let top = anchorRect.top - 12;
    if (top + popRect.height > window.innerHeight - margin) {
      top = Math.max(margin, window.innerHeight - popRect.height - margin);
    }
    if (top < margin) top = margin;

    this.popover.style.left = `${Math.round(left)}px`;
    this.popover.style.top = `${Math.round(top)}px`;
  }

  private hidePopover() {
    if (this.popover) {
      this.popover.style.display = "none";
    }
  }
}
