import { AMO } from "../../src/amo/amo.constants";

declare global {
  interface Window {
    AMOCRM: any;
  }
}

export function card(): any {
  return window.AMOCRM.data.current_card;
}

export function CFV(field_id: number): JQuery<HTMLElement> {
  return $(`input[name="CFV[${field_id}]"]`);
}

export function fieldValue(field_id: number): string {
  const value = window.AMOCRM?.data?.current_card?.model?.attributes?.[`CFV[${field_id}]`];
  if (value !== undefined && value !== null) return value.toString();
  return CFV(field_id).val()?.toString() ?? "";
}

export function validateIndexCf(): boolean {
  const index = fieldValue(AMO.CUSTOM_FIELD.INDEX);
  return !(!index || isNaN(Number(index)) || Number(index) > 999999 || Number(index) < 100000);
}

export function validatePVZCf(): boolean {
  return fieldValue(AMO.CUSTOM_FIELD.PVZ).length > 0;
}

export function deliveryType(): string {
  return $(`div[data-id="${AMO.CUSTOM_FIELD.DELIVERY_TYPE}"] > div > div > button`).text().trim();
}

export function deliveryTariff(): string {
  return $(`div[data-id="${AMO.CUSTOM_FIELD.DELIVERY_TARIFF}"] > div > div > button`).text().trim();
}

export function contactId(): JQuery<HTMLElement> {
  return $(`input[name="ID"]`);
}

export function responsibleId(): JQuery<HTMLElement> {
  return $(`input[name="lead[MAIN_USER]"]`);
}

export function mainUserId(): string {
  const main_user = window.AMOCRM?.data?.current_card?.main_user;
  if (main_user !== undefined && main_user !== null) return main_user.toString();
  return responsibleId().val()?.toString() ?? "";
}


export function tags(): number[] {
  return $("#add_tags li.js-multisuggest-item")
    .map((_, el) => Number($(el).attr("data-id")))
    .get()
    .filter((id) => !isNaN(id));
}

export type Good = {
  id: number;
  name: string;
  quantity: number;
  price: number;
  weight?: number;
  sku?: string;
};

export async function leadGoods(lead_id: number): Promise<Good[]> {
  const res = await amoAjax(
    `leads/${lead_id}/catalog/${AMO.CATALOG.GOODS}/elements?before_id=0&before_created_at=0&limit=50&with=catalog_element`,
    `${lead_id}?tab_id=${AMO.CATALOG.GOODS}`,
  );

  if (!res.ok) {
    console.error("Unable to fethc goods from lead", lead_id);
    return [];
  }
  if (res.status === 204) return []; // no goods in lead
  const data = await res.json();

  return data._embedded.links.map((item) => ({
    id: item.to_entity_id,
    name: item._embedded.catalog_element.name,
    quantity: item.metadata.quantity,
    price: +item._embedded.catalog_element.custom_fields.find(
      (field) => field.id === AMO.CATALOG.CUSTOM_FIELD.PRICE,
    )?.values[0].value,
    weight: strToNumOrUndefined(
      item._embedded.catalog_element.custom_fields.find(
        (field) => field.id === AMO.CATALOG.CUSTOM_FIELD.WEIGHT,
      )?.values[0].value,
    ),
    sku: item._embedded.catalog_element.custom_fields.find(
      (field) => field.id === AMO.CATALOG.CUSTOM_FIELD.SKU,
    )?.values[0].value,
  }));
}

function strToNumOrUndefined(str?: string): number | undefined {
  if (!str) return undefined;
  const num = Number(str);
  if (isNaN(num)) return undefined;
  return num;
}

export function leadDiscount(price: number): number {
  let abs_discount = 0;
  let discount = $('div[data-id="1376070"]').find("button").text().trim() ?? "0";

  if (discount === "Выбрать") {
    discount = "0";
  }

  if (discount.includes("%")) {
    abs_discount = price * (+discount.replace("%", "") / 100);
  } else {
    abs_discount = +discount;
  }

  return abs_discount;
}

export async function setLeadPrice(
  lead_id: number,
  pipeline_id: number | string,
  status_id: number | string,
  price: number | string,
) {
  const form = new FormData();
  form.append("lead[PRICE]", price.toString());
  form.append("lead[STATUS]", status_id.toString());
  form.append("lead[PIPELINE_ID]", pipeline_id.toString());
  form.append("ID", lead_id.toString());

  return setLeadFields(lead_id, form);
}

export async function setLeadFields(lead_id: number, form: FormData) {
  return amoAjax("leads/detail/", lead_id, form);
}

function amoAjax(path: string, lead: number | string, body?: FormData | URLSearchParams) {
  return fetch(`https://gerda.amocrm.ru/ajax/${path}`, {
    method: body ? "POST" : "GET",
    body,
    headers: {
      Accept: "application/json, text/javascript, */*; q=0.01",
      Referer: `https://gerda.amocrm.ru/leads/detail/${lead}`,
      "X-Requested-With": "XMLHttpRequest",
    },
  });
}

// amoCRM list action, scoped to a single explicit ID. Never submit the current list filter.
export async function deleteAmoEntity(source: number, entity: "contacts" | "leads", id: number) {
  if (!Number.isSafeInteger(id) || id <= 0 || (entity === "leads" && id !== source)) {
    throw new Error("Неверный ID записи");
  }
  const action = async (method: "set" | "status", params: URLSearchParams) => {
    const url = `v1/multiactions/${method}`;
    const res = method === "set" ? await amoAjax(url, source, params)
      : await amoAjax(`${url}?${params}`, source);
    if (!res.ok) throw new Error(`http_${res.status}`);
    const json = await res.json();
    const body = json?.response ?? json;
    const result = body?.multiactions?.[method];
    if (json?.error || body?.error || result?.data?.length !== 1 || Object.keys(result.errors ?? {}).length) {
      throw new Error("rejected");
    }
    return result.data[0];
  };

  const prefix = "request[multiactions][add][0]";
  const { job_id } = await action("set", new URLSearchParams({
    [`${prefix}[entity_type]`]: entity === "contacts" ? "1" : "2",
    [`${prefix}[multiaction_type]`]: "4",
    [`${prefix}[data][data][ACTION]`]: "DELETE",
    [`${prefix}[ids][]`]: String(id),
  }));
  if (!job_id) throw new Error("no_job");
  for (let i = 0; i < 10; i++) {
    if (i) await new Promise((resolve) => setTimeout(resolve, 3000));
    const job = await action("status", new URLSearchParams({
      "request[multiactions][status][0][job_id]": String(job_id),
    }));
    if (job.job_id != null && String(job.job_id) !== String(job_id)) break;
    if (job.status === 1 || job.status === 2) continue;
    if (job.status === 3 && Number(job.total) === 1 && Number(job.processed_count) === 1 &&
        !Object.keys(job.errors ?? {}).length) return;
    break;
  }
  throw new Error("unconfirmed");
}

export const BACKEND_BASE_URL = process.env.BACKEND_BASE;
