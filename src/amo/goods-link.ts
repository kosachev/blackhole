import type { Logger } from "../core/logger";
import type { TelegramService } from "../telegram/telegram.service";
import { AMO } from "./amo.constants";
import type { AmoService } from "./amo.service";
import type { Good } from "./lead-create.service";

type Item = Good & { id: number };

function reason(error: unknown): string {
  const message = error instanceof Error ? error.message : "";
  return message.match(/\b(?:E[A-Z_]{4,}|[45]\d\d)\b/)?.[0] ?? "нет подтверждения";
}

export class GoodsLink {
  constructor(
    private readonly amo: AmoService,
    private readonly telegram: TelegramService,
    private readonly logger: Logger,
    private readonly domain: string,
    private readonly wait: (ms: number) => Promise<void> = async (ms) => Bun.sleep(ms),
  ) {}

  async attach(leadId: number, goods: Item[]): Promise<void> {
    const result = await this.amo.withErrors(() =>
      this.amo.client.link.addLinksByEntityId(
        leadId,
        "leads",
        goods.map((good) => ({
          to_entity_id: good.id,
          to_entity_type: "catalog_elements",
          metadata: { catalog_id: AMO.CATALOG.GOODS, quantity: good.quantity },
        })),
      ),
    );
    if (!result) throw new Error("Missing link response");
  }

  private async missing(leadId: number, goods: Item[]): Promise<Item[]> {
    // In strict mode only a no-content response is mapped to null by AmoService.
    const result = await this.amo.withErrors(() =>
      this.amo.client.link.getLinksByEntityId(leadId, "leads", {
        filter: (filter) => filter.single("to_catalog_id", AMO.CATALOG.GOODS),
      }),
    );
    const links = result === null ? [] : result._embedded.links;
    const ids = new Set(links.map((link) => link.to_entity_id));
    return goods.filter((good) => !ids.has(good.id));
  }

  async recover(leadId: number, order: number | undefined, goods: Item[], error: unknown): Promise<void> {
    const history: string[] = [];
    const record = (event: string, failed = false) => {
      history.push(event);
      const line = `LEAD_LINK lead_id=${leadId} order=${order ?? "-"} ${event}`;
      if (failed) this.logger.error(line);
      else this.logger.log(line);
    };
    record(`Сделка создана. Привязка не подтверждена (${reason(error)})`, true);
    let pending = goods;
    for (const [index, seconds] of [5, 15, 30].entries()) {
      await this.wait(seconds * 1000);
      const attempt = `№${index + 1} (+${seconds} с)`;
      try {
        pending = await this.missing(leadId, pending);
      } catch (err) {
        record(`${attempt}: проверка не удалась (${reason(err)}), запись пропущена`, true);
        continue;
      }
      if (!pending.length) {
        record(`${attempt}: все товары уже привязаны`);
        return;
      }
      const status = `${attempt}: привязано ${goods.length - pending.length}/${goods.length}`;
      try {
        await this.attach(leadId, pending);
        record(`${status}, остальные привязаны успешно`);
        return;
      } catch (err) {
        record(`${status}, повторная привязка не подтверждена (${reason(err)})`, true);
      }
    }

    // A lost POST response does not imply the write failed.
    let title = "Не привязаны";
    try {
      pending = await this.missing(leadId, pending);
      record(`Итоговая проверка: привязано ${goods.length - pending.length}/${goods.length}`);
      if (!pending.length) return;
    } catch (err) {
      title = "Связь не подтверждена, проверьте вручную";
      record(`Итоговая проверка не удалась (${reason(err)})`, true);
    }
    this.logger.error(`LEAD_LINK_EXHAUSTED lead_id=${leadId} goods=${pending.map((g) => g.id).join(",")}`);
    const header =
      `⚠️ <a href="https://${this.domain}/leads/detail/${leadId}">Сделка №${leadId}</a>` +
      (order ? `, заказ №${Bun.escapeHTML(String(order))}` : "");
    let message = [header, ...history, title].join("\n");
    for (const good of pending) {
      const row = Bun.escapeHTML(
        `• ${good.name.slice(0, 250)} · ${good.sku?.slice(0, 100) || "без артикула"} · ID ${good.id} × ${good.quantity}`,
      );
      if (message.length + row.length > 4000) {
        await this.telegram.textToAdmin(message);
        message = header + "\n" + title;
      }
      message += "\n" + row;
    }
    await this.telegram.textToAdmin(message);
  }
}
