import { Injectable, Logger, type OnApplicationBootstrap } from "@nestjs/common";
import { CdekService } from "./cdek.service";
import { AmoService } from "../amo/amo.service";
import { AMO } from "../amo/amo.constants";
import { Cron } from "@nestjs/schedule";
import { DbService } from "../db/db.service";
import { GoogleSheetsService } from "../google-sheets/google-sheets.service";
import { SalesSheet } from "../google-sheets/sales.sheet";
import type { GetCashOnDeliveryRegistry, GetOrder } from "cdek/src/types/api/response";
import type { RequestUpdateLead } from "@shevernitskiy/amo/src/api/lead/types";
import type { RequestAddNote } from "@shevernitskiy/amo/src/api/note/types";
import { stringDate } from "../utils/timestamp.function";

import { existsSync } from "node:fs";
import { readFile, unlink } from "node:fs/promises";
import { resolve } from "node:path";

export const CDEK_PROCESSED_REGISTRIES_KEY = "cdek_processed_registries";

type FailedOrder = {
  cdek_number: string;
  registry_number: number;
};

type CombinedOrderData = GetCashOnDeliveryRegistry["registries"][number]["orders"][number] & {
  registry_number: number;
  entity: NonNullable<GetOrder["entity"]>;
};

type ProccessOrdersResult = {
  directOrders: number;
  returnOrders: number;
  courierPickups: number;
  googleSheetsSalesUpdates: number;
  googleSheetsSpendingAddings: number;
  amoUpdates: number;
  amoNotes: number;
};

export type CdekRegistryCheckResult =
  | { startDate: string; daysAmount: number; errors: string[] }
  | { startDate: string; daysAmount: number; registries: number }
  | ({ startDate: string; daysAmount: number; registries: number } & ProccessOrdersResult);

@Injectable()
export class CdekRegistryCheckService implements OnApplicationBootstrap {
  private readonly BATCH_SIZE = 5;
  private readonly LOOKBACK_DAYS = 14;
  private readonly AMOUNT_DAYS = 14;
  // TODO(phase-2): remove registries.json migration, file imports and path constants
  private readonly PROCESS_REGISTRIES_FILE = resolve(process.cwd(), "./data/registries.json");
  private readonly MAX_PROCESS_REGISTRIES_SIZE = 100;

  private readonly logger = new Logger(CdekRegistryCheckService.name);

  constructor(
    private readonly cdek: CdekService,
    private readonly amo: AmoService,
    private readonly db: DbService,
    private readonly googleSheets: GoogleSheetsService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    await this.migrateProcessRegistriesFile();
  }

  // TODO(phase-2): remove file migration after registries.json check is dropped
  private async migrateProcessRegistriesFile(): Promise<void> {
    if (process.env.NODE_ENV === "test") return;
    if (!existsSync(this.PROCESS_REGISTRIES_FILE)) return;
    try {
      const raw = await readFile(this.PROCESS_REGISTRIES_FILE, "utf8");
      const data: unknown = JSON.parse(raw);
      if (!Array.isArray(data) || !data.every((item) => typeof item === "number")) {
        this.logger.error(`Invalid registries file: ${this.PROCESS_REGISTRIES_FILE}`);
        return;
      }
      const stored = await this.readProccessRegistriesFile();
      const merged = stored.length === 0 ? data : [...new Set([...stored, ...data])];
      await this.writeProccessRegistriesFile(merged);
      await unlink(this.PROCESS_REGISTRIES_FILE);
    } catch (error) {
      this.logger.error(
        `Failed to migrate registries file: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  // executes in 23:55 everyday
  @Cron("0 55 23 * * *")
  async handler(date?: string): Promise<CdekRegistryCheckResult> {
    let daysAmount = this.AMOUNT_DAYS;
    let startDate = new Date();
    startDate.setDate(startDate.getDate() - this.LOOKBACK_DAYS);
    if (date) {
      startDate = new Date(date);
      daysAmount = 1;
    }

    const allRegistries = await this.batchGetRegistries(startDate, daysAmount);

    if (allRegistries.errors && allRegistries.errors.length > 0) {
      this.logger.error(`errors: ${allRegistries.errors.join(", ")}`);
      return { startDate: startDate.toISOString(), daysAmount, errors: allRegistries.errors };
    }

    const filteredRegistries = await this.filterProcessedRegistries(allRegistries.registries);

    if (!filteredRegistries.registries || filteredRegistries.registries.length === 0) {
      this.logger.log(
        `startDate: ${startDate.toISOString()}, daysAmount: ${daysAmount}, registries: 0`,
      );
      return { startDate: startDate.toISOString(), daysAmount, registries: 0 };
    }

    const orders = await this.batchGetOrder(filteredRegistries.registries);
    const result = await this.proccessOrders(orders.ordersMap);

    await this.writeProccessRegistriesFile(filteredRegistries.processedRegistries);

    this.logger.log(
      `startDate: ${startDate.toISOString()}, daysAmount: ${daysAmount}, registries: ${filteredRegistries.registries.length}, directOrders: ${result.directOrders}, returnOrders: ${result.returnOrders}, courierPickups: ${result.courierPickups}, googleSheetsSalesUpdates: ${result.googleSheetsSalesUpdates}, googleSheetsSpendingAddings: ${result.googleSheetsSpendingAddings}, amoUpdates: ${result.amoUpdates}, amoNotes: ${result.amoNotes}`,
    );
    return {
      startDate: startDate.toISOString(),
      daysAmount,
      registries: filteredRegistries.registries.length,
      ...result,
    };
  }

  async filterProcessedRegistries(registries: GetCashOnDeliveryRegistry["registries"]): Promise<{
    registries: GetCashOnDeliveryRegistry["registries"];
    processedRegistries: number[];
  }> {
    let processedRegistries = await this.readProccessRegistriesFile();

    registries = registries.filter(
      (registry) => !processedRegistries.includes(registry.registry_number),
    );

    const newRegistries = registries.map((registry) => registry.registry_number);
    processedRegistries = [...newRegistries, ...processedRegistries];

    return { registries, processedRegistries };
  }

  async batchGetRegistries(
    startDate: Date,
    days: number,
  ): Promise<{ registries: GetCashOnDeliveryRegistry["registries"]; errors: string[] }> {
    const registries: GetCashOnDeliveryRegistry["registries"] = [];
    const errors: string[] = [];

    const datesToProcess: Date[] = [];
    for (let i = 0; i < days; i++) {
      const date = new Date(startDate);
      date.setDate(date.getDate() + i);
      datesToProcess.push(date);
    }

    for (let i = 0; i < datesToProcess.length; i += this.BATCH_SIZE) {
      const chunk = datesToProcess.slice(i, i + this.BATCH_SIZE);

      const promises = chunk.map((date) => {
        return this.cdek.client.getCashOnDeliveryRegistry({
          date: date.toISOString().split("T")[0],
        });
      });

      const results = await Promise.allSettled(promises);

      results.forEach((res, index) => {
        const currentDate = chunk[index];

        if (res.status === "fulfilled") {
          const data = res.value;

          if (data.errors && data.errors.length > 0) {
            errors.push(...data.errors.map((err) => `${err.code}: ${err.message}`));
          }
          if (data.registries && data.registries.length > 0) {
            registries.push(...data.registries);
          }
        } else {
          errors.push(
            `Failed to fetch registries for date: ${currentDate.toISOString()} reason: ${res.reason}`,
          );
        }
      });

      if (i + this.BATCH_SIZE < datesToProcess.length) {
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
    }

    return { registries, errors };
  }

  async batchGetOrder(
    registries: GetCashOnDeliveryRegistry["registries"],
  ): Promise<{ ordersMap: Map<string, CombinedOrderData>; failedOrders: FailedOrder[] }> {
    const ordersMap = new Map<string, CombinedOrderData>();
    const failedOrders: FailedOrder[] = [];

    const flatOrders = registries.flatMap((registry) =>
      registry.orders.map((order) => ({
        ...order,
        registry_number: registry.registry_number,
      })),
    );

    for (let i = 0; i < flatOrders.length; i += this.BATCH_SIZE) {
      const chunk = flatOrders.slice(i, i + this.BATCH_SIZE);
      const promises = chunk.map((order) =>
        this.cdek.client.getOrderByCdekNumber(+order.cdek_number),
      );
      const results = await Promise.allSettled(promises);

      results.forEach((res, index) => {
        const currentOrder = chunk[index];

        if (res.status === "fulfilled" && res.value.entity) {
          const apiData = res.value;

          const combined: CombinedOrderData = {
            ...currentOrder,
            entity: apiData.entity,
          };

          ordersMap.set(currentOrder.cdek_number, combined);
        } else {
          failedOrders.push({
            cdek_number: currentOrder.cdek_number,
            registry_number: currentOrder.registry_number,
          });
        }
      });

      await new Promise((resolve) => setTimeout(resolve, 500));
    }

    return {
      ordersMap,
      failedOrders,
    };
  }

  async proccessOrders(ordersMap: Map<string, CombinedOrderData>): Promise<ProccessOrdersResult> {
    const courierPickups: { date: Date; description: string; amount: number }[] = [];
    const amoUpdates: RequestUpdateLead[] = [];
    const amoNotes: RequestAddNote[] = [];
    let updatedEntries = 0;
    let directOrders = 0;
    let returnOrders = 0;

    for (const [cdek_number, data] of ordersMap) {
      // Courier pickup from office
      if (
        data.entity.recipient.name.toLowerCase().includes("сдек") ||
        (data.entity.recipient.company ?? "").toLowerCase().includes("сдек") ||
        data.entity.recipient.name.toLowerCase().includes("сдэк") ||
        (data.entity.recipient.company ?? "").toLowerCase().includes("сдэк")
      ) {
        const date = data.entity.statuses.at(-1)?.date_time
          ? new Date(data.entity.statuses.at(-1)?.date_time)
          : new Date();
        courierPickups.push({
          date,
          description: `Забор товара СДЭК ${data.cdek_number} (реестр ${data.registry_number})`,
          amount: data.total_sum_without_agent,
        });
        continue;
      }

      // Return order
      if (
        (data.entity.sender.company ?? "").toLowerCase().includes("сдек") ||
        (data.entity.sender.company ?? "").toLowerCase().includes("сдэк")
      ) {
        returnOrders++;

        const search = { returnCdekNumber: [cdek_number] };
        const update = {
          ownerReturnDeliveryPrice: data.total_sum_without_agent,
          returnClosedByRegister: data.registry_number.toString(),
          status: "Возврат получен",
        };

        this.db.sales.updateEntry(search, update);
        const res = await this.googleSheets.sales.updateEntry(search, update, false);

        updatedEntries += res.updatedEntries;
        continue;
      } else {
        directOrders++;

        const paymentType = data.entity?.delivery_detail?.payment_info?.at(0)?.type;
        const paymentTitle =
          paymentType === "CARD"
            ? "Оплата картой"
            : paymentType === "CASH"
              ? "Наличные"
              : undefined;

        const search = { cdekNumber: [cdek_number] };
        const update = {
          ownerDeliveryPrice: data.total_sum_without_agent + data.agent_commission_sum,
          closedByRegister: data.registry_number.toString(),
          paymentType: paymentTitle,
        };

        this.db.sales.updateEntry(search, update);
        const res = await this.googleSheets.sales.updateEntry(search, update, false);

        updatedEntries += res.updatedEntries;

        const deliveredSkus = (data.entity.packages ?? [])
          .flatMap((parcel) => parcel.items ?? [])
          .filter((item) => Math.abs(item.amount - (item.delivery_amount ?? item.amount)) === 0)
          .map((item) => item.ware_key);

        if (deliveredSkus.length > 0) {
          const statusSearch = { cdekNumber: [cdek_number], goodSku: deliveredSkus };
          const statusUpdate = { status: "Доставлено" };

          this.db.sales.updateEntry(statusSearch, statusUpdate);
          const statusRes = await this.googleSheets.sales.updateEntry(
            statusSearch,
            { ...statusUpdate, color: SalesSheet.colors.lightGreen },
            false,
          );

          updatedEntries += statusRes.updatedEntries;
        }

        if (data.entity.number) {
          amoNotes.push({
            entity_id: +data.entity.number,
            note_type: "common",
            params: {
              text: `✅ СДЭК: Заказ закрыт реестром ${data.registry_number}`,
            },
          });

          const custom_fields_values: { field_id: number; values: { value: string }[] }[] = [
            {
              field_id: AMO.CUSTOM_FIELD.DELIVERY_COST,
              values: [{ value: `${data.total_sum_without_agent + data.agent_commission_sum}` }],
            },
          ];

          if (paymentTitle) {
            custom_fields_values.push({
              field_id: AMO.CUSTOM_FIELD.PAY_TYPE,
              values: [{ value: paymentTitle }],
            });
          }

          amoUpdates.push({
            id: +data.entity.number,
            custom_fields_values,
          });
        }
      }
    }

    if (updatedEntries > 0) {
      await this.googleSheets.sales
        .save()
        .catch((e) => this.logger.error(`PROCCESS_ORDERS_GS_ERROR: ${e.message}`, e.stack));
    }

    if (courierPickups.length > 0) {
      this.db.spendings.addSpendings(
        courierPickups.map((spending) => ({
          date: Math.floor(spending.date.getTime() / 1000),
          description: spending.description,
          amount: spending.amount,
        })),
      );

      await this.googleSheets.spendings
        .addSpendings(
          courierPickups.map((spending) => ({
            date: stringDate(spending.date),
            description: spending.description,
            amount: spending.amount,
          })),
        )
        .catch((e) => this.logger.error(`PROCCESS_ORDERS_GS_ERROR: ${e.message}`, e.stack));
    }

    if (amoUpdates.length > 0) {
      await this.amo.client.lead.updateLeads(amoUpdates);
    }

    if (amoNotes.length > 0) {
      await this.amo.client.note.addNotes("leads", amoNotes);
    }

    return {
      directOrders,
      returnOrders,
      courierPickups: courierPickups.length,
      googleSheetsSalesUpdates: updatedEntries,
      googleSheetsSpendingAddings: courierPickups.length,
      amoUpdates: amoUpdates.length,
      amoNotes: amoNotes.length,
    };
  }

  // TODO(phase-2): rename to KV-neutral methods after removing file migration
  async readProccessRegistriesFile(): Promise<number[]> {
    const data = this.db.kv.getJson<unknown>(CDEK_PROCESSED_REGISTRIES_KEY);
    if (!Array.isArray(data)) return [];
    return data.filter((item): item is number => typeof item === "number");
  }

  async writeProccessRegistriesFile(data: number[]): Promise<void> {
    if (data.length > this.MAX_PROCESS_REGISTRIES_SIZE) {
      data.length = this.MAX_PROCESS_REGISTRIES_SIZE;
    }
    this.db.kv.setJson(CDEK_PROCESSED_REGISTRIES_KEY, data);
  }
}
