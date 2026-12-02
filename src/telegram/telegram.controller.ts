import { type Bot, webhookCallback } from "grammy";
import type { NodeRequest } from "@nestjs/platform-node";

import { Controller, Post, Req } from "@nestjs/common";
import { TelegramService } from "./telegram.service";

const createWebhookHandler = (bot: Bot) => webhookCallback(bot, "express");
type WebhookHandler = ReturnType<typeof createWebhookHandler>;

@Controller("telegram")
export class TelegramController {
  private handler: WebhookHandler;

  constructor(private telegram: TelegramService) {
    this.handler = createWebhookHandler(this.telegram.bot);
  }

  @Post("webhook")
  async handle(@Req() request: NodeRequest): Promise<void> {
    const header = (name: string) => {
      const value = request.header(name);
      return Array.isArray(value) ? value[0] : value;
    };
    request.res.status(200);
    await this.handler({ body: request.body, header }, request.res);
  }
}
