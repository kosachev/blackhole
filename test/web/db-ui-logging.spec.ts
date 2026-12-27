import { expect, spyOn, test } from "bun:test";

import { Hono } from "hono";

import { httpLogger } from "../../src/core/http-logger";
import { Logger } from "../../src/core/logger";

test("HTTP logs omit login passwords and issued tokens without mutating headers", async () => {
  const debug = spyOn(Logger.prototype, "debug").mockImplementation(() => {});
  try {
    const app = new Hono();
    app.use("*", httpLogger);
    let receivedAuth: string | undefined;
    app.post("/web/db_ui/login", async (c) => {
      receivedAuth = c.req.header("authorization");
      await c.req.json();
      return c.json({ token: "test-issued-token" }, 200);
    });

    await app.request("/web/db_ui/login", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "authorization": "Bearer test-token",
        "cookie": "test-cookie",
      },
      body: JSON.stringify({ password: "test-password" }),
    });

    const output = JSON.stringify(debug.mock.calls);
    for (const secret of ["test-token", "test-cookie", "test-password", "test-issued-token"]) {
      expect(output).not.toContain(secret);
    }
    expect(output).toContain("[redacted]");
    expect(receivedAuth).toBe("Bearer test-token");
  } finally {
    debug.mockRestore();
  }
});

test("HTTP logs omit guest link tokens from the report page URL", async () => {
  const debug = spyOn(Logger.prototype, "debug").mockImplementation(() => {});
  try {
    const app = new Hono();
    app.use("*", httpLogger);
    app.get("/public/db-ui.html", (c) => c.html("<html>ok</html>"));

    await app.request("/public/db-ui.html?g=g1.test-guest-token.test-signature");

    const output = JSON.stringify(debug.mock.calls);
    expect(output).not.toContain("test-guest-token");
    expect(output).toContain("/public/db-ui.html");
  } finally {
    debug.mockRestore();
  }
});
