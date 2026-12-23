import type { Amo } from "@shevernitskiy/amo";

export type RequestUpdateLead = Parameters<Amo["lead"]["updateLeadById"]>[1];
export type ResponseGetLeads = Awaited<ReturnType<Amo["lead"]["getLeads"]>>;
export type RequestAddNote = Parameters<Amo["note"]["addNotes"]>[1][number];
export type ResponseGetContactById = Awaited<ReturnType<Amo["contact"]["getContactById"]>>;
export type ResponseGetLeadById = Awaited<ReturnType<Amo["lead"]["getLeadById"]>>;
export type RequestAddComplex = Parameters<Amo["lead"]["addComplex"]>[0][number];
export type RequestAddCatalogElement = Parameters<Amo["catalog"]["addCatalogElements"]>[1][number];
export type RequestUpdateCatalogElement = Parameters<Amo["catalog"]["updateCatalogElements"]>[1][number];
