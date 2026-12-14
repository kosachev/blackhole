import { AMO } from "../../../src/amo/amo.constants";
import { BACKEND_BASE_URL, CFV, fieldValue, setLeadFields } from "../common";
import { Modal } from "./modal";

type Query = {
  lead_id: number;
  query: string;
};

type SanitizedAddress = {
  index: string;
  city: string;
  street: string;
  building: string;
  flat: string;
};

import { Plugin } from "./plugin";

export class AddressSanitizer extends Plugin {
  readonly BACKEND_URL = `${BACKEND_BASE_URL}/web/address_sanitizer`;
  private modal: Modal;

  constructor(lead_id: number) {
    super(lead_id);
    console.debug("ADDRESS SANITIZER LOADED", lead_id);

    this.modal = new Modal("address_sanitizer", {
      title: "🚩 Разбор адреса",
      width: 700,
    });

    $(`div[data-id=${AMO.CUSTOM_FIELD.CITY}] > div`)
      .first()
      .append(
        `<span id="address_sanitizer_trigger" style="margin-left: 5px; cursor: pointer">⟳</span>`,
      );

    CFV(AMO.CUSTOM_FIELD.CITY).on("input", this.render);
    CFV(AMO.CUSTOM_FIELD.CITY).on("change", this.render);
    this.render();
    $("#address_sanitizer_trigger").on("click", async () => await this.modalCreate());
  }

  destructor() {
    console.debug("ADDRESS SANITIZER DESTRUCTOR", this.lead_id);

    CFV(AMO.CUSTOM_FIELD.CITY).off("input");
    CFV(AMO.CUSTOM_FIELD.CITY).off("change");
  }

  style() {
    return /*css*/ `
        ${this.modal.id} .table {
          display: grid;
          grid-template-columns: 80px 1fr 1fr;
          border: 0.8px solid #c5c5c5;
          width: 100%;
        }

        ${this.modal.id} .cell {
          border: 0.8px solid #c5c5c5;
          padding: 6px;
          text-align: center;
        }

        ${this.modal.id} .cell.bold {
          font-weight: bold;
        }

        ${this.modal.id} .cell input {
          text-align: center;
        }
      `;
  }

  render() {
    if (
      fieldValue(AMO.CUSTOM_FIELD.CITY) === "" ||
      fieldValue(AMO.CUSTOM_FIELD.CITY) === null ||
      fieldValue(AMO.CUSTOM_FIELD.CITY) === undefined
    ) {
      $("#address_sanitizer_trigger").css("display", "none").css("color", "");
    } else {
      $("#address_sanitizer_trigger").css("display", "inherit");
    }
  }

  async modalCreate() {
    this.modal.create(/*html*/ `
       <div class="table">
        <div class="cell bold">Индекс</div>
        <div class="cell">${fieldValue(AMO.CUSTOM_FIELD.INDEX) ?? ""}</div>
        <div class="cell">
          <input type="text" placeholder="..." id="address_sanitizer_index" />
        </div>
        <div class="cell bold">Город</div>
        <div class="cell">${fieldValue(AMO.CUSTOM_FIELD.CITY) ?? ""}</div>
        <div class="cell">
          <input type="text" placeholder="..." id="address_sanitizer_city" />
        </div>
        <div class="cell bold">Улица</div>
        <div class="cell">${fieldValue(AMO.CUSTOM_FIELD.STREET) ?? ""}</div>
        <div class="cell">
          <input type="text" placeholder="..." id="address_sanitizer_street" />
        </div>
        <div class="cell bold">Дом</div>
        <div class="cell">${fieldValue(AMO.CUSTOM_FIELD.BUILDING) ?? ""}</div>
        <div class="cell">
          <input type="text" placeholder="..." id="address_sanitizer_building" />
        </div>
        <div class="cell bold">Квартира</div>
        <div class="cell">${fieldValue(AMO.CUSTOM_FIELD.FLAT) ?? ""}</div>
        <div class="cell">
          <input type="text" placeholder="..." id="address_sanitizer_flat" />
        </div>
      </div>`);

    $(`${this.modal.id} input`).on("input", () => this.validateData());
    this.modal.onSubmit("Обновить сделку", () => this.updateLeadData());

    await this.modalUpdate();
  }

  async modalUpdate() {
    try {
      this.modal.loading = true;
      const { index, city, street, building, flat } = await this.sendRequest();
      this.modal.loading = false;

      $("#address_sanitizer_index").val(index);
      $("#address_sanitizer_city").val(city);
      $("#address_sanitizer_street").val(street);
      $("#address_sanitizer_building").val(building);
      $("#address_sanitizer_flat").val(flat);

      this.validateData();
    } catch (error) {
      this.modal.loading = false;
      this.modal.error("ОШИБКА БЭКЭНДА");
      console.error("ADDRESS SANITIZER ERROR", error);
    }
  }

  validateData() {
    const index = $("#address_sanitizer_index").val() as string;
    const city = $("#address_sanitizer_city").val() as string;
    const street = $("#address_sanitizer_street").val() as string;
    const building = $("#address_sanitizer_building").val() as string;
    const flat = $("#address_sanitizer_flat").val() as string;

    if (
      (index && index.length > 0) ||
      (city && city.length > 0) ||
      (street && street.length > 0) ||
      (building && building.length > 0) ||
      (flat && flat.length > 0)
    ) {
      this.modal.submitActive();
    } else {
      this.modal.submitInactive();
    }
  }

  async updateLeadData() {
    const index = $("#address_sanitizer_index").val() as string;
    const city = $("#address_sanitizer_city").val() as string;
    const street = $("#address_sanitizer_street").val() as string;
    const building = $("#address_sanitizer_building").val() as string;
    const flat = $("#address_sanitizer_flat").val() as string;

    const form = new FormData();
    if (index?.length > 0) form.append(`CFV[${AMO.CUSTOM_FIELD.INDEX}]`, index);
    if (city?.length > 0) form.append(`CFV[${AMO.CUSTOM_FIELD.CITY}]`, city);
    if (street?.length > 0) form.append(`CFV[${AMO.CUSTOM_FIELD.STREET}]`, street);
    if (building?.length > 0) form.append(`CFV[${AMO.CUSTOM_FIELD.BUILDING}]`, building);
    if (flat?.length > 0) form.append(`CFV[${AMO.CUSTOM_FIELD.FLAT}]`, flat);
    form.append(
      `lead[STATUS]`,
      $("div#card_status_view_mode[data-status-id]").attr("data-status-id"),
    );
    form.append(`lead[PIPELINE_ID]`, $('input[name="lead[PIPELINE_ID]"]').attr("value"));
    form.append(`ID`, this.lead_id.toString());

    console.debug("UPDATE LEAD DATA", form);

    try {
      const res = await setLeadFields(this.lead_id, form);
      this.modal.operationResult(res.ok ? "✔ УСПЕШНО" : "✘ ОШИБКА АМО");
    } catch (error) {
      this.modal.operationResult("✘ ОШИБКА АМО");
      console.error("ADDRESS SANITIZER ERROR", error);
    }

    setTimeout(this.modal.close, 1000);
  }

  async sendRequest(): Promise<SanitizedAddress> {
    let query = fieldValue(AMO.CUSTOM_FIELD.CITY) as string;
    if (fieldValue(AMO.CUSTOM_FIELD.STREET)) query += `, ${fieldValue(AMO.CUSTOM_FIELD.STREET)}`;
    if (fieldValue(AMO.CUSTOM_FIELD.BUILDING)) query += `, ${fieldValue(AMO.CUSTOM_FIELD.BUILDING)}`;
    if (fieldValue(AMO.CUSTOM_FIELD.FLAT)) query += `, кв ${fieldValue(AMO.CUSTOM_FIELD.FLAT)}`;
    if (fieldValue(AMO.CUSTOM_FIELD.INDEX)) query += `, ${fieldValue(AMO.CUSTOM_FIELD.INDEX)}`;

    const data: Query = {
      lead_id: this.lead_id,
      query,
    };

    console.debug("SEND ADDRESS SANITIZER REQUEST", data);

    try {
      const res = await fetch(this.BACKEND_URL, {
        method: "POST",
        headers: { "Content-type": "application/json" },
        body: JSON.stringify(data),
      });

      if (!res.ok) {
        throw Error("ADDRESS SANITIZER ERROR, failed to get data from backend");
      }

      return await res.json();
    } catch (err) {
      console.error("ADDRESS SANITIZER ERROR", err);
      throw Error("ADDRESS SANITIZER ERROR, failed to get data from backend", err);
    }
  }
}
