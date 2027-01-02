const MONEY_FMT = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 });

const MSK_DATE_FMT = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Europe/Moscow",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

const MSK_PARTS_FMT = new Intl.DateTimeFormat("ru-RU", {
  timeZone: "Europe/Moscow",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

export function money(value: number): string {
  return MONEY_FMT.format(value);
}

export function mskToday(): string {
  return MSK_DATE_FMT.format(new Date());
}

export function shiftDay(iso: string, days: number): string {
  const [y, m, day] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, day + days)).toISOString().slice(0, 10);
}

export function monthBound(iso: string, offset: number, end: boolean): string {
  const [y, m] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + offset + (end ? 1 : 0), end ? 0 : 1)).toISOString().slice(0, 10);
}

export function validIsoDay(value: string | null): value is string {
  return Boolean(value && /^\d{4}-\d{2}-\d{2}$/.test(value));
}

export function splitDt(ts: number | null): { date: string; time: string } | null {
  if (ts === null) return null;
  const parts = MSK_PARTS_FMT.formatToParts(new Date(ts * 1000));
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((x) => x.type === type)?.value ?? "";
  return {
    date: `${part("day")}.${part("month")}.${part("year")}`,
    time: `${part("hour")}:${part("minute")}:${part("second")}`,
  };
}
