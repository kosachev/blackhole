import type { ButtonHTMLAttributes, ComponentChildren } from "preact";

export type BusyButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "disabled"> & {
  type?: "button" | "submit" | "reset";
  disabled?: boolean;
  busy?: boolean;
  busyLabel?: string;
  children: ComponentChildren;
};

export function BusyButton({ type = "button", disabled, busy = false, busyLabel, children, ...rest }: BusyButtonProps) {
  return (
    <button {...rest} type={type} disabled={Boolean(disabled || busy)} aria-busy={busy ? "true" : undefined}>
      {busy ? (
        <>
          <span class="btn-spinner" aria-hidden="true" />
          {busyLabel ?? children}
        </>
      ) : (
        children
      )}
    </button>
  );
}
