import type { Context, MiddlewareHandler } from "hono";

import { parseFormUrlEncoded } from "./http";
import { Logger } from "./logger";

const httpLog = new Logger("HTTP");
const MAX_LOG_BODY_LEN = 1000;

function isLoggableResponseType(contentType: string): boolean {
  const normalized = contentType.toLowerCase();
  if (!normalized || normalized.includes("text/event-stream")) return false;
  return (
    normalized.includes("application/json") ||
    normalized.includes("+json") ||
    normalized.includes("application/x-www-form-urlencoded") ||
    normalized.startsWith("text/")
  );
}

async function readRequestBodyForLog(req: Request): Promise<unknown> {
  const lengthHeader = req.headers.get("content-length");
  if (lengthHeader !== null && Number(lengthHeader) > 100 * 1024) {
    return "too long";
  }
  const contentType = req.headers.get("content-type")?.toLowerCase() ?? "";
  try {
    const text = await req.text();
    if (!text) return null;
    if (contentType.includes("application/json")) {
      try {
        return JSON.parse(text);
      } catch {
        return text.length < MAX_LOG_BODY_LEN ? text : "too long";
      }
    }
    if (contentType.includes("application/x-www-form-urlencoded")) {
      return parseFormUrlEncoded(text);
    }
    return text.length < MAX_LOG_BODY_LEN ? text : "too long";
  } catch {
    return null;
  }
}

async function readResponseBodyForLog(res: Response): Promise<string> {
  const contentType = res.headers.get("content-type") ?? "";
  if (!isLoggableResponseType(contentType)) return "too long";
  const lengthHeader = res.headers.get("content-length");
  if (lengthHeader !== null && Number(lengthHeader) >= MAX_LOG_BODY_LEN) {
    return "too long";
  }
  if (!res.body) return "too long";
  try {
    const reader = res.clone().body?.getReader();
    if (!reader) return "too long";
    const decoder = new TextDecoder();
    let result = "";
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      result += decoder.decode(value, { stream: true });
      if (result.length >= MAX_LOG_BODY_LEN) {
        await reader.cancel();
        return "too long";
      }
    }
    result += decoder.decode();
    return result && result.length < MAX_LOG_BODY_LEN ? result : "too long";
  } catch {
    return "too long";
  }
}

export function getClientIp(ctx: Context): string {
  const env = ctx.env as { requestIP?: (req: Request) => { address?: string } | null } | undefined;
  return env?.requestIP?.(ctx.req.raw)?.address ?? "";
}

export const httpLogger: MiddlewareHandler = async (ctx, next) => {
  const path = ctx.req.path;
  const search = new URL(ctx.req.url).search;
  const originalUrl = `${path}${search}`;

  if (
    /^\/web\/contact_merge(?:\/|$)/i.test(path) ||
    (ctx.req.method === "HEAD" && originalUrl.startsWith("/public")) ||
    ctx.req.header("user-agent") === "online-check-gerda-bot"
  ) {
    await next();
    return;
  }

  const start = Date.now();
  const dbUi = /^\/web\/db_ui(?:\/|$)/i.test(path);
  const dbUiPage = /^\/public\/db-ui\.html$/i.test(path);
  const reqClone = !dbUi && ctx.req.method !== "GET" && ctx.req.method !== "HEAD" ? ctx.req.raw.clone() : undefined;

  await next();

  const headerEntries: [string, string][] = [];
  ctx.req.raw.headers.forEach((value, key) => {
    headerEntries.push([
      key,
      ["authorization", "cookie"].includes(key.toLowerCase()) ? "[redacted]" : value.replaceAll('"', ""),
    ]);
  });
  const headers = Object.fromEntries(headerEntries);

  const requestBody = dbUi ? "[redacted]" : reqClone ? await readRequestBodyForLog(reqClone) : null;
  const responseBody = dbUi ? "[redacted]" : await readResponseBodyForLog(ctx.res);

  httpLog.debug({
    data: {
      request: {
        method: ctx.req.method,
        originalUrl: dbUiPage ? path : originalUrl,
        headers,
        ip: getClientIp(ctx),
        body: requestBody,
      },
      response: {
        statusCode: ctx.res.status,
        contentLength: ctx.res.headers.get("content-length") ?? undefined,
        responseTime: Date.now() - start,
        body: responseBody,
      },
    },
  });
};
