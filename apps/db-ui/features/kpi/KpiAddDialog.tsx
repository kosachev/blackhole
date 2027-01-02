import { useEffect, useRef, useState } from "preact/hooks";

import { BusyButton } from "../../../shared/components/BusyButton";
import { useConfirm } from "../../../shared/components/ConfirmProvider";
import { Dialog } from "../../../shared/components/Dialog";
import { CloseIcon } from "../../../shared/components/Icons";
import { useToast } from "../../../shared/components/ToastProvider";
import { money, mskToday } from "../../../shared/lib/format";
import { type ApiClient, StaleSessionError, UnauthorizedError } from "../../api";
import type { KpiFilters } from "../../state/url";
import type { KnownManager, KnownStage } from "./helpers";
import {
  formatMskDateTimeLocal,
  managerStorageValue,
  normalizeLeadId,
  parseMskDateTimeLocal,
  type Settings,
} from "./kpi";

export type KpiAddDialogProps = {
  open: boolean;
  managers: KnownManager[];
  stages: KnownStage[];
  settings: Settings;
  filters: KpiFilters;
  detailManager: string;
  detailStage: string;
  api: ApiClient;
  onClose: () => void;
  onCreated: (createdId: number | null) => Promise<void>;
};

export function KpiAddDialog({
  open,
  managers,
  stages,
  settings,
  filters,
  detailManager,
  detailStage,
  api,
  onClose,
  onCreated,
}: KpiAddDialogProps) {
  const confirm = useConfirm();
  const toast = useToast();

  const [leadInput, setLeadInput] = useState("");
  const [responsible, setResponsible] = useState("");
  const [stage, setStage] = useState("");
  const [reached, setReached] = useState("");
  const [created, setCreated] = useState("");
  const [priceInput, setPriceInput] = useState("");
  const [statusUser, setStatusUser] = useState("");
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const leadRef = useRef<HTMLInputElement>(null);
  const respRef = useRef<HTMLSelectElement>(null);
  const stageRef = useRef<HTMLSelectElement>(null);
  const reachedRef = useRef<HTMLInputElement>(null);
  const createdRef = useRef<HTMLInputElement>(null);
  const priceRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setError("");
    setDirty(false);
    setLeadInput("");
    setPriceInput("");
    setStatusUser("");

    const preferredMgr = detailManager || filters.manager;
    if (preferredMgr) {
      setResponsible(managerStorageValue(preferredMgr, settings));
    } else {
      const firstNonAdmin = managers.find((m) => m.alias !== "Admin") ?? managers[0];
      setResponsible(firstNonAdmin ? managerStorageValue(firstNonAdmin.id, settings) : "");
    }

    if (detailStage && stages.some((s) => s.id === detailStage)) {
      setStage(detailStage);
    } else {
      setStage(stages[0]?.id ?? "");
    }

    const curDay = mskToday();
    const defaultDt =
      curDay >= filters.from && curDay <= filters.to
        ? formatMskDateTimeLocal(Math.floor(Date.now() / 1000))
        : `${filters.to}T12:00`;
    setReached(defaultDt);
    setCreated(defaultDt);
  }, [open, detailManager, detailStage, filters.from, filters.to, filters.manager, managers, stages, settings]);

  async function requestClose() {
    if (dirty) {
      const ok = await confirm({
        title: "Закрыть без сохранения?",
        body: "Введённые данные новой записи KPI будут потеряны.",
        okLabel: "Закрыть",
        danger: true,
      });
      if (!ok) return;
    }
    setDirty(false);
    onClose();
  }

  async function handleSubmit(e: Event) {
    e.preventDefault();
    if (saving) return;

    const leadId = normalizeLeadId(leadInput);
    const responsibleUser = responsible.trim();
    const kpiType = stage.trim();
    const kpiReachedAt = parseMskDateTimeLocal(reached);
    const leadCreatedAt = parseMskDateTimeLocal(created);
    const priceRaw = priceInput.trim();
    const statusUserVal = statusUser.trim();

    if (!leadId || leadId.length > 64) {
      setError("Укажите ID сделки или ссылку amoCRM.");
      leadRef.current?.focus();
      return;
    }
    if (!responsibleUser) {
      setError("Выберите ответственного.");
      respRef.current?.focus();
      return;
    }
    if (!kpiType) {
      setError("Выберите этап.");
      stageRef.current?.focus();
      return;
    }
    if (kpiReachedAt === null) {
      setError("Укажите корректное время KPI (МСК).");
      reachedRef.current?.focus();
      return;
    }
    if (leadCreatedAt === null) {
      setError("Укажите корректную дату создания сделки (МСК).");
      createdRef.current?.focus();
      return;
    }
    if (kpiReachedAt < leadCreatedAt) {
      setError("Время KPI не может быть раньше даты создания сделки.");
      reachedRef.current?.focus();
      return;
    }

    let price: number | undefined;
    if (priceRaw !== "") {
      const parsed = Number(priceRaw);
      if (!Number.isFinite(parsed) || parsed < 0) {
        setError("Сумма сделки должна быть неотрицательным числом.");
        priceRef.current?.focus();
        return;
      }
      price = parsed;
    }

    setSaving(true);
    setError("");
    try {
      const payload: Record<string, unknown> = { leadId, responsibleUser, kpiType, kpiReachedAt, leadCreatedAt };
      if (price !== undefined) payload.price = price;
      if (statusUserVal) payload.statusUser = statusUserVal;

      const createdRes = await api.fetchJson<{ id?: unknown }>("/web/db_ui/kpi", {
        method: "POST",
        body: payload,
        httpErrorMessage: (s) => `Не удалось добавить запись (HTTP ${s}).`,
      });
      const createdId = typeof createdRes?.id === "number" ? createdRes.id : null;
      setDirty(false);
      onClose();
      await onCreated(createdId);
    } catch (err) {
      if (err instanceof UnauthorizedError) {
        setDirty(false);
        onClose();
        return;
      }
      if (err instanceof StaleSessionError) return;
      const message = err instanceof Error ? err.message : "Не удалось добавить запись.";
      setError(message);
      toast(message, "err");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog
      open={open}
      onRequestClose={() => void requestClose()}
      className="modal"
      ariaLabelledBy="kpi-add-title"
      initialFocusRef={leadRef}
    >
      <div class="modal-head">
        <h2 id="kpi-add-title">Добавить запись KPI</h2>
        <button
          type="button"
          class="btn-ghost btn-sm icon-only"
          aria-label="Закрыть окно"
          onClick={() => void requestClose()}
        >
          <CloseIcon />
        </button>
      </div>
      <form class="modal-form" novalidate onSubmit={(e) => void handleSubmit(e)}>
        <div class="modal-body">
          {error ? (
            <p class="alert alert-danger" role="alert">
              {error}
            </p>
          ) : null}
          <label class="field">
            <span>ID сделки (или ссылка amoCRM)</span>
            <input
              ref={leadRef}
              type="text"
              placeholder="12345678"
              autocomplete="off"
              required
              value={leadInput}
              onInput={(e) => {
                setLeadInput(e.currentTarget.value);
                setDirty(true);
              }}
            />
          </label>
          <div class="modal-grid">
            <label class="field">
              <span>Ответственный</span>
              <select
                ref={respRef}
                required
                value={responsible}
                onChange={(e) => {
                  setResponsible(e.currentTarget.value);
                  setDirty(true);
                }}
              >
                {managers.map((m) => {
                  const val = managerStorageValue(m.id, settings);
                  const label = m.name === m.id ? m.id : `${m.name} (${m.id})`;
                  return (
                    <option key={m.id} value={val}>
                      {label}
                    </option>
                  );
                })}
              </select>
            </label>
            <label class="field">
              <span>Этап</span>
              <select
                ref={stageRef}
                required
                value={stage}
                onChange={(e) => {
                  setStage(e.currentTarget.value);
                  setDirty(true);
                }}
              >
                {stages.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.rate === null ? `${s.name} (без ставки)` : `${s.name} (${money(s.rate)} ₽)`}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div class="modal-grid">
            <label class="field">
              <span>Время KPI (МСК)</span>
              <input
                ref={reachedRef}
                type="datetime-local"
                required
                value={reached}
                onInput={(e) => {
                  setReached(e.currentTarget.value);
                  setDirty(true);
                }}
              />
            </label>
            <label class="field">
              <span class="field-label-row">
                <span>Создана (МСК)</span>
                <button
                  type="button"
                  class="btn-link"
                  onClick={() => {
                    setCreated(reached);
                    setDirty(true);
                  }}
                >
                  Как KPI
                </button>
              </span>
              <input
                ref={createdRef}
                type="datetime-local"
                required
                value={created}
                onInput={(e) => {
                  setCreated(e.currentTarget.value);
                  setDirty(true);
                }}
              />
            </label>
          </div>
          <div class="modal-grid">
            <label class="field">
              <span>
                Сумма сделки, ₽ <span class="muted small">(необязательно)</span>
              </span>
              <input
                ref={priceRef}
                type="number"
                min="0"
                step="0.01"
                placeholder="Например, 15000"
                value={priceInput}
                onInput={(e) => {
                  setPriceInput(e.currentTarget.value);
                  setDirty(true);
                }}
              />
            </label>
            <label class="field">
              <span>
                Изменил статус <span class="muted small">(необязательно)</span>
              </span>
              <select
                value={statusUser}
                onChange={(e) => {
                  setStatusUser(e.currentTarget.value);
                  setDirty(true);
                }}
              >
                <option value="">Не указан</option>
                {managers.map((m) => {
                  const val = managerStorageValue(m.id, settings);
                  const label = m.name === m.id ? m.id : `${m.name} (${m.id})`;
                  return (
                    <option key={m.id} value={val}>
                      {label}
                    </option>
                  );
                })}
              </select>
            </label>
          </div>
        </div>
        <div class="modal-foot">
          <button type="button" class="btn-sm" onClick={() => void requestClose()}>
            Отмена
          </button>
          <BusyButton type="submit" class="btn-primary btn-sm" busy={saving} busyLabel="Добавление…">
            Добавить
          </BusyButton>
        </div>
      </form>
    </Dialog>
  );
}
