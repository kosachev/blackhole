import type { ApiWebhook } from "cdek";

import { NotImplementedException } from "../../core/http";
import { AbstractWebhook } from "./abstract.webhook";

export class PrealertCloseWebhook extends AbstractWebhook {
  async handle(data: ApiWebhook.UpdatePrealertClosed) {
    this.logger.debug({ data });
    // this.amo, this.cdek is avaible here
    throw new NotImplementedException("PrealertCloseWebhook handler not implemented");
  }
}
