import { Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { ImapFlow } from "imapflow";
import nodemailer, { type Transporter } from "nodemailer";
import MailComposer from "nodemailer/lib/mail-composer";

import { renderInvoiceCdekV2 } from "./templates/invoice-cdek-v2";
import { renderInvoicePostV2 } from "./templates/invoice-post-v2";
import { renderOrderCdekSendV2 } from "./templates/order-cdek-send-v2";
import { renderOrderPostSendV2 } from "./templates/order-post-send-v2";
import { renderPrepaymentConfirmV2 } from "./templates/prepayment-confirm-v2";

type InvoiceParams = {
  name: string;
  address: string;
  phone: string;
  email: string;
  delivery_type: string;
  order_number: string;
  goods: {
    name: string;
    quantity: number;
    price: number;
  }[];
  total_price: number;
  discount?: string;
  prepayment: number;
  PaymentURL: string;
  is_gerdacollection?: boolean;
};

type PaymentConfirmParams = {
  email: string;
  order_number: string;
  is_gerdacollection?: boolean;
};

type OrderSendParams = {
  email: string;
  order_number: string;
  delivery_type: string;
  track_code: string;
  is_gerdacollection?: boolean;
};

@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);
  private mailer: Transporter;
  private imapClient?: ImapFlow;
  private imapConnecting?: Promise<ImapFlow>;

  constructor(private config: ConfigService) {
    this.mailer = nodemailer.createTransport({
      host: this.config.get<string>("MAIL_HOST"),
      port: this.config.get<number>("MAIL_PORT"),
      secure: true,
      ignoreTLS: false,
      auth: {
        user: this.config.get<string>("MAIL_USER"),
        pass: this.config.get<string>("MAIL_PASSWORD"),
      },
    });
  }

  async onModuleDestroy() {
    const client = this.imapClient;
    this.imapClient = undefined;
    if (!client) return;
    await client.logout().catch(() => client.close());
  }

  private resetImapClient(client: ImapFlow) {
    if (this.imapClient === client) this.imapClient = undefined;
  }

  private async getImapClient(): Promise<ImapFlow> {
    if (this.imapClient?.usable) return this.imapClient;
    if (this.imapConnecting) return this.imapConnecting;

    this.imapConnecting = (async () => {
      const client = new ImapFlow({
        host: this.config.get("MAIL_IMAP_HOST"),
        port: this.config.get("MAIL_IMAP_PORT"),
        secure: true,
        auth: {
          user: this.config.get("MAIL_USER"),
          pass: this.config.get("MAIL_PASSWORD"),
        },
        tls: { rejectUnauthorized: false },
        logger: false,
      });

      client.on("error", (err: Error & { reason?: string }) => {
        this.logger.error({ msg: "IMAP error", err, reason: err.reason });
        this.resetImapClient(client);
      });
      client.on("close", () => this.resetImapClient(client));

      try {
        await client.connect();
        this.imapClient = client;
        return client;
      } catch (err) {
        client.close();
        throw err;
      } finally {
        this.imapConnecting = undefined;
      }
    })();

    return this.imapConnecting;
  }

  async imap(params: { from: string; to: string; subject: string; html: string }): Promise<void> {
    // IMAP APPEND needs a complete MIME message, including encoded Unicode headers.
    const messageSource = await new MailComposer(params).compile().build();
    const client = await this.getImapClient();

    try {
      await client.append(this.config.get("MAIL_IMAP_PATH"), messageSource, ["\\Seen"]);
    } catch (err) {
      if (!client.usable) this.resetImapClient(client);
      throw err;
    }
  }

  async invoice(params: InvoiceParams) {
    if (params.delivery_type !== "Экспресс по России" && params.delivery_type !== "Почта России") {
      throw new Error("Неизвестный тип доставки");
    }
    if (params.goods.length === 0) {
      throw new Error("Нет товаров в заказе");
    }

    let discount_type: "percent" | "fixed";
    let discount_value: number;
    if (params.discount?.includes("%")) {
      discount_type = "percent";
      discount_value = Number(params.discount.replaceAll("%", ""));
    } else {
      discount_type = "fixed";
      discount_value = params.discount && params.discount !== "" ? Number(params.discount) : 0;
    }

    if (isNaN(discount_value)) {
      throw new Error("Неверный формат скидки");
    }

    const goods = params.goods.map((item) => ({
      name: item.name,
      quantity: item.quantity,
      price: item.price,
      sum: item.price * item.quantity,
    }));

    const discounted_price =
      discount_type === "percent"
        ? params.total_price * (1 - discount_value / 100)
        : params.total_price - discount_value;

    const templateParams = {
      name: params.name,
      address: params.address,
      phone: params.phone,
      email: params.email,
      delivery_type: params.delivery_type,
      order_number: params.order_number,
      goods: goods,
      total_price: params.total_price,
      discount: params.discount,
      discounted_price: discounted_price,
      prepayment: params.prepayment,
      PaymentURL: params.PaymentURL,
      is_gerdacollection: params.is_gerdacollection || false,
    };

    const html =
      params.delivery_type === "Экспресс по России"
        ? renderInvoiceCdekV2(templateParams)
        : renderInvoicePostV2(templateParams);

    const mail = {
      from: `"${this.config.get("OWNER_SELLER_NAME")}" <${this.config.get("MAIL_FROM")}>`,
      to: params.email,
      subject: "Реквизиты для оплаты заказа №" + params.order_number,
      html,
    };

    await Promise.all([this.mailer.sendMail(mail), this.imap(mail)]);
  }

  async prepaymentConfirm(params: PaymentConfirmParams) {
    const mail = {
      from: `"${this.config.get("OWNER_SELLER_NAME")}" <${this.config.get("MAIL_FROM")}>`,
      to: params.email,
      subject: "Оплата заказа №" + params.order_number,
      html: renderPrepaymentConfirmV2({
        order_number: params.order_number,
        is_gerdacollection: params.is_gerdacollection || false,
      }),
    };

    await Promise.all([this.mailer.sendMail(mail), this.imap(mail)]);
  }

  async orderSend(params: OrderSendParams) {
    const html =
      params.delivery_type === "Экспресс по России"
        ? renderOrderCdekSendV2({
            order_number: params.order_number,
            track_code: params.track_code,
            is_gerdacollection: params.is_gerdacollection || false,
          })
        : renderOrderPostSendV2({
            order_number: params.order_number,
            track_code: params.track_code,
            is_gerdacollection: params.is_gerdacollection || false,
          });

    const mail = {
      from: `"${this.config.get("OWNER_SELLER_NAME")}" <${this.config.get("MAIL_FROM")}>`,
      to: params.email,
      subject: "Заказ №" + params.order_number + " отправлен",
      html,
    };

    await Promise.all([this.mailer.sendMail(mail), this.imap(mail)]);
  }
}
