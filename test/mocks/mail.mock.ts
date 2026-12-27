import { mock } from "bun:test";

import type { IncomingSmsMailParams } from "../../src/mail/mail.service";

export const createMailServiceMock = () => ({
  sendWelcome: mock((email: string, url: string) => [email, url]),
  incomingSms: mock(async (params: IncomingSmsMailParams) => [params]),
});
