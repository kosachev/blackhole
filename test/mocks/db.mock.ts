import { mock } from "bun:test";

export const createDbServiceMock = () => {
  const kvStore = new Map<string, string>();
  return {
    sales: {
      addLead: mock(() => ({ addedEntries: 0 })),
      updateEntry: mock(() => ({ foundEntries: 0, updatedEntries: 0 })),
      findByShippingDateRange: mock(() => []),
      cdekFullSuccess: mock(() => ({ foundEntries: 0, updatedEntries: 0 })),
      cdekFullReturn: mock(() => ({ foundEntries: 0, updatedEntries: 0 })),
      cdekPartialReturn: mock(() => ({ foundEntries: 0, updatedEntries: 0 })),
      cdekReturnCdekNumber: mock(() => ({ foundEntries: 0, updatedEntries: 0 })),
      cdekReturnRecieved: mock(() => ({ foundEntries: 0, updatedEntries: 0 })),
    },
    spendings: {
      addSpendings: mock(() => ({ addedRows: 0 })),
    },
    kpi: {
      getKpi: mock(() => []),
      addKpi: mock(() => ({ addedRows: 0 })),
    },
    // TODO(phase-2): remove CdekPriceTable mock after legacy storage cleanup
    cdekPrice: {
      getCdekDelta: mock(() => undefined),
      setCdekDelta: mock(() => undefined),
    },
    kv: {
      get: mock((key: string) => kvStore.get(key) ?? null),
      set: mock((key: string, value: string) => {
        kvStore.set(key, value);
      }),
      delete: mock((key: string) => {
        kvStore.delete(key);
      }),
      getJson: mock(<T>(key: string): T | null => {
        const raw = kvStore.get(key);
        return raw === undefined ? null : (JSON.parse(raw) as T);
      }),
      setJson: mock((key: string, value: unknown) => {
        kvStore.set(key, JSON.stringify(value));
      }),
    },
  };
};
