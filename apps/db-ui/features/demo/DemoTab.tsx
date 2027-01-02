import { useEffect, useRef, useState } from "preact/hooks";

import { BusyButton } from "../../../shared/components/BusyButton";
import { useToast } from "../../../shared/components/ToastProvider";
import type { RealtimeClient, RealtimeStatus } from "../../../shared/lib/realtime";

export type DemoMessage = {
  id: string;
  at: number;
  text: string;
  author: string;
};

const STATUS_TEXT: Record<RealtimeStatus, string> = {
  idle: "Не подключено",
  connecting: "Подключение…",
  authenticating: "Авторизация…",
  ready: "Онлайн",
  reconnecting: "Переподключение…",
};

const TIME_FMT = new Intl.DateTimeFormat("ru-RU", {
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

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

export type DemoTabProps = {
  active: boolean;
  realtime: RealtimeClient;
};

export function DemoTab({ active, realtime }: DemoTabProps) {
  const toast = useToast();
  const [status, setStatus] = useState<RealtimeStatus>(realtime.status);
  const [reason, setReason] = useState(realtime.lastError);
  const [messages, setMessages] = useState<DemoMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const appendMessage = (message: DemoMessage) => {
      setMessages((prev) => (prev.some((m) => m.id === message.id) ? prev : [...prev, message]));
    };

    const loadHistory = () => {
      void realtime
        .request<unknown>("demo.history")
        .then((history) => {
          if (!Array.isArray(history)) return;
          const valid = history.filter(isDemoMessage);
          const unique: DemoMessage[] = [];
          const seen = new Set<string>();
          for (const item of valid) {
            if (seen.has(item.id)) continue;
            seen.add(item.id);
            unique.push(item);
          }
          setMessages(unique);
        })
        .catch((error: unknown) => {
          toast(error instanceof Error ? error.message : "Не удалось загрузить историю WebSocket.", "err");
        });
    };

    const unsubStatus = realtime.onStatus((current) => {
      setStatus(current);
      setReason(current !== "ready" ? realtime.lastError : "");
    });
    const unsubTopic = realtime.subscribe("db_ui.demo", (data) => {
      if (isDemoMessage(data)) appendMessage(data);
    });
    const unsubReady = realtime.onReady(() => loadHistory());

    if (realtime.status === "ready") {
      loadHistory();
    }

    return () => {
      unsubStatus();
      unsubTopic();
      unsubReady();
    };
  }, [realtime, toast]);

  useEffect(() => {
    if (listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight;
    }
  }, [messages.length]);

  async function handleSubmit(e: Event) {
    e.preventDefault();
    const text = draft.trim();
    if (!text) {
      toast("Введите сообщение", "err");
      return;
    }
    setSending(true);
    try {
      const message = await realtime.request<unknown>("demo.send", { text });
      if (isDemoMessage(message)) {
        setMessages((prev) => (prev.some((m) => m.id === message.id) ? prev : [...prev, message]));
      }
      setDraft("");
      inputRef.current?.focus();
    } catch (error) {
      toast(error instanceof Error ? error.message : "Не удалось отправить сообщение.", "err");
    } finally {
      setSending(false);
    }
  }

  const showReconnect = status !== "ready" && status !== "connecting" && status !== "authenticating";

  return (
    <section class="page" aria-label="WebSocket" hidden={!active}>
      <div class="section section-narrow">
        <div class="section-head">
          <h2>Диагностика WebSocket</h2>
          <div class="topbar-group">
            <span class="badge badge-neutral demo-status" data-state={status} role="status" aria-live="polite">
              {STATUS_TEXT[status]}
            </span>
            {showReconnect ? (
              <button type="button" class="btn-sm" onClick={() => realtime.reconnect()}>
                Переподключить
              </button>
            ) : null}
          </div>
        </div>
        {reason ? (
          <p class="alert alert-warn" role="alert">
            {reason}
          </p>
        ) : null}
        <form class="demo-form" onSubmit={(e) => void handleSubmit(e)}>
          <input
            ref={inputRef}
            type="text"
            maxLength={500}
            placeholder="Написать тестовое сообщение в топик db_ui.demo…"
            autocomplete="off"
            required
            value={draft}
            onInput={(e) => setDraft(e.currentTarget.value)}
          />
          <BusyButton
            type="submit"
            class="btn-primary"
            disabled={status !== "ready"}
            busy={sending}
            busyLabel="Отправка…"
          >
            Отправить
          </BusyButton>
        </form>
        <div ref={listRef} class="demo-messages" aria-live="polite">
          {messages.map((message) => (
            <div key={message.id} class="demo-message">
              <div class="demo-message-meta">
                <span class="muted small mono">{TIME_FMT.format(new Date(message.at))}</span>
                <span class="badge badge-neutral">{message.author === "admin" ? "админ" : "гость"}</span>
              </div>
              <div class="demo-message-text">{message.text}</div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
