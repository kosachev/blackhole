import { JWT } from "google-auth-library";
import { GoogleSpreadsheet } from "google-spreadsheet";
import { Injectable, Logger, type OnModuleInit } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { SalesSheet } from "./sales.sheet";
import { SpendingsSheet } from "./spendings.sheet";
import { KpiSheet } from "./kpi.sheet";
import { CdekPriceSheet } from "./cdek-price.sheet";

@Injectable()
export class GoogleSheetsService implements OnModuleInit {
  readonly logger = new Logger(GoogleSheetsService.name);

  readonly sales: SalesSheet;
  readonly spendings: SpendingsSheet;
  readonly kpi: KpiSheet;
  readonly cdekPrice: CdekPriceSheet;

  private readonly doc: GoogleSpreadsheet;
  private initPromise?: Promise<void>;
  private salesSheet?: SalesSheet;
  private spendingsSheet?: SpendingsSheet;
  private kpiSheet?: KpiSheet;
  private cdekPriceSheet?: CdekPriceSheet;

  constructor(private readonly config: ConfigService) {
    this.doc = new GoogleSpreadsheet(
      this.config.get<string>("GOOGLE_SPREADSHEET_ID"),
      new JWT({
        email: this.config.get<string>("GOOGLE_SHEETS_EMAIL"),
        key: this.config.get<string>("GOOGLE_SHEETS_KEY"),
        scopes: ["https://www.googleapis.com/auth/spreadsheets"],
      }),
    );
    this.sales = this.lazy(() => this.ready().then(() => this.salesSheet!));
    this.spendings = this.lazy(() => this.ready().then(() => this.spendingsSheet!));
    this.kpi = this.lazy(() => this.ready().then(() => this.kpiSheet!));
    this.cdekPrice = this.lazy(() => this.ready().then(() => this.cdekPriceSheet!));
  }

  onModuleInit(): void {
    void this.ready().catch((error) => {
      this.logger.error("Google Sheets initialization failed", error);
    });
  }

  private ready(): Promise<void> {
    this.initPromise ??= this.init();
    return this.initPromise;
  }

  private async init(): Promise<void> {
    await this.doc.loadInfo();

    const sales = new SalesSheet(
      this.doc.sheetsByTitle[this.config.get<string>("GOOGLE_SALES_SHEET_NAME")],
    );
    await sales.onInit();
    this.salesSheet = sales;
    this.spendingsSheet = new SpendingsSheet(
      this.doc.sheetsByTitle[this.config.get<string>("GOOGLE_SPENDINGS_SHEET_NAME")],
    );
    this.kpiSheet = new KpiSheet(
      this.doc.sheetsByTitle[this.config.get<string>("GOOGLE_KPI_SHEET_NAME")],
    );
    this.cdekPriceSheet = new CdekPriceSheet(
      this.doc.sheetsByTitle[this.config.get<string>("GOOGLE_CDEK_PRICE_SHEET_NAME")],
    );
  }

  private lazy<T extends object>(resolve: () => Promise<T>): T {
    return new Proxy({} as T, {
      get: (_target, property) => {
        return async (...args: unknown[]) => {
          const sheet = await resolve();
          const member = (sheet as unknown as Record<PropertyKey, unknown>)[property];
          if (typeof member !== "function") return member;
          return (member as (...args: unknown[]) => unknown).apply(sheet, args);
        };
      },
    });
  }
}
