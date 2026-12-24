import { Config } from "../core/config";
import { Logger } from "../core/logger";
import type { Scheduler } from "../core/scheduler";

export class CronService {
  protected readonly logger = new Logger(CronService.name);

  constructor(
    protected readonly config: Config,
    protected readonly scheduler?: Scheduler,
  ) {}
}
