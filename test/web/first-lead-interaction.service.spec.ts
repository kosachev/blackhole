import { describe, expect, mock, test } from "bun:test";
import { AMO } from "../../src/amo/amo.constants";
import type { AmoService } from "../../src/amo/amo.service";
import type { UtmService } from "../../src/analytics/utm.service";
import { FirstLeadInteractionService } from "../../src/web/first-lead-interaction.service";

describe("FirstLeadInteractionService", () => {
  for (const userId of [AMO.USER.MANAGER1, AMO.USER.MANAGER2, AMO.USER.MANAGER3, AMO.USER.ADMIN, 999]) {
    test(`sets responsible only for a configured manager: ${userId}`, async () => {
      const updateLeadById = mock(async (_id: number, _data: unknown) => {});
      const addNotes = mock(async (_entity: string, _notes: unknown) => {});
      const updateContactById = mock(async (_id: number, _data: unknown) => {});
      const amo = { client: {
        lead: { updateLeadById },
        contact: { updateContactById },
        note: { addNotes },
      } } as unknown as AmoService;
      const service = new FirstLeadInteractionService(amo, {} as UtmService);
      await service.handler({
        leadId: 100,
        contactId: 200,
        userId,
        userName: "Test manager",
        dateCreate: Date.now() - 60_000,
        channel: "unknown",
      });
      expect(updateLeadById).toHaveBeenCalledTimes(1);
      const update = updateLeadById.mock.calls[0][1];
      if (userId === AMO.USER.ADMIN || userId === 999) {
        expect(update).not.toHaveProperty("responsible_user_id");
        expect(updateContactById).not.toHaveBeenCalled();
      } else {
        expect(update).toHaveProperty("responsible_user_id", userId);
        expect(updateContactById).toHaveBeenCalledTimes(1);
        expect(updateContactById).toHaveBeenCalledWith(200, { responsible_user_id: userId });
      }
      expect(update).toHaveProperty("custom_fields_values");
      expect(addNotes).toHaveBeenCalledTimes(1);
    });
  }

  test("supports requests without a contact ID", async () => {
    const updateLeadById = mock(async () => {});
    const updateContactById = mock(async () => {});
    const amo = { client: {
      lead: { updateLeadById },
      contact: { updateContactById },
      note: { addNotes: mock(async () => {}) },
    } } as unknown as AmoService;
    await new FirstLeadInteractionService(amo, {} as UtmService).handler({
      leadId: 100,
      userId: AMO.USER.MANAGER1,
      userName: "Test manager",
      dateCreate: Date.now() - 60_000,
      channel: "unknown",
    });
    expect(updateLeadById).toHaveBeenCalledTimes(1);
    expect(updateContactById).not.toHaveBeenCalled();
  });

  for (const contactId of [0, -1, 1.5, NaN, Infinity, "200", null]) {
    test(`rejects invalid contact ID before updating amoCRM: ${contactId}`, async () => {
      const updateLeadById = mock(async () => {});
      const amo = { client: { lead: { updateLeadById } } } as unknown as AmoService;
      const service = new FirstLeadInteractionService(amo, {} as UtmService);
      await expect(service.handler({
        leadId: 100,
        contactId: contactId as number,
        userId: AMO.USER.MANAGER1,
        userName: "Test manager",
        dateCreate: Date.now() - 60_000,
        channel: "unknown",
      })).rejects.toThrow("Invalid contactId");
      expect(updateLeadById).not.toHaveBeenCalled();
    });
  }

  test("adds the note to the contact when leadId equals contactId and no lead exists", async () => {
    const updateLeadById = mock(async () => {});
    const updateContactById = mock(async () => {});
    const addNotes = mock(
      async (_entity: string, _notes: { entity_id: number; note_type: string }[]) => {},
    );
    const getLeadById = mock(async () => null);
    const getContactById = mock(async () => ({ id: 200 }));
    const amo = { client: {
      lead: { updateLeadById, getLeadById },
      contact: { updateContactById, getContactById },
      note: { addNotes },
    } } as unknown as AmoService;
    const service = new FirstLeadInteractionService(amo, {} as UtmService);
    await service.handler({
      leadId: 200,
      contactId: 200,
      userId: AMO.USER.MANAGER1,
      userName: "Test manager",
      dateCreate: Date.now() - 60_000,
      channel: "unknown",
    });
    expect(getLeadById).toHaveBeenCalledTimes(1);
    expect(getContactById).toHaveBeenCalledTimes(1);
    expect(updateLeadById).not.toHaveBeenCalled();
    expect(updateContactById).toHaveBeenCalledWith(200, { responsible_user_id: AMO.USER.MANAGER1 });
    expect(addNotes).toHaveBeenCalledTimes(1);
    expect(addNotes.mock.calls[0][0]).toBe("contacts");
    expect(addNotes.mock.calls[0][1]).toHaveLength(1);
    expect(addNotes.mock.calls[0][1][0]).toMatchObject({ entity_id: 200, note_type: "common" });
  });

  test("keeps the lead target when leadId equals contactId and the lead exists", async () => {
    const updateLeadById = mock(async () => {});
    const addNotes = mock(
      async (_entity: string, _notes: { entity_id: number; note_type: string }[]) => {},
    );
    const getLeadById = mock(async () => ({ id: 200 }));
    const getContactById = mock(async () => ({ id: 200 }));
    const amo = { client: {
      lead: { updateLeadById, getLeadById },
      contact: { updateContactById: mock(async () => {}), getContactById },
      note: { addNotes },
    } } as unknown as AmoService;
    const service = new FirstLeadInteractionService(amo, {} as UtmService);
    await service.handler({
      leadId: 200,
      contactId: 200,
      userId: AMO.USER.MANAGER1,
      userName: "Test manager",
      dateCreate: Date.now() - 60_000,
      channel: "unknown",
    });
    expect(updateLeadById).toHaveBeenCalledTimes(1);
    expect(getContactById).not.toHaveBeenCalled();
    expect(addNotes.mock.calls[0][0]).toBe("leads");
    expect(addNotes.mock.calls[0][1][0]).toMatchObject({ entity_id: 200, note_type: "common" });
  });

  test("aborts before updating amoCRM when neither lead nor contact exists for a shared id", async () => {
    const updateLeadById = mock(async () => {});
    const addNotes = mock(async () => {});
    const amo = { client: {
      lead: { updateLeadById, getLeadById: mock(async () => null) },
      contact: { updateContactById: mock(async () => {}), getContactById: mock(async () => null) },
      note: { addNotes },
    } } as unknown as AmoService;
    const service = new FirstLeadInteractionService(amo, {} as UtmService);
    await expect(service.handler({
      leadId: 200,
      contactId: 200,
      userId: AMO.USER.MANAGER1,
      userName: "Test manager",
      dateCreate: Date.now() - 60_000,
      channel: "unknown",
    })).rejects.toThrow("Lead and contact not found");
    expect(updateLeadById).not.toHaveBeenCalled();
    expect(addNotes).not.toHaveBeenCalled();
  });

  test("assigns the contact to a manager and notes the contact for an explicit contacts request", async () => {
    const updateLeadById = mock(async () => {});
    const updateContactById = mock(async () => {});
    const addNotes = mock(
      async (_entity: string, _notes: { entity_id: number; note_type: string }[]) => {},
    );
    const getLeadById = mock(async () => ({ id: 200 }));
    const getContactById = mock(async () => ({ id: 200 }));
    const amo = { client: {
      lead: { updateLeadById, getLeadById },
      contact: { updateContactById, getContactById },
      note: { addNotes },
    } } as unknown as AmoService;
    const service = new FirstLeadInteractionService(amo, {} as UtmService);
    await service.handler({
      leadId: 200,
      contactId: 200,
      entityType: "contacts",
      userId: AMO.USER.MANAGER2,
      userName: "Test manager",
      dateCreate: Date.now() - 60_000,
      channel: "unknown",
    });
    expect(getLeadById).not.toHaveBeenCalled();
    expect(getContactById).not.toHaveBeenCalled();
    expect(updateLeadById).not.toHaveBeenCalled();
    expect(updateContactById).toHaveBeenCalledWith(200, { responsible_user_id: AMO.USER.MANAGER2 });
    expect(addNotes.mock.calls[0][0]).toBe("contacts");
    expect(addNotes.mock.calls[0][1][0]).toMatchObject({ entity_id: 200, note_type: "common" });
  });

  test("assigns the contact by leadId when an explicit contacts request has no contactId", async () => {
    const updateContactById = mock(async () => {});
    const addNotes = mock(async () => {});
    const amo = { client: {
      lead: { updateLeadById: mock(async () => {}) },
      contact: { updateContactById },
      note: { addNotes },
    } } as unknown as AmoService;
    const service = new FirstLeadInteractionService(amo, {} as UtmService);
    await service.handler({
      leadId: 200,
      entityType: "contacts",
      userId: AMO.USER.MANAGER3,
      userName: "Test manager",
      dateCreate: Date.now() - 60_000,
      channel: "unknown",
    });
    expect(updateContactById).toHaveBeenCalledWith(200, { responsible_user_id: AMO.USER.MANAGER3 });
    expect(addNotes).toHaveBeenCalledTimes(1);
  });

  test("rejects an invalid entityType before updating amoCRM", async () => {
    const updateLeadById = mock(async () => {});
    const amo = { client: { lead: { updateLeadById } } } as unknown as AmoService;
    const service = new FirstLeadInteractionService(amo, {} as UtmService);
    await expect(service.handler({
      leadId: 100,
      entityType: "companies" as never,
      userId: AMO.USER.MANAGER1,
      userName: "Test manager",
      dateCreate: Date.now() - 60_000,
      channel: "unknown",
    })).rejects.toThrow("Invalid entityType");
    expect(updateLeadById).not.toHaveBeenCalled();
  });

  for (const leadId of [0, -1, 1.5, NaN, Infinity, "100", null]) {
    test(`rejects invalid lead ID before updating amoCRM: ${leadId}`, async () => {
      const updateLeadById = mock(async () => {});
      const amo = { client: { lead: { updateLeadById } } } as unknown as AmoService;
      const service = new FirstLeadInteractionService(amo, {} as UtmService);
      await expect(service.handler({
        leadId: leadId as number,
        userId: AMO.USER.MANAGER1,
        userName: "Test manager",
        dateCreate: Date.now() - 60_000,
        channel: "unknown",
      })).rejects.toThrow("Invalid leadId");
      expect(updateLeadById).not.toHaveBeenCalled();
    });
  }
});
