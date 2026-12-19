import { describe, expect, test } from "bun:test";

import {
  AMO_STATUS_PRESETS,
  DEFAULT_HANGS_UI_SETTINGS,
  filterHangsLeads,
  parseAmoStatusIds,
  parseCdekCodeList,
  parseTelegramChatIds,
  toggleHangsWatchlist,
  validHangsCheckResponse,
  validHangsSettingsResponse,
  validHangsUiSettings,
  validHangsWatchlist,
} from "../../apps/db-ui/features/hangs/hangs";

describe("DB UI CDEK hangs helpers", () => {
  test("parses numeric amoCRM status IDs, CDEK codes, and Telegram chat IDs", () => {
    expect(parseAmoStatusIds("12601911, 30999157")).toEqual([12601911, 30999157]);
    expect(parseAmoStatusIds("12601911; 12601911")).toEqual([12601911]);
    expect(parseAmoStatusIds("sent")).toBeNull();
    expect(parseAmoStatusIds("0")).toBeNull();

    expect(parseCdekCodeList("3, 4/20; 12")).toEqual(["3", "4/20", "12"]);
    expect(parseCdekCodeList("")).toEqual([]);
    expect(parseCdekCodeList("bad")).toBeNull();

    expect(parseTelegramChatIds("12345\n-100987654321")).toEqual(["12345", "-100987654321"]);
    expect(parseTelegramChatIds("@channel")).toBeNull();
  });

  test("filters leads by threshold without upper limit, amoCRM status IDs, and CDEK codes", () => {
    const now = 1_800_000_000_000;
    const leads = [
      {
        leadId: 1,
        name: "A",
        trackcode: "111",
        statusId: 12601911,
        pipelineId: 311787,
        cdekStatus: "3, Москва",
        cdekStatusCode: "3",
        statusDate: now - 2 * 86_400_000,
      },
      {
        leadId: 2,
        name: "B",
        trackcode: "222",
        statusId: 12601911,
        pipelineId: 311787,
        cdekStatus: "12, Москва",
        cdekStatusCode: "12",
        statusDate: now - 9 * 86_400_000,
      },
      {
        leadId: 3,
        name: "C",
        trackcode: "333",
        statusId: 30999157,
        pipelineId: 2217028,
        cdekStatus: "4/20, Москва",
        cdekStatusCode: "4/20",
        statusDate: now - 5 * 86_400_000,
      },
    ];

    expect(filterHangsLeads(leads, DEFAULT_HANGS_UI_SETTINGS, now).map((l) => l.leadId)).toEqual([2, 3]);
    expect(
      filterHangsLeads(leads, { thresholdDays: 3, amoStatuses: [30999157], cdekStatuses: ["4"] }, now).map(
        (l) => l.leadId,
      ),
    ).toEqual([3]);
  });

  test("validates API payloads and localStorage settings", () => {
    expect(validHangsUiSettings(DEFAULT_HANGS_UI_SETTINGS)).toBe(true);
    expect(validHangsUiSettings({ thresholdDays: -1, amoStatuses: [12601911], cdekStatuses: [] })).toBe(false);
    expect(validHangsUiSettings({ thresholdDays: 3, amoStatuses: [], cdekStatuses: [] })).toBe(false);

    expect(
      validHangsCheckResponse({
        checkedAt: 1000,
        amoDomain: "gerda.amocrm.ru",
        skippedWithoutDate: 1,
        leads: [],
        skippedLeads: [
          {
            leadId: 9,
            name: "Сделка без даты",
            trackcode: "999",
            statusId: 12601911,
            pipelineId: 311787,
            cdekStatus: "без даты",
            cdekStatusCode: "",
          },
        ],
      }),
    ).toBe(true);
    expect(
      validHangsCheckResponse({
        checkedAt: 1000,
        amoDomain: "gerda.amocrm.ru",
        skippedWithoutDate: 0,
        leads: [],
      }),
    ).toBe(false);
    expect(validHangsCheckResponse({ checkedAt: "bad" })).toBe(false);

    expect(
      validHangsSettingsResponse({
        settings: {
          enabled: true,
          cron: "45 9 * * *",
          thresholdDays: 3,
          amoStatuses: [12601911, 30999157],
          cdekStatuses: [],
          chatIds: ["123"],
        },
        nextRunAt: 2000,
        lastRun: null,
      }),
    ).toBe(true);
  });

  test("amoCRM status presets do not include the Delivery status", () => {
    expect(AMO_STATUS_PRESETS.map((item) => item.id)).toEqual([12601911, 30999157, 12470895]);
  });

  test("watchlist toggles leads, keeps undated leads, and validates stored snapshots", () => {
    const datedLead = {
      leadId: 1,
      name: "A",
      trackcode: "111",
      statusId: 12601911,
      pipelineId: 311787,
      cdekStatus: "3, Москва",
      cdekStatusCode: "3",
      statusDate: 1_800_000_000_000,
    };
    const undatedLead = {
      leadId: 2,
      name: "B",
      trackcode: "222",
      statusId: 30999157,
      pipelineId: 2217028,
      cdekStatus: "без даты",
      cdekStatusCode: "",
    };

    const withDated = toggleHangsWatchlist([], datedLead);
    expect(withDated).toEqual([datedLead]);

    const withBoth = toggleHangsWatchlist(withDated, undatedLead);
    expect(withBoth).toEqual([datedLead, { ...undatedLead, statusDate: null }]);

    expect(toggleHangsWatchlist(withBoth, datedLead)).toEqual([{ ...undatedLead, statusDate: null }]);

    expect(validHangsWatchlist(withBoth)).toBe(true);
    expect(validHangsWatchlist([{ leadId: 3 }])).toBe(false);
    expect(validHangsWatchlist("bad")).toBe(false);
  });
});
