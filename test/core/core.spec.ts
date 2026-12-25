import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { background } from "../../src/core/background";
import { Config, loadEnvFiles } from "../../src/core/config";
import { parseFormUrlEncoded } from "../../src/core/http";
import { Logger } from "../../src/core/logger";
import { Scheduler } from "../../src/core/scheduler";

describe("Core primitives", () => {
  const tempDirs: string[] = [];
  const envKeysToClean: string[] = [];

  afterEach(() => {
    while (tempDirs.length > 0) {
      rmSync(tempDirs.pop()!, { recursive: true, force: true });
    }
    while (envKeysToClean.length > 0) {
      delete process.env[envKeysToClean.pop()!];
    }
  });

  describe("Config", () => {
    test("supports isolated in-memory config with get, getOrThrow, set, and deletion", () => {
      const config = new Config({ PORT: "3000" });
      expect(config.get("PORT")).toBe("3000");
      expect(config.get("MISSING", "fallback")).toBe("fallback");
      expect(() => config.getOrThrow("MISSING")).toThrow(TypeError);

      config.set("NEW_KEY", 42);
      expect(config.get<number>("NEW_KEY")).toBe(42);
      expect(process.env["NEW_KEY"]).toBeUndefined();

      config.set("NEW_KEY", undefined);
      expect(config.get("NEW_KEY")).toBeUndefined();
      expect(() => config.getOrThrow("NEW_KEY")).toThrow(TypeError);
    });

    test("loadEnvFiles respects existing process.env and first-file priority", () => {
      const dir = mkdtempSync(join(tmpdir(), "gerda-config-"));
      tempDirs.push(dir);
      const first = join(dir, ".env.first");
      const second = join(dir, ".env.second");
      writeFileSync(first, "GERDA_TEST_A=from_first\nGERDA_TEST_B=from_first\n");
      writeFileSync(second, "GERDA_TEST_B=from_second\nGERDA_TEST_C=from_second\n");

      envKeysToClean.push("GERDA_TEST_A", "GERDA_TEST_B", "GERDA_TEST_C");
      process.env["GERDA_TEST_A"] = "from_env";

      loadEnvFiles([first, second, join(dir, ".env.missing")]);

      const config = new Config();
      expect(config.get("GERDA_TEST_A")).toBe("from_env");
      expect(config.get("GERDA_TEST_B")).toBe("from_first");
      expect(config.get("GERDA_TEST_C")).toBe("from_second");
    });
  });

  describe("parseFormUrlEncoded", () => {
    test("parses nested PHP-style bracket paths for AmoCRM and Tilda webhooks", () => {
      const raw =
        "leads[status][0][id]=42&leads[status][0][custom_fields][0][id]=99&leads[status][0][custom_fields][0][values][0][value]=Hello+World&payment[products][0][name]=%D0%91%D0%BE%D1%82%D0%B8%D0%BD%D0%BA%D0%B8";
      expect(parseFormUrlEncoded(raw)).toEqual({
        leads: {
          status: [
            {
              id: "42",
              custom_fields: [{ id: "99", values: [{ value: "Hello World" }] }],
            },
          ],
        },
        payment: {
          products: [{ name: "Ботинки" }],
        },
      });
    });

    test("ignores prototype pollution segments", () => {
      const parsed = parseFormUrlEncoded("__proto__[polluted]=yes&safe=ok");
      expect(parsed).toEqual({ safe: "ok" });
      expect(({} as Record<string, unknown>)["polluted"]).toBeUndefined();
    });
  });

  describe("background", () => {
    test("catches both sync throws and async rejections without crashing", async () => {
      const errors: unknown[] = [];
      background(
        () => {
          throw new Error("sync boom");
        },
        (err) => errors.push(err),
      );
      background(
        async () => {
          throw new Error("async boom");
        },
        (err) => errors.push(err),
      );
      await Bun.sleep(20);
      expect(errors).toHaveLength(2);
      expect((errors[0] as Error).message).toBe("sync boom");
      expect((errors[1] as Error).message).toBe("async boom");
    });

    test("logs via Logger by default", async () => {
      const errSpy = spyOn(Logger.prototype, "error").mockImplementation(() => {});
      try {
        background(async () => {
          throw new Error("default log boom");
        });
        await Bun.sleep(20);
        expect(errSpy).toHaveBeenCalledTimes(1);
      } finally {
        errSpy.mockRestore();
      }
    });
  });

  describe("Scheduler", () => {
    test("adds, checks, removes, and stops Bun.cron jobs", () => {
      const scheduler = new Scheduler();
      scheduler.add("test-job", "45 9 * * *", () => {}, { tz: "Europe/Moscow" });
      expect(scheduler.has("test-job")).toBe(true);
      scheduler.remove("test-job");
      expect(scheduler.has("test-job")).toBe(false);

      scheduler.add("job-1", "0 5 * * *", () => {});
      scheduler.add("job-2", "*/10 * * * *", () => {});
      scheduler.stopAll();
      expect(scheduler.has("job-1")).toBe(false);
      expect(scheduler.has("job-2")).toBe(false);
    });

    test("defaults timezone to Europe/Moscow and preserves explicit tz", () => {
      const cronSpy = spyOn(Bun, "cron").mockImplementation((() => ({ stop() {} })) as unknown as typeof Bun.cron);
      const scheduler = new Scheduler();
      try {
        scheduler.add("default-tz", "0 5 * * *", () => {});
        scheduler.add("empty-opts", "0 6 * * *", () => {}, {});
        scheduler.add("custom-tz", "0 7 * * *", () => {}, { tz: "UTC" });

        const calls = cronSpy.mock.calls as unknown[][];
        expect(calls[0]?.[2]).toEqual({ tz: "Europe/Moscow" });
        expect(calls[1]?.[2]).toEqual({ tz: "Europe/Moscow" });
        expect(calls[2]?.[2]).toEqual({ tz: "UTC" });
      } finally {
        scheduler.stopAll();
        cronSpy.mockRestore();
      }
    });
  });
});
