import { type ComponentChildren, createContext } from "preact";
import { useCallback, useContext, useRef, useState } from "preact/hooks";

import { Dialog } from "./Dialog";
import { CloseIcon } from "./Icons";

export type ConfirmOptions = {
  title: string;
  body: string;
  okLabel: string;
  danger?: boolean;
};

export type ConfirmFn = (options: ConfirmOptions) => Promise<boolean>;

const ConfirmContext = createContext<ConfirmFn>(async () => false);

export function ConfirmProvider({ children }: { children: ComponentChildren }) {
  const [request, setRequest] = useState<ConfirmOptions | null>(null);
  const resolverRef = useRef<((ok: boolean) => void) | null>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);

  const finish = useCallback((result: boolean) => {
    const resolve = resolverRef.current;
    resolverRef.current = null;
    setRequest(null);
    resolve?.(result);
  }, []);

  const confirm = useCallback<ConfirmFn>((options) => {
    if (resolverRef.current) {
      resolverRef.current(false);
      resolverRef.current = null;
    }
    return new Promise<boolean>((resolve) => {
      resolverRef.current = resolve;
      setRequest(options);
    });
  }, []);

  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      <Dialog
        open={Boolean(request)}
        onRequestClose={() => finish(false)}
        className="modal modal-sm"
        ariaLabelledBy="confirm-title"
        ariaDescribedBy="confirm-body"
        initialFocusRef={cancelRef}
      >
        {request ? (
          <>
            <div class="modal-head">
              <h2 id="confirm-title">{request.title}</h2>
              <button
                type="button"
                class="btn-ghost btn-sm icon-only"
                aria-label="Закрыть"
                onClick={() => finish(false)}
              >
                <CloseIcon />
              </button>
            </div>
            <div class="modal-body">
              <p id="confirm-body" class="confirm-text">
                {request.body}
              </p>
            </div>
            <div class="modal-foot">
              <button ref={cancelRef} type="button" class="btn-sm" onClick={() => finish(false)}>
                Отмена
              </button>
              <button
                type="button"
                class={request.danger ? "btn-danger btn-sm" : "btn-primary btn-sm"}
                onClick={() => finish(true)}
              >
                {request.okLabel}
              </button>
            </div>
          </>
        ) : null}
      </Dialog>
    </ConfirmContext.Provider>
  );
}

export function useConfirm(): ConfirmFn {
  return useContext(ConfirmContext);
}
