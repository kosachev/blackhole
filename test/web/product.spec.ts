import { expect, test } from "bun:test";

import { CODE128_PATTERNS, encodeCode128B, renderCode128Svg } from "../../apps/userscripts/amo/lib/code128";
import { createProductCache, parseTildaProduct } from "../../apps/userscripts/amo/product";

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

test("CODE128_PATTERNS satisfies ISO/IEC 15417 structural and parity invariants", () => {
  expect(CODE128_PATTERNS).toHaveLength(107);
  expect(new Set(CODE128_PATTERNS).size).toBe(107);

  for (let i = 0; i <= 105; i++) {
    const pattern = CODE128_PATTERNS[i]!;
    expect(pattern).toHaveLength(11);
    expect(pattern.startsWith("1")).toBe(true);
    expect(pattern.endsWith("0")).toBe(true);
    const ones = [...pattern].filter((bit) => bit === "1").length;
    expect(ones % 2).toBe(0);
  }

  expect(CODE128_PATTERNS[106]).toBe("1100011101011");
});

test("encodeCode128B encodes SKU with Start B, mod-103 checksum, and Stop", () => {
  const bits = encodeCode128B("0020038S");
  expect(bits).toHaveLength((8 + 2) * 11 + 13);
  expect(bits.startsWith(CODE128_PATTERNS[104]!)).toBe(true);
  // Checksum for "0020038S": (104 + 16*1 + 16*2 + 18*3 + 16*4 + 16*5 + 19*6 + 24*7 + 51*8) % 103 = 1040 % 103 = 10
  expect(bits.endsWith(CODE128_PATTERNS[10]! + CODE128_PATTERNS[106]!)).toBe(true);
});

test("renderCode128Svg renders crisp SVG and validates unsupported input", () => {
  const svg = renderCode128Svg("0020038S", 3);
  expect(svg).toContain('width="441"');
  expect(svg).toContain('shape-rendering="crispEdges"');
  expect(svg).toContain(">0020038S</text>");

  const escaped = renderCode128Svg("A&<B>", 2);
  expect(escaped).toContain(">A&amp;&lt;B&gt;</text>");

  expect(() => encodeCode128B("")).toThrow();
  expect(() => encodeCode128B("АБВ")).toThrow();
  expect(() => encodeCode128B("0".repeat(81))).toThrow();
});
