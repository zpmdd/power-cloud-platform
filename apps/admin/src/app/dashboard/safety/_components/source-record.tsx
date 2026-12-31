import { useLayoutEffect, useRef, useState } from "react";

import { useResource } from "@/hooks/use-resource";
import { stationPath } from "@/lib/api";
import { type InspectionReading, roles, statusNames, timestamp } from "@/lib/power";

import { restoreButtonFocus } from "../../_components/return-focus";
import { useStation } from "../../_components/scope";
import { Pending } from "../../_components/state";
import { actionLabels, eventStatuses, eventTypes, type IncidentDetail } from "../../equipment/records";
import { InspectionTimeline } from "../../inspections/history";
import type { Inspection } from "../../inspections/inspection";
import { taskEventNote } from "../../tasks/_components/task-history";
import { types } from "../../tickets/archive-filters";
import { AttachmentPreview, type TicketAttachment } from "../../tickets/attachment-preview";
import {
  completionTime,
  matchesPatrol,
  type StationItem,
  type TicketArchive,
  ticketProject,
  ticketStatus,
} from "./report-metrics";

type Archive = TicketArchive & { attachment: TicketAttachment };

export function sameSource(row: StationItem, origin: StationItem) {
  if (row.id !== origin.id || row.kind !== origin.kind) return false;
  if (row.kind === "tickets" && origin.kind === "tickets") return row.type === origin.type;
  if (row.kind === "patrols" && origin.kind === "patrols") return row.version === origin.version;
  return true;
}

export function useReportSource<T extends HTMLElement>() {
  const [view, setView] = useState<{ row: StationItem; open: boolean } | undefined>(undefined);
  const focus = useRef<HTMLButtonElement>(null);
  const fallback = useRef<T>(null);

  // 只在同窗切换时交接焦点，来源加载完成、搜索和票种切换不参与。
  useLayoutEffect(() => {
    if (!view) return;
    const target = focus.current ?? fallback.current;
    restoreButtonFocus(target);
    if (target && target.ownerDocument.activeElement === target) {
      target.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
  }, [view]);

  return {
    source: view?.open ? view.row : undefined,
    fallback,
    back: { ref: focus, onClick: () => view && setView({ row: view.row, open: false }) },
    rowAction: (row: StationItem) => ({
      ref: view && sameSource(row, view.row) ? focus : undefined,
      onClick: () => setView({ row, open: true }),
    }),
  };
}

const taskActions = {
  assign: "派发",
  reschedule: "调整计划日期",
  submit: "提交",
  return: "退回",
  archive: "归档",
  withdraw: "已撤派",
};

export function SourceRecord({ row }: { row: StationItem }) {
  const { role, station } = useStation();
  const id = encodeURIComponent(row.id);
  const paths = {
    events: `equipment/events/${id}`,
    tickets: `tickets/${id}`,
    patrols: `inspections/${id}/history`,
  };
  const path = stationPath(station.id, paths[row.kind]);
  const resource = useResource<Archive | IncidentDetail | (InspectionReading & Partial<Inspection>)>(role, path);
  const item = resource.data;
  if (!item) return <Pending {...resource} />;
  if (item.stationId !== station.id || item.id !== row.id) {
    return <Pending error="来源记录与当前站点或编号不符，请重试。" reload={resource.reload} />;
  }
  if (row.kind === "patrols") {
    if (!("planId" in item) || !matchesPatrol(row, item)) {
      return <Pending error="巡检原单与报表的首派、状态或版本未能核对，请返回并刷新报表。" reload={resource.reload} />;
    }
    if (row.withdrawn) {
      return (
        <section className="min-w-0 space-y-3 text-sm [overflow-wrap:anywhere]">
          <p className="text-muted-foreground text-xs">
            {row.date} 首次派发 · 报表留存 V{row.version}
          </p>
          <InspectionTimeline task={item} />
        </section>
      );
    }
  }
  if (
    row.kind === "tickets" &&
    (!("attachment" in item) ||
      item.type !== row.type ||
      item.title !== row.title ||
      item.archivedOn !== row.date ||
      (row.completedAt !== undefined && item.completedAt !== row.completedAt) ||
      (row.project !== undefined && item.project !== row.project) ||
      (row.status && item.status !== row.status))
  ) {
    return <Pending error="票据详情与清单不符，请返回并刷新报表核对。" reload={resource.reload} />;
  }
  return (
    <section className="min-w-0 space-y-3 text-sm [overflow-wrap:anywhere]">
      <div className="space-y-1">
        <h3 className="font-medium">{row.title}</h3>
        <p className="text-muted-foreground text-xs">#{row.id} · 来源记录只读</p>
      </div>
      {"attachment" in item ? (
        <>
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            <span>
              {types[item.type]} · {ticketStatus(item)}
              {item.status === "voided" && "（留档）"}
            </span>
            <span>项目部 {ticketProject(item)}</span>
            <span>归档日 {item.archivedOn}</span>
            <span>完成时间（东八区） {completionTime(item)}</span>
          </div>
          <AttachmentPreview ticketPath={path} attachment={item.attachment} />
        </>
      ) : (
        <>
          {"occurredAt" in item ? (
            <p>
              {eventTypes[item.type]} · {item.project ? item.project : "未填项目部"} · {timestamp(item.occurredAt)} 发生
              · {eventStatuses[item.status]}
            </p>
          ) : (
            <p>
              巡检任务 · {row.date} 首次派发 · {statusNames[item.status]}
            </p>
          )}
          <ol className="divide-y border-t">
            {item.history.map((entry, index) => {
              const version = index + 1;
              const title = "status" in entry ? actionLabels[entry.action] : taskActions[entry.action];
              return (
                <li key={version} className="space-y-1 py-2">
                  <div className="text-muted-foreground flex flex-wrap items-center gap-x-2 text-xs">
                    <span className="text-foreground font-medium">{title}</span>
                    {roles[entry.role].name}
                    <time className="tabular-nums sm:ml-auto" dateTime={entry.at}>
                      {timestamp(entry.at)}
                    </time>
                  </div>
                  {entry.note && (
                    <p className="whitespace-pre-wrap">{"status" in entry ? entry.note : taskEventNote(entry)}</p>
                  )}
                </li>
              );
            })}
          </ol>
        </>
      )}
    </section>
  );
}
