import { background } from "./background";
import { Logger } from "./logger";

const logger = new Logger("Scheduler");
const DEFAULT_TIMEZONE = "Europe/Moscow";

type CronHandle = {
  stop(): void;
};

export class Scheduler {
  private readonly jobs = new Map<string, CronHandle>();

  add(name: string, expression: string, task: () => unknown | Promise<unknown>, options?: { tz?: string }): void {
    this.remove(name);
    const job = Bun.cron(expression, () => background(task, (error) => logger.error(`${name}:`, error)), {
      ...options,
      tz: options?.tz ?? DEFAULT_TIMEZONE,
    });
    this.jobs.set(name, job);
  }

  has(name: string): boolean {
    return this.jobs.has(name);
  }

  remove(name: string): void {
    const job = this.jobs.get(name);
    if (!job) return;
    job.stop();
    this.jobs.delete(name);
  }

  stopAll(): void {
    for (const job of this.jobs.values()) {
      job.stop();
    }
    this.jobs.clear();
  }
}
