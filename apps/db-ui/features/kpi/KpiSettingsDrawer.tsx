import { useEffect, useRef, useState } from "preact/hooks";

import { BusyButton } from "../../../shared/components/BusyButton";
import { useConfirm } from "../../../shared/components/ConfirmProvider";
import { Dialog } from "../../../shared/components/Dialog";
import { CloseIcon } from "../../../shared/components/Icons";
import { useToast } from "../../../shared/components/ToastProvider";
import { type ApiClient, StaleSessionError, UnauthorizedError } from "../../api";
import { GUEST_PARAM } from "../../constants";
import type { KnownManager, KnownStage } from "./helpers";
import {
  type DedupeMode,
  dedupeMode,
  DEFAULT_SETTINGS,
  type KpiReportRow,
  managerId,
  type Settings,
  validSettings,
} from "./kpi";

type StageDraft = {
  id: string;
  name: string;
  rate: string;
};

export type KpiSettingsDrawerProps = {
  open: boolean;
  opener: HTMLElement | null;
  settings: Settings;
  managers: KnownManager[];
  stages: KnownStage[];
  rows: KpiReportRow[];
  api: ApiClient;
  initialStatus?: { msg: string; tone: "ok" | "err" | "" };
  onClose: () => void;
  onSaveSettings: (next: Settings, toastMsg?: string) => boolean;
};

export function KpiSettingsDrawer({
  open,
  opener,
  settings,
  managers,
  stages,
  rows,
  api,
  initialStatus,
  onClose,
  onSaveSettings,
}: KpiSettingsDrawerProps) {
  const confirm = useConfirm();
  const toast = useToast();

  const [dedupe, setDedupe] = useState<DedupeMode>(() => dedupeMode(settings));
  const [mgrDrafts, setMgrDrafts] = useState<KnownManager[]>([]);
  const [stageDrafts, setStageDrafts] = useState<StageDraft[]>([]);
  const [dirty, setDirty] = useState(false);
  const [status, setStatus] = useState<{ msg: string; tone: "ok" | "err" | "" }>(
    initialStatus ?? { msg: "", tone: "" },
  );
  const [guestLink, setGuestLink] = useState<{ name: string; url: string } | null>(null);
  const [issuingId, setIssuingId] = useState<string | null>(null);

  const closeBtnRef = useRef<HTMLButtonElement>(null);
  const guestUrlRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setDedupe(dedupeMode(settings));
    setMgrDrafts(managers.map((m) => ({ ...m })));
    setStageDrafts(stages.map((s) => ({ id: s.id, name: s.name, rate: s.rate === null ? "" : String(s.rate) })));
    setDirty(false);
    setGuestLink(null);
    setStatus({ msg: "", tone: "" });
  }, [open, settings, managers, stages]);

  async function requestClose() {
    if (dirty) {
      const ok = await confirm({
        title: "Закрыть без сохранения?",
        body: "В настройках KPI есть несохранённые изменения. Закрыть панель и отменить правки?",
        okLabel: "Закрыть без сохранения",
        danger: true,
      });
      if (!ok) return;
    }
    setDirty(false);
    setGuestLink(null);
    onClose();
  }

  function handleSubmit(e: Event) {
    e.preventDefault();
    const next: Settings = {
      managers: mgrDrafts.map((m) => ({ id: m.id, alias: m.alias, name: m.name.trim() })),
      stages: stageDrafts.map((s) => {
        const rateRaw = s.rate.trim();
        return {
          id: s.id,
          name: s.name.trim(),
          rate: rateRaw === "" ? null : Number(rateRaw),
        };
      }),
      dedupe,
    };
    if (!validSettings(next)) {
      setStatus({ msg: "Проверьте имена и ставки: сумма неотрицательная, до копеек.", tone: "err" });
      return;
    }
    const ok = onSaveSettings(next, "Настройки сохранены");
    if (!ok) {
      setStatus({ msg: "Браузер запретил сохранение настроек.", tone: "err" });
      return;
    }
    setDirty(false);
    setStatus({ msg: "Сохранено. Отчёт пересчитан.", tone: "ok" });
  }

  async function handleReset() {
    const ok = await confirm({
      title: "Сбросить настройки KPI?",
      body: "Имена менеджеров, ставки этапов и режим дедупликации вернутся к исходным значениям.",
      okLabel: "Сбросить",
      danger: true,
    });
    if (!ok) return;
    const saved = onSaveSettings(structuredClone(DEFAULT_SETTINGS), "Настройки сброшены");
    if (!saved) {
      setStatus({ msg: "Браузер запретил сохранение настроек.", tone: "err" });
      return;
    }
    setDirty(false);
    setStatus({ msg: "Сохранено. Отчёт пересчитан.", tone: "ok" });
  }

  async function handleIssueGuestLink(targetId: string) {
    if (dirty) {
      setStatus({
        msg: "Сначала сохраните изменения, чтобы новые ставки попали в гостевую ссылку.",
        tone: "err",
      });
      toast("Сохраните настройки перед выпуском гостевой ссылки", "err");
      return;
    }
    const manager = settings.managers.find((m) => m.id === targetId) ?? {
      id: targetId,
      alias: "",
      name: targetId,
    };
    const users = [
      ...new Set(
        [
          manager.id,
          manager.alias,
          ...rows.filter((r) => managerId(r.responsibleUser, settings) === manager.id).map((r) => r.responsibleUser),
        ].filter(Boolean),
      ),
    ];
    setIssuingId(targetId);
    try {
      const res = await api.fetchJson<{ token?: unknown }>("/web/db_ui/guest", {
        method: "POST",
        body: { manager: manager.id, users, settings },
        httpErrorMessage: (s) => `Ошибка создания ссылки (HTTP ${s}).`,
      });
      if (typeof res?.token !== "string" || !res.token) {
        throw new Error("Некорректный ответ сервера.");
      }
      const url = `${location.origin}${location.pathname}?${GUEST_PARAM}=${encodeURIComponent(res.token)}`;
      setGuestLink({ name: manager.name, url });

      let copied = false;
      if (navigator.clipboard?.writeText) {
        try {
          await navigator.clipboard.writeText(url);
          copied = true;
        } catch {}
      }
      if (copied) {
        setStatus({ msg: `Ссылка для ${manager.name} скопирована.`, tone: "ok" });
        toast(`Ссылка для ${manager.name} скопирована`);
      } else {
        queueMicrotask(() => {
          guestUrlRef.current?.focus();
          guestUrlRef.current?.select();
        });
        setStatus({ msg: "Буфер обмена недоступен — скопируйте ссылку из поля выше.", tone: "ok" });
        toast("Ссылка создана — скопируйте её из поля в настройках");
      }
    } catch (err) {
      if (err instanceof UnauthorizedError) {
        onClose();
        return;
      }
      if (err instanceof StaleSessionError) return;
      const msg = err instanceof Error ? err.message : "Не удалось создать ссылку.";
      setStatus({ msg, tone: "err" });
      toast(msg, "err");
    } finally {
      setIssuingId(null);
    }
  }

  async function handleCopyGuestUrl() {
    if (!guestLink?.url) return;
    try {
      await navigator.clipboard.writeText(guestLink.url);
      toast("Гостевая ссылка скопирована");
    } catch {
      guestUrlRef.current?.focus();
      guestUrlRef.current?.select();
      toast("Скопируйте выделенную ссылку вручную (Ctrl+C)", "err");
    }
  }

  const statusToneClass = status.tone === "ok" ? "status-ok" : status.tone === "err" ? "status-err" : "";

  return (
    <Dialog
      open={open}
      onRequestClose={() => void requestClose()}
      className="drawer-dialog"
      ariaLabelledBy="settings-title"
      initialFocusRef={closeBtnRef}
      returnFocusTo={opener}
    >
      <div class="drawer-head">
        <div>
          <h2 id="settings-title">Настройки KPI</h2>
          <p class="muted small">Хранятся локально в этом браузере</p>
        </div>
        <button
          ref={closeBtnRef}
          type="button"
          class="btn-ghost btn-sm icon-only"
          aria-label="Закрыть настройки"
          onClick={() => void requestClose()}
        >
          <CloseIcon />
        </button>
      </div>

      <form class="drawer-form" novalidate onSubmit={handleSubmit}>
        <div class="drawer-body">
          <div class="drawer-section">
            <h3>Дедупликация сделок</h3>
            <label class="field">
              <span>Режим</span>
              <select
                value={dedupe}
                onChange={(e) => {
                  const v = e.currentTarget.value;
                  setDedupe(v === "highlight" || v === "remove" ? v : "off");
                  setDirty(true);
                }}
              >
                <option value="off">Выключено</option>
                <option value="highlight">Подсвечивать дубликаты</option>
                <option value="remove">Убирать дубликаты</option>
              </select>
              <span class="field-hint">
                В режимах «Подсвечивать» и «Убирать» в сумму входит только самая новая запись сделки по всей базе;
                старые дубли исключаются из расчёта.
              </span>
            </label>
          </div>

          <div class="drawer-section">
            <h3>Менеджеры и гостевые ссылки</h3>
            {guestLink ? (
              <div class="guest-link-box">
                <div class="row-between">
                  <strong class="small">{`Гостевая ссылка: ${guestLink.name}`}</strong>
                  <button
                    type="button"
                    class="btn-ghost btn-xs"
                    aria-label="Скрыть ссылку"
                    onClick={() => setGuestLink(null)}
                  >
                    Скрыть
                  </button>
                </div>
                <p class="field-hint">
                  Постоянная ссылка только для чтения с зафиксированными текущими ставками. Срок действия не ограничен;
                  для отзыва нужно сменить DB_UI_TOKEN_SECRET.
                </p>
                <div class="guest-link-row">
                  <input
                    ref={guestUrlRef}
                    class="mono"
                    type="text"
                    readOnly
                    aria-label="Гостевая ссылка"
                    value={guestLink.url}
                  />
                  <button type="button" class="btn-primary btn-sm" onClick={() => void handleCopyGuestUrl()}>
                    Копировать
                  </button>
                </div>
              </div>
            ) : null}

            <div class="settings-list">
              {mgrDrafts.map((m, idx) => (
                <div key={m.id} class="s-item">
                  <div class="s-meta">
                    <span class="code mono">{`ID: ${m.id}`}</span>
                    {m.alias ? <span class="code mono">{`База: ${m.alias}`}</span> : null}
                  </div>
                  <input
                    type="text"
                    required
                    aria-label={`Имя ${m.id}`}
                    value={m.name}
                    onInput={(e) => {
                      const val = e.currentTarget.value;
                      setMgrDrafts((prev) => prev.map((item, i) => (i === idx ? { ...item, name: val } : item)));
                      setDirty(true);
                    }}
                  />
                  <BusyButton
                    type="button"
                    class="btn-sm"
                    busy={issuingId === m.id}
                    busyLabel="…"
                    onClick={() => void handleIssueGuestLink(m.id)}
                  >
                    Ссылка
                  </BusyButton>
                </div>
              ))}
            </div>
          </div>

          <div class="drawer-section">
            <h3>Этапы и ставки</h3>
            <div class="settings-list">
              {stageDrafts.map((s, idx) => (
                <div key={s.id} class="s-item s-item-stage">
                  <div class="s-meta">
                    <span class="code mono">{`Код: ${s.id}`}</span>
                  </div>
                  <input
                    type="text"
                    required
                    aria-label={`Этап ${s.id}`}
                    value={s.name}
                    onInput={(e) => {
                      const val = e.currentTarget.value;
                      setStageDrafts((prev) => prev.map((item, i) => (i === idx ? { ...item, name: val } : item)));
                      setDirty(true);
                    }}
                  />
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    placeholder="Без ставки"
                    aria-label={`Ставка ${s.id}`}
                    value={s.rate}
                    onInput={(e) => {
                      const val = e.currentTarget.value;
                      setStageDrafts((prev) => prev.map((item, i) => (i === idx ? { ...item, rate: val } : item)));
                      setDirty(true);
                    }}
                  />
                </div>
              ))}
            </div>
          </div>
        </div>

        <div class="drawer-foot">
          <div class="row-between">
            <p class={`muted small ${statusToneClass}`.trim()} role="status">
              {status.msg}
            </p>
            {dirty ? <span class="badge badge-warn">Не сохранено</span> : null}
          </div>
          <div class="row-between">
            <button type="button" class="btn-sm" onClick={() => void handleReset()}>
              Сбросить
            </button>
            <button type="submit" class="btn-primary btn-sm">
              Сохранить
            </button>
          </div>
        </div>
      </form>
    </Dialog>
  );
}
