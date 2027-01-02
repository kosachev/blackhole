import { ExternalLink } from "../../../shared/components/ExternalLink";
import { StarIcon } from "../../../shared/components/Icons";
import { splitDt } from "../../../shared/lib/format";
import { amoStatusLabel, amoStatusShortLabel, type HangsWatchLead, type HangsWatchMeta } from "./hangs";

export type HangsLeadRowProps = {
  lead: HangsWatchLead;
  now: number;
  domain: string;
  thresholdDays: number;
  watched: boolean;
  selectable?: boolean;
  selected?: boolean;
  watchMeta?: HangsWatchMeta;
  onSelectChange?: (leadId: number, checked: boolean) => void;
  onToggleWatch: (lead: HangsWatchLead) => void;
};

export function HangsLeadRow({
  lead,
  now,
  domain,
  thresholdDays,
  watched,
  selectable = false,
  selected = false,
  watchMeta,
  onSelectChange,
  onToggleWatch,
}: HangsLeadRowProps) {
  const watchTitle = watched ? "Убрать из списка «На контроль»" : "Добавить в список «На контроль»";
  const dt = lead.statusDate === null ? null : splitDt(Math.floor(lead.statusDate / 1000));

  let durationText = "—";
  let isCrit = false;
  if (lead.statusDate !== null) {
    const totalHours = Math.max(0, Math.floor((now - lead.statusDate) / 3_600_000));
    const days = Math.floor(totalHours / 24);
    const hours = totalHours % 24;
    const critDays = Math.max(6, thresholdDays * 2);
    isCrit = !watchMeta?.resolved && days >= critDays;
    durationText = `${days} д ${hours} ч`;
  }

  return (
    <tr>
      {selectable ? (
        <td class="select-cell">
          <input
            type="checkbox"
            class="row-check"
            checked={selected}
            aria-label={`Выбрать сделку ${lead.leadId}`}
            onChange={(e) => onSelectChange?.(lead.leadId, e.currentTarget.checked)}
          />
        </td>
      ) : null}

      <td class="watch-cell">
        <button
          type="button"
          class={watched ? "watch-btn active" : "watch-btn"}
          title={watchTitle}
          aria-pressed={watched}
          aria-label={watchTitle}
          onClick={() => onToggleWatch(lead)}
        >
          <StarIcon filled={watched} />
        </button>
      </td>

      <td>
        <ExternalLink
          href={`https://${domain}/leads/detail/${lead.leadId}`}
          text={lead.name || `#${lead.leadId}`}
          title={`${lead.name || lead.leadId} (#${lead.leadId})`}
        />
        <span class="sub mono">{`#${lead.leadId}`}</span>
      </td>

      <td>
        <span
          class={`badge ${lead.statusId === 30999157 ? "badge-warn" : "badge-neutral"}`}
          title={amoStatusLabel(lead.statusId)}
        >
          {amoStatusShortLabel(lead.statusId)}
        </span>
      </td>

      <td>
        <ExternalLink
          href={`https://lk.cdek.ru/order-history/${encodeURIComponent(lead.trackcode)}/view`}
          text={lead.trackcode}
          mono
        />
      </td>

      <td>
        {lead.cdekStatus || "—"}
        {watchMeta?.resolved ? <span class="badge badge-accent dup-inline">Вышла из зависания</span> : null}
      </td>

      <td>
        {dt ? (
          <>
            {dt.date}
            <span class="sub">{dt.time}</span>
          </>
        ) : (
          "—"
        )}
      </td>

      <td class={isCrit ? "number num-neg" : "number"}>
        {durationText}
        {isCrit ? <span class="badge badge-danger dur-crit-tag">крит.</span> : null}
      </td>
    </tr>
  );
}
