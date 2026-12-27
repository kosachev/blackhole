import { describe, expect, test } from "bun:test";

import type { AppContainer } from "../../src/container";
import type { Config } from "../../src/core/config";
import { createStaticController } from "../../src/web/static/static.controller";

describe("StaticController", () => {
  test("injects configured API keys into the PVZ map", async () => {
    const config = {
      getOrThrow: (name: string) => {
        if (name === "YANDEX_TILES_API_KEY") return "test key/with spaces";
        if (name === "DADATA_API_KEY") return "dadata key/with spaces";
        throw new Error(`Unexpected config key: ${name}`);
      },
    } as Config;

    const html = await (await createStaticController({ config } as AppContainer).request("/pvz.html")).text();

    expect(html).toContain("tiles.api-maps.yandex.ru/v1/tiles/");
    expect(html).toContain("test%20key%2Fwith%20spaces");
    expect(html).toContain("suggestions.dadata.ru/suggestions/api/4_1/rs/suggest/address");
    expect(html).toContain('decodeURIComponent("dadata%20key%2Fwith%20spaces")');
    expect(html).toContain("const center = map.getCenter()");
    expect(html).toContain("locations_geo");
    expect(html).toContain("L.circleMarker(coords");
    expect(html).toContain('fillColor: "#d71920"');
    expect(html).not.toContain("__YANDEX_TILES_API_KEY__");
    expect(html).not.toContain("__DADATA_API_KEY__");
    expect(html).not.toContain("maps.api.2gis.ru");
    expect(html).not.toContain("nominatim.openstreetmap.org");
    expect(html).not.toContain("tile.openstreetmap.org");
  });

  test("shows supported payment methods in the PVZ card", async () => {
    const config = {
      getOrThrow: (name: string) => `${name}-test-key`,
    } as Config;

    const html = await (await createStaticController({ config } as AppContainer).request("/pvz.html")).text();

    expect(html).toContain("<h2>Способы оплаты</h2>");
    expect(html).toContain("item.have_cash");
    expect(html).toContain("item.have_cashless");
    expect(html).toContain("item.allowed_cod");
    expect(html).toContain("item.have_fast_payment_system");
    expect(html).toContain("Наложенный платёж");
  });

  test("serves a self-contained KPI application", async () => {
    const html = await (
      await createStaticController({ config: {} as Config } as AppContainer).request("/db-ui.html")
    ).text();
    expect(html).toContain("KPI менеджеров");
    expect(html).toContain("<style>");
    expect(html).toContain('<script type="module">');
    expect(html).toContain("/web/db_ui/kpi");
    expect(html).not.toContain("<!-- APP_");
    expect(html).not.toMatch(/<script[^>]+src=/);
    expect(html).not.toMatch(/<link[^>]+stylesheet/);
  });

  test("serves the official Yandex map logo", async () => {
    const app = createStaticController({ config: {} as Config } as AppContainer);
    const svg = await (await app.request("/yandex_logo_ru.svg")).text();

    expect(svg).toContain("<svg");
    expect(svg).toContain("#FF0000");
  });

  test("sets utf-8 charset on pvz html and userscripts", async () => {
    const config = {
      getOrThrow: (name: string) => `${name}-test-key`,
    } as Config;
    const app = createStaticController({ config } as AppContainer);

    expect((await app.request("/pvz.html")).headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect((await app.request("/gerda_userscript.js")).headers.get("content-type")).toBe(
      "text/javascript; charset=utf-8",
    );
    expect((await app.request("/gerdacollection_userscript.js")).headers.get("content-type")).toBe(
      "text/javascript; charset=utf-8",
    );
    expect((await app.request("/shop_userscript.js")).headers.get("content-type")).toBe(
      "text/javascript; charset=utf-8",
    );
  });
});
