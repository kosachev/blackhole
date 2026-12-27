import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { createHmac } from "node:crypto";

import { AmoService } from "../../src/amo/amo.service";
import { Config } from "../../src/core/config";
import { DbService } from "../../src/db/db.service";
import { GoogleSheetsService } from "../../src/google-sheets/google-sheets.service";
import { MailService } from "../../src/mail/mail.service";
import { TelegramService } from "../../src/telegram/telegram.service";
import { createTestApp, type TestApp } from "../helpers/create-test-app";

type MockedFunction = { mock: { calls: unknown[][] } };

const realFetch = globalThis.fetch;
const REDSMS_API_URL = "https://cp.redsms.ru/api/message?fields=uuid,status,to";
const GATEWAY_BASE_URL = "http://gateway.local:8080";
const GATEWAY_MESSAGE_URL = `${GATEWAY_BASE_URL}/message`;
const GATEWAY_USER = "gw_user";
const GATEWAY_PASS = "gw_pass";
const GATEWAY_SECRET = "super-secret-signing-key";
const TO = "+79152174503";
const PRICE = 9.15;

let baseUrl = "";
let app: TestApp;
let amo: AmoService;
let db: DbService;
let googleSheets: GoogleSheetsService;
let mail: MailService;
let telegram: TelegramService;
let fetchSpy: ReturnType<typeof spyOn> | undefined;
let savedEnv: Record<string, string | undefined> = {};
let uuidCounter = 0;

function getCalls(fn: unknown): unknown[][] {
  return (fn as MockedFunction).mock.calls;
}

function notes(): { entityType: string; entityId: number; text: string }[] {
  return getCalls(amo.client.note.addNotes).flatMap(([entityType, list]) =>
    (list as { entity_id: number; params: { text: string } }[]).map((note) => ({
      entityType: entityType as string,
      entityId: note.entity_id,
      text: note.params.text,
    })),
  );
}

function noteTexts(): string[] {
  return notes().map((note) => note.text);
}

function nextUuid(): string {
  return `f57edc56-bb7c-11f1-90b5-0242c0a86${(++uuidCounter).toString().padStart(3, "0")}`;
}

function webhookBody(params: Record<string, string | number>): string {
  return Object.entries(params)
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`)
    .join("&");
}

function postJson(path: string, body: unknown, headers: Record<string, string> = {}): Promise<Response> {
  return realFetch(`${baseUrl}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

function mockFetch(fn: (input: string | URL | Request, init?: RequestInit) => Promise<Response>) {
  fetchSpy?.mockRestore();
  fetchSpy = spyOn(globalThis, "fetch").mockImplementation(fn as unknown as typeof fetch);
  return fetchSpy;
}

function mockFetchResolved(response: Response) {
  fetchSpy?.mockRestore();
  fetchSpy = spyOn(globalThis, "fetch").mockResolvedValue(response);
  return fetchSpy;
}

function restoreFetch() {
  fetchSpy?.mockRestore();
  fetchSpy = undefined;
}

function blockExternalFetch() {
  return mockFetch(async (input) => {
    throw new Error(`Blocked unexpected external fetch: ${String(input)}`);
  });
}

function signGateway(
  rawBody: string,
  secret: string,
  timestamp = Math.floor(Date.now() / 1000),
): Record<string, string> {
  const ts = String(timestamp);
  const signature = createHmac("sha256", secret).update(`${rawBody}${ts}`).digest("hex");
  return {
    "x-timestamp": ts,
    "x-signature": signature,
  };
}

function redsmsAccepted(uuid: string, status = "created"): Response {
  return new Response(JSON.stringify({ items: [{ uuid, status, to: TO }], errors: [], count: 1, success: true }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

function gatewayAccepted(id: string, state = "Pending"): Response {
  return new Response(JSON.stringify({ id, state, recipients: [{ phoneNumber: TO, state }] }), {
    status: 202,
    headers: { "Content-Type": "application/json" },
  });
}

async function waitCalls(fn: unknown, count: number, timeout = 2000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (getCalls(fn).length >= count) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`Expected ${count} calls, got ${getCalls(fn).length}`);
}

async function waitNoCalls(fn: unknown, timeout = 250): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, timeout));
  expect(getCalls(fn)).toHaveLength(0);
}

function setGatewayConfig(enabled: boolean, secret = "") {
  app.config.set("SMS_GATEWAY_URL", enabled ? GATEWAY_BASE_URL : "");
  app.config.set("SMS_GATEWAY_USER", enabled ? GATEWAY_USER : "");
  app.config.set("SMS_GATEWAY_PASS", enabled ? GATEWAY_PASS : "");
  app.config.set("SMS_GATEWAY_WEBHOOK_SECRET", secret);
  app.config.set("SMS_GATEWAY_RETRY_DELAY_MS", 0);
}

function expectSpendings(description: string, amount: number, statusTime?: number) {
  expect(getCalls(db.spendings.addSpendings)[0][0]).toEqual([
    { date: statusTime ?? expect.any(Number), description, amount },
  ]);
  expect(getCalls(googleSheets.spendings.addSpendings)[0][0]).toEqual([
    {
      date: expect.stringMatching(/^\d{2}\.\d{2}\.\d{4}$/),
      description,
      amount,
    },
  ]);
}

describe("SMS e2e", () => {
  beforeAll(async () => {
    const keys = [
      "REDSMS_LOGIN",
      "REDSMS_API_KEY",
      "REDSMS_FROM",
      "SMS_GATEWAY_URL",
      "SMS_GATEWAY_USER",
      "SMS_GATEWAY_PASS",
      "SMS_GATEWAY_WEBHOOK_SECRET",
      "SMS_GATEWAY_RETRY_DELAY_MS",
    ];
    savedEnv = Object.fromEntries(keys.map((key) => [key, process.env[key]]));

    app = await createTestApp();
    app.config.set("REDSMS_LOGIN", "test_login");
    app.config.set("REDSMS_API_KEY", "test_api_key");
    app.config.set("REDSMS_FROM", "GERDA");

    amo = app.container.amo;
    db = app.container.db;
    googleSheets = app.container.googleSheets;
    mail = app.container.mail;
    telegram = app.container.telegram;
    const server = await app.listen(0, "127.0.0.1");
    baseUrl = `http://127.0.0.1:${server.port}`;
  });

  beforeEach(() => {
    getCalls(amo.client.note.addNotes).length = 0;
    getCalls(db.spendings.addSpendings).length = 0;
    getCalls(googleSheets.spendings.addSpendings).length = 0;
    getCalls(telegram.textToAdmin).length = 0;
    getCalls(telegram.textToManager).length = 0;
    getCalls(mail.incomingSms).length = 0;
    getCalls(db.sms.getByMessageId).length = 0;
    getCalls(db.sms.add).length = 0;
    getCalls(db.sms.prune).length = 0;
    setGatewayConfig(false);
    blockExternalFetch();
  });

  afterEach(() => {
    restoreFetch();
  });

  afterAll(async () => {
    for (const [key, value] of Object.entries(savedEnv)) {
      app.config.set(key, value);
    }
    await app.close();
  });

  describe("send (REDSMS when gateway not configured)", () => {
    test("signs the request with md5(ts + api key) and returns uuid and provider", async () => {
      const uuid = nextUuid();
      const fetchMock = mockFetchResolved(redsmsAccepted(uuid));

      const res = await postJson("/web/sms", {
        lead_id: 1234,
        contact_id: 555,
        contact_name: "Иван Иванов",
        phone: "8 (915) 217-45-03",
        text: "Меховой салон GERDA",
      });
      expect(res.status).toBe(201);
      expect(await res.json()).toEqual({ uuid, provider: "redsms" });

      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toBe(REDSMS_API_URL);

      const headers = init.headers as Record<string, string>;
      expect(headers["login"]).toBeTruthy();
      expect(headers["ts"]).toBeTruthy();
      expect(headers["secret"]).toMatch(/^[0-9a-f]{32}$/);
      expect(JSON.parse(init.body as string)).toEqual({
        route: "sms",
        from: expect.any(String),
        to: TO,
        text: "Меховой салон GERDA",
      });

      const stored = db.sms.getByMessageId("redsms", uuid);
      expect(stored).toMatchObject({
        lead_id: 1234,
        contact_id: 555,
        contact_name: "Иван Иванов",
        phone: TO,
        text: "Меховой салон GERDA",
        status: "pending",
      });
    });

    test("rejects invalid data without calling providers", async () => {
      const fetchMock = mockFetchResolved(redsmsAccepted(nextUuid()));

      for (const body of [
        { lead_id: 1234, phone: "нет номера", text: "text" },
        { lead_id: 1234, phone: TO, text: "   " },
        { lead_id: 0, phone: TO, text: "text" },
        { lead_id: 1234, phone: TO, text: "text", provider: "unknown" },
      ]) {
        const res = await postJson("/web/sms", body);
        expect(res.status).toBe(400);
      }

      expect(fetchMock).toHaveBeenCalledTimes(0);
      expect(noteTexts()).toHaveLength(0);
    });

    test("returns 500 when REDSMS rejects the request", async () => {
      mockFetchResolved(new Response("", { status: 401 }));

      const res = await postJson("/web/sms", { lead_id: 1234, phone: TO, text: "Меховой салон GERDA" });
      expect(res.status).toBe(500);

      await waitNoCalls(amo.client.note.addNotes);
      expect(noteTexts()).toHaveLength(0);
    });

    test("returns 500 when REDSMS answers without a uuid", async () => {
      mockFetchResolved(
        new Response(JSON.stringify({ success: false, errors: [{ to: TO, message: "bad number" }] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );

      const res = await postJson("/web/sms", { lead_id: 1234, phone: TO, text: "Меховой салон GERDA" });
      expect(res.status).toBe(500);

      await waitNoCalls(amo.client.note.addNotes);
      expect(noteTexts()).toHaveLength(0);
    });
  });

  describe("send (Android SMS Gateway primary + REDSMS fallback)", () => {
    beforeEach(() => {
      setGatewayConfig(true);
    });

    test("sends via gateway by default with Basic Auth and does not call REDSMS", async () => {
      let sentId = "";
      const fetchMock = mockFetch(async (input, init) => {
        expect(String(input)).toBe(GATEWAY_MESSAGE_URL);
        expect(init?.method).toBe("POST");
        const headers = init?.headers as Record<string, string>;
        expect(headers["Authorization"]).toBe(
          `Basic ${Buffer.from(`${GATEWAY_USER}:${GATEWAY_PASS}`).toString("base64")}`,
        );
        const payload = JSON.parse(init?.body as string);
        expect(payload).toEqual({
          id: expect.any(String),
          textMessage: { text: "Привет от GERDA" },
          phoneNumbers: [TO],
          withDeliveryReport: true,
        });
        sentId = payload.id;
        return gatewayAccepted(sentId);
      });

      const res = await postJson("/web/sms", {
        lead_id: 2001,
        contact_id: 77,
        contact_name: "Анна Смирнова",
        phone: "89152174503",
        text: "Привет от GERDA",
      });
      expect(res.status).toBe(201);
      expect(await res.json()).toEqual({ uuid: sentId, provider: "gateway" });
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(getCalls(telegram.textToAdmin)).toHaveLength(0);
    });

    test("manual provider='redsms' skips gateway even when gateway is configured", async () => {
      const uuid = nextUuid();
      const fetchMock = mockFetch(async (input) => {
        expect(String(input)).toBe(REDSMS_API_URL);
        return redsmsAccepted(uuid);
      });

      const res = await postJson("/web/sms", {
        lead_id: 2002,
        phone: TO,
        text: "Ручная отправка REDSMS",
        provider: "redsms",
      });
      expect(res.status).toBe(201);
      expect(await res.json()).toEqual({ uuid, provider: "redsms" });
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(getCalls(telegram.textToAdmin)).toHaveLength(0);
    });

    test("retries gateway on transient network and 5xx errors before succeeding", async () => {
      let attempt = 0;
      let sentId = "";
      const fetchMock = mockFetch(async (input, init) => {
        const url = String(input);
        if (init?.method === "GET" && url.startsWith(`${GATEWAY_MESSAGE_URL}/`)) {
          return new Response("", { status: 404 });
        }
        attempt++;
        const payload = JSON.parse(init?.body as string);
        sentId = payload.id;
        if (attempt === 1) throw new Error("connect ECONNREFUSED");
        if (attempt === 2) return new Response("unavailable", { status: 503 });
        return gatewayAccepted(sentId);
      });

      const res = await postJson("/web/sms", { lead_id: 2003, phone: TO, text: "Ретрай тест" });
      expect(res.status).toBe(201);
      expect(await res.json()).toEqual({ uuid: sentId, provider: "gateway" });
      expect(attempt).toBe(3);
      expect(fetchMock.mock.calls.every(([url]) => String(url).startsWith(GATEWAY_BASE_URL))).toBe(true);
      expect(getCalls(telegram.textToAdmin)).toHaveLength(0);
    });

    test("checks GET /message/:id after timeout to avoid duplicate SMS", async () => {
      let postCount = 0;
      let capturedId = "";
      mockFetch(async (input, init) => {
        const url = String(input);
        if (init?.method === "POST") {
          postCount++;
          capturedId = JSON.parse(init.body as string).id;
          throw new DOMException("The operation timed out", "TimeoutError");
        }
        if (init?.method === "GET" && url === `${GATEWAY_MESSAGE_URL}/${encodeURIComponent(capturedId)}`) {
          return gatewayAccepted(capturedId, "Pending");
        }
        throw new Error(`Unexpected fetch: ${init?.method} ${url}`);
      });

      const res = await postJson("/web/sms", { lead_id: 2004, phone: TO, text: "Без дублей" });
      expect(res.status).toBe(201);
      expect(await res.json()).toEqual({ uuid: capturedId, provider: "gateway" });
      expect(postCount).toBe(1);
    });

    test("falls back to REDSMS after gateway retries are exhausted and alerts admin with throttling", async () => {
      const redUuid1 = nextUuid();
      const redUuid2 = nextUuid();
      let redCalls = 0;

      mockFetch(async (input, init) => {
        const url = String(input);
        if (url.startsWith(GATEWAY_BASE_URL)) {
          if (init?.method === "GET") return new Response("", { status: 404 });
          return new Response("bad gateway", { status: 502 });
        }
        if (url === REDSMS_API_URL) {
          redCalls++;
          return redsmsAccepted(redCalls === 1 ? redUuid1 : redUuid2);
        }
        throw new Error(`Unexpected URL: ${url}`);
      });

      const res1 = await postJson("/web/sms", { lead_id: 2005, phone: TO, text: "Фолбэк 1" });
      expect(res1.status).toBe(201);
      expect(await res1.json()).toEqual({ uuid: redUuid1, provider: "redsms" });

      await waitCalls(telegram.textToAdmin, 1);
      expect(String(getCalls(telegram.textToAdmin)[0][0])).toContain("SMS шлюз недоступен");

      // Second immediate fallback should be throttled (no duplicate admin spam)
      const res2 = await postJson("/web/sms", { lead_id: 2006, phone: TO, text: "Фолбэк 2" });
      expect(res2.status).toBe(201);
      expect(await res2.json()).toEqual({ uuid: redUuid2, provider: "redsms" });
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(getCalls(telegram.textToAdmin)).toHaveLength(1);
    });

    test("does not retry gateway on 401 and immediately falls back to REDSMS", async () => {
      const redUuid = nextUuid();
      let gatewayCalls = 0;

      mockFetch(async (input) => {
        const url = String(input);
        if (url === GATEWAY_MESSAGE_URL) {
          gatewayCalls++;
          return new Response("", { status: 401 });
        }
        if (url === REDSMS_API_URL) return redsmsAccepted(redUuid);
        throw new Error(`Unexpected URL: ${url}`);
      });

      const res = await postJson("/web/sms", { lead_id: 2007, phone: TO, text: "401 тест" });
      expect(res.status).toBe(201);
      expect(await res.json()).toEqual({ uuid: redUuid, provider: "redsms" });
      expect(gatewayCalls).toBe(1);
    });

    test("returns 500 when both gateway and REDSMS fail", async () => {
      mockFetch(async (input) => {
        const url = String(input);
        if (url.startsWith(GATEWAY_BASE_URL)) return new Response("", { status: 503 });
        if (url === REDSMS_API_URL) return new Response("", { status: 500 });
        throw new Error(`Unexpected URL: ${url}`);
      });

      const res = await postJson("/web/sms", { lead_id: 2008, phone: TO, text: "Оба упали" });
      expect(res.status).toBe(500);
      await waitNoCalls(amo.client.note.addNotes);
    });
  });

  describe("REDSMS webhook (/sms/webhook)", () => {
    async function sendRedSms(uuid: string, text = "Меховой салон GERDA") {
      mockFetchResolved(redsmsAccepted(uuid));
      const res = await postJson("/web/sms", { lead_id: 1234, phone: TO, text });
      expect(res.status).toBe(201);
      blockExternalFetch();
    }

    function webhook(params: Record<string, string | number>): Promise<Response> {
      return realFetch(`${baseUrl}/sms/webhook`, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          "User-Agent": "REDSMS API CALLBACK",
        },
        body: webhookBody(params),
      });
    }

    test("writes delivery note with message text, operator, duration and REDSMS spending format", async () => {
      const uuid = nextUuid();
      const status_time = Math.round(Date.now() / 1000) + 5;
      await sendRedSms(uuid, "Ссылка на оплату https://pay.example");

      const res = await webhook({
        uuid,
        status: "delivered",
        status_time,
        errCode: 0,
        to: TO,
        from: "GERDA",
        operator: "МТС",
        pool_operator_name: '"Мобильные Телесистемы" ПАО',
        price: PRICE,
      });
      expect(res.status).toBe(200);
      expect(await res.text()).toBe("OK");

      await waitCalls(amo.client.note.addNotes, 1);
      expect(noteTexts()[0]).toMatch(
        /^✅ SMS доставлено \(REDSMS, МТС, \d+с\)\nТекст: Ссылка на оплату https:\/\/pay\.example$/,
      );
      expect(notes()[0]).toMatchObject({ entityType: "leads", entityId: 1234 });

      await waitCalls(googleSheets.spendings.addSpendings, 1);
      expectSpendings("СМС МТС (REDSMS)", PRICE, status_time);
    });

    test("writes error note with decoded status and operator spending", async () => {
      const uuid = nextUuid();
      await sendRedSms(uuid);

      const res = await webhook({
        uuid,
        status: "undelivered",
        status_time: Math.round(Date.now() / 1000) + 3,
        errCode: 42,
        to: TO,
        operator: "Ростелеком",
        price: PRICE,
      });
      expect(res.status).toBe(200);

      await waitCalls(amo.client.note.addNotes, 1);
      expect(noteTexts()[0]).toMatch(
        /^❌ SMS: сообщение не доставлено \(undelivered\), код 42 \(REDSMS, Ростелеком, \d+с\)$/,
      );

      await waitCalls(googleSheets.spendings.addSpendings, 1);
      expectSpendings("СМС Ростелеком (REDSMS)", PRICE);
    });

    test("writes error note without operator and records 'СМС (REDSMS)' spending", async () => {
      const uuid = nextUuid();
      await sendRedSms(uuid);

      const res = await webhook({
        uuid,
        status: "no_money",
        status_time: Math.round(Date.now() / 1000) + 1,
        errCode: 0,
      });
      expect(res.status).toBe(200);

      await waitCalls(amo.client.note.addNotes, 1);
      expect(noteTexts()[0]).toMatch(
        /^❌ SMS: недостаточно средств для отправки сообщения \(no_money\) \(REDSMS, \d+с\)$/,
      );

      await waitCalls(googleSheets.spendings.addSpendings, 1);
      expectSpendings("СМС (REDSMS)", 0);
    });

    test("ignores intermediate statuses without querying DB", async () => {
      const uuid = nextUuid();
      await sendRedSms(uuid);
      getCalls(db.sms.getByMessageId).length = 0;

      for (const status of ["created", "progress"]) {
        const res = await webhook({ uuid, status, status_time: Math.round(Date.now() / 1000) });
        expect(res.status).toBe(200);
      }

      await waitNoCalls(amo.client.note.addNotes);
      expect(getCalls(db.sms.getByMessageId)).toHaveLength(0);
      expect(getCalls(db.spendings.addSpendings)).toHaveLength(0);
      expect(getCalls(googleSheets.spendings.addSpendings)).toHaveLength(0);
    });

    test("ignores unknown uuid", async () => {
      const res = await webhook({ uuid: nextUuid(), status: "delivered" });
      expect(res.status).toBe(200);
      expect(await res.text()).toBe("OK");

      await waitNoCalls(amo.client.note.addNotes);
      expect(getCalls(db.spendings.addSpendings)).toHaveLength(0);
    });

    test("does not duplicate note and spending on repeated delivered status", async () => {
      const uuid = nextUuid();
      await sendRedSms(uuid);

      const delivered = {
        uuid,
        status: "delivered",
        status_time: Math.round(Date.now() / 1000) + 5,
        operator: "Билайн",
        price: PRICE,
      };

      expect((await webhook(delivered)).status).toBe(200);
      await waitCalls(amo.client.note.addNotes, 1);
      await waitCalls(googleSheets.spendings.addSpendings, 1);

      expect((await webhook(delivered)).status).toBe(200);
      await new Promise((resolve) => setTimeout(resolve, 200));

      expect(noteTexts()).toHaveLength(1);
      expect(getCalls(db.spendings.addSpendings)).toHaveLength(1);
      expect(getCalls(googleSheets.spendings.addSpendings)).toHaveLength(1);
    });
  });

  describe("Gateway webhook (/sms/gateway/webhook)", () => {
    async function sendViaGateway(
      params: {
        leadId?: number;
        contactId?: number;
        contactName?: string;
        phone?: string;
        text?: string;
      } = {},
    ): Promise<string> {
      setGatewayConfig(true);
      let id = "";
      mockFetch(async (_url, init) => {
        id = JSON.parse(init?.body as string).id;
        return gatewayAccepted(id);
      });

      const res = await postJson("/web/sms", {
        lead_id: params.leadId ?? 3001,
        contact_id: params.contactId ?? 901,
        contact_name: params.contactName ?? "Мария Петрова",
        phone: params.phone ?? TO,
        text: params.text ?? "Меховой салон GERDA. Наш телеграм https://t.me/gerda_msk",
      });
      expect(res.status).toBe(201);
      blockExternalFetch();
      return id;
    }

    function postGatewayWebhook(body: unknown, secret?: string, timestamp?: number): Promise<Response> {
      const raw = JSON.stringify(body);
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
        ...(secret ? signGateway(raw, secret, timestamp) : {}),
      };
      return realFetch(`${baseUrl}/sms/gateway/webhook`, {
        method: "POST",
        headers,
        body: raw,
      });
    }

    test("verifies HMAC-SHA256 signature when SMS_GATEWAY_WEBHOOK_SECRET is configured", async () => {
      setGatewayConfig(true, GATEWAY_SECRET);
      const payload = { event: "sms:sent", payload: { messageId: "sig-test" } };
      const raw = JSON.stringify(payload);

      // Missing headers -> 401
      const noHeaders = await realFetch(`${baseUrl}/sms/gateway/webhook`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: raw,
      });
      expect(noHeaders.status).toBe(401);

      // Wrong signature -> 401
      const wrongSig = await realFetch(`${baseUrl}/sms/gateway/webhook`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-timestamp": String(Math.floor(Date.now() / 1000)),
          "x-signature": "0".repeat(64),
        },
        body: raw,
      });
      expect(wrongSig.status).toBe(401);

      // Expired timestamp (> 5 min old) -> 401
      const expired = await postGatewayWebhook(payload, GATEWAY_SECRET, Math.floor(Date.now() / 1000) - 600);
      expect(expired.status).toBe(401);

      // Valid signature -> 200
      const valid = await postGatewayWebhook(payload, GATEWAY_SECRET);
      expect(valid.status).toBe(200);
      expect(await valid.json()).toEqual({ ok: true });
    });

    test("returns 400 for invalid JSON body", async () => {
      const res = await realFetch(`${baseUrl}/sms/gateway/webhook`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{bad json",
      });
      expect(res.status).toBe(400);
    });

    test("sms:sent is logged only with 0 DB/amoCRM/Telegram calls", async () => {
      const id = await sendViaGateway();
      getCalls(db.sms.getByMessageId).length = 0;

      const res = await postGatewayWebhook({
        event: "sms:sent",
        payload: { messageId: id, recipient: TO, simNumber: 1, sentAt: new Date().toISOString() },
      });
      expect(res.status).toBe(200);

      await waitNoCalls(amo.client.note.addNotes);
      expect(getCalls(db.sms.getByMessageId)).toHaveLength(0);
      expect(getCalls(db.spendings.addSpendings)).toHaveLength(0);
      expect(getCalls(telegram.textToManager)).toHaveLength(0);
    });

    test("sms:delivered writes lead note with text, records 0-price spending, and deduplicates repeats", async () => {
      const id = await sendViaGateway({ leadId: 3010, text: "Добрый день, заказ готов" });

      const event = {
        event: "sms:delivered",
        payload: {
          messageId: id,
          recipient: TO,
          simNumber: 1,
          deliveredAt: new Date(Date.now() + 4000).toISOString(),
        },
      };

      expect((await postGatewayWebhook(event)).status).toBe(200);
      await waitCalls(amo.client.note.addNotes, 1);
      expect(notes()[0]).toMatchObject({ entityType: "leads", entityId: 3010 });
      expect(noteTexts()[0]).toMatch(/^✅ SMS доставлено \(шлюз, SIM 1, \d+с\)\nТекст: Добрый день, заказ готов$/);

      await waitCalls(googleSheets.spendings.addSpendings, 1);
      expectSpendings("СМС (Шлюз)", 0);

      // Repeated delivered event must not duplicate note or spending
      expect((await postGatewayWebhook(event)).status).toBe(200);
      await new Promise((resolve) => setTimeout(resolve, 200));
      expect(noteTexts()).toHaveLength(1);
      expect(getCalls(db.spendings.addSpendings)).toHaveLength(1);
      expect(getCalls(googleSheets.spendings.addSpendings)).toHaveLength(1);
    });

    test("sms:failed writes error note and notifies manager in Telegram without REDSMS fallback or spendings", async () => {
      const id = await sendViaGateway({
        leadId: 3020,
        contactName: "Ольга <Тест>",
        text: "Проверка отказа сети",
      });
      const fetchMock = mockFetch(async () => {
        throw new Error("Unexpected fetch");
      });

      const event = {
        event: "sms:failed",
        payload: {
          messageId: id,
          recipient: TO,
          simNumber: 2,
          reason: "RADIO_OFF",
          failedAt: new Date(Date.now() + 6000).toISOString(),
        },
      };

      expect((await postGatewayWebhook(event)).status).toBe(200);
      await waitCalls(amo.client.note.addNotes, 1);
      await waitCalls(telegram.textToManager, 1);

      expect(notes()[0]).toMatchObject({ entityType: "leads", entityId: 3020 });
      expect(noteTexts()[0]).toMatch(
        /^❌ SMS не доставлено \(шлюз, SIM 2, \d+с\)\nПричина: RADIO_OFF\nТекст: Проверка отказа сети$/,
      );

      const tgText = String(getCalls(telegram.textToManager)[0][0]);
      expect(tgText).toContain("❌ <b>SMS не доставлено</b> (шлюз)");
      expect(tgText).toContain(`/leads/detail/3020">Ольга &lt;Тест&gt;</a>`);
      expect(tgText).toContain(`📞 ${TO}`);
      expect(tgText).toContain("Причина: RADIO_OFF");

      // No automatic REDSMS fallback and no spending entry on failed delivery
      expect(fetchMock).toHaveBeenCalledTimes(0);
      expect(getCalls(db.spendings.addSpendings)).toHaveLength(0);

      // Repeated sms:failed must be deduplicated
      expect((await postGatewayWebhook(event)).status).toBe(200);
      await new Promise((resolve) => setTimeout(resolve, 200));
      expect(noteTexts()).toHaveLength(1);
      expect(getCalls(telegram.textToManager)).toHaveLength(1);
    });

    test("sms:received matches last outgoing SMS from DB (0 amoCRM GETs), adds lead note, sends TG + email, and deduplicates", async () => {
      const clientPhone = "+79159998877";
      await sendViaGateway({
        leadId: 4001,
        contactId: 888,
        contactName: "Елена Соколова",
        phone: clientPhone,
        text: "Наш телеграм https://t.me/gerda_msk",
      });

      const receivedAt = "2026-12-27T17:50:00+03:00";
      const incoming = {
        event: "sms:received",
        payload: {
          messageId: "in-msg-1",
          phoneNumber: "8 (915) 999-88-77",
          message: "Спасибо! Напишу в <Telegram>",
          simNumber: 1,
          receivedAt,
        },
      };

      expect((await postGatewayWebhook(incoming)).status).toBe(200);
      await waitCalls(amo.client.note.addNotes, 1);
      await waitCalls(telegram.textToManager, 1);
      await waitCalls(mail.incomingSms, 1);

      expect(notes()[0]).toEqual({
        entityType: "leads",
        entityId: 4001,
        text: "📩 Входящее SMS от +79159998877 (шлюз, SIM 1)\nСпасибо! Напишу в <Telegram>",
      });

      const domain = app.config.get<string>("AMO_DOMAIN");
      expect(getCalls(telegram.textToManager)[0][0]).toBe(
        [
          "💬 <b>СМС</b>",
          `👤 <a href="https://${domain}/leads/detail/4001">Елена Соколова</a>`,
          "📞 +79159998877",
          "← Наш телеграм https://t.me/gerda_msk",
          "→ Спасибо! Напишу в &lt;Telegram&gt;",
        ].join("\n"),
      );

      expect(getCalls(mail.incomingSms)[0][0]).toEqual({
        phone: "+79159998877",
        message: "Спасибо! Напишу в <Telegram>",
        receivedAt,
        simNumber: 1,
        messageId: "in-msg-1",
      });

      // Duplicate incoming webhook with same messageId must be ignored
      expect((await postGatewayWebhook(incoming)).status).toBe(200);
      await new Promise((resolve) => setTimeout(resolve, 200));
      expect(noteTexts()).toHaveLength(1);
      expect(getCalls(telegram.textToManager)).toHaveLength(1);
      expect(getCalls(mail.incomingSms)).toHaveLength(1);
    });

    test("sms:received for unmatched or alphanumeric sender sends Telegram + email without amoCRM note", async () => {
      const incoming = {
        event: "sms:received",
        payload: {
          messageId: "in-msg-bank-1",
          sender: "SBERBANK",
          message: "Код подтверждения 1234",
          simNumber: 1,
        },
      };

      expect((await postGatewayWebhook(incoming)).status).toBe(200);
      await waitCalls(telegram.textToManager, 1);
      await waitCalls(mail.incomingSms, 1);
      await waitNoCalls(amo.client.note.addNotes);

      expect(getCalls(telegram.textToManager)[0][0]).toBe(
        ["💬 <b>СМС</b>", "📞 SBERBANK", "→ Код подтверждения 1234"].join("\n"),
      );
      expect(getCalls(mail.incomingSms)[0][0]).toEqual({
        phone: "SBERBANK",
        message: "Код подтверждения 1234",
        receivedAt: undefined,
        simNumber: 1,
        messageId: "in-msg-bank-1",
      });
    });

    test("sms:received runs note, Telegram and email independently via Promise.allSettled", async () => {
      const mailSpy = spyOn(mail, "incomingSms").mockRejectedValueOnce(new Error("SMTP down"));

      const incoming = {
        event: "sms:received",
        payload: {
          messageId: "in-msg-mail-fail",
          sender: "MTS",
          message: "Баланс пополнен",
        },
      };

      expect((await postGatewayWebhook(incoming)).status).toBe(200);
      await waitCalls(telegram.textToManager, 1);
      expect(mailSpy).toHaveBeenCalledTimes(1);
      expect(getCalls(telegram.textToManager)[0][0]).toBe(["💬 <b>СМС</b>", "📞 MTS", "→ Баланс пополнен"].join("\n"));
      mailSpy.mockRestore();
    });

    test("MailService.incomingSms sends plain text self-email to MAIL_FROM and rejects on SMTP rejection", async () => {
      const mailConfig = new Config({
        MAIL_HOST: "smtp.example.com",
        MAIL_PORT: 465,
        MAIL_USER: "info@gerda.msk.ru",
        MAIL_PASSWORD: "secret",
        MAIL_FROM: "info@gerda.msk.ru",
      });
      const service = new MailService(mailConfig);
      const sent: unknown[] = [];
      const sendMailMock = spyOn(
        (service as unknown as { mailer: { sendMail: (opts: unknown) => Promise<{ rejected: string[] }> } }).mailer,
        "sendMail",
      ).mockImplementation(async (opts) => {
        sent.push(opts);
        return { rejected: [] };
      });

      await service.incomingSms({
        phone: "+79991234567",
        message: "Проверка почты",
        receivedAt: "2026-12-27T17:50:00+03:00",
        simNumber: 1,
        messageId: "mail-1",
      });

      expect(sent[0]).toEqual({
        from: "info@gerda.msk.ru",
        to: "info@gerda.msk.ru",
        subject: "Входящее SMS от +79991234567",
        text: [
          "Получено входящее SMS",
          "",
          "Отправитель: +79991234567",
          "Время: 2026-12-27T17:50:00+03:00",
          "SIM: 1",
          "ID сообщения: mail-1",
          "",
          "Проверка почты",
        ].join("\n"),
      });

      sendMailMock.mockResolvedValueOnce({ rejected: ["info@gerda.msk.ru"] });
      await expect(service.incomingSms({ phone: "+79991234567", message: "Отклонено" })).rejects.toThrow(
        "SMTP rejected recipient",
      );
      sendMailMock.mockRestore();
    });

    test("unknown gateway messageId on delivered/failed is ignored cleanly", async () => {
      expect((await postGatewayWebhook({ event: "sms:delivered", payload: { messageId: "never-sent" } })).status).toBe(
        200,
      );
      expect(
        (await postGatewayWebhook({ event: "sms:failed", payload: { messageId: "never-sent", reason: "ERR" } })).status,
      ).toBe(200);

      await waitNoCalls(amo.client.note.addNotes);
      expect(getCalls(telegram.textToManager)).toHaveLength(0);
      expect(getCalls(db.spendings.addSpendings)).toHaveLength(0);
    });
  });

  describe("cron cleanup", () => {
    test("registers daily sms_cleanup job on bootstrap and prunes table to 1000 rows", () => {
      expect(app.container.scheduler.has("sms_cleanup")).toBe(true);
      app.container.sms.pruneOldSms();
      expect(getCalls(db.sms.prune)[0]).toEqual([1000]);
    });
  });
});
