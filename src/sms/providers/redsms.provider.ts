import { createHash } from "node:crypto";

import { Config } from "../../core/config";

const API_URL = "https://cp.redsms.ru/api";

export const SMS_STATUS_DESCRIPTION = {
  created: "сообщение создано и ожидает отправки",
  moderation: "сообщение проверяется модераторами",
  reject: "сообщение отклонено модератором",
  delivered: "сообщение доставлено",
  undelivered: "сообщение не доставлено",
  timeout: "истекло время ожидания статуса сообщения",
  progress: "сообщение в процессе отправки",
  no_money: "недостаточно средств для отправки сообщения",
  doubled: "дублирование сообщения",
  limit_exceeded: "исчерпан один из лимитов на отправку сообщений",
  bad_number: "некорректный номер телефона получателя",
  stop_list: "номер телефона получателя находится в стоп-листе",
  route_closed: "направление закрыто для отправки",
  error: "неизвестная ошибка отправки",
} as const;

const PENDING_STATUS = ["created", "moderation", "progress"];

const HTTP_ERROR = {
  400: "REDSMS отклонил запрос, проверьте номер, отправителя и ограничения",
  401: "REDSMS: проверьте логин, API-ключ и белый список IP",
  404: "REDSMS: некорректный URL запроса",
  420: "REDSMS: недостаточно средств",
  500: "REDSMS: непредвиденная ошибка сервера",
} as const;

export function isRedSmsPendingStatus(status: string): boolean {
  return PENDING_STATUS.includes(status);
}

export function describeRedSmsStatus(status: string): string {
  return SMS_STATUS_DESCRIPTION[status as keyof typeof SMS_STATUS_DESCRIPTION] ?? "неизвестный статус";
}

export class RedSmsProvider {
  constructor(private readonly config: Config) {}

  async send(to: string, text: string): Promise<{ uuid: string; status?: string }> {
    const login = this.config.get<string>("REDSMS_LOGIN");
    const apiKey = this.config.get<string>("REDSMS_API_KEY");
    const from = this.config.get<string>("REDSMS_FROM");

    if (!login || !apiKey || !from) {
      throw new Error("REDSMS: не заданы REDSMS_LOGIN, REDSMS_API_KEY или REDSMS_FROM");
    }

    const ts = `ts-value-${Date.now()}`;

    let res: Response;
    try {
      res = await fetch(`${API_URL}/message?fields=uuid,status,to`, {
        method: "POST",
        signal: AbortSignal.timeout(15000),
        headers: {
          "login": login,
          ts,
          "secret": createHash("md5")
            .update(ts + apiKey)
            .digest("hex"),
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ route: "sms", from, to, text }),
      });
    } catch (error) {
      throw new Error(`REDSMS: нет ответа от сервиса, ${error.message}`, { cause: error });
    }

    const body = await res.json().catch(() => null);

    if (!res.ok) {
      throw new Error(
        HTTP_ERROR[res.status as keyof typeof HTTP_ERROR] ?? `REDSMS отклонил запрос (HTTP ${res.status})`,
      );
    }

    if (!body || body.success !== true) {
      const message = body?.errors?.[0]?.message ?? body?.error_message;
      throw new Error(message ? `REDSMS: ${message}` : "REDSMS: неоднозначный ответ сервиса");
    }

    const item = Array.isArray(body.items) ? body.items[0] : null;
    if (!item?.uuid) {
      throw new Error("REDSMS: сервис не вернул uuid сообщения");
    }

    return { uuid: item.uuid, status: item.status };
  }
}
