import { useEffect, useRef } from "preact/hooks";

import { type CalendarPicker, createCalendarPicker, type DatePreset } from "../lib/calendar";

export type CalendarRangeProps = {
  from: string;
  to: string;
  presets: () => DatePreset[];
  timezone?: string;
  onChange: (from: string, to: string) => void;
};

export function CalendarRange({ from, to, presets, timezone, onChange }: CalendarRangeProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const fromRef = useRef<HTMLInputElement>(null);
  const toRef = useRef<HTMLInputElement>(null);
  const pickerRef = useRef<CalendarPicker | null>(null);
  const presetsRef = useRef(presets);
  const onChangeRef = useRef(onChange);

  presetsRef.current = presets;
  onChangeRef.current = onChange;

  useEffect(() => {
    const host = hostRef.current;
    const fromInput = fromRef.current;
    const toInput = toRef.current;
    if (!host || !fromInput || !toInput) return;

    fromInput.value = from;
    toInput.value = to;

    const picker = createCalendarPicker({
      host,
      fromInput,
      toInput,
      presets: () => presetsRef.current(),
      timezone,
      onChange: () => onChangeRef.current(fromInput.value, toInput.value),
    });
    pickerRef.current = picker;

    return () => {
      picker.destroy();
      pickerRef.current = null;
    };
  }, [timezone]);

  useEffect(() => {
    if (fromRef.current) fromRef.current.value = from;
    if (toRef.current) toRef.current.value = to;
    pickerRef.current?.sync();
  }, [from, to]);

  return (
    <>
      <input ref={fromRef} type="hidden" defaultValue={from} />
      <input ref={toRef} type="hidden" defaultValue={to} />
      <div ref={hostRef} />
    </>
  );
}
