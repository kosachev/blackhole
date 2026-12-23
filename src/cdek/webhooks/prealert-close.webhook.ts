import { Injectable, NotImplementedException } from "@nestjs/common";
import type { ApiWebhook } from "cdek";

import { AbstractWebhook } from "./abstract.webhook";

@Injectable()
export class PrealertCloseWebhook extends AbstractWebhook {
  async handle(data: ApiWebhook.UpdatePrealertClosed) {
    this.logger.debug({ data });
    // this.amo, this.cdek is avaible here
    throw new NotImplementedException("PrealertCloseWebhook handler not implemented");
  }
}
