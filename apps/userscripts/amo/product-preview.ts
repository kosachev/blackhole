import { AMO } from "../../../src/amo/amo.constants";
import { Plugin } from "./plugin";

const TILDA_SEARCH_URL = "https://search.tildacdn.com/search/";
const TILDA_PROJECT_ID = "12856381";
const CACHE_STORAGE_KEY = "gerda_tilda_product_cache";
const MAX_CACHE_ENTRIES = 100;
const FOUND_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const NOT_FOUND_TTL_MS = 60 * 60 * 1000;

const LINK_ICON_SVG = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>`;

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

export class ProductPreview extends Plugin {
  private readonly GOODS_LIST_SELECTOR = `div[id="${AMO.CATALOG.GOODS}"].linked-form-holder.js-cf-group-wrapper.catalog_elements-in_card`;
  private readonly cache = createProductCache(localStorage);
  private readonly inFlight = new Map<string, Promise<ProductPreviewData | null>>();
  private observers: MutationObserver[] = [];
  private observedGoodsList: HTMLElement | null = null;
  private goodsObserver: MutationObserver | null = null;
  private hoveredLink: HTMLAnchorElement | null = null;
  private popover: HTMLDivElement | null = null;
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
    $(`${this.GOODS_LIST_SELECTOR} .gerda-shop-link`).remove();
  }

  style() {
    return `
      .catalog-fields__container-item--sku {
        flex-direction: column;
        align-items: flex-start;
      }
      .gerda-shop-link {
        display: flex;
        align-items: center;
        justify-content: center;
        width: fit-content;
        margin-top: 3px;
        padding: 2px;
        border-radius: 4px;
        color: #868e96;
        cursor: pointer;
        text-decoration: none;
        transition: color 0.15s ease, opacity 0.15s ease, background-color 0.15s ease;
      }
      .gerda-shop-link:hover {
        background-color: rgba(0, 0, 0, 0.05);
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
    const cells = root.querySelectorAll<HTMLElement>(".catalog-fields__container-item--sku");
    for (const cell of cells) {
      const sku = cell.querySelector("p.catalog-fields__text--sku")?.textContent?.trim() ?? "";
      const existing = cell.querySelector<HTMLAnchorElement>("a.gerda-shop-link");

      if (!sku) {
        existing?.remove();
        continue;
      }
      if (existing && existing.dataset.sku === sku) continue;
      existing?.remove();

      const link = this.createLink(sku);
      cell.appendChild(link);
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
