import { All, Controller, UseInterceptors } from "@nestjs/common";
import { AutoOkResponse } from "../../utils/auto-ok-response.interceptor";

@Controller("amo/chat")
export class ChatController {
  @UseInterceptors(AutoOkResponse)
  @All("webhook")
  webhook(): string {
    return "OK";
  }
}
