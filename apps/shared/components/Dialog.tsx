import type { ComponentChildren, RefObject } from "preact";
import { useEffect, useRef } from "preact/hooks";

export type DialogProps = {
  open: boolean;
  onRequestClose: () => void;
  className: string;
  ariaLabelledBy?: string;
  ariaDescribedBy?: string;
  initialFocusRef?: RefObject<HTMLElement>;
  returnFocusTo?: HTMLElement | null;
  children: ComponentChildren;
};

export function Dialog({
  open,
  onRequestClose,
  className,
  ariaLabelledBy,
  ariaDescribedBy,
  initialFocusRef,
  returnFocusTo,
  children,
}: DialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onRequestClose);
  onCloseRef.current = onRequestClose;

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (open) {
      openerRef.current = returnFocusTo ?? (document.activeElement as HTMLElement | null);
      if (!dlg.open) dlg.showModal();
      initialFocusRef?.current?.focus();
    } else if (dlg.open) {
      dlg.close();
      const target = returnFocusTo ?? openerRef.current;
      openerRef.current = null;
      if (target && target.isConnected) target.focus();
    }
  }, [open, initialFocusRef, returnFocusTo]);

  useEffect(() => {
    return () => {
      const dlg = dialogRef.current;
      if (dlg?.open) dlg.close();
    };
  }, []);

  return (
    <dialog
      ref={dialogRef}
      class={className}
      aria-labelledby={ariaLabelledBy}
      aria-describedby={ariaDescribedBy}
      onCancel={(e) => {
        e.preventDefault();
        onCloseRef.current();
      }}
      onClick={(e) => {
        if (e.target === dialogRef.current) onCloseRef.current();
      }}
    >
      {open ? children : null}
    </dialog>
  );
}
