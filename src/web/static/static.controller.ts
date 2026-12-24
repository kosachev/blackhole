import { Hono } from "hono";

import db_ui from "../../../public/db-ui.html" with { type: "text" };
import gerda_userscript from "../../../public/gerda_userscript.js" with { type: "text" };
import gerdacollection_userscript from "../../../public/gerdacollection_userscript.js" with { type: "text" };
import pvz from "../../../public/pvz.html" with { type: "text" };
import shop_userscript from "../../../public/shop_userscript.js" with { type: "text" };
import yandex_logo_ru from "../../../public/yandex_logo_ru.svg" with { type: "text" };
import type { AppContainer } from "../../container";

function staticText(body: unknown, contentType: string): Response {
  return new Response(body as string, { status: 200, headers: { "Content-Type": contentType } });
}

export function createStaticController(c: AppContainer): Hono {
  const app = new Hono();

  app.get("/db-ui.html", () => staticText(db_ui, "text/html; charset=utf-8"));

  app.get("/pvz.html", () => {
    const yandexTilesApiKey = encodeURIComponent(c.config.getOrThrow<string>("YANDEX_TILES_API_KEY"));
    const dadataApiKey = encodeURIComponent(c.config.getOrThrow<string>("DADATA_API_KEY"));
    const html = (pvz as unknown as string)
      .replace("__YANDEX_TILES_API_KEY__", yandexTilesApiKey)
      .replace("__DADATA_API_KEY__", dadataApiKey);
    return staticText(html, "text/html; charset=utf-8");
  });

  app.get("/yandex_logo_ru.svg", () => staticText(yandex_logo_ru, "image/svg+xml; charset=utf-8"));
  app.get("/gerda_userscript.js", () => staticText(gerda_userscript, "text/javascript; charset=utf-8"));
  app.get("/gerdacollection_userscript.js", () =>
    staticText(gerdacollection_userscript, "text/javascript; charset=utf-8"),
  );
  app.get("/shop_userscript.js", () => staticText(shop_userscript, "text/javascript; charset=utf-8"));

  return app;
}
