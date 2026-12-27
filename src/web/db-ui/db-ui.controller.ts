import { Hono, type MiddlewareHandler } from "hono";

import { DEFAULT_AMO_STATUSES } from "../../cdek/cdek-stuck-check.types";
import type { AppContainer } from "../../container";
import { BadRequestException, ForbiddenException } from "../../core/http";
import type { DbUiScope } from "./auth/db-ui-auth.service";

type DbUiEnv = {
  Variables: {
    dbUiScope: DbUiScope;
  };
};

export function createDbUiController(c: AppContainer): Hono<DbUiEnv> {
  const app = new Hono<DbUiEnv>();

  const requireAuth: MiddlewareHandler<DbUiEnv> = async (ctx, next) => {
    const scope = c.dbUiAuth.verify(ctx.req.header("authorization"));
    ctx.set("dbUiScope", scope);
    ctx.header("Cache-Control", "no-store");
    await next();
  };

  app.get("/kpi", requireAuth, (ctx) => {
    const scope = ctx.get("dbUiScope");
    return ctx.json(c.dbUi.getKpi(scope.users ?? undefined), 200);
  });

  app.post("/kpi", requireAuth, async (ctx) => {
    if (!ctx.get("dbUiScope").admin) throw new ForbiddenException();
    const body = await ctx.req.json<unknown>().catch(() => null);
    return ctx.json(c.dbUi.createKpi(body), 201);
  });

  app.patch("/kpi/:id", requireAuth, async (ctx) => {
    if (!ctx.get("dbUiScope").admin) throw new ForbiddenException();
    const body = await ctx.req.json<unknown>().catch(() => null);
    return ctx.json(c.dbUi.updateKpiResponsible(ctx.req.param("id"), body), 200);
  });

  app.delete("/kpi/:id", requireAuth, (ctx) => {
    if (!ctx.get("dbUiScope").admin) throw new ForbiddenException();
    return ctx.json(c.dbUi.deleteKpi(ctx.req.param("id")), 200);
  });

  app.get("/cdek-delta", requireAuth, (ctx) => {
    if (!ctx.get("dbUiScope").admin) throw new ForbiddenException();
    const maxAddition = Number(c.config.get("CDEK_MAX_PRICE_ADDITION"));
    return ctx.json(
      {
        ...c.dbUi.getCdekDelta(ctx.req.query("from"), ctx.req.query("to")),
        maxAddition: Number.isFinite(maxAddition) ? maxAddition : null,
        finalAddition: c.deliveryPrice.getCdekPriceAddition(),
      },
      200,
    );
  });

  app.post("/guest", requireAuth, async (ctx) => {
    if (!ctx.get("dbUiScope").admin) throw new ForbiddenException();
    const body = await ctx.req.json<{ manager?: unknown; users?: unknown; settings?: unknown }>().catch(() => null);
    return ctx.json({ token: c.dbUiAuth.issueGuest(body?.manager, body?.users, body?.settings) }, 200);
  });

  app.get("/cdek-hangs", requireAuth, async (ctx) => {
    if (!ctx.get("dbUiScope").admin) throw new ForbiddenException();
    const amoStatuses = parseAmoStatusesQuery(ctx.req.query("amoStatuses"));
    return ctx.json(await c.cdekStuck.checkNow(amoStatuses), 200);
  });

  app.get("/cdek-hangs/settings", requireAuth, (ctx) => {
    if (!ctx.get("dbUiScope").admin) throw new ForbiddenException();
    return ctx.json(c.dbUi.getCdekHangsSettings(), 200);
  });

  app.put("/cdek-hangs/settings", requireAuth, async (ctx) => {
    if (!ctx.get("dbUiScope").admin) throw new ForbiddenException();
    const body = await ctx.req.json<unknown>().catch(() => null);
    const saved = c.dbUi.saveCdekHangsSettings(body);
    c.cdekStuck.syncSchedule();
    return ctx.json(saved, 200);
  });

  return app;
}

function parseAmoStatusesQuery(raw?: string): number[] {
  if (raw === undefined || raw.trim() === "") return [...DEFAULT_AMO_STATUSES];
  const parts = raw
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length === 0) return [...DEFAULT_AMO_STATUSES];
  const ids: number[] = [];
  for (const part of parts) {
    const num = Number(part);
    if (!Number.isInteger(num) || num <= 0) {
      throw new BadRequestException(`Invalid amoCRM status ID: ${part}`);
    }
    if (!ids.includes(num)) ids.push(num);
  }
  return ids;
}
