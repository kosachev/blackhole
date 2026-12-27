import { Config } from "../core/config";
import { Logger } from "../core/logger";
import { type CSVData, YandexMetrikaClient } from "./yandex-metrika.lib";

export class YandexMetrikaService {
  private readonly logger = new Logger(YandexMetrikaService.name);
  private client: YandexMetrikaClient;

  constructor(private readonly config: Config) {
    this.client = new YandexMetrikaClient(this.config.get("YANDEX_METRIKA_TOKEN"));
  }

  async upload(counter: number, data: CSVData, comment?: string) {
    return this.client.upload(counter, data, comment);
  }
}
