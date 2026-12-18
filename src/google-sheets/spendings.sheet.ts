import { type GoogleSpreadsheetWorksheet } from "google-spreadsheet";

export type SpendingsEntry = Partial<{
  date: string;
  description: string;
  amount: number;
}>;

export type SpendingsAddResult = { addedRows: number };

export class SpendingsSheet {
  private static readonly columns: (keyof SpendingsEntry)[] = ["date", "description", "amount"];

  constructor(private sheet: GoogleSpreadsheetWorksheet) {}

  async addSpendings(spendings: SpendingsEntry[]): Promise<SpendingsAddResult> {
    const rows = await this.sheet.addRows(
      spendings.map((spending) =>
        SpendingsSheet.columns.map((column) => spending[column] ?? ""),
      ),
      { raw: true },
    );

    return { addedRows: rows.length };
  }
}
