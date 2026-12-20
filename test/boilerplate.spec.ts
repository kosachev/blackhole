import { afterAll, beforeAll, describe, test } from "bun:test";

import { type INestApplication } from "@nestjs/common";
import { NodeAdapter } from "@nestjs/platform-node";
import { Test } from "@nestjs/testing";

import { AmoService } from "../src/amo/amo.service";
import { AppModule } from "../src/app.module";

describe("Boilerplate", () => {
  let app: INestApplication;
  let service: AmoService;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication(new NodeAdapter());
    service = moduleRef.get<AmoService>(AmoService);

    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  test("code here", async () => {
    console.log("Boilerplate starts");

    const data = await service.client.account.getAccount();

    console.log(data);
  });
});
