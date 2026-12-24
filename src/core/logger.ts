import { createWriteStream, mkdirSync, type WriteStream } from "node:fs";
import { join } from "node:path";
import { inspect } from "node:util";

export type AppLogLevel = "error" | "warn" | "info" | "verbose" | "debug";

export type AppLoggerOptions = {
  level?: string;
  fileLevel?: string;
  dirname?: string;
  colors?: boolean;
  timeZone?: string;
  silent?: boolean;
  stdout?: (line: string) => void;
  stderr?: (line: string) => void;
};

type ParsedLogEntry = {
  message?: string;
  context?: string;
  data?: unknown;
  stack?: string;
};

const LEVEL_PRIORITY: Record<AppLogLevel, number> = {
  error: 0,
  warn: 1,
  info: 2,
  verbose: 4,
  debug: 5,
};

const LEVEL_COLOR: Record<AppLogLevel, string> = {
  error: "\x1b[31m",
  warn: "\x1b[33m",
  info: "\x1b[32m",
  verbose: "\x1b[36m",
  debug: "\x1b[34m",
};

const RESET_COLOR = "\x1b[39m";

function parseLevel(raw?: string): AppLogLevel {
  const normalized = raw?.toLowerCase();
  if (normalized === "log") return "info";
  if (normalized === "fatal") return "error";
  if (normalized && normalized in LEVEL_PRIORITY) {
    return normalized as AppLogLevel;
  }
  return "debug";
}

function formatDateFileName(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function isLikelyStack(value: string): boolean {
  return value.includes("\n") || /\bat\s+.+:\d+:\d+/.test(value);
}

function extractErrorExtras(error: Error): Record<string, unknown> | undefined {
  const extras: Record<string, unknown> = {};
  for (const key of Object.keys(error)) {
    if (key !== "name" && key !== "message" && key !== "stack") {
      extras[key] = (error as unknown as Record<string, unknown>)[key];
    }
  }
  if ("cause" in error && error.cause !== undefined) {
    extras.cause = error.cause;
  }
  return Object.keys(extras).length > 0 ? extras : undefined;
}

function mergeData(current: unknown, addition: unknown): unknown {
  if (current === undefined) return addition;
  if (isPlainObject(current) && isPlainObject(addition)) {
    return { ...current, ...addition };
  }
  if (Array.isArray(current)) return [...current, addition];
  return [current, addition];
}

function safeJsonStringify(value: unknown): string {
  const ancestors: unknown[] = [];
  const holders: unknown[] = [];
  return JSON.stringify(value, function (_key, rawVal) {
    if (typeof rawVal === "bigint") return rawVal.toString();
    if (typeof rawVal !== "object" || rawVal === null) return rawVal;
    while (holders.length > 0 && holders[holders.length - 1] !== this) {
      holders.pop();
      ancestors.pop();
    }
    if (ancestors.includes(rawVal)) return "[Circular]";
    const out =
      rawVal instanceof Error
        ? {
            name: rawVal.name,
            message: rawVal.message,
            stack: rawVal.stack,
            ...extractErrorExtras(rawVal),
          }
        : rawVal;
    ancestors.push(rawVal);
    holders.push(out);
    return out;
  });
}

function parseArgs(isError: boolean, message: unknown, optionalParams: unknown[]): ParsedLogEntry {
  let context: string | undefined;
  let rest: unknown[];

  if (isError) {
    if (optionalParams.length === 0) {
      rest = [];
    } else if (optionalParams.length === 1) {
      const p0 = optionalParams[0];
      if (typeof p0 === "string" && !isLikelyStack(p0)) {
        context = p0;
        rest = [];
      } else {
        rest = p0 === undefined ? [] : [p0];
      }
    } else {
      let trailingStart = optionalParams.length;
      while (trailingStart > 1 && typeof optionalParams[trailingStart - 1] === "string") {
        trailingStart--;
      }
      if (trailingStart < optionalParams.length) {
        context = optionalParams[trailingStart] as string;
      }
      rest = optionalParams.slice(0, trailingStart).filter((p) => p !== undefined);
    }
  } else {
    let trailingStart = optionalParams.length;
    while (trailingStart > 0 && typeof optionalParams[trailingStart - 1] === "string") {
      trailingStart--;
    }
    if (trailingStart < optionalParams.length) {
      context = optionalParams[trailingStart] as string;
    }
    rest = optionalParams.slice(0, trailingStart).filter((p) => p !== undefined);
  }

  let msgText: string | undefined;
  let data: unknown;
  let stack: string | undefined;

  if (message instanceof Error) {
    msgText = message.message || message.name;
    stack = message.stack ?? `${message.name}: ${message.message}`;
    const extras = extractErrorExtras(message);
    if (extras) data = mergeData(data, extras);
  } else if (isPlainObject(message)) {
    if ("data" in message && !("message" in message)) {
      data = mergeData(data, message.data);
      const restKeys: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(message)) {
        if (k !== "data") restKeys[k] = v;
      }
      if (Object.keys(restKeys).length > 0) {
        data = mergeData(data, restKeys);
      }
    } else if ("message" in message) {
      msgText = message.message === undefined ? undefined : String(message.message);
      const restKeys: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(message)) {
        if (k !== "message" && k !== "level") restKeys[k] = v;
      }
      if (Object.keys(restKeys).length > 0) {
        data = mergeData(data, restKeys);
      }
    } else {
      data = mergeData(data, message);
    }
  } else if (Array.isArray(message)) {
    data = mergeData(data, message);
  } else if (message !== undefined) {
    msgText = String(message);
  }

  for (const item of rest) {
    if (item instanceof Error) {
      const errStack = item.stack ?? `${item.name}: ${item.message}`;
      stack = stack ? `${stack}\n${errStack}` : errStack;
      const extras = extractErrorExtras(item);
      if (extras) data = mergeData(data, extras);
    } else if (isError && typeof item === "string") {
      stack = stack ? `${stack}\n${item}` : item;
    } else {
      data = mergeData(data, item);
    }
  }

  return { message: msgText, context, data, stack };
}

export class AppLogger {
  private readonly consoleLevel: AppLogLevel;
  private readonly fileLevel: AppLogLevel;
  private readonly dirname: string;
  private readonly colors: boolean;
  private readonly timeZone: string;
  private readonly silent: boolean;
  private readonly stdout: (line: string) => void;
  private readonly stderr: (line: string) => void;
  private currentDate?: string;
  private stream?: WriteStream;
  private readonly closingStreams = new Set<Promise<void>>();

  constructor(options: AppLoggerOptions = {}) {
    this.consoleLevel = parseLevel(options.level ?? process.env["LOG_LEVEL"] ?? "debug");
    this.fileLevel = parseLevel(options.fileLevel ?? "debug");
    this.dirname = options.dirname ?? process.env["LOGS_PATH"] ?? "logs";
    this.colors = options.colors ?? true;
    this.timeZone = options.timeZone ?? "Europe/Moscow";
    this.silent = options.silent ?? false;
    this.stdout = options.stdout ?? ((line) => process.stdout.write(`${line}\n`));
    this.stderr = options.stderr ?? ((line) => process.stderr.write(`${line}\n`));
  }

  log(message: unknown, ...optionalParams: unknown[]): void {
    this.write("info", false, message, optionalParams);
  }

  error(message: unknown, ...optionalParams: unknown[]): void {
    this.write("error", true, message, optionalParams);
  }

  warn(message: unknown, ...optionalParams: unknown[]): void {
    this.write("warn", false, message, optionalParams);
  }

  debug(message: unknown, ...optionalParams: unknown[]): void {
    this.write("debug", false, message, optionalParams);
  }

  verbose(message: unknown, ...optionalParams: unknown[]): void {
    this.write("verbose", false, message, optionalParams);
  }

  fatal(message: unknown, ...optionalParams: unknown[]): void {
    this.write("error", true, message, optionalParams);
  }

  async close(): Promise<void> {
    const pending: Promise<void>[] = [...this.closingStreams];
    if (this.stream) {
      const active = this.stream;
      this.stream = undefined;
      this.currentDate = undefined;
      pending.push(
        new Promise<void>((resolve) => {
          active.end(() => resolve());
        }),
      );
    }
    await Promise.all(pending);
  }

  private write(level: AppLogLevel, isError: boolean, message: unknown, optionalParams: unknown[]): void {
    if (this.silent) return;
    const now = new Date();
    const timestamp = now.toLocaleString("ru-RU", { timeZone: this.timeZone });
    const entry = parseArgs(isError, message, optionalParams);

    if (LEVEL_PRIORITY[level] <= LEVEL_PRIORITY[this.consoleLevel]) {
      const line = this.formatConsole(timestamp, level, entry);
      if (isError) {
        this.stderr(line);
      } else {
        this.stdout(line);
      }
    }

    if (LEVEL_PRIORITY[level] <= LEVEL_PRIORITY[this.fileLevel]) {
      this.writeFile(now, {
        timestamp,
        level,
        ...(entry.context ? { context: entry.context } : {}),
        ...(entry.message !== undefined ? { message: entry.message } : {}),
        ...(entry.data !== undefined ? { data: entry.data } : {}),
        ...(entry.stack !== undefined ? { stack: entry.stack } : {}),
      });
    }
  }

  private formatConsole(timestamp: string, level: AppLogLevel, entry: ParsedLogEntry): string {
    const color = this.colors ? LEVEL_COLOR[level] : "";
    const reset = this.colors ? RESET_COLOR : "";
    const coloredLevel = `${color}${level}${reset}`;
    const ctxPart = entry.context ? ` [${entry.context}]` : "";
    const msgPart = entry.message !== undefined ? ` ${color}${entry.message}${reset}` : "";
    let output = `${timestamp} ${coloredLevel}${ctxPart}:${msgPart}`;
    if (entry.data !== undefined) {
      output += `\n${inspect(entry.data, { depth: null, colors: this.colors })}`;
    }
    if (entry.stack !== undefined) {
      output += `\n${entry.stack}`;
    }
    return output;
  }

  private writeFile(now: Date, payload: Record<string, unknown>): void {
    const dateKey = formatDateFileName(now);
    if (dateKey !== this.currentDate || !this.stream) {
      mkdirSync(this.dirname, { recursive: true });
      if (this.stream) {
        const previous = this.stream;
        const closing = new Promise<void>((resolve) => {
          previous.end(() => resolve());
        }).finally(() => {
          this.closingStreams.delete(closing);
        });
        this.closingStreams.add(closing);
      }
      const filePath = join(this.dirname, `${dateKey}.log`);
      const nextStream = createWriteStream(filePath, { flags: "a" });
      nextStream.on("error", (err) => {
        this.stderr(`Failed to write log file ${filePath}: ${err.message}`);
      });
      this.stream = nextStream;
      this.currentDate = dateKey;
    }
    this.stream.write(`${safeJsonStringify(payload)}\n`);
  }
}

let appLogger: AppLogger | undefined;

export function configureLogger(options: AppLoggerOptions = {}): AppLogger {
  if (appLogger) void appLogger.close();
  appLogger = new AppLogger(options);
  return appLogger;
}

export function setAppLogger(instance: AppLogger): void {
  appLogger = instance;
}

export function getAppLogger(): AppLogger {
  if (!appLogger) appLogger = new AppLogger();
  return appLogger;
}

export class Logger {
  constructor(private readonly context?: string) {}

  log(message: unknown, ...optionalParams: unknown[]): void {
    this.write("log", message, optionalParams);
  }

  error(message: unknown, ...optionalParams: unknown[]): void {
    this.write("error", message, optionalParams);
  }

  warn(message: unknown, ...optionalParams: unknown[]): void {
    this.write("warn", message, optionalParams);
  }

  debug(message: unknown, ...optionalParams: unknown[]): void {
    this.write("debug", message, optionalParams);
  }

  verbose(message: unknown, ...optionalParams: unknown[]): void {
    this.write("verbose", message, optionalParams);
  }

  fatal(message: unknown, ...optionalParams: unknown[]): void {
    this.write("fatal", message, optionalParams);
  }

  private write(
    level: "log" | "error" | "warn" | "debug" | "verbose" | "fatal",
    message: unknown,
    params: unknown[],
  ): void {
    const args = this.context ? [...params, this.context] : params;
    getAppLogger()[level](message, ...args);
  }
}
