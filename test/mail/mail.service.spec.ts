import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { ConfigService } from "@nestjs/config";
import { ImapFlow } from "imapflow";
import libmime from "libmime";
import libqp from "libqp";

import { MailService } from "../../src/mail/mail.service";
import { templateCases } from "./template-cases";

describe("sent mail copies", () => {
  let service: MailService;
  let connect: ReturnType<typeof spyOn<ImapFlow, "connect">>;
  let append: ReturnType<typeof spyOn<ImapFlow, "append">>;
  let logout: ReturnType<typeof spyOn<ImapFlow, "logout">>;
  let sendMail: ReturnType<typeof mock>;

  beforeEach(() => {
    connect = spyOn(ImapFlow.prototype, "connect").mockImplementation(async function (this: ImapFlow) {
      this.usable = true;
    });
    append = spyOn(ImapFlow.prototype, "append").mockResolvedValue(false);
    logout = spyOn(ImapFlow.prototype, "logout").mockImplementation(async function (this: ImapFlow) {
      this.usable = false;
    });
    service = new MailService(
      new ConfigService({
        OWNER_SELLER_NAME: "Магазин GERDA",
        MAIL_FROM: "shop@example.test",
        MAIL_IMAP_HOST: "imap.example.test",
        MAIL_IMAP_PORT: 993,
        MAIL_USER: "shop@example.test",
        MAIL_PASSWORD: "test-password",
        MAIL_IMAP_PATH: "Sent",
      }),
    );
    sendMail = mock(async () => ({}));
    Object.assign(service, { mailer: { sendMail } });
  });

  afterEach(() => {
    connect.mockRestore();
    append.mockRestore();
    logout.mockRestore();
  });

  for (const kind of ["invoice", "prepaymentConfirm", "orderSend"] as const) {
    for (const delivery_type of ["Экспресс по России", "Почта России"]) {
      test(`${kind}, ${delivery_type}: preserves subject, recipient and content`, async () => {
        await service[kind]({
          email:
            delivery_type === "Экспресс по России"
              ? "customer@example.test"
              : '"Тестовый клиент" <customer@example.test>',
          order_number: "12345",
          name: "Тестовый клиент",
          address: "Тестовый адрес",
          phone: "+70000000000",
          delivery_type,
          goods: [{ name: "Тестовый товар", quantity: 1, price: 100 }],
          total_price: 100,
          prepayment: 100,
          PaymentURL: "https://example.test/payment",
          track_code: "TEST12345",
        });

        expect(sendMail).toHaveBeenCalledTimes(1);
        expect(append).toHaveBeenCalledTimes(1);
        const mail = sendMail.mock.calls[0][0];
        const [folder, source, flags] = append.mock.calls[0];
        expect(folder).toBe("Sent");
        expect(flags).toEqual(["\\Seen"]);
        expect(Buffer.isBuffer(source)).toBe(true);
        const raw = source.toString();
        const [headerBlock, ...body] = raw.split("\r\n\r\n");
        // Unicode must be MIME encoded so IMAP servers can index these headers.
        expect([...headerBlock].every((char) => char.charCodeAt(0) < 128)).toBe(true);
        const headers = libmime.decodeHeaders(headerBlock);
        expect(libmime.decodeWords(headers.subject[0])).toBe(mail.subject);
        expect(libmime.decodeWords(headers.to[0])).toBe(mail.to.replaceAll('"', ""));
        expect(libmime.decodeWords(headers.from[0])).toBe("Магазин GERDA <shop@example.test>");
        expect(headers.date).toHaveLength(1);
        expect(headers["message-id"]).toHaveLength(1);
        expect(headers["content-type"][0]).toContain("text/html");
        const content = body.join("\r\n\r\n");
        const encoding = headers["content-transfer-encoding"][0];
        const html =
          encoding === "base64"
            ? Buffer.from(content, "base64").toString("utf8")
            : libqp.decode(content).toString("utf8");
        expect(html.replace(/\r\n/g, "\n").trimEnd()).toBe(mail.html.replace(/\r\n/g, "\n").trimEnd());
        expect(connect).toHaveBeenCalledTimes(1);
        expect(logout).toHaveBeenCalledTimes(0);
      });
    }
  }

  test("reuses the shared connection and logs out on module destroy", async () => {
    const params = {
      from: "shop@example.test",
      to: "customer@example.test",
      subject: "Проверка",
      html: "<p>Письмо</p>",
    };
    await service.imap(params);
    await service.imap(params);
    expect(connect).toHaveBeenCalledTimes(1);
    expect(append).toHaveBeenCalledTimes(2);
    expect(logout).toHaveBeenCalledTimes(0);

    await service.onModuleDestroy();
    expect(logout).toHaveBeenCalledTimes(1);
  });

  test("reconnects after the IMAP connection is lost", async () => {
    const params = {
      from: "shop@example.test",
      to: "customer@example.test",
      subject: "Проверка",
      html: "<p>Письмо</p>",
    };
    await service.imap(params);
    append.mockImplementationOnce(async function (this: ImapFlow) {
      this.usable = false;
      throw new Error("Connection not available");
    });
    await expect(service.imap(params)).rejects.toThrow("Connection not available");
    await service.imap(params);
    expect(connect).toHaveBeenCalledTimes(2);
    expect(append).toHaveBeenCalledTimes(3);
  });

  const fixturesDir = join(import.meta.dir, "fixtures");
  const manifest = JSON.parse(readFileSync(join(fixturesDir, "manifest.json"), "utf8")) as Record<
    string,
    { from: string; to: string; subject: string }
  >;

  for (const testCase of templateCases) {
    test(`${testCase.name}: renders expected mail`, async () => {
      await (service as any)[testCase.method](testCase.params);

      expect(sendMail).toHaveBeenCalledTimes(1);
      const mail = sendMail.mock.calls[0][0];
      expect({ from: mail.from, to: mail.to, subject: mail.subject }).toEqual(manifest[testCase.name]);
      expect(mail.html).toBe(readFileSync(join(fixturesDir, `${testCase.name}.html`), "utf8"));
    });
  }
});
