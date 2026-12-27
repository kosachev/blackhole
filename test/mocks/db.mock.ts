import { mock } from "bun:test";

import type { SmsEntry, SmsProviderName, SmsRow } from "../../src/db/sms.table";

export const createDbServiceMock = () => {
  const kvStore = new Map<string, string>();
  const smsRows: SmsRow[] = [];
  let smsSeq = 0;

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
      createKpi: mock((entry: Record<string, unknown>) => ({
        id: 1,
        kpiReachedAt: null,
        leadCreatedAt: null,
        leadId: "",
        responsibleUser: "",
        statusUser: "",
        kpiType: "",
        price: null,
        ...entry,
      })),
      updateResponsibleUser: mock(() => 1),
      deleteKpi: mock(() => true),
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
    sms: {
      add: mock((entry: SmsEntry) => {
        const existingIndex = smsRows.findIndex(
          (row) => row.provider === entry.provider && row.message_id === entry.message_id,
        );
        if (existingIndex !== -1) smsRows.splice(existingIndex, 1);
        smsRows.push({
          id: ++smsSeq,
          message_id: entry.message_id,
          provider: entry.provider,
          phone: entry.phone,
          text: entry.text,
          lead_id: entry.lead_id,
          contact_id: entry.contact_id ?? null,
          contact_name: entry.contact_name ?? "",
          status: entry.status ?? "pending",
          created_at: entry.created_at,
        });
      }),
      getByMessageId: mock((provider: SmsProviderName, messageId: string): SmsRow | null => {
        return smsRows.find((row) => row.provider === provider && row.message_id === messageId) ?? null;
      }),
      markFinalStatus: mock((provider: SmsProviderName, messageId: string, status: string): boolean => {
        const row = smsRows.find(
          (item) => item.provider === provider && item.message_id === messageId && item.status === "pending",
        );
        if (!row) return false;
        row.status = status;
        return true;
      }),
      findLastByPhone: mock((phone: string): SmsRow | null => {
        for (let i = smsRows.length - 1; i >= 0; i--) {
          if (smsRows[i].phone === phone) return smsRows[i];
        }
        return null;
      }),
      prune: mock((limit = 1000): number => {
        if (smsRows.length <= limit) return 0;
        const removeCount = smsRows.length - limit;
        smsRows.splice(0, removeCount);
        return removeCount;
      }),
    },
  };
};
