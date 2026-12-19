import { inspect } from "node:util";

const COLORS = {
  Reset: "\x1b[0m",
  Bright: "\x1b[1m",
  Dim: "\x1b[2m",
  Underscore: "\x1b[4m",
  Blink: "\x1b[5m",
  Reverse: "\x1b[7m",
  Hidden: "\x1b[8m",

  FgBlack: "\x1b[30m",
  FgRed: "\x1b[31m",
  FgGreen: "\x1b[32m",
  FgYellow: "\x1b[33m",
  FgBlue: "\x1b[34m",
  FgMagenta: "\x1b[35m",
  FgCyan: "\x1b[36m",
  FgWhite: "\x1b[37m",
  FgGray: "\x1b[90m",

  BgBlack: "\x1b[40m",
  BgRed: "\x1b[41m",
  BgGreen: "\x1b[42m",
  BgYellow: "\x1b[43m",
  BgBlue: "\x1b[44m",
  BgMagenta: "\x1b[45m",
  BgCyan: "\x1b[46m",
  BgWhite: "\x1b[47m",
  BgGray: "\x1b[100m",
};

let file, host;
let current_level = 2;

for (const item of process.argv) {
  if (item.startsWith("--file=")) {
    file = item.replace("--file=", "?file=");
  }
  if (item.startsWith("--host=")) {
    host = item.replace("--host=", "");
  }
  if (item.startsWith("--level=")) {
    current_level = level(item.replace("--level=", ""))[0];
  }
}

if (!host || host === "") {
  console.error("No host specified");
  process.exit(1);
}

const url = `${host}/log_viewer/tail${file ?? ""}`;
console.log("Connecting to:", url);

function handleMessage(raw: string) {
  try {
    if (!raw || raw.trim() === "") return;
    const data = JSON.parse(raw);
    if (level(data.level)[0] >= current_level) {
      console.log(
        `${data.timestamp} %s${data.level.toUpperCase()}%s [%s${data.context}%s] ${data.message ? data.message : ""}`,
        level(data.level)[1],
        COLORS.Reset,
        COLORS.FgGreen,
        COLORS.Reset,
      );
      if (data.data) {
        console.log(inspect(data.data, false, null, true));
      }
      if (data.stack) {
        console.log(inspect(data.stack, false, null, true));
      }
    }
  } catch (err) {
    console.error("JSON.parse error", raw, err);
  }
}

async function tail() {
  const res = await fetch(url, { headers: { Accept: "text/event-stream" } });
  if (!res.ok || !res.body) {
    throw new Error(`HTTP ${res.status}`);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const frames = buffer.split(/\r?\n\r?\n/);
    buffer = frames.pop() ?? "";
    for (const frame of frames) {
      const dataLines = frame
        .split(/\r?\n/)
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice(5).replace(/^ /, ""));
      if (dataLines.length > 0) {
        handleMessage(dataLines.join("\n"));
      }
    }
  }
}

tail().catch((err) => {
  console.error("Host closed connection", err);
  process.exit(1);
});

function level(level: string): [number, string] {
  switch (level) {
    case "debug":
      return [1, COLORS.FgGray];
    case "info":
      return [2, COLORS.FgYellow];
    case "warn":
      return [3, COLORS.FgMagenta];
    case "error":
      return [4, `${COLORS.Bright}${COLORS.BgRed}${COLORS.FgWhite}`];
    default:
      return [0, COLORS.Reset];
  }
}
