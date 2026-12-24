import { $ } from "bun";

import { Config } from "../../core/config";
import type { Scheduler } from "../../core/scheduler";
import { DbService } from "../../db/db.service";
import { CronService } from "../cron.service";

export class BackupJob extends CronService {
  constructor(
    config: Config,
    private readonly db: DbService,
    scheduler?: Scheduler,
  ) {
    super(config, scheduler);
  }

  onApplicationBootstrap(): void {
    this.scheduler?.add("backup_db", "0 5 * * *", () => this.backupJob());
  }

  async backupJob(): Promise<void> {
    try {
      const backupPath = await this.db.backup();
      if (!(await Bun.file("backup.sh").exists())) {
        this.logger.warn(`Database backup created at ${backupPath}; backup.sh not found, skipping script`);
        return;
      }

      const { exitCode, stderr } = await $`./backup.sh`.nothrow().quiet();
      if (exitCode !== 0) {
        throw new Error(`backup.sh exited with code ${exitCode}: ${stderr.toString()}`);
      }

      this.logger.log(`Database backup created at ${backupPath}; backup.sh completed successfully`);
    } catch (error) {
      this.logger.error(`Failed to run database backup: ${error.message}`, error.stack);
    }
  }
}
