import { expect, test } from "bun:test";

import { createProductCache, parseTildaProduct } from "../../apps/userscripts/amo/product-preview";

function createMemoryStorage() {
  const store = new Map<string, string>();
  return {
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      store.set(key, value);
    },
  };
}

test("parseTildaProduct prefers exact SKU match and formats prices", () => {
  const parsed = parseTildaProduct("0010122l", {
    pages: [
      {
        pageurl: "https://gerdacollection.ru/other",
        product: {
          sku: "0010122XL",
          title: "Другой размер",
          img: "https://static.tildacdn.com/other.webp",
          price: "15000.00",
        },
      },
      {
        pageurl: "https://gerdacollection.ru/exact",
        product: {
          sku: "0010122L",
          title: "Пуховое пальто",
          img: "https://static.tildacdn.com/exact.webp",
          price: "13900.00",
          priceold: "19900.00",
        },
      },
    ],
  });

  expect(parsed).toEqual({
    url: "https://gerdacollection.ru/exact",
    img: "https://static.tildacdn.com/exact.webp",
    title: "Пуховое пальто",
    price: "13\u00a0900 ₽",
    priceOld: "19\u00a0900 ₽",
  });
});

test("parseTildaProduct rejects non-http URLs and returns null on empty results", () => {
  expect(parseTildaProduct("001", { pages: [] })).toBeNull();
  expect(
    parseTildaProduct("001", {
      pages: [{ pageurl: "javascript:alert(1)", product: { sku: "001", title: "Bad" } }],
    }),
  ).toBeNull();
});

test("createProductCache enforces LRU eviction and TTL expiration", () => {
  let currentTime = 1_000;
  const storage = createMemoryStorage();
  const cache = createProductCache(storage, {
    maxEntries: 2,
    foundTtlMs: 1_000,
    notFoundTtlMs: 500,
    now: () => currentTime,
  });

  const item = { url: "https://gerdacollection.ru/p1", img: "", title: "P1", price: "" };
  cache.set("sku-1", item);
  cache.set("sku-2", null);

  // Touch sku-1 so sku-2 becomes the oldest entry
  expect(cache.get("SKU-1")).toEqual({ hit: true, data: item });

  cache.set("sku-3", item);
  expect(cache.get("sku-2")).toEqual({ hit: false });
  expect(cache.get("sku-1")).toEqual({ hit: true, data: item });

  // Found TTL expires
  currentTime += 1_001;
  expect(cache.get("sku-1")).toEqual({ hit: false });

  // Not-found TTL expires faster
  cache.set("sku-miss", null);
  currentTime += 501;
  expect(cache.get("sku-miss")).toEqual({ hit: false });
});

test("createProductCache recovers from corrupted storage", () => {
  const storage = createMemoryStorage();
  storage.setItem("gerda_tilda_product_cache", "{bad json");
  const cache = createProductCache(storage);

  expect(cache.get("0020038S")).toEqual({ hit: false });
  cache.set("0020038S", null);
  expect(cache.get("0020038S")).toEqual({ hit: true, data: null });
});
