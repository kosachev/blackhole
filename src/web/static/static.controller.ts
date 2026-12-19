import { Controller, Get, Header, UseFilters } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";

import db_ui from "../../../public/db-ui.html" with { type: "text" };
import gerda_userscript from "../../../public/gerda_userscript.js" with { type: "text" };
import gerdacollection_userscript from "../../../public/gerdacollection_userscript.js" with { type: "text" };
import pvz from "../../../public/pvz.html" with { type: "text" };
import shop_userscript from "../../../public/shop_userscript.js" with { type: "text" };
import yandex_logo_ru from "../../../public/yandex_logo_ru.svg" with { type: "text" };
import { GlobalExceptionFilter } from "../../utils/global-exception.filter";

@Controller("public")
@UseFilters(GlobalExceptionFilter)
export class StaticController {
  constructor(private readonly config: ConfigService) {}

  @Get("db-ui.html")
  @Header("Content-Type", "text/html; charset=utf-8")
  dbUiHtml(): string {
    return db_ui;
  }

  @Get("pvz.html")
  @Header("Content-Type", "text/html")
  pvzHtml(): string {
    const yandexTilesApiKey = encodeURIComponent(this.config.getOrThrow<string>("YANDEX_TILES_API_KEY"));
    const dadataApiKey = encodeURIComponent(this.config.getOrThrow<string>("DADATA_API_KEY"));
    const html = pvz as unknown as string;
    return html.replace("__YANDEX_TILES_API_KEY__", yandexTilesApiKey).replace("__DADATA_API_KEY__", dadataApiKey);
  }

  @Get("yandex_logo_ru.svg")
  @Header("Content-Type", "image/svg+xml")
  yandexLogoRu(): string {
    return yandex_logo_ru;
  }

  @Get("gerda_userscript.js")
  @Header("Content-Type", "text/javascript")
  gerdaUserscript(): string {
    return gerda_userscript;
  }

  @Get("gerdacollection_userscript.js")
  @Header("Content-Type", "text/javascript")
  gerdacollectionUserscript(): string {
    return gerdacollection_userscript;
  }

  @Get("shop_userscript.js")
  @Header("Content-Type", "text/javascript")
  shopUserscript(): string {
    return shop_userscript;
  }
}
