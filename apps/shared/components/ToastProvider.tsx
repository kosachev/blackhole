import { type ComponentChildren, createContext } from "preact";
import { useCallback, useContext, useEffect, useRef, useState } from "preact/hooks";

import { CloseIcon } from "./Icons";

export type ToastAction = {
  label: string;
  onClick: () => void | Promise<void>;
};

export type ToastTone = "ok" | "err";

export type ToastFn = (text: string, tone?: ToastTone, action?: ToastAction) => void;

type ToastItem = {
  id: number;
  text: string;
  tone: ToastTone;
  action?: ToastAction;
};

const ToastContext = createContext<ToastFn>(() => {});

function ToastCard({ item, onDismiss }: { item: ToastItem; onDismiss: (id: number) => void }) {
  const timerRef = useRef<number | undefined>(undefined);
  const duration = item.action ? 10000 : item.tone === "err" ? 7000 : 3500;

  const clear = useCallback(() => {
    window.clearTimeout(timerRef.current);
  }, []);

  const start = useCallback(() => {
    window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => onDismiss(item.id), duration);
  }, [duration, item.id, onDismiss]);

  useEffect(() => {
    start();
    return clear;
  }, [start, clear]);

  return (
    <div
      class={`toast toast-${item.tone}`}
      role={item.tone === "err" ? "alert" : "status"}
      onMouseEnter={clear}
      onFocusIn={clear}
      onMouseLeave={start}
      onFocusOut={start}
    >
      <span class="toast-msg">{item.text}</span>
      {item.action ? (
        <button
          type="button"
          class="btn-xs"
          onClick={() => {
            onDismiss(item.id);
            void item.action?.onClick();
          }}
        >
          {item.action.label}
        </button>
      ) : null}
      <button
        type="button"
        class="btn-ghost toast-close"
        aria-label="Закрыть уведомление"
        onClick={() => onDismiss(item.id)}
      >
        <CloseIcon size={13} />
      </button>
    </div>
  );
}

export function ToastProvider({ children }: { children: ComponentChildren }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const nextIdRef = useRef(1);

  const dismiss = useCallback((id: number) => {
    setItems((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const toast = useCallback<ToastFn>((text, tone = "ok", action) => {
    const id = nextIdRef.current++;
    setItems((prev) => [...prev, { id, text, tone, action }]);
  }, []);

  return (
    <ToastContext.Provider value={toast}>
      {children}
      <div class="toast-root">
        {items.map((item) => (
          <ToastCard key={item.id} item={item} onDismiss={dismiss} />
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastFn {
  return useContext(ToastContext);
}
