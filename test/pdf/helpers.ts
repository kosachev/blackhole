import { ConfigService } from "@nestjs/config";

import type { PDFRenderer } from "../../src/pdf/lib/pdf-builder.lib";
import { PDFService } from "../../src/pdf/pdf.service";

export function createPDFService(config: Record<string, string>, renderer: PDFRenderer): PDFService {
  class TestPDFService extends PDFService {
    protected override createBuilder(): Promise<PDFRenderer> {
      return Promise.resolve(renderer);
    }
  }

  return new TestPDFService(new ConfigService(config));
}
