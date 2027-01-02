import { useEffect, useState } from "preact/hooks";

import { BusyButton } from "../../../shared/components/BusyButton";
import { useConfirm } from "../../../shared/components/ConfirmProvider";
import { CheckIcon } from "../../../shared/components/Icons";
import { useToast } from "../../../shared/components/ToastProvider";
import { type ApiClient, StaleSessionError, UnauthorizedError } from "../../api";
import { dateTime } from "../kpi/kpi";
import {
  AMO_STATUS_PRESETS,
  CDEK_STATUS_LABELS,
  type CdekHangsSettingsResponse,
  describeCronExpression,
  type HangsUiSettings,
  parseAmoStatusIds,
  parseCdekCodeList,
  parseTelegramChatIds,
  validHangsSettingsResponse,
} from "./hangs";

const CRON_PRESETS = [
  { label: "09:45 ежедневно", cron: "45 9 * * *" },
  { label: "09:45 будни", cron: "45 9 * * 1-5" },
  { label: "09:45 и 16:00", cron: "45 9,16 * * *" },
  { label: "Каждые 4 часа", cron: "0 */4 * * *" },
];

const COMMON_CDEK_CODES = ["3", "6", "10", "11", "12", "5", "4/20"];

export type HangsCronPaneProps = {
  active: boolean;
  api: ApiClient;
  serverData: CdekHangsSettingsResponse | null;
  loading: boolean;
  loadError: string;
  dirty: boolean;
  onDirtyChange: (dirty: boolean) => void;
  onServerDataChange: (data: CdekHangsSettingsResponse) => void;
  onReload: () => Promise<void>;
  onPreviewRules: (rules: HangsUiSettings) => void;
};

export function HangsCronPane({
  active,
  api,
  serverData,
  loading,
  loadError,
  dirty,
  onDirtyChange,
  onServerDataChange,
  onReload,
  onPreviewRules,
}: HangsCronPaneProps) {
  const confirm = useConfirm();
  const toast = useToast();

  const [enabled, setEnabled] = useState(false);
  const [cronExpr, setCronExpr] = useState("");
  const [thresholdText, setThresholdText] = useState("");
  const [amoText, setAmoText] = useState("");
  const [cdekText, setCdekText] = useState("");
  const [chatsText, setChatsText] = useState("");
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");

  useEffect(() => {
    if (!serverData) return;
    const { settings } = serverData;
    setEnabled(settings.enabled);
    setCronExpr(settings.cron);
    setThresholdText(String(settings.thresholdDays));
    setAmoText(settings.amoStatuses.join(", "));
    setCdekText(settings.cdekStatuses.join(", "));
    setChatsText(settings.chatIds.join(", "));
    setFormError("");
    onDirtyChange(false);
  }, [serverData, onDirtyChange]);

  const parsedAmo = parseAmoStatusIds(amoText) ?? [];
  const parsedCdekSet = new Set(parseCdekCodeList(cdekText) ?? []);
  const combinedError = formError || loadError;

  async function handleReloadClick() {
    if (dirty) {
      const ok = await confirm({
        title: "Перезагрузить настройки?",
        body: "Несохранённые правки в форме уведомлений Telegram будут сброшены.",
        okLabel: "Перезагрузить",
        danger: true,
      });
      if (!ok) return;
    }
    setFormError("");
    await onReload();
  }

  function handlePreview() {
    const threshold = Number(thresholdText.trim());
    const amoStatuses = parseAmoStatusIds(amoText);
    const cdekStatuses = parseCdekCodeList(cdekText);
    if (!Number.isFinite(threshold) || threshold < 0 || !amoStatuses || amoStatuses.length === 0 || !cdekStatuses) {
      setFormError("Проверьте порог, статусы amoCRM и коды СДЭК перед тестовой проверкой.");
      return;
    }
    setFormError("");
    onPreviewRules({ thresholdDays: threshold, amoStatuses, cdekStatuses });
    toast("Запущена проверка по правилам расписания (без отправки в Telegram)");
  }

  async function handleSubmit(e: Event) {
    e.preventDefault();
    if (saving) return;

    const cron = cronExpr.trim();
    const thresholdDays = Number(thresholdText.trim());
    const amoStatuses = parseAmoStatusIds(amoText);
    const cdekStatuses = parseCdekCodeList(cdekText);
    const chatIds = parseTelegramChatIds(chatsText);

    if (!cron) {
      setFormError("Укажите cron-выражение.");
      return;
    }
    if (!Number.isFinite(thresholdDays) || thresholdDays < 0) {
      setFormError("Порог дней должен быть 0 или больше.");
      return;
    }
    if (!amoStatuses || amoStatuses.length === 0) {
      setFormError("Укажите хотя бы один числовой ID статуса amoCRM.");
      return;
    }
    if (!cdekStatuses) {
      setFormError("Коды статусов СДЭК должны быть числами (например: 3, 4/20, 12).");
      return;
    }
    if (!chatIds) {
      setFormError("Telegram Chat ID должны быть целыми числами (допустим знак «-» для групп).");
      return;
    }
    if (enabled && chatIds.length === 0) {
      setFormError("При включённых уведомлениях укажите хотя бы один Telegram Chat ID.");
      return;
    }

    setSaving(true);
    setFormError("");
    try {
      const data = await api.fetchJson<unknown>("/web/db_ui/cdek-hangs/settings", {
        method: "PUT",
        body: { enabled, cron, thresholdDays, amoStatuses, cdekStatuses, chatIds },
        readServerMessage: true,
        httpErrorMessage: (s) => `Ошибка сохранения (HTTP ${s}).`,
      });
      if (!validHangsSettingsResponse(data)) {
        throw new Error("Сервер вернул некорректные настройки.");
      }
      onServerDataChange(data);
      toast("Настройки уведомлений сохранены");
    } catch (err) {
      if (err instanceof UnauthorizedError || err instanceof StaleSessionError) return;
      setFormError(err instanceof Error ? err.message : "Ошибка сохранения настроек.");
    } finally {
      setSaving(false);
    }
  }

  const metaText = serverData
    ? serverData.settings.enabled && serverData.nextRunAt
      ? `Следующий запуск: ${dateTime(Math.floor(serverData.nextRunAt / 1000))} МСК`
      : "Автопроверка выключена"
    : "";

  const lastRunText = !serverData
    ? ""
    : !serverData.lastRun
      ? "Последний запуск: ещё не выполнялся"
      : serverData.lastRun.error
        ? `Последний запуск (${dateTime(Math.floor(serverData.lastRun.at / 1000))} МСК): ошибка — ${serverData.lastRun.error}`
        : `Последний запуск (${dateTime(Math.floor(serverData.lastRun.at / 1000))} МСК): найдено ${serverData.lastRun.foundCount}, отправлено в ${serverData.lastRun.sentCount} чат(ов)`;

  const failedChats = serverData?.lastRun?.failedChats ?? [];

  return (
    <div class="page-body" role="tabpanel" hidden={!active}>
      <section class="section section-narrow">
        <div class="section-head">
          <div>
            <h2>Автоматические уведомления в Telegram</h2>
            <span class="muted small mono">{metaText}</span>
          </div>
          <BusyButton
            type="button"
            class="btn-sm"
            busy={loading}
            busyLabel="Загрузка…"
            onClick={() => void handleReloadClick()}
          >
            Обновить настройки
          </BusyButton>
        </div>

        {combinedError ? (
          <div class="alert alert-danger" role="alert">
            {combinedError}
          </div>
        ) : null}

        {failedChats.length > 0 ? (
          <div class="alert alert-warn" role="alert">
            {`Частичный сбой доставки Telegram: не удалось отправить в чаты ${failedChats.join(", ")}.`}
          </div>
        ) : null}

        <form class="surface-box cron-form" novalidate onSubmit={(e) => void handleSubmit(e)}>
          <label class="switch-row">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(e) => {
                setEnabled(e.currentTarget.checked);
                onDirtyChange(true);
              }}
            />
            <span>Включить автоматическую проверку (МСК)</span>
          </label>

          <div class="cron-section">
            <div class="cron-grid">
              <label class="field">
                <span>Расписание (cron, 5 полей, МСК)</span>
                <input
                  class="mono"
                  type="text"
                  placeholder="45 9 * * *"
                  required
                  value={cronExpr}
                  onInput={(e) => {
                    setCronExpr(e.currentTarget.value);
                    onDirtyChange(true);
                  }}
                />
                <span class="field-hint">{describeCronExpression(cronExpr)}</span>
              </label>
              <label class="field">
                <span>Порог зависания (дн. &ge;)</span>
                <input
                  type="number"
                  min="0"
                  step="1"
                  required
                  value={thresholdText}
                  onInput={(e) => {
                    setThresholdText(e.currentTarget.value);
                    onDirtyChange(true);
                  }}
                />
              </label>
            </div>

            <div class="chips-group">
              <span class="muted small">Пресеты расписания</span>
              <div class="chips">
                {CRON_PRESETS.map((preset) => {
                  const isActive = cronExpr.trim() === preset.cron;
                  return (
                    <button
                      key={preset.cron}
                      type="button"
                      class={isActive ? "preset-btn active" : "preset-btn"}
                      aria-pressed={isActive}
                      onClick={() => {
                        setCronExpr(preset.cron);
                        onDirtyChange(true);
                      }}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div class="cron-section">
            <label class="field">
              <span>Статусы amoCRM (ID)</span>
              <input
                class="mono"
                type="text"
                placeholder="12601911, 30999157"
                required
                value={amoText}
                onInput={(e) => {
                  setAmoText(e.currentTarget.value);
                  onDirtyChange(true);
                }}
              />
            </label>
            <div class="chips-group">
              <span class="muted small">Быстрый выбор amoCRM</span>
              <div class="chips">
                {AMO_STATUS_PRESETS.map((item) => {
                  const isSelected = parsedAmo.includes(item.id);
                  return (
                    <button
                      key={item.id}
                      type="button"
                      class={isSelected ? "amo-chip active" : "amo-chip"}
                      aria-pressed={isSelected}
                      title={`${item.label} (ID: ${item.id})`}
                      onClick={() => {
                        const next = isSelected ? parsedAmo.filter((id) => id !== item.id) : [...parsedAmo, item.id];
                        if (next.length === 0) {
                          toast("Для расписания нужен хотя бы один статус amoCRM", "err");
                          return;
                        }
                        setAmoText(next.join(", "));
                        onDirtyChange(true);
                      }}
                    >
                      {isSelected ? (
                        <span class="amo-chip-check">
                          <CheckIcon />
                        </span>
                      ) : null}
                      {item.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div class="cron-section">
            <label class="field">
              <span>Коды статусов СДЭК</span>
              <input
                class="mono"
                type="text"
                placeholder="3, 10, 12"
                value={cdekText}
                onInput={(e) => {
                  setCdekText(e.currentTarget.value);
                  onDirtyChange(true);
                }}
              />
              <span class="field-hint">Оставьте пустым, чтобы проверять все статусы СДЭК.</span>
            </label>
            <div class="chips-group">
              <span class="muted small">Справочник СДЭК</span>
              <div class="chips">
                {COMMON_CDEK_CODES.map((code) => {
                  const label = CDEK_STATUS_LABELS[code] ? `${code} · ${CDEK_STATUS_LABELS[code]}` : code;
                  const isActive = parsedCdekSet.has(code);
                  return (
                    <button
                      key={code}
                      type="button"
                      class={isActive ? "amo-chip active" : "amo-chip"}
                      aria-pressed={isActive}
                      onClick={() => {
                        const current = parseCdekCodeList(cdekText) ?? [];
                        const next = current.includes(code) ? current.filter((c) => c !== code) : [...current, code];
                        setCdekText(next.join(", "));
                        onDirtyChange(true);
                      }}
                    >
                      {isActive ? (
                        <span class="amo-chip-check">
                          <CheckIcon />
                        </span>
                      ) : null}
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <label class="field">
            <span>Telegram Chat ID (через запятую или с новой строки)</span>
            <textarea
              class="mono"
              rows={2}
              placeholder="123456789, -100987654321"
              value={chatsText}
              onInput={(e) => {
                setChatsText(e.currentTarget.value);
                onDirtyChange(true);
              }}
            />
          </label>

          <div class="cron-foot">
            <div class="cron-foot-meta">
              <span class="muted small mono">{lastRunText}</span>
              {dirty ? <span class="badge badge-warn">Есть несохранённые изменения</span> : null}
            </div>
            <div class="cron-foot-actions">
              <button type="button" class="btn-sm" onClick={handlePreview}>
                Проверить по этим правилам
              </button>
              <BusyButton type="submit" class="btn-primary btn-sm" busy={saving} busyLabel="Сохранение…">
                Сохранить
              </BusyButton>
            </div>
          </div>
        </form>
      </section>
    </div>
  );
}
