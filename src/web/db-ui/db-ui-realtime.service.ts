import { BadRequestException, Injectable } from "@nestjs/common";
import { RealtimeService } from "../realtime/realtime.service";
import type { RealtimeEndpointHandle } from "../realtime/realtime.types";
import { DbUiAuthService, type DbUiScope } from "./auth/db-ui-auth.service";

export const DB_UI_REALTIME_PATH = "/web/db_ui/ws";
export const DB_UI_DEMO_TOPIC = "db_ui.demo";

export type DbUiDemoMessage = {
  id: string;
  at: number;
  text: string;
  author: string;
};

@Injectable()
export class DbUiRealtimeService {
  private readonly endpoint: RealtimeEndpointHandle;
  private readonly messages: DbUiDemoMessage[] = [];
  private sequence = 0;

  constructor(
    realtime: RealtimeService,
    private readonly auth: DbUiAuthService,
  ) {
    this.endpoint = realtime.registerEndpoint(DB_UI_REALTIME_PATH, (token) =>
      this.auth.verify(`Bearer ${token}`),
    );
    const adminOnly = (scope: unknown) => (scope as DbUiScope).admin === true;
    this.endpoint.registerTopic(DB_UI_DEMO_TOPIC, { authorize: adminOnly });
    this.endpoint.registerHandler("demo.history", () => [...this.messages], {
      authorize: adminOnly,
    });
    this.endpoint.registerHandler("demo.send", (context, payload) => this.sendMessage(context.scope, payload), {
      authorize: adminOnly,
    });
  }

  private sendMessage(scope: unknown, payload: unknown): DbUiDemoMessage {
    const record = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : null;
    const text = typeof record?.["text"] === "string" ? record["text"].trim() : "";
    if (text.length === 0 || text.length > 500) {
      throw new BadRequestException("Сообщение должно быть от 1 до 500 символов");
    }
    const message: DbUiDemoMessage = {
      id: `${Date.now()}-${++this.sequence}`,
      at: Date.now(),
      text,
      author: (scope as DbUiScope).admin ? "admin" : "guest",
    };
    this.messages.push(message);
    if (this.messages.length > 50) this.messages.shift();
    this.endpoint.publish(DB_UI_DEMO_TOPIC, message);
    return message;
  }
}
