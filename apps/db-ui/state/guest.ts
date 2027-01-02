import { GUEST_PARAM } from "../constants";
import { DEFAULT_SETTINGS, managerName, type Settings, validSettings } from "../features/kpi/kpi";

export type GuestContext = {
  token: string;
  label: string;
  settings: Settings;
};

function decodeBase64Url(value: string): string {
  const padded = value
    .replaceAll("-", "+")
    .replaceAll("_", "/")
    .padEnd(Math.ceil(value.length / 4) * 4, "=");
  return new TextDecoder().decode(Uint8Array.from(atob(padded), (c) => c.charCodeAt(0)));
}

export function readGuestContext(): GuestContext | null {
  const raw = new URLSearchParams(location.search).get(GUEST_PARAM) ?? "";
  if (!raw) return null;
  const parts = raw.split(".");
  if (parts.length !== 3 || parts[0] !== "g1") return null;
  try {
    const parsed = JSON.parse(decodeBase64Url(parts[1])) as { m?: unknown; s?: unknown } | null;
    if (!parsed || typeof parsed.m !== "string" || !parsed.m) return null;
    const settings = validSettings(parsed.s) ? structuredClone(parsed.s) : structuredClone(DEFAULT_SETTINGS);
    return {
      token: raw,
      label: managerName(parsed.m, settings),
      settings,
    };
  } catch {
    return null;
  }
}
