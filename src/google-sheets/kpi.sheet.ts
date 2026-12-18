import { type GoogleSpreadsheetWorksheet } from "google-spreadsheet";

export type KpiEntry = Partial<{
  kpiReachedAt: string;
  leadCreatedAt: string;
  leadId: string;
  responsibleUser: string;
  statusUser: string;
  kpiType: string;
  price: number;
}>;

export type KpiAddResult = { addedRows: number };

export class KpiSheet {
  private static readonly columns: (keyof KpiEntry)[] = [
    "kpiReachedAt",
    "leadCreatedAt",
    "leadId",
    "responsibleUser",
    "statusUser",
    "kpiType",
    "price",
  ];

  constructor(private sheet: GoogleSpreadsheetWorksheet) {}

  async addKpi(kpi: KpiEntry[]): Promise<KpiAddResult> {
    const rows = await this.sheet.addRows(
      kpi.map((entry) => KpiSheet.columns.map((column) => entry[column] ?? "")),
      { raw: true },
    );

    return { addedRows: rows.length };
  }
}
