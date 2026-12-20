import { describe, expect, mock, test } from "bun:test";

import type { PDFRenderer } from "../../src/pdf/lib/pdf-builder.lib";
import { createPDFService } from "./helpers";

function createRenderer(): PDFRenderer {
  return {
    fillPost7p: mock(async () => new Uint8Array([1])),
    fillPost112ep: mock(async () => new Uint8Array([2])),
    fillPost7p112ep: mock(async () => new Uint8Array([3])),
    fillInvoice: mock(async () => new Uint8Array([4])),
  };
}

const ownerConfig = {
  OWNER_POST_ADDRESS: "г. Москва, улица Примерная, дом 10, корпус 2, квартира 20",
  OWNER_SHORT_NAME: "Иванов Иван Иванович",
  OWNER_POST_INDEX: "115563",
  OWNER_NOTIFICATION_PHONE: "9990000000",
  OWNER_IP_NAME: "ИП Иванов Иван Иванович",
  OWNER_TOWN: "г. Москва",
  OWNER_INN: "770123456789",
  OWNER_CORRESPONDENT_ACCOUNT: "30101810400000000225",
  OWNER_BANK_NAME: "ПАО Примерный Банк",
  OWNER_CHECKING_ACCOUNT: "40802810900000012345",
  OWNER_BIK: "044525225",
  OWNER_SELLER_NAME: "ИП Иванов Иван Иванович",
  OWNER_SHOP_ADDRESS: "г. Москва, ул. Примерная, д. 10",
};

describe("PDFService", () => {
  test("builds a postal label using owner defaults and wraps addresses", async () => {
    const renderer = createRenderer();
    const service = createPDFService(ownerConfig, renderer);
    await service.onModuleInit();

    const result = await service.post7p({
      recipient: "Петров Пётр Петрович",
      recipient_address: "г. Санкт-Петербург, Невский проспект, дом 25, корпус 2, квартира 777",
      recipient_index: 191025,
      sum_insured: 12500,
      sum_cash_on_delivery: 27900,
    });

    expect(result).toEqual(new Uint8Array([1]));
    expect(renderer.fillPost7p).toHaveBeenCalledTimes(1);
    expect(renderer.fillPost7p).toHaveBeenCalledWith({
      sender: "Иванов Иван Иванович",
      sender_address: "г. Москва, улица Примерная, дом 10, корпус 2,",
      sender_address2: "квартира 20",
      sender_address3: undefined,
      sender_index: "115563",
      recipient: "Петров Пётр Петрович",
      recipient_index: "191025",
      recipient_phone: undefined,
      recipient_address: "г. Санкт-Петербург, Невский проспект, дом 25, корпус",
      recipient_address2: "2, квартира 777",
      recipient_address3: undefined,
      sum_insured: "12500 двенадцать тысяч пятьсот рублей",
      sum_cash_on_delivery: "27900 двадцать семь тысяч девятьсот рублей 00 копеек",
    });
  });

  test("uses explicit postal label fields instead of owner defaults", async () => {
    const renderer = createRenderer();
    const service = createPDFService(ownerConfig, renderer);
    await service.onModuleInit();

    await service.post7p({
      sender: "Сидоров Сидор Сидорович",
      sender_address: "г. Казань, ул. Тестовая, д. 1",
      sender_phone: "9991112233",
      sender_index: "420111",
      recipient: "Петров Пётр Петрович",
      recipient_address: "г. Санкт-Петербург, Невский проспект, д. 25",
      recipient_phone: 9991112233,
      recipient_index: 191025,
      sum_insured: 500,
      sum_cash_on_delivery: 0,
    });

    expect(renderer.fillPost7p).toHaveBeenCalledWith(
      expect.objectContaining({
        sender: "Сидоров Сидор Сидорович",
        sender_address: "г. Казань, ул. Тестовая, д. 1",
        sender_index: "420111",
        recipient_phone: "9991112233",
        recipient_index: "191025",
        sum_cash_on_delivery: "0 ноль рублей 00 копеек",
      }),
    );
  });

  test("builds a postal transfer using owner defaults", async () => {
    const renderer = createRenderer();
    const service = createPDFService(ownerConfig, renderer);
    await service.onModuleInit();

    const result = await service.post112p({ sum: 12345.67 });

    expect(result).toEqual(new Uint8Array([2]));
    expect(renderer.fillPost112ep).toHaveBeenCalledWith({
      sum: "12345",
      kop: "67",
      sum_words: "двенадцать тысяч триста сорок пять рублей 67 копеек",
      recipient_phone: "9990000000",
      recipient: "ИП Иванов Иван Иванович",
      recipient_address: "г. Москва",
      recipient_index: "115563",
      recipient_inn: "770123456789",
      recipient_correspondent_account: "30101810400000000225",
      recipient_bank_name: "ПАО Примерный Банк",
      recipient_cheking_account: "40802810900000012345",
      recipient_bik: "044525225",
    });
  });

  test("uses explicit postal transfer fields instead of owner defaults", async () => {
    const renderer = createRenderer();
    const service = createPDFService(ownerConfig, renderer);
    await service.onModuleInit();

    await service.post112p({
      sum: 1500,
      recipient: "ООО «Получатель»",
      recipient_phone: 9995554433,
      recipient_address: "г. Новосибирск, ул. Получателя, д. 3",
      recipient_index: 630000,
      recipient_inn: 5401234567,
      recipient_correspondent_account: 3010181050000000,
      recipient_bank_name: "АО «Другой Банк»",
      recipient_cheking_account: 4070281040000000,
      recipient_bik: 45012345,
    });

    expect(renderer.fillPost112ep).toHaveBeenCalledWith(
      expect.objectContaining({
        sum: "1500",
        kop: "00",
        recipient_phone: "9995554433",
        recipient: "ООО «Получатель»",
        recipient_address: "г. Новосибирск, ул. Получателя, д. 3",
        recipient_index: "630000",
        recipient_inn: "5401234567",
        recipient_correspondent_account: "3010181050000000",
        recipient_bank_name: "АО «Другой Банк»",
        recipient_cheking_account: "4070281040000000",
        recipient_bik: "45012345",
      }),
    );
  });

  test("builds both combined postal forms with the rounded cash on delivery amount", async () => {
    const renderer = createRenderer();
    const service = createPDFService(ownerConfig, renderer);
    await service.onModuleInit();

    const result = await service.post7p112ep({
      recipient: "Петров Пётр Петрович",
      recipient_address: "г. Санкт-Петербург, Невский проспект, дом 25, корпус 2, квартира 777",
      recipient_phone: 9991112233,
      recipient_index: 191025,
      sum: 27900,
      sum_cash_on_delivery: 1234.5600000000002,
    });

    expect(result).toEqual(new Uint8Array([3]));
    expect(renderer.fillPost7p112ep).toHaveBeenCalledWith(
      {
        sender: "Иванов Иван Иванович",
        sender_index: "115563",
        sender_address: "г. Москва, улица Примерная, дом 10, корпус 2, квартира 20",
        recipient: "Петров Пётр Петрович",
        recipient_index: "191025",
        recipient_phone: "9991112233",
        recipient_address: "г. Санкт-Петербург, Невский проспект, дом 25, корпус",
        recipient_address2: "2, квартира 777",
        recipient_address3: undefined,
        sum_insured: "27900 двадцать семь тысяч девятьсот рублей",
        sum_cash_on_delivery: "1234.56 одна тысяча двести тридцать четыре рубля 56 копеек",
      },
      {
        sum: "1234",
        kop: "56",
        sum_words: "одна тысяча двести тридцать четыре рубля 56 копеек",
        recipient_phone: "9990000000",
        recipient: "ИП Иванов Иван Иванович",
        recipient_address: "г. Москва",
        recipient_index: "115563",
        recipient_inn: "770123456789",
        recipient_correspondent_account: "30101810400000000225",
        recipient_bank_name: "ПАО Примерный Банк",
        recipient_cheking_account: "40802810900000012345",
        recipient_bik: "044525225",
      },
    );
  });

  test("builds an invoice from owner details and customer data", async () => {
    const renderer = createRenderer();
    const service = createPDFService(ownerConfig, renderer);
    await service.onModuleInit();
    const date = new Date().toLocaleDateString();
    const goods = [{ name: "Стол", price: 15000, quantity: 1 }];

    const result = await service.invoice({
      order_id: "40840773",
      customer_name: "Петров Пётр Петрович",
      customer_phone: "+7 999 111-22-33",
      customer_address: "г. Санкт-Петербург, Невский проспект, д. 25",
      delivery_time: "25 декабря, с 10:00 до 14:00",
      delivery_cost: 500,
      payment_type: "При получении",
      comment: "Позвонить за час",
      goods,
      discount: "1000",
    });

    expect(result).toEqual(new Uint8Array([4]));
    expect(renderer.fillInvoice).toHaveBeenCalledWith({
      header:
        "Продавец: ИП Иванов Иван Иванович\n" +
        "ИП Иванов Иван Иванович, ИНН 770123456789\n" +
        "Адрес: г. Москва, ул. Примерная, д. 10",
      id: "40840773",
      date,
      lead:
        "Покупатель: Петров Пётр Петрович\n" +
        "Телефон: +7 999 111-22-33\n" +
        "Адрес: г. Санкт-Петербург, Невский проспект, д. 25\n" +
        "Время доставки: 25 декабря, с 10:00 до 14:00\n" +
        "Способ оплаты: При получении",
      comment: "Позвонить за час",
      goods,
      delivery_cost: 500,
      discount: "1000",
    });
  });

  test("omits optional invoice fields by passing empty values", async () => {
    const renderer = createRenderer();
    const service = createPDFService(ownerConfig, renderer);
    await service.onModuleInit();
    const goods = [{ name: "Товар", price: 100, quantity: 2 }];

    await service.invoice({
      order_id: "1",
      customer_name: "Иванов Иван",
      customer_phone: "+7 900 000-00-00",
      customer_address: "г. Москва, ул. Примерная, д. 1",
      goods,
    });

    expect(renderer.fillInvoice).toHaveBeenCalledWith(
      expect.objectContaining({
        lead:
          "Покупатель: Иванов Иван\n" +
          "Телефон: +7 900 000-00-00\n" +
          "Адрес: г. Москва, ул. Примерная, д. 1\n" +
          "Время доставки: \n" +
          "Способ оплаты: ",
        goods,
        comment: undefined,
        delivery_cost: undefined,
        discount: undefined,
      }),
    );
  });
});
