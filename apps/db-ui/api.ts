import type { KpiReportRow } from "./features/kpi/kpi";

export class UnauthorizedError extends Error {
  constructor() {
    super("401");
  }
}

export class StaleSessionError extends Error {
  constructor() {
    super("stale");
  }
}

export function validKpiRows(data: unknown): data is KpiReportRow[] {
  return (
    Array.isArray(data) &&
    data.every(
      (r) =>
        r &&
        Number.isInteger(r.id) &&
        [r.leadId, r.responsibleUser, r.statusUser, r.kpiType].every((v) => typeof v === "string") &&
        typeof r.latest === "boolean" &&
        typeof r.duplicate === "boolean" &&
        [r.kpiReachedAt, r.leadCreatedAt, r.price].every(
          (v) => v === null || (typeof v === "number" && Number.isFinite(v)),
        ),
    )
  );
}

export async function loginRequest(password: string): Promise<string> {
  const res = await fetch("/web/db_ui/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ password }),
    cache: "no-store",
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) {
    throw new Error(
      res.status === 401
        ? "Неверный пароль."
        : res.status === 429
          ? "Слишком много попыток. Повторите через минуту."
          : res.status === 503
            ? "Авторизация на сервере не настроена."
            : "Не удалось войти.",
    );
  }
  const data = (await res.json()) as { token?: unknown };
  if (typeof data.token !== "string" || !data.token) {
    throw new Error("Некорректный ответ сервера.");
  }
  return data.token;
}

export type ApiRequestOptions = {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  body?: unknown;
  timeoutMs?: number;
  unauthorizedMessage?: string;
  httpErrorMessage?: (status: number) => string;
  readServerMessage?: boolean;
};

export type ApiClient = {
  fetchJson: <T = unknown>(url: string, options?: ApiRequestOptions) => Promise<T>;
  fetchVoid: (url: string, options?: ApiRequestOptions) => Promise<void>;
};

export function createApiClient(deps: {
  getToken: () => string;
  getSession: () => number;
  onUnauthorized: (message: string) => void;
}): ApiClient {
  async function execute(url: string, options: ApiRequestOptions = {}): Promise<Response> {
    const token = deps.getToken();
    const currentSession = deps.getSession();
    const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
    let body: string | undefined;
    if (options.body !== undefined) {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify(options.body);
    }
    const res = await fetch(url, {
      method: options.method ?? "GET",
      headers,
      body,
      cache: "no-store",
      signal: AbortSignal.timeout(options.timeoutMs ?? 30000),
    });
    if (currentSession !== deps.getSession()) {
      throw new StaleSessionError();
    }
    if (res.status === 401) {
      deps.onUnauthorized(options.unauthorizedMessage ?? "Сессия недействительна. Войдите снова.");
      throw new UnauthorizedError();
    }
    if (!res.ok) {
      if (options.readServerMessage) {
        const payload = (await res.json().catch(() => null)) as { message?: unknown } | null;
        if (typeof payload?.message === "string" && payload.message) {
          throw new Error(payload.message);
        }
      }
      const msg = options.httpErrorMessage
        ? options.httpErrorMessage(res.status)
        : `Не удалось загрузить данные (HTTP ${res.status}).`;
      throw new Error(msg);
    }
    return res;
  }

  return {
    async fetchJson<T = unknown>(url: string, options?: ApiRequestOptions): Promise<T> {
      const currentSession = deps.getSession();
      const res = await execute(url, options);
      const data = (await res.json()) as T;
      if (currentSession !== deps.getSession()) {
        throw new StaleSessionError();
      }
      return data;
    },
    async fetchVoid(url: string, options?: ApiRequestOptions): Promise<void> {
      await execute(url, options);
    },
  };
}
