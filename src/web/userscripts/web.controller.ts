import { type Context, Hono } from "hono";

import type { AppContainer } from "../../container";
import type { RequestDeliveryPrice } from "../shared/delivery-price.service";
import type { RequestAddressSanitizer } from "./services/address-sanitizer.service";
import type { RequestCdekPickup } from "./services/cdek-pickup.service";
import type { RequestCloneLead } from "./services/clone-lead.service";
import type { MergeRequest, MergeResult } from "./services/contact-merge.service";
import type { RequestFirstTimeInteraction } from "./services/first-lead-interaction.service";
import type { RequestPartialReturn } from "./services/partial-return.service";
import type { RequestPaymentCancel } from "./services/payment-cancel.service";
import type { RequestPermitAuto, RequestPermitCustomer } from "./services/permit.service";
import type { RequestPVZPicker } from "./services/pvz-picker.service";
import type { RequestSms } from "./services/sms.service";

function created(ctx: Context, value: unknown): Response {
  return value === undefined ? ctx.body(null, 201) : ctx.json(value, 201);
}

export function createWebController(c: AppContainer): Hono {
  const app = new Hono();

  app.post("/partial_return", async (ctx) => {
    const data = await ctx.req.json<RequestPartialReturn>();
    return created(ctx, await c.partialReturn.handler(data));
  });

  app.post("/cdek_pickup", async (ctx) => {
    const data = await ctx.req.json<RequestCdekPickup>();
    return created(ctx, await c.cdekPickup.handler(data));
  });

  app.get("/print_pdf", async (ctx) => {
    const stream = await c.printPdf.handler(ctx.req.query("url") ?? "");
    return new Response(stream, { status: 200, headers: { "Content-Type": "application/pdf" } });
  });

  app.post("/delivery_price", async (ctx) => {
    const data = await ctx.req.json<RequestDeliveryPrice>();
    return created(ctx, await c.deliveryPrice.handler(data));
  });

  app.get("/pvz_picker", async (ctx) => {
    const result = await c.pvzPicker.getPVZList(+(ctx.req.query("index") ?? ""));
    return ctx.json(result, 200);
  });

  app.post("/pvz_picker", async (ctx) => {
    const data = await ctx.req.json<RequestPVZPicker>();
    return created(ctx, await c.pvzPicker.handler(data));
  });

  app.post("/permit", async (ctx) => {
    const data = await ctx.req.json<RequestPermitCustomer>();
    return created(ctx, await c.permit.handlerPermitCustomer(data));
  });

  app.post("/permit_auto", async (ctx) => {
    const data = await ctx.req.json<RequestPermitAuto>();
    return created(ctx, await c.permit.handlerPermitAuto(data));
  });

  app.post("/address_sanitizer", async (ctx) => {
    const data = await ctx.req.json<RequestAddressSanitizer>();
    return created(ctx, await c.addressSanitizer.handler(data));
  });

  app.get("/contact_merge", async (ctx) => {
    const result = await c.contactMerge.candidates(+(ctx.req.query("source") ?? ""));
    return ctx.json(result, 200);
  });

  app.post("/contact_merge/preview", async (ctx) => {
    const data = await ctx.req.json<MergeRequest>();
    return created(ctx, await c.contactMerge.preview(data));
  });

  app.post("/contact_merge", async (ctx) => {
    const data = await ctx.req.json<MergeRequest>();
    return created(ctx, await c.contactMerge.execute(data));
  });

  app.post("/contact_merge/result", async (ctx) => {
    const data = await ctx.req.json<MergeResult>();
    return created(ctx, await c.contactMerge.report(data));
  });

  app.post("/clone_lead", async (ctx) => {
    const data = await ctx.req.json<RequestCloneLead>();
    return created(ctx, await c.cloneLead.handler(data));
  });

  app.post("/first_lead_interaction", async (ctx) => {
    const data = await ctx.req.json<RequestFirstTimeInteraction>();
    return created(ctx, await c.firstLeadInteraction.handler(data));
  });

  app.post("/payment_cancel", async (ctx) => {
    const data = await ctx.req.json<RequestPaymentCancel>();
    return created(ctx, await c.paymentCancel.handler(data));
  });

  app.post("/sms", async (ctx) => {
    const data = await ctx.req.json<RequestSms>();
    return created(ctx, await c.smsUserScript.handler(data));
  });

  return app;
}
