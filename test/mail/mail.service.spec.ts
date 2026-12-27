import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { Config } from "../../src/core/config";
import { ImapClient } from "../../src/mail/imap.lib";
import { MailService } from "../../src/mail/mail.service";
import { templateCases } from "./template-cases";

function decodeQuotedPrintable(input: string): Buffer {
  const cleaned = input.replace(/=\r?\n/g, "");
  const bytes: number[] = [];
  for (let i = 0; i < cleaned.length; i++) {
    if (cleaned[i] === "=" && /^[0-9A-Fa-f]{2}$/.test(cleaned.slice(i + 1, i + 3))) {
      bytes.push(parseInt(cleaned.slice(i + 1, i + 3), 16));
      i += 2;
    } else {
      bytes.push(cleaned.charCodeAt(i));
    }
  }
  return Buffer.from(bytes);
}

function decodeMimeWords(input: string): string {
  const unfolded = input.replace(/\?=\s+=\?/g, "?==?");
  return unfolded.replace(
    /=\?([^?]+)\?([BQ])\?([^?]*)\?=/gi,
    (_match, _charset: string, encoding: string, text: string) => {
      if (encoding.toUpperCase() === "B") {
        return Buffer.from(text, "base64").toString("utf8");
      }
      return decodeQuotedPrintable(text.replaceAll("_", " ")).toString("utf8");
    },
  );
}

function parseMimeHeaders(headerBlock: string): Record<string, string[]> {
  const headers: Record<string, string[]> = {};
  const unfolded = headerBlock.replace(/\r?\n[ \t]+/g, " ");
  for (const line of unfolded.split(/\r?\n/)) {
    const colon = line.indexOf(":");
    if (colon === -1) continue;
    const key = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();
    headers[key] ??= [];
    headers[key].push(value);
  }
  return headers;
}

describe("sent mail copies", () => {
  let service: MailService;
  let connect: ReturnType<typeof spyOn<ImapClient, "connect">>;
  let append: ReturnType<typeof spyOn<ImapClient, "append">>;
  let logout: ReturnType<typeof spyOn<ImapClient, "logout">>;
  let sendMail: ReturnType<typeof mock>;

  beforeEach(() => {
    connect = spyOn(ImapClient.prototype, "connect").mockImplementation(async function (this: ImapClient) {
      this.usable = true;
    });
    append = spyOn(ImapClient.prototype, "append").mockResolvedValue(undefined);
    logout = spyOn(ImapClient.prototype, "logout").mockImplementation(async function (this: ImapClient) {
      this.usable = false;
    });
    service = new MailService(
      new Config({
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
        const headers = parseMimeHeaders(headerBlock);
        expect(decodeMimeWords(headers.subject[0])).toBe(mail.subject);
        expect(decodeMimeWords(headers.to[0])).toBe(mail.to.replaceAll('"', ""));
        expect(decodeMimeWords(headers.from[0])).toBe("Магазин GERDA <shop@example.test>");
        expect(headers.date).toHaveLength(1);
        expect(headers["message-id"]).toHaveLength(1);
        expect(headers["content-type"][0]).toContain("text/html");
        const content = body.join("\r\n\r\n");
        const encoding = headers["content-transfer-encoding"][0];
        const html =
          encoding === "base64"
            ? Buffer.from(content, "base64").toString("utf8")
            : decodeQuotedPrintable(content).toString("utf8");
        expect(html.replace(/\r\n/g, "\n").trimEnd()).toBe(mail.html.replace(/\r\n/g, "\n").trimEnd());
        expect(connect).toHaveBeenCalledTimes(1);
        expect(logout).toHaveBeenCalledTimes(1);
      });
    }
  }

  test("opens a fresh connection and logs out for each mail copy", async () => {
    const params = {
      from: "shop@example.test",
      to: "customer@example.test",
      subject: "Проверка",
      html: "<p>Письмо</p>",
    };
    await service.imap(params);
    await service.imap(params);
    expect(connect).toHaveBeenCalledTimes(2);
    expect(append).toHaveBeenCalledTimes(2);
    expect(logout).toHaveBeenCalledTimes(2);
  });

  test("closes the connection when append fails and succeeds on the next call", async () => {
    const params = {
      from: "shop@example.test",
      to: "customer@example.test",
      subject: "Проверка",
      html: "<p>Письмо</p>",
    };
    append.mockImplementationOnce(async () => {
      throw new Error("Connection not available");
    });
    await expect(service.imap(params)).rejects.toThrow("Connection not available");
    await service.imap(params);
    expect(connect).toHaveBeenCalledTimes(2);
    expect(append).toHaveBeenCalledTimes(2);
    expect(logout).toHaveBeenCalledTimes(2);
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
