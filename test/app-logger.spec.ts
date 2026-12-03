import { afterAll, afterEach, describe, expect, setSystemTime, test } from "bun:test";
import { Logger } from "@nestjs/common";
import type { ConfigService } from "@nestjs/config";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ArchiveLogsJob } from "../src/cron/jobs/archive-logs.cron";
import { AppLogger } from "../src/utils/app-logger.service";

function localDateKey(date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function readJsonLines(filePath: string): Record<string, any>[] {
  return readFileSync(filePath, "utf8")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

describe("AppLogger", () => {
  const originalStaticInstance = (Logger as unknown as { staticInstanceRef: unknown })
    .staticInstanceRef;
  const tempDirs: string[] = [];
  const activeLoggers: AppLogger[] = [];

  function makeTempDir(): string {
    const dir = mkdtempSync(join(tmpdir(), "gerda-app-logger-"));
    tempDirs.push(dir);
    return dir;
  }

  function createLogger(
    options: ConstructorParameters<typeof AppLogger>[0] = {},
  ): { logger: AppLogger; stdout: string[]; stderr: string[]; dirname: string } {
    const dirname = options.dirname ?? makeTempDir();
    const stdout: string[] = [];
    const stderr: string[] = [];
    const logger = new AppLogger({
      dirname,
      stdout: (line) => stdout.push(line),
      stderr: (line) => stderr.push(line),
      ...options,
    });
    activeLoggers.push(logger);
    return { logger, stdout, stderr, dirname };
  }

  afterEach(async () => {
    setSystemTime();
    Logger.overrideLogger(originalStaticInstance as any);
    while (activeLoggers.length > 0) {
      await activeLoggers.pop()!.close();
    }
  });

  afterAll(() => {
    for (const dir of tempDirs) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("routes multiple service Logger instances into a single daily JSON file", async () => {
    const { logger, dirname } = createLogger({ level: "debug" });
    Logger.overrideLogger(logger);

    const amoLogger = new Logger("AmoService");
    const cdekLogger = new Logger("CdekService");
    const httpLogger = new Logger("HTTP");

    amoLogger.log("Token refreshed");
    cdekLogger.warn("CDER_WEBHOOKS_CHECK, missing webhooks:2");
    httpLogger.debug({
      data: {
        request: { method: "GET", originalUrl: "/kpi" },
        response: { statusCode: 200 },
      },
    });
    amoLogger.error("Failure with stack", "Error: boom\n    at test:1:1");

    await logger.close();

    const entries = readJsonLines(join(dirname, `${localDateKey()}.log`));
    expect(entries).toHaveLength(4);

    expect(entries[0]).toMatchObject({
      context: "AmoService",
      level: "info",
      message: "Token refreshed",
    });
    expect(entries[0].timestamp).toMatch(/^\d{2}\.\d{2}\.\d{4}, \d{2}:\d{2}:\d{2}$/);

    expect(entries[1]).toMatchObject({
      context: "CdekService",
      level: "warn",
      message: "CDER_WEBHOOKS_CHECK, missing webhooks:2",
    });

    expect(entries[2]).toMatchObject({
      context: "HTTP",
      level: "debug",
      data: {
        request: { method: "GET", originalUrl: "/kpi" },
        response: { statusCode: 200 },
      },
    });

    expect(entries[3]).toEqual({
      timestamp: entries[3].timestamp,
      level: "error",
      context: "AmoService",
      message: "Failure with stack",
      stack: "Error: boom\n    at test:1:1",
    });
  });

  test("preserves explicit context overrides on log and error", async () => {
    const { logger, dirname } = createLogger();
    Logger.overrideLogger(logger);

    const amoLogger = new Logger("AmoService");
    amoLogger.log("ADD_LEAD, leadId: 123", "GoogleSheets");
    amoLogger.error("PAYMENT_INIT_ERROR, leadId: 123", undefined, "TBankService");
    logger.log("Direct call", "DirectContext");
    logger.error("Direct error", "DirectContext");

    await logger.close();

    const entries = readJsonLines(join(dirname, `${localDateKey()}.log`));
    expect(entries).toHaveLength(4);
    expect(entries[0]).toMatchObject({
      context: "GoogleSheets",
      level: "info",
      message: "ADD_LEAD, leadId: 123",
    });
    expect(entries[1]).toMatchObject({
      context: "TBankService",
      level: "error",
      message: "PAYMENT_INIT_ERROR, leadId: 123",
    });
    expect(entries[1].stack).toBeUndefined();
    expect(entries[2]).toMatchObject({
      context: "DirectContext",
      level: "info",
      message: "Direct call",
    });
    expect(entries[3]).toMatchObject({
      context: "DirectContext",
      level: "error",
      message: "Direct error",
    });
    expect(entries[3].stack).toBeUndefined();
  });

  test("filters console by configured level while always writing debug to file", async () => {
    const { logger, stdout, dirname } = createLogger({ level: "info" });
    Logger.overrideLogger(logger);

    const log = new Logger("FilterTest");
    log.debug("hidden-from-console");
    log.verbose("also-hidden-from-console");
    log.log("visible-in-console");

    await logger.close();

    expect(stdout.some((line) => line.includes("hidden-from-console"))).toBe(false);
    expect(stdout.some((line) => line.includes("also-hidden-from-console"))).toBe(false);
    expect(stdout.some((line) => line.includes("visible-in-console"))).toBe(true);

    const entries = readJsonLines(join(dirname, `${localDateKey()}.log`));
    expect(entries.map((entry) => entry.message)).toEqual([
      "hidden-from-console",
      "also-hidden-from-console",
      "visible-in-console",
    ]);
  });

  test("writes ANSI level colors to console and routes errors to stderr", async () => {
    const { logger, stdout, stderr } = createLogger({ level: "debug" });
    Logger.overrideLogger(logger);

    const log = new Logger("ColorsTest");
    log.log("info-msg");
    log.warn("warn-msg");
    log.error("err-msg");
    log.debug("debug-msg");
    log.verbose("verbose-msg");
    log.fatal("fatal-msg");

    const out = stdout.join("\n");
    const err = stderr.join("\n");

    expect(out).toContain("\x1b[32minfo\x1b[39m [ColorsTest]: \x1b[32minfo-msg\x1b[39m");
    expect(out).toContain("\x1b[33mwarn\x1b[39m [ColorsTest]: \x1b[33mwarn-msg\x1b[39m");
    expect(out).toContain("\x1b[34mdebug\x1b[39m [ColorsTest]: \x1b[34mdebug-msg\x1b[39m");
    expect(out).toContain("\x1b[36mverbose\x1b[39m [ColorsTest]: \x1b[36mverbose-msg\x1b[39m");
    expect(err).toContain("\x1b[31merror\x1b[39m [ColorsTest]: \x1b[31merr-msg\x1b[39m");
    expect(err).toContain("\x1b[31merror\x1b[39m [ColorsTest]: \x1b[31mfatal-msg\x1b[39m");
  });

  test("rotates daily log file when local date changes", async () => {
    const { logger, dirname } = createLogger({ level: "debug" });
    Logger.overrideLogger(logger);
    const log = new Logger("RotationTest");

    setSystemTime(new Date(2026, 11, 3, 23, 59, 50));
    log.log("day-one-entry");

    setSystemTime(new Date(2026, 11, 4, 0, 0, 5));
    log.log("day-two-entry");

    await logger.close();

    const files = readdirSync(dirname).sort();
    expect(files).toEqual(["2026-12-03.log", "2026-12-04.log"]);
    expect(readJsonLines(join(dirname, "2026-12-03.log")).map((e) => e.message)).toEqual([
      "day-one-entry",
    ]);
    expect(readJsonLines(join(dirname, "2026-12-04.log")).map((e) => e.message)).toEqual([
      "day-two-entry",
    ]);
  });

  test("omits stack: [null] on plain errors and serializes Error objects cleanly", async () => {
    const { logger, stderr, dirname } = createLogger({ colors: false });
    Logger.overrideLogger(logger);
    const log = new Logger("AddressSanitizerService");

    const customError = new Error("bad address") as Error & { code?: string };
    customError.code = "E_ADDR";
    const directError = new Error("direct error");

    log.error("plain error without stack");
    log.error("ADDRESS SANITIZER ERROR", customError);
    log.error(directError);

    await logger.close();

    expect(stderr[0]).not.toContain("null");
    expect(stderr[1]).toContain("ADDRESS SANITIZER ERROR");
    expect(stderr[1]).toContain("Error: bad address");
    expect(stderr[1]).toContain("code: 'E_ADDR'");
    expect(stderr[2]).toContain("direct error");
    expect(stderr[2]).toContain("Error: direct error");

    const entries = readJsonLines(join(dirname, `${localDateKey()}.log`));
    expect(entries[0].stack).toBeUndefined();
    expect(entries[1]).toMatchObject({
      context: "AddressSanitizerService",
      level: "error",
      message: "ADDRESS SANITIZER ERROR",
      data: { code: "E_ADDR" },
    });
    expect(entries[1].stack).toContain("Error: bad address");
    expect(entries[2]).toMatchObject({
      context: "AddressSanitizerService",
      level: "error",
      message: "direct error",
    });
    expect(entries[2].stack).toContain("Error: direct error");
  });

  test("formats second-arg objects with util.inspect in console and omits duplicate debug label", async () => {
    const { logger, stdout, dirname } = createLogger({ level: "debug", colors: true });
    Logger.overrideLogger(logger);

    const serviceLog = new Logger("OrdersService");
    const httpLog = new Logger("HTTP");

    serviceLog.log("User updated", { id: 42, active: true });
    httpLog.debug({ data: { statusCode: 200 } });

    await logger.close();

    expect(stdout[0]).toContain("\x1b[32minfo\x1b[39m [OrdersService]: \x1b[32mUser updated\x1b[39m");
    expect(stdout[0]).toContain("\x1b[33m42\x1b[39m");
    expect(stdout[1]).toStartWith(stdout[1].slice(0, 20));
    expect(stdout[1]).toContain("\x1b[34mdebug\x1b[39m [HTTP]:\n");
    expect(stdout[1]).not.toContain("[HTTP]: \x1b[34m");

    const entries = readJsonLines(join(dirname, `${localDateKey()}.log`));
    expect(entries[0]).toMatchObject({
      context: "OrdersService",
      level: "info",
      message: "User updated",
      data: { id: 42, active: true },
    });
    expect(entries[1]).toMatchObject({
      context: "HTTP",
      level: "debug",
      data: { statusCode: 200 },
    });
    expect(entries[1].message).toBeUndefined();
  });

  test("safely serializes BigInt, shared references, and circular objects", async () => {
    const { logger, dirname } = createLogger();
    Logger.overrideLogger(logger);
    const log = new Logger("SafeJson");

    const shared = { tag: "ok" };
    const circular: Record<string, unknown> = { id: 99n, a: shared, b: shared };
    circular.self = circular;

    log.debug({ data: circular });
    await logger.close();

    const entries = readJsonLines(join(dirname, `${localDateKey()}.log`));
    expect(entries[0].data).toEqual({
      id: "99",
      a: { tag: "ok" },
      b: { tag: "ok" },
      self: "[Circular]",
    });
  });

  test("produces log files compatible with ArchiveLogsJob", async () => {
    const logsDir = makeTempDir();
    const archiveDir = makeTempDir();
    const { logger } = createLogger({ dirname: logsDir });
    Logger.overrideLogger(logger);

    setSystemTime(new Date(2026, 0, 15, 12, 0, 0));
    new Logger("BillingService").log("January entry");
    await logger.close();

    setSystemTime(new Date(2026, 1, 1, 9, 0, 0));
    const config = {
      get: (key: string) => {
        if (key === "LOGS_PATH") return logsDir;
        if (key === "LOG_ARCHIVE_PATH") return archiveDir;
        return null;
      },
    } as unknown as ConfigService;

    await new ArchiveLogsJob(config).archiveJob();

    expect(existsSync(join(archiveDir, "2026-01.tar.gz"))).toBe(true);
    expect(existsSync(join(logsDir, "2026-01-15.log"))).toBe(false);
  });
});
