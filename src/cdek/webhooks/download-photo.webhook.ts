import type { ApiWebhook } from "cdek";

import { NotImplementedException } from "../../core/http";
import { AbstractWebhook } from "./abstract.webhook";

export class DownloadPhotoWebhook extends AbstractWebhook {
  async handle(data: ApiWebhook.UpdateDownloadPhoto) {
    this.logger.debug({ data });
    // this.amo, this.cdek is avaible here
    throw new NotImplementedException("DownloadPhotoWebhook handler not implemented");
  }
}
