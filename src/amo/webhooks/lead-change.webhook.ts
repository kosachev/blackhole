import { LeadHelper } from "../helpers/lead.helper";
import type { LeadCreateService } from "../lead-create.service";
import { AbstractWebhook } from "./abstract.webhook";

export class LeadChangeWebhook extends AbstractWebhook<[LeadCreateService]> {
  async handle(data: unknown, orders: LeadCreateService) {
    const id = LeadHelper.webhookLeadId(data);
    if (orders.isLinking(id)) return;
    const lead = await LeadHelper.createFromWebhook(this.amo, data, { load_goods: true, allow_empty_links: true });

    if (!lead.goods.size || !orders.canReprice(id, lead)) return;
    lead.step(this.discount);
    await lead.saveToAmo();
  }

  private discount(lead: LeadHelper): void {
    const abs_discount = lead.discountAmount();
    const total_price = lead.totalPrice() - abs_discount;
    if (lead.data.price !== total_price) {
      lead.data.price = total_price;
      lead.note(`Цена изменена: ${total_price}₽${abs_discount > 0 ? " (" + abs_discount + "₽ скидка)" : ""}`);
    }
  }
}
