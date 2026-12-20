const ESCAPE_CHARS: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#x27;",
  "`": "&#x60;",
  "=": "&#x3D;",
};

export function escapeHtml(value: unknown): string {
  if (value == null) {
    return "";
  }
  if (!value) {
    return String(value);
  }
  return String(value).replace(/[&<>"'`=]/g, (char) => ESCAPE_CHARS[char]);
}
