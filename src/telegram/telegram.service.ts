import { Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Api, Bot, NetworkError, TelegramApiError, TimeoutError } from "node-telegram-bot-api";
import type { Message } from "node-telegram-bot-api";

@Injectable()
export class TelegramService {
  private readonly logger = new Logger(TelegramService.name);
  private static instance: Bot;

  constructor(private readonly config: ConfigService) {
    if (!TelegramService.instance) {
      TelegramService.instance = new Bot(this.config.get<string>("TELEGRAM_TOKEN"));

      TelegramService.instance.catch((err) => {
        if (err instanceof TelegramApiError) {
          this.logger.error(`Error in request: ${err.description}`, err.stack);
        } else if (err instanceof NetworkError || err instanceof TimeoutError) {
          this.logger.error("Could not contact Telegram", err.stack);
        } else {
          this.logger.error("Unknown error", err);
        }
      });

      // if (this.config.get<string>("NODE_ENV") === "development") {
      //   void TelegramService.instance.startPolling();
      // }
    }
  }

  get api(): Api {
    return TelegramService.instance.api;
  }

  get bot(): Bot {
    return TelegramService.instance;
  }

  sendHtml(chatId: number | string, text: string): Promise<Message> {
    return this.api.sendMessage({
      chat_id: chatId,
      text,
      parse_mode: "HTML",
    });
  }

  textToAdmin(text: string): Promise<Message> {
    return this.sendHtml(this.config.get<number>("TELEGRAM_ADMIN_ID"), text);
  }

  textToManager(text: string): Promise<Message> {
    return this.sendHtml(this.config.get<number>("TELEGRAM_MANAGER_ID"), text);
  }
}
