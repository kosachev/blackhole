import { afterAll, beforeAll, describe, test } from "bun:test";

import { type AppContainer, createContainer } from "../src/container";
import { Config, loadEnvFiles } from "../src/core/config";

describe("Boilerplate", () => {
  let container: AppContainer;

  beforeAll(async () => {
    loadEnvFiles([".env.prod", ".env.dev", ".env.example"]);
    container = createContainer(new Config());
    await container.init();
  });

  afterAll(async () => {
    await container.close();
  });

  test("code here", async () => {
    console.log("Boilerplate starts");

    const data = await container.amo.client.account.getAccount();

    console.log(data);
  });
});
