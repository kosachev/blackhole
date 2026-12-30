import type { RealtimeClient, RealtimeStatus } from "../../lib/realtime";

export type DemoMessage = {
  id: string;
  at: number;
  text: string;
  author: string;
};

type DemoDeps = {
  toast: (text: string, tone?: "ok" | "err") => void;
};

const STATUS_TEXT: Record<RealtimeStatus, string> = {
  idle: "Не подключено",
  connecting: "Подключение…",
  authenticating: "Авторизация…",
  ready: "Онлайн",
  reconnecting: "Переподключение…",
};

function isDemoMessage(value: unknown): value is DemoMessage {
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record["id"] === "string" &&
    typeof record["at"] === "number" &&
    Number.isFinite(record["at"]) &&
    typeof record["text"] === "string" &&
    typeof record["author"] === "string"
  );
}

export function initDemoTab(realtime: RealtimeClient, deps: DemoDeps): void {
  const form = document.getElementById("demo-form") as HTMLFormElement;
  const input = document.getElementById("demo-message") as HTMLInputElement;
  const button = document.getElementById("demo-send") as HTMLButtonElement;
  const reconnectBtn = document.getElementById("demo-reconnect") as HTMLButtonElement;
  const reasonEl = document.getElementById("demo-reason") as HTMLElement;
  const list = document.getElementById("demo-messages") as HTMLElement;
  const status = document.getElementById("demo-status") as HTMLElement;
  const seen = new Set<string>();

  const renderMessage = (message: DemoMessage) => {
    if (seen.has(message.id)) return;
    seen.add(message.id);
    const row = document.createElement("div");
    row.className = "demo-message";
    const meta = document.createElement("div");
    meta.className = "demo-message-meta";
    const time = document.createElement("span");
    time.className = "muted small mono";
    time.textContent = new Intl.DateTimeFormat("ru-RU", {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    }).format(new Date(message.at));
    const author = document.createElement("span");
    author.className = "badge badge-neutral";
    author.textContent = message.author === "admin" ? "админ" : "гость";
    meta.append(time, author);
    const text = document.createElement("div");
    text.className = "demo-message-text";
    text.textContent = message.text;
    row.append(meta, text);
    list.append(row);
    list.scrollTop = list.scrollHeight;
  };

  const resetMessages = (messages: DemoMessage[]) => {
    seen.clear();
    list.replaceChildren();
    for (const message of messages) renderMessage(message);
  };

  realtime.onStatus((current) => {
    status.textContent = STATUS_TEXT[current];
    status.dataset.state = current;
    button.disabled = current !== "ready";
    reconnectBtn.hidden = current === "ready" || current === "connecting" || current === "authenticating";
    const reason = realtime.lastError;
    reasonEl.textContent = reason && current !== "ready" ? reason : "";
    reasonEl.hidden = !reasonEl.textContent;
  });

  reconnectBtn.addEventListener("click", () => {
    realtime.reconnect();
  });

  realtime.subscribe("db_ui.demo", (data) => {
    if (isDemoMessage(data)) renderMessage(data);
  });

  realtime.onReady(() => {
    void realtime
      .request<unknown>("demo.history")
      .then((history) => {
        if (Array.isArray(history)) resetMessages(history.filter(isDemoMessage));
      })
      .catch((error: unknown) => {
        deps.toast(error instanceof Error ? error.message : "Не удалось загрузить историю WebSocket.", "err");
      });
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const text = input.value.trim();
    if (!text) {
      deps.toast("Введите сообщение", "err");
      return;
    }
    const idleLabel = button.textContent ?? "Отправить";
    button.disabled = true;
    button.textContent = "Отправка…";
    try {
      const message = await realtime.request<unknown>("demo.send", { text });
      if (isDemoMessage(message)) renderMessage(message);
      input.value = "";
      input.focus();
    } catch (error) {
      deps.toast(error instanceof Error ? error.message : "Не удалось отправить сообщение.", "err");
    } finally {
      button.textContent = idleLabel;
      button.disabled = realtime.status !== "ready";
    }
  });
}
