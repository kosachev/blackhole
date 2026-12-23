import { Controller, Post, Req, Res } from "@nestjs/common";
import type { NodeRequest, NodeResponse } from "@nestjs/platform-node";
import { type Bot, nodeFrameworkWebhook } from "node-telegram-bot-api";

import { TelegramService } from "./telegram.service";

const createWebhookHandler = (bot: Bot) => nodeFrameworkWebhook(bot, { allowUnauthenticated: true });
type WebhookHandler = ReturnType<typeof createWebhookHandler>;

@Controller("telegram")
export class TelegramController {
  private handler: WebhookHandler;

  constructor(private telegram: TelegramService) {
    this.handler = createWebhookHandler(this.telegram.bot);
  }

  @Post("webhook")
  async handle(@Req() request: NodeRequest, @Res() response: NodeResponse): Promise<void> {
    await this.handler(request, response);
  }
}
