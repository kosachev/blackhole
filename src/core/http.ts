import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import type { ContentfulStatusCode } from "hono/utils/http-status";

import { Logger } from "./logger";

const errorLogger = new Logger("HttpError");
const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

function normalizeMessage(value: unknown, fallback: string): string {
  if (typeof value === "string") return value;
  if (value instanceof Error) return value.message;
  if (value && typeof value === "object" && "message" in value) return String(value.message);
  return fallback;
}

export class BadRequestException extends HTTPException {
  constructor(message: unknown = "Bad Request") {
    super(400, { message: normalizeMessage(message, "Bad Request") });
  }
}

export class UnauthorizedException extends HTTPException {
  constructor(message: unknown = "Unauthorized") {
    super(401, { message: normalizeMessage(message, "Unauthorized") });
  }
}

export class ForbiddenException extends HTTPException {
  constructor(message: unknown = "Forbidden") {
    super(403, { message: normalizeMessage(message, "Forbidden") });
  }
}

export class NotFoundException extends HTTPException {
  constructor(message: unknown = "Not Found") {
    super(404, { message: normalizeMessage(message, "Not Found") });
  }
}

export class ConflictException extends HTTPException {
  constructor(message: unknown = "Conflict") {
    super(409, { message: normalizeMessage(message, "Conflict") });
  }
}

export class TooManyRequestsException extends HTTPException {
  constructor(message: unknown = "Too Many Requests") {
    super(429, { message: normalizeMessage(message, "Too Many Requests") });
  }
}

export class InternalServerErrorException extends HTTPException {
  constructor(message: unknown = "Internal Server Error") {
    super(500, { message: normalizeMessage(message, "Internal Server Error") });
  }
}

export class NotImplementedException extends HTTPException {
  constructor(message: unknown = "Not Implemented") {
    super(501, { message: normalizeMessage(message, "Not Implemented") });
  }
}

export class ServiceUnavailableException extends HTTPException {
  constructor(message: unknown = "Service Unavailable") {
    super(503, { message: normalizeMessage(message, "Service Unavailable") });
  }
}

export function handleHttpError(err: Error, ctx: Context): Response {
  const path = `${ctx.req.path}${new URL(ctx.req.url).search}`;
  let status = 500;

  if (err instanceof HTTPException) {
    status = err.status;
    if (status === 501) {
      errorLogger.error(`${path} - not implemented call`);
    }
  } else if (err instanceof SyntaxError) {
    status = 400;
  } else {
    errorLogger.error(err.stack ?? err.message);
  }

  return ctx.json(
    {
      statusCode: status,
      ...(status === 409 && /^\/web\/contact_merge(?:\/|$)/.test(ctx.req.path) ? { message: err.message } : {}),
      timestamp: new Date().toISOString(),
      path,
    },
    status as ContentfulStatusCode,
  );
}

function decodeFormPart(part: string): string {
  const spaced = part.replaceAll("+", " ");
  try {
    return decodeURIComponent(spaced);
  } catch {
    return spaced;
  }
}

function splitBracketPath(key: string): string[] {
  const firstBracket = key.indexOf("[");
  if (firstBracket === -1) return [key];
  const segments: string[] = [key.slice(0, firstBracket)];
  let pos = firstBracket;
  while (pos < key.length) {
    if (key[pos] !== "[") break;
    const end = key.indexOf("]", pos + 1);
    if (end === -1) break;
    segments.push(key.slice(pos + 1, end));
    pos = end + 1;
  }
  return segments;
}

function isArrayIndex(segment: string): boolean {
  return segment === "" || /^(?:0|[1-9]\d*)$/.test(segment);
}

function assignNested(root: Record<string, any>, segments: string[], value: string): void {
  if (segments.some((segment) => FORBIDDEN_KEYS.has(segment))) return;
  let current: any = root;

  for (let i = 0; i < segments.length - 1; i++) {
    const key = segments[i];
    const next = segments[i + 1];
    const targetKey = key === "" && Array.isArray(current) ? current.length : key;
    if (current[targetKey] === undefined || typeof current[targetKey] !== "object" || current[targetKey] === null) {
      current[targetKey] = isArrayIndex(next) ? [] : {};
    }
    current = current[targetKey];
  }

  const last = segments[segments.length - 1];
  if (last === "" && Array.isArray(current)) {
    current.push(value);
  } else {
    current[last] = value;
  }
}

export function parseFormUrlEncoded(raw: string): Record<string, any> {
  const result: Record<string, any> = {};
  if (!raw) return result;
  for (const pair of raw.split("&")) {
    if (!pair) continue;
    const eq = pair.indexOf("=");
    const rawKey = eq === -1 ? pair : pair.slice(0, eq);
    const rawValue = eq === -1 ? "" : pair.slice(eq + 1);
    const key = decodeFormPart(rawKey);
    const value = decodeFormPart(rawValue);
    assignNested(result, splitBracketPath(key), value);
  }
  return result;
}
