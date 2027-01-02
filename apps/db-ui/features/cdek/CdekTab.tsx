import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";

import { BusyButton } from "../../../shared/components/BusyButton";
import { CalendarRange } from "../../../shared/components/CalendarRange";
import { DownloadIcon } from "../../../shared/components/Icons";
import { SortHeader } from "../../../shared/components/SortHeader";
import { downloadCsv } from "../../../shared/lib/download";
import { money, monthBound, mskToday } from "../../../shared/lib/format";
import { type ApiClient, StaleSessionError, UnauthorizedError } from "../../api";
import { dateTime } from "../kpi/kpi";
import { cdekDeltaCsv, type CdekDeltaResponse, defaultCdekRange, validCdekDeltaResponse } from "./cdek";

type CdekSortKey =
  | "key"
  | "dealsCount"
  | "clientDelivery"
  | "companyDelivery"
  | "companyReturn"
  | "companyTotal"
  | "delta"
  | "averageDelta";

type MetricHelpKey = "stored" | "max" | "final" | "total";

const METRIC_HELP: Record<MetricHelpKey, { title: string; detail: string; shortTitle: string }> = {
  stored: {
    title: "Дельта в БД",
    shortTitle: "Последняя сохранённая в БД средняя разница между расходами СДЭК и оплатой клиента",
    detail: "Последняя сохранённая в БД средняя разница между фактическими расходами на СДЭК и оплатой клиента.",
  },
  max: {
    title: "Лимит конфига",
    shortTitle: "Верхняя граница надбавки из конфигурации",
    detail: "Верхняя граница надбавки из конфигурации сервиса — итоговая надбавка не превысит это значение.",
  },
  final: {
    title: "Итоговая надбавка",
    shortTitle: "Боевая надбавка с учётом округления и лимита",
    detail:
      "Боевая надбавка к доставке, которую сервис подставляет при расчёте: дельта из БД с округлением и ограничением по лимиту конфига.",
  },
  total: {
    title: "Средняя за период",
    shortTitle: "Свежий расчёт за выбранный период",
    detail: "Свежий расчёт за выбранный период: (Расходы СДЭК − Оплата клиента) ÷ количество сделок.",
  },
};

export type CdekTabProps = {
  active: boolean;
  api: ApiClient;
  reloadTrigger: number;
};

export function CdekTab({ active, api, reloadTrigger }: CdekTabProps) {
  const initialRange = useMemo(() => defaultCdekRange(), []);
  const [from, setFrom] = useState(initialRange.from);
  const [to, setTo] = useState(initialRange.to);
  const [data, setData] = useState<CdekDeltaResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [statusText, setStatusText] = useState("");
  const [sortKey, setSortKey] = useState<CdekSortKey | "">("");
  const [sortDir, setSortDir] = useState<1 | -1>(1);
  const [openHelp, setOpenHelp] = useState<MetricHelpKey | null>(null);

  const loadingRef = useRef(false);
  const loadedRef = useRef(false);
  const rangeRef = useRef({ from, to });
  rangeRef.current = { from, to };

  const presets = useCallback(() => {
    const cur = mskToday();
    const def = defaultCdekRange();
    return [
      { label: "2 прошлых мес.", from: def.from, to: def.to },
      { label: "Прошлый месяц", from: monthBound(cur, -1, false), to: monthBound(cur, -1, true) },
      { label: "Этот месяц", from: monthBound(cur, 0, false), to: cur },
      { label: "Этот год", from: `${cur.slice(0, 4)}-01-01`, to: cur },
    ];
  }, []);

  const loadCdek = useCallback(
    async (reqFrom?: string, reqTo?: string) => {
      if (loadingRef.current) return;
      const f = reqFrom ?? rangeRef.current.from;
      const t = reqTo ?? rangeRef.current.to;
      if (!f || !t) {
        setError("Укажите обе даты.");
        return;
      }
      if (f > t) {
        setError("Дата начала должна быть не позже даты окончания.");
        return;
      }
      loadingRef.current = true;
      setLoading(true);
      setError("");
      setStatusText("Расчёт дельты…");
      try {
        const res = await api.fetchJson<unknown>(
          `/web/db_ui/cdek-delta?from=${encodeURIComponent(f)}&to=${encodeURIComponent(t)}`,
        );
        if (!validCdekDeltaResponse(res)) {
          throw new Error("Сервер вернул данные в неожиданном формате.");
        }
        loadedRef.current = true;
        setData(res);
        setStatusText(`Рассчитано ${dateTime(Math.floor(Date.now() / 1000))} МСК`);
      } catch (err) {
        if (err instanceof UnauthorizedError || err instanceof StaleSessionError) return;
        setError(err instanceof Error ? err.message : "Ошибка загрузки данных.");
        setStatusText(loadedRef.current ? "Не удалось обновить. Показан прошлый расчёт." : "Данные не загружены.");
      } finally {
        loadingRef.current = false;
        setLoading(false);
      }
    },
    [api],
  );

  useEffect(() => {
    if (active && !loadedRef.current && !loadingRef.current) {
      const def = defaultCdekRange();
      setFrom(def.from);
      setTo(def.to);
      void loadCdek(def.from, def.to);
    }
  }, [active, loadCdek]);

  const prevReloadRef = useRef(reloadTrigger);
  useEffect(() => {
    if (reloadTrigger !== prevReloadRef.current) {
      prevReloadRef.current = reloadTrigger;
      void loadCdek();
    }
  }, [reloadTrigger, loadCdek]);

  const handleSort = (key: CdekSortKey) => {
    if (!data) return;
    if (sortKey !== key) {
      setSortKey(key);
      setSortDir(key === "key" ? 1 : -1);
    } else if (sortDir === -1) {
      setSortDir(1);
    } else {
      setSortKey("");
    }
  };

  const sortedMonths = useMemo(() => {
    if (!data) return [];
    if (!sortKey) return data.calculation.months;
    return [...data.calculation.months].sort((a, b) => {
      if (sortKey === "key") return a.key.localeCompare(b.key) * sortDir;
      return (a[sortKey] - b[sortKey]) * sortDir;
    });
  }, [data, sortKey, sortDir]);

  const tone = (v: number) => (v > 0 ? "num-pos" : v < 0 ? "num-neg" : "");

  const rangeLabel = useMemo(() => {
    if (!data) return "";
    const months = data.calculation.months;
    return months.length > 1
      ? `${months[0].label} — ${months[months.length - 1].label}`
      : (months[0]?.label ?? "Нет данных");
  }, [data]);

  const toggleHelp = (key: MetricHelpKey) => {
    setOpenHelp((prev) => (prev === key ? null : key));
  };

  return (
    <section class="page" aria-label="Стоимость СДЭК" hidden={!active}>
      <form
        class="toolbar"
        onSubmit={(e) => {
          e.preventDefault();
          void loadCdek();
        }}
      >
        <div class="toolbar-main">
          <CalendarRange
            from={from}
            to={to}
            presets={presets}
            onChange={(nextFrom, nextTo) => {
              setFrom(nextFrom);
              setTo(nextTo);
              void loadCdek(nextFrom, nextTo);
            }}
          />
          <BusyButton type="submit" class="btn-primary btn-sm" busy={loading} busyLabel="Пересчёт…">
            Пересчитать
          </BusyButton>
        </div>
        <div class="toolbar-actions">
          <span class="muted small mono" role="status" aria-live="polite">
            {statusText}
          </span>
          <button
            type="button"
            class="btn-sm"
            disabled={!data}
            onClick={() => {
              if (!data) return;
              downloadCsv(cdekDeltaCsv(data), `cdek-delta-${from}-${to}.csv`);
            }}
          >
            <DownloadIcon />
            <span>Экспорт CSV</span>
          </button>
        </div>
      </form>

      {error ? (
        <div class="alert alert-danger row-between" role="alert">
          <span>{error}</span>
          <button type="button" class="btn-sm" onClick={() => void loadCdek()}>
            Повторить
          </button>
        </div>
      ) : null}

      {!data && loading ? (
        <div class="skeleton-layout" aria-hidden="true">
          <div class="skeleton-card skel-h-metrics" />
          <div class="skeleton-card skel-h-table" />
        </div>
      ) : null}

      {data ? (
        <div class="page-body">
          <div class="metrics-block">
            <div class="metrics">
              <article class="metric">
                <div class="metric-label-row">
                  <span class="metric-label">{METRIC_HELP.stored.title}</span>
                  <button
                    type="button"
                    class="help-tip"
                    aria-label={`Пояснение: ${METRIC_HELP.stored.title}`}
                    aria-expanded={openHelp === "stored"}
                    title={METRIC_HELP.stored.shortTitle}
                    onClick={() => toggleHelp("stored")}
                  >
                    ?
                  </button>
                </div>
                <div class="metric-val">
                  {data.storedDelta === null ? "Не рассчитана" : `${money(data.storedDelta)} ₽`}
                </div>
              </article>

              <article class="metric">
                <div class="metric-label-row">
                  <span class="metric-label">{METRIC_HELP.max.title}</span>
                  <button
                    type="button"
                    class="help-tip"
                    aria-label={`Пояснение: ${METRIC_HELP.max.title}`}
                    aria-expanded={openHelp === "max"}
                    title={METRIC_HELP.max.shortTitle}
                    onClick={() => toggleHelp("max")}
                  >
                    ?
                  </button>
                </div>
                <div class="metric-val">{data.maxAddition === null ? "Не задан" : `${money(data.maxAddition)} ₽`}</div>
              </article>

              <article class="metric">
                <div class="metric-label-row">
                  <span class="metric-label">{METRIC_HELP.final.title}</span>
                  <button
                    type="button"
                    class="help-tip"
                    aria-label={`Пояснение: ${METRIC_HELP.final.title}`}
                    aria-expanded={openHelp === "final"}
                    title={METRIC_HELP.final.shortTitle}
                    onClick={() => toggleHelp("final")}
                  >
                    ?
                  </button>
                </div>
                <div class="metric-val">{`${money(data.finalAddition)} ₽`}</div>
              </article>

              <article class="metric">
                <div class="metric-label-row">
                  <span class="metric-label">{METRIC_HELP.total.title}</span>
                  <button
                    type="button"
                    class="help-tip"
                    aria-label={`Пояснение: ${METRIC_HELP.total.title}`}
                    aria-expanded={openHelp === "total"}
                    title={METRIC_HELP.total.shortTitle}
                    onClick={() => toggleHelp("total")}
                  >
                    ?
                  </button>
                </div>
                <div class="metric-val">{`${money(data.calculation.total.averageDelta)} ₽`}</div>
                <div class="metric-meta">{`${rangeLabel} · Сделок: ${data.calculation.total.dealsCount}`}</div>
              </article>
            </div>
            {openHelp ? <p class="alert alert-info">{METRIC_HELP[openHelp].detail}</p> : null}
          </div>

          <section class="section">
            <div class="section-head">
              <h2>Дельта по месяцам</h2>
            </div>
            <div class="table-wrap">
              <table class="compact cdek-table">
                <caption class="sr-only">Дельта СДЭК по месяцам</caption>
                <colgroup>
                  <col class="cdek-col-period" />
                  <col class="cdek-col-count" />
                  <col class="cdek-col-num" />
                  <col class="cdek-col-num" />
                  <col class="cdek-col-ret" />
                  <col class="cdek-col-exp" />
                  <col class="cdek-col-num" />
                  <col class="cdek-col-avg" />
                </colgroup>
                <thead>
                  <tr>
                    <SortHeader sortKey="key" activeKey={sortKey} dir={sortDir} onSort={handleSort}>
                      Период
                    </SortHeader>
                    <SortHeader sortKey="dealsCount" activeKey={sortKey} dir={sortDir} numeric onSort={handleSort}>
                      Сделок
                    </SortHeader>
                    <SortHeader sortKey="clientDelivery" activeKey={sortKey} dir={sortDir} numeric onSort={handleSort}>
                      Клиент, ₽
                    </SortHeader>
                    <SortHeader sortKey="companyDelivery" activeKey={sortKey} dir={sortDir} numeric onSort={handleSort}>
                      Нам, ₽
                    </SortHeader>
                    <SortHeader sortKey="companyReturn" activeKey={sortKey} dir={sortDir} numeric onSort={handleSort}>
                      Нам возврат, ₽
                    </SortHeader>
                    <SortHeader sortKey="companyTotal" activeKey={sortKey} dir={sortDir} numeric onSort={handleSort}>
                      Расходы СДЭК, ₽
                    </SortHeader>
                    <SortHeader sortKey="delta" activeKey={sortKey} dir={sortDir} numeric onSort={handleSort}>
                      Дельта, ₽
                    </SortHeader>
                    <SortHeader sortKey="averageDelta" activeKey={sortKey} dir={sortDir} numeric onSort={handleSort}>
                      Средняя, ₽
                    </SortHeader>
                  </tr>
                </thead>
                <tbody>
                  {sortedMonths.length === 0 ? (
                    <tr>
                      <td colSpan={8} class="empty">
                        За выбранный период записей нет.
                      </td>
                    </tr>
                  ) : (
                    sortedMonths.map((m) => (
                      <tr key={m.key}>
                        <td>{m.label}</td>
                        <td class="number">{m.dealsCount}</td>
                        <td class="number">{money(m.clientDelivery)}</td>
                        <td class="number">{money(m.companyDelivery)}</td>
                        <td class="number">{money(m.companyReturn)}</td>
                        <td class="number">{money(m.companyTotal)}</td>
                        <td class={`number ${tone(m.delta)}`.trim()}>{money(m.delta)}</td>
                        <td class={`number ${tone(m.averageDelta)}`.trim()}>{money(m.averageDelta)}</td>
                      </tr>
                    ))
                  )}
                  <tr class="subtotal">
                    <td>Итого</td>
                    <td class="number">{data.calculation.total.dealsCount}</td>
                    <td class="number">{money(data.calculation.total.clientDelivery)}</td>
                    <td class="number">{money(data.calculation.total.companyDelivery)}</td>
                    <td class="number">{money(data.calculation.total.companyReturn)}</td>
                    <td class="number">{money(data.calculation.total.companyTotal)}</td>
                    <td class={`number ${tone(data.calculation.total.delta)}`.trim()}>
                      {money(data.calculation.total.delta)}
                    </td>
                    <td class={`number ${tone(data.calculation.total.averageDelta)}`.trim()}>
                      {money(data.calculation.total.averageDelta)}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>
        </div>
      ) : null}
    </section>
  );
}
