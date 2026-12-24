import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";

import { LeadStatusWebhook } from "../../src/amo/webhooks/lead-status.webhook";
import { ConflictException, NotImplementedException } from "../../src/core/http";
import { Logger } from "../../src/core/logger";
import { TildaService } from "../../src/tilda/tilda.service";
import { ContactMergeService } from "../../src/web/userscripts/services/contact-merge.service";
import { createTestApp, type TestApp } from "../helpers/create-test-app";

describe("HTTP contract baseline", () => {
  let app: TestApp;
  let base: string;
  let leadStatus: LeadStatusWebhook;
  let tilda: TildaService;
  let contactMerge: ContactMergeService;

  beforeAll(async () => {
    app = await createTestApp();
    leadStatus = app.container.leadStatusWebhook;
    tilda = app.container.tilda;
    contactMerge = app.container.contactMerge;
    app.config.set("TILDA_SECRET_KEY", "test-tilda-secret");
    const server = await app.listen(0, "127.0.0.1");
    base = `http://127.0.0.1:${server.port}`;
  });

  afterAll(async () => {
    await app.close();
  });

  test("parses AmoCRM nested bracket form-urlencoded webhook and returns 200 OK early", async () => {
    const received: unknown[] = [];
    const spy = spyOn(leadStatus, "handle").mockImplementation(async (data) => {
      received.push(data);
    });
    try {
      const body = "leads[status][0][id]=42&leads[status][0][status_id]=10&leads[status][0][custom_fields][0][id]=99";
      const res = await fetch(`${base}/amo/lead_status`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body,
      });
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toContain("text/plain");
      expect(await res.text()).toBe("OK");
      await Bun.sleep(20);
      expect(received).toHaveLength(1);
      expect(received[0]).toMatchObject({
        leads: {
          status: [{ id: "42", status_id: "10", custom_fields: [{ id: "99" }] }],
        },
      });
    } finally {
      spy.mockRestore();
    }
  });

  test("AutoOk still returns 200 OK when background handler rejects", async () => {
    const spy = spyOn(leadStatus, "handle").mockRejectedValue(new Error("background boom"));
    try {
      const res = await fetch(`${base}/amo/lead_status`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ leads: {} }),
      });
      expect(res.status).toBe(200);
      expect(await res.text()).toBe("OK");
      await Bun.sleep(20);
    } finally {
      spy.mockRestore();
    }
  });

  test("amo chat webhooks answer 200 OK for any HTTP method", async () => {
    const res1 = await fetch(`${base}/amo/chat/webhook`, { method: "POST" });
    expect(res1.status).toBe(200);
    expect(await res1.text()).toBe("OK");

    const res2 = await fetch(`${base}/amo/chat/webhook/scope-123`, { method: "GET" });
    expect(res2.status).toBe(200);
    expect(await res2.text()).toBe("OK");
  });

  test("tilda webhook handles test ping, rejects wrong secret with 403, and returns 201 on valid request", async () => {
    const spy = spyOn(tilda, "handler").mockResolvedValue(undefined);
    try {
      const ping = await fetch(`${base}/tilda/new_order`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: "test=test",
      });
      expect(ping.status).toBe(201);
      expect(await ping.text()).toBe("OK");
      expect(spy).not.toHaveBeenCalled();

      const forbidden = await fetch(`${base}/tilda/new_order`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ sigma: "wrong" }),
      });
      expect(forbidden.status).toBe(403);

      const valid = await fetch(`${base}/tilda/new_order`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded", "user-agent": "Tilda-Bot/1.0" },
        body: "sigma=test-tilda-secret&Name=Ivan&payment[products][0][name]=Boots",
      });
      expect(valid.status).toBe(201);
      expect(await valid.text()).toBe("OK");
      expect(spy).toHaveBeenCalledTimes(1);
      expect(spy.mock.calls[0][0]).toMatchObject({
        sigma: "test-tilda-secret",
        Name: "Ivan",
        payment: { products: [{ name: "Boots" }] },
      });
      expect((spy.mock.calls[0][1] as unknown as Record<string, string>)["user-agent"]).toBe("Tilda-Bot/1.0");
    } finally {
      spy.mockRestore();
    }
  });

  test("analytics POST returns 201 and GET returns 200 list", async () => {
    const postRes = await fetch(`${base}/analytics/utm`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ym_client_id: "12345", utm: "utm_source=test" }),
    });
    expect(postRes.status).toBe(201);
    expect(await postRes.text()).toBe("OK");

    const getRes = await fetch(`${base}/analytics/utm`);
    expect(getRes.status).toBe(200);
    expect(Array.isArray(await getRes.json())).toBe(true);
  });

  test("includes message in 409 envelope only for /web/contact_merge", async () => {
    const spy = spyOn(contactMerge, "execute").mockRejectedValue(new ConflictException("Already merged"));
    try {
      const res = await fetch(`${base}/web/contact_merge`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ source: 1, target: 2 }),
      });
      expect(res.status).toBe(409);
      const body = (await res.json()) as Record<string, unknown>;
      expect(body).toMatchObject({
        statusCode: 409,
        message: "Already merged",
        path: "/web/contact_merge",
      });
    } finally {
      spy.mockRestore();
    }
  });

  test("logs 501 not implemented errors with path", async () => {
    const spy = spyOn(contactMerge, "execute").mockRejectedValue(new NotImplementedException());
    const errSpy = spyOn(Logger.prototype, "error").mockImplementation(() => {});
    try {
      const res = await fetch(`${base}/web/contact_merge`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({}),
      });
      expect(res.status).toBe(501);
      expect(errSpy.mock.calls.some(([msg]) => String(msg).includes("/web/contact_merge - not implemented call"))).toBe(
        true,
      );
    } finally {
      spy.mockRestore();
      errSpy.mockRestore();
    }
  });
});
