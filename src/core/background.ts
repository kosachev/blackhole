import { Logger } from "./logger";

const logger = new Logger("Background");

function logBackgroundError(error: unknown): void {
  if (error instanceof Error) {
    logger.error(error.message, error.stack);
  } else {
    logger.error(error);
  }
}

export function background(
  task: () => unknown | Promise<unknown>,
  onError: (error: unknown) => void = logBackgroundError,
): void {
  void Promise.resolve().then(task).catch(onError);
}
