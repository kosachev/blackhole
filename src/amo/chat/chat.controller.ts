import { All, Controller, Param, UseInterceptors } from "@nestjs/common";

import { AutoOkResponse } from "../../utils/auto-ok-response.interceptor";

@Controller("amo/chat")
export class ChatController {
  @UseInterceptors(AutoOkResponse)
  @All("webhook")
  webhook(): string {
    return "OK";
  }

  @UseInterceptors(AutoOkResponse)
  @All("webhook/:scope_id")
  webhookParam(@Param("scope_id") scopeId: string): string {
    return "OK";
  }
}
