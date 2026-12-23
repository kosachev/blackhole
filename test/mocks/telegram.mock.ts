import { mock } from "bun:test";

export const createTelegramServiceMock = () => ({
  sendHtml: mock(async (chatId: number | string, text: string) => [chatId, text]),
  textToAdmin: mock(async (text: string) => [text]),
  textToManager: mock(async (text: string) => [text]),
  api: {},
  bot: {},
});
