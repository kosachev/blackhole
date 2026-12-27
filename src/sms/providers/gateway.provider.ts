import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";

import { Config } from "../../core/config";

export type GatewayMessageResponse = {
  id: string;
  state?: string;
  recipients?: { phoneNumber?: string; state?: string; error?: string }[];
};

export type SmsGatewayOptions = {
  attempts?: number;
  timeoutMs?: number;
  retryDelayMs?: number;
};

const DEFAULT_ATTEMPTS = 3;
const DEFAULT_TIMEOUT_MS = 5000;
const DEFAULT_RETRY_DELAY_MS = 1500;
const SIGNATURE_MAX_AGE_SECONDS = 300;
const NON_RETRYABLE_STATUSES = new Set([400, 401, 403, 404]);

class NonRetryableGatewayError extends Error {}

export function verifyGatewaySignature(
  rawBody: string,
  signature: string | undefined,
  timestamp: string | undefined,
  secret: string,
  nowSeconds = Math.floor(Date.now() / 1000),
): boolean {
  if (!signature || !timestamp || !secret) return false;

  const ts = Number(timestamp);
  if (!Number.isFinite(ts) || Math.abs(nowSeconds - ts) > SIGNATURE_MAX_AGE_SECONDS) {
    return false;
  }

  const expected = createHmac("sha256", secret).update(`${rawBody}${timestamp}`).digest("hex");
  const expectedBuf = Buffer.from(expected, "utf8");
  const receivedBuf = Buffer.from(signature.trim().toLowerCase(), "utf8");

  if (expectedBuf.length !== receivedBuf.length) return false;
  return timingSafeEqual(expectedBuf, receivedBuf);
}

export class SmsGatewayProvider {
  private readonly attempts: number;
  private readonly timeoutMs: number;
  private readonly retryDelayMs?: number;

  constructor(
    private readonly config: Config,
    options: SmsGatewayOptions = {},
  ) {
    this.attempts = options.attempts ?? DEFAULT_ATTEMPTS;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.retryDelayMs = options.retryDelayMs;
  }

  isConfigured(): boolean {
    return Boolean(this.getCredentials());
  }

  private getCredentials(): { baseUrl: string; authorization: string } | null {
    const rawUrl = this.config.get<string>("SMS_GATEWAY_URL")?.trim();
    const user = this.config.get<string>("SMS_GATEWAY_USER")?.trim();
    const pass = this.config.get<string>("SMS_GATEWAY_PASS");

    if (!rawUrl || !user || !pass) return null;

    return {
      baseUrl: rawUrl.replace(/\/+$/, ""),
      authorization: `Basic ${Buffer.from(`${user}:${pass}`).toString("base64")}`,
    };
  }

  async getMessage(id: string): Promise<GatewayMessageResponse | null> {
    const creds = this.getCredentials();
    if (!creds) return null;

    try {
      const res = await fetch(`${creds.baseUrl}/message/${encodeURIComponent(id)}`, {
        method: "GET",
        redirect: "error",
        signal: AbortSignal.timeout(this.timeoutMs),
        headers: { Authorization: creds.authorization },
      });

      if (!res.ok) return null;
      const body = (await res.json().catch(() => null)) as GatewayMessageResponse | null;
      if (!body || body.id !== id) return null;
      return body;
    } catch {
      return null;
    }
  }

  async send(to: string, text: string): Promise<{ uuid: string; state: string }> {
    const creds = this.getCredentials();
    if (!creds) {
      throw new NonRetryableGatewayError(
        "SMS Gateway: не заданы SMS_GATEWAY_URL, SMS_GATEWAY_USER или SMS_GATEWAY_PASS",
      );
    }

    const retryDelayMs =
      this.retryDelayMs ?? Number(this.config.get("SMS_GATEWAY_RETRY_DELAY_MS") ?? DEFAULT_RETRY_DELAY_MS);
    const id = randomUUID();
    let lastError: Error = new Error("SMS Gateway: неизвестная ошибка");
    let checkBeforeRetry = false;

    for (let attempt = 1; attempt <= this.attempts; attempt++) {
      if (attempt > 1) {
        if (retryDelayMs > 0) {
          await Bun.sleep(retryDelayMs);
        }
        if (checkBeforeRetry) {
          const existing = await this.getMessage(id);
          if (existing && existing.state !== "Failed" && existing.state !== "Cancelled") {
            return { uuid: existing.id, state: existing.state ?? "Pending" };
          }
        }
      }

      checkBeforeRetry = false;

      let res: Response;
      try {
        res = await fetch(`${creds.baseUrl}/message`, {
          method: "POST",
          redirect: "error",
          signal: AbortSignal.timeout(this.timeoutMs),
          headers: {
            "Authorization": creds.authorization,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            id,
            textMessage: { text },
            phoneNumbers: [to],
            withDeliveryReport: true,
          }),
        });
      } catch (error) {
        checkBeforeRetry = true;
        lastError = new Error(`SMS Gateway: нет ответа от шлюза, ${(error as Error).message}`, { cause: error });
        continue;
      }

      if (res.status === 409 && attempt > 1) {
        return { uuid: id, state: "Pending" };
      }

      if (!res.ok) {
        const message = `SMS Gateway отклонил запрос (HTTP ${res.status})`;
        if (NON_RETRYABLE_STATUSES.has(res.status)) {
          throw new NonRetryableGatewayError(message);
        }
        lastError = new Error(message);
        continue;
      }

      const body = (await res.json().catch(() => null)) as GatewayMessageResponse | null;
      if (!body || typeof body.id !== "string" || !body.id) {
        lastError = new Error("SMS Gateway: шлюз не вернул id сообщения");
        continue;
      }

      if (body.state === "Failed" || body.state === "Cancelled") {
        throw new NonRetryableGatewayError(`SMS Gateway: сообщение отклонено (${body.state})`);
      }

      return { uuid: body.id, state: body.state ?? "Pending" };
    }

    throw lastError;
  }
}
