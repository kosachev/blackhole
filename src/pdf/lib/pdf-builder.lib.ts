import { PDF } from "@libpdf/core";

import { fillInvoice, type Invoice } from "./invoice.form";
import { type Post7p, post7p } from "./post7p.form";
import { type Post112ep, post112p } from "./post112ep.form";

export type FieldsMap<T> = Record<keyof T, { font_size: number; field_name: string }>;
export type Form<T> = {
  data: ArrayBuffer;
  fileds_map: FieldsMap<T>;
};
export type PDFRenderer = {
  fillPost7p(params: Post7p): Promise<Uint8Array>;
  fillPost112ep(params: Post112ep): Promise<Uint8Array>;
  fillPost7p112ep(label: Post7p, transfer: Post112ep): Promise<Uint8Array>;
  fillInvoice(params: Invoice): Promise<Uint8Array>;
};

export class PDFBuilder implements PDFRenderer {
  private font_data: Uint8Array;
  private font_bold_data: Uint8Array;

  private constructor() {}

  static async create(font_path: string, font_bold_path: string): Promise<PDFBuilder> {
    const instance = new PDFBuilder();
    instance.font_data = new Uint8Array(await Bun.file(font_path).arrayBuffer());
    instance.font_bold_data = new Uint8Array(await Bun.file(font_bold_path).arrayBuffer());
    return instance;
  }

  async fillPdf<T extends Record<string, string>>(
    params: T,
    fields_map: FieldsMap<T>,
    pdf: ArrayBuffer | Uint8Array,
  ): Promise<PDF> {
    const doc = await PDF.load(pdf instanceof Uint8Array ? pdf : new Uint8Array(pdf));
    const form = doc.getForm();
    if (!form) throw new Error("PDF form not found");
    const font = doc.embedFont(this.font_data);
    for (const [key, value] of Object.entries(params)) {
      if (!value) continue;
      const field = form.getTextField(fields_map[key].field_name);
      if (!field) throw new Error(`PDF field not found: ${fields_map[key].field_name}`);
      field.setFont(font);
      field.setFontSize(fields_map[key].font_size);
      field.setValue(value.toString());
    }
    form.flatten();
    return doc;
  }

  async fillPost7p(params: Post7p): Promise<Uint8Array> {
    return (await this.fillPdf<Post7p>(params, post7p.fileds_map, post7p.data)).save({ subsetFonts: true });
  }

  async fillPost112ep(params: Post112ep): Promise<Uint8Array> {
    return (await this.fillPdf<Post112ep>(params, post112p.fileds_map, post112p.data)).save({ subsetFonts: true });
  }

  async fillPost7p112ep(label: Post7p, transfer: Post112ep): Promise<Uint8Array> {
    const pdfs = await Promise.all([
      this.fillPdf<Post7p>(label, post7p.fileds_map, post7p.data),
      this.fillPdf<Post112ep>(transfer, post112p.fileds_map, post112p.data),
    ]);
    const merged = await PDF.merge(await Promise.all(pdfs.map((pdf) => pdf.save({ subsetFonts: true }))));
    return merged.save({ subsetFonts: true });
  }

  async fillInvoice(params: Invoice): Promise<Uint8Array> {
    const doc = PDF.create();
    const font = doc.embedFont(this.font_data);
    const font_bold = doc.embedFont(this.font_bold_data);
    const page = doc.addPage({ size: "a4" });
    fillInvoice(page, params, font, font_bold);
    return doc.save({ subsetFonts: true });
  }
}
