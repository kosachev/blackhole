import { Injectable, NotImplementedException } from "@nestjs/common";
import type { ApiWebhook } from "cdek";

import { AbstractWebhook } from "./abstract.webhook";

@Injectable()
export class DownloadPhotoWebhook extends AbstractWebhook {
  async handle(data: ApiWebhook.UpdateDownloadPhoto) {
    this.logger.debug({ data });
    // this.amo, this.cdek is avaible here
    throw new NotImplementedException("DownloadPhotoWebhook handler not implemented");
  }
}
