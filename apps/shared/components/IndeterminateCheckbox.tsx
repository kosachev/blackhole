import { useEffect, useRef } from "preact/hooks";

export type IndeterminateCheckboxProps = {
  checked: boolean;
  indeterminate?: boolean;
  ariaLabel: string;
  className?: string;
  onChange: (checked: boolean) => void;
};

export function IndeterminateCheckbox({
  checked,
  indeterminate = false,
  ariaLabel,
  className = "row-check",
  onChange,
}: IndeterminateCheckboxProps) {
  const ref = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (ref.current) ref.current.indeterminate = indeterminate;
  }, [indeterminate]);

  return (
    <input
      ref={ref}
      type="checkbox"
      class={className}
      checked={checked}
      aria-label={ariaLabel}
      onChange={(e) => onChange(e.currentTarget.checked)}
    />
  );
}
