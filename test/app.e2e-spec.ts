import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { createTestApp, type TestApp } from "./helpers/create-test-app";

function request(path: string, options: { method?: string; token?: string; body?: unknown } = {}): Promise<Response> {
  const headers: Record<string, string> = {};
  if (options.token) headers["Authorization"] = `Bearer ${options.token}`;
  if (options.body !== undefined) headers["Content-Type"] = "application/json";
  return fetch(`http://localhost:${process.env.PORT}${path}`, {
    method: options.method ?? "GET",
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
}

describe("App e2e", () => {
  let app: TestApp;

  beforeAll(async () => {
    app = await createTestApp();
    app.config.set("DB_UI_PASSWORD_HASH", await Bun.password.hash("test-only-password"));
    app.config.set("DB_UI_TOKEN_SECRET", "test-only-signing-secret-with-32-bytes");

    await app.listen(process.env.PORT ?? 6969);
  });

  afterAll(async () => {
    await app.close();
  });

  describe("DB UI", () => {
    test("requires authentication for KPI data", async () => {
      expect((await request("/web/db_ui/kpi")).status).toBe(401);
    });

    test("returns KPI data after login with caching disabled", async () => {
      const response = await request("/web/db_ui/login", {
        method: "POST",
        body: { password: "test-only-password" },
      });
      expect(response.status).toBe(200);
      expect(response.headers.get("cache-control")).toBe("no-store");
      const { token } = (await response.json()) as { token: string };
      const kpi = await request("/web/db_ui/kpi", { token });
      expect(kpi.status).toBe(200);
      expect(kpi.headers.get("cache-control")).toBe("no-store");
      expect(await kpi.json()).toEqual([]);
    });

    test("requires authentication for KPI write routes", async () => {
      expect((await request("/web/db_ui/kpi", { method: "POST", body: { price: 999 } })).status).toBe(401);
      expect(
        (await request("/web/db_ui/kpi/1", { method: "PATCH", body: { responsibleUser: "Manager-1" } })).status,
      ).toBe(401);
      expect((await request("/web/db_ui/kpi/1", { method: "DELETE" })).status).toBe(401);
    });

    test("issues guest links that only read the manager's KPI rows", async () => {
      const loginRes = await request("/web/db_ui/login", {
        method: "POST",
        body: { password: "test-only-password" },
      });
      expect(loginRes.status).toBe(200);
      const login = (await loginRes.json()) as { token: string };
      const guestRes = await request("/web/db_ui/guest", {
        method: "POST",
        token: login.token,
        body: { manager: "1109421", users: ["1109421", "Manager-1"], settings: null },
      });
      expect(guestRes.status).toBe(200);
      const guest = (await guestRes.json()) as { token: string };
      expect(guest.token).toStartWith("g1.");
      const kpi = await request("/web/db_ui/kpi", { token: guest.token });
      expect(kpi.status).toBe(200);
      expect(await kpi.json()).toEqual([]);
      expect((await request("/web/db_ui/cdek-delta", { token: guest.token })).status).toBe(403);
      expect((await request("/web/db_ui/cdek-hangs", { token: guest.token })).status).toBe(403);
      expect((await request("/web/db_ui/cdek-hangs/settings", { token: guest.token })).status).toBe(403);
      expect(
        (await request("/web/db_ui/cdek-hangs/settings", { method: "PUT", token: guest.token, body: {} })).status,
      ).toBe(403);
      expect((await request("/web/db_ui/kpi", { method: "POST", token: guest.token, body: {} })).status).toBe(403);
      expect((await request("/web/db_ui/kpi/1", { method: "PATCH", token: guest.token, body: {} })).status).toBe(403);
      expect((await request("/web/db_ui/kpi/1", { method: "DELETE", token: guest.token })).status).toBe(403);
      expect(
        (
          await request("/web/db_ui/guest", {
            method: "POST",
            token: guest.token,
            body: { manager: "1109421", users: ["1109421"] },
          })
        ).status,
      ).toBe(403);
    });
  });

  // describe("CDEK", () => {
  //   describe("webhook", () => {
  //     test("should return 201 early", () => {
  //       return spec()
  //         .post(`http://localhost:${process.env.PORT}/cdek/webhook`)
  //         .withBody({
  //           type: "ORDER_STATUS",
  //           attributes: {
  //             is_return: false,
  //           },
  //         })
  //         .expectStatus(200)
  //         .expectBody("OK");
  //     });

  //     for (const sc of [1, 3, 4, 5, 6, 7, 10, 11, 12, 19]) {
  //       test(`should return 201 for ${sc}/20`, () => {
  //         return spec()
  //           .post(`http://localhost:${process.env.PORT}/cdek/webhook`)
  //           .withBody({
  //             type: "ORDER_STATUS",
  //             date_time: "2020-09-07T16:24:56+0700",
  //             uuid: "72753031-01e2-434f-b5a8-a4dbb3278101",
  //             attributes: {
  //               is_return: false,
  //               cdek_number: "1197739374",
  //               number: "31045357",
  //               status_code: sc.toString(),
  //               status_reason_code: "20",
  //               status_date_time: "2020-09-07T16:24:56+0700",
  //               city_name: "Набережные Челны",
  //             },
  //           })
  //           .expectStatus(200)
  //           .expectBody("OK");
  //       });
  //     }

  //     for (const sc of [4, 5]) {
  //       for (const src of [15, undefined]) {
  //         test(`should return 201 for ${sc}/${src}`, () => {
  //           return spec()
  //             .post(`http://localhost:${process.env.PORT}/cdek/webhook`)
  //             .withBody({
  //               type: "ORDER_STATUS",
  //               date_time: "2020-09-07T16:24:56+0700",
  //               uuid: "72753031-01e2-434f-b5a8-a4dbb3278101",
  //               attributes: {
  //                 is_return: false,
  //                 cdek_number: "1197739374",
  //                 number: "31045357",
  //                 status_code: sc.toString(),
  //                 status_reason_code: src ? src.toString() : undefined,
  //                 status_date_time: "2020-09-07T16:24:56+0700",
  //                 city_name: "Набережные Челны",
  //               },
  //             })
  //             .expectStatus(200)
  //             .expectBody("OK");
  //         });
  //       }
  //     }
  //   });
  // });

  describe("AMO", () => {
    describe("lead-status", () => {
      test("should return 200, auto ok", async () => {
        const res = await request("/amo/lead_status", { method: "POST" });
        expect(res.status).toBe(200);
        expect(await res.text()).toBe("OK");
      });
    });
  });
});
