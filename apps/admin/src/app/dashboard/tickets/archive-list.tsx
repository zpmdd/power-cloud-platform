import { Eye } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

import { statuses, type Ticket, types } from "./archive-filters";

function statusLabel(ticket: Ticket) {
  return ticket.status ? statuses[ticket.status] : "未提供";
}

function qualification(ticket: Ticket) {
  if (ticket.qualified == null) return "未提供";
  return ticket.qualified ? "是" : "否";
}

function QualificationTag({ ticket }: { ticket: Ticket }) {
  if (ticket.qualified == null) return "未提供";
  return (
    <span className="rounded-md bg-(--series-primary)/10 px-2 py-0.5 text-xs font-medium text-(--series-primary)">
      {qualification(ticket)}
    </span>
  );
}

function completionTime(ticket: Ticket) {
  if (ticket.status === "voided" || !ticket.completedAt) return "未记录";
  return ticket.completedAt.replace("T", " ").replace(/\+08:00$/, "");
}

export function ArchiveFields({ ticket }: { ticket: Ticket & { stationName: string } }) {
  const fields = [
    ["电站名称", ticket.stationName],
    ["类型", ticket.subtype ?? "未提供"],
    ["业务状态", ticket.businessStatus ?? "未提供"],
    ["完成时间（东八区）", completionTime(ticket)],
    ["合格", qualification(ticket)],
    ["项目部", ticket.project ?? "未记录"],
    ["归档日期", ticket.archivedOn],
    ["档案状态", statusLabel(ticket)],
    ["票种大类", types[ticket.type]],
  ];
  return (
    <dl className="grid gap-3 border-y py-4 sm:grid-cols-3">
      {fields.map(([name, value]) => (
        <div key={name} className="space-y-1 wrap-anywhere">
          <dt className="text-muted-foreground text-xs">{name}</dt>
          <dd className="tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

type Props = { items: Ticket[]; stationName: string; open: (item: Ticket) => void };

export function Archive({ items, stationName, open }: Props) {
  return (
    <table className="data-table daily-table">
      <caption className="sr-only">两票档案，按归档日期从新到旧排列</caption>
      <thead>
        <tr>
          <th className="hidden @3xl:table-cell">项目部</th>
          <th className="hidden @3xl:table-cell">电站名称</th>
          <th className="hidden @xl:table-cell">类型</th>
          <th className="hidden @4xl:table-cell">完成时间（东八区）</th>
          <th className="hidden @5xl:table-cell">合格</th>
          <th className="hidden @5xl:table-cell">业务状态</th>
          <th>档案名称 / 编号</th>
          <th className="hidden @xl:table-cell">档案状态</th>
          <th className="hidden @xl:table-cell" aria-sort="descending">
            归档日期
          </th>
          <th className="text-right">操作</th>
        </tr>
      </thead>
      <tbody>
        {items.map((item) => {
          const time = completionTime(item).slice(0, 16);
          return (
            <tr key={item.id}>
              <td className="hidden wrap-anywhere whitespace-normal @3xl:table-cell">{item.project ?? "未记录"}</td>
              <td className="hidden wrap-anywhere whitespace-normal @3xl:table-cell">{stationName}</td>
              <td className="hidden wrap-anywhere whitespace-normal @xl:table-cell">
                {item.subtype ?? "未提供"}
                <div className="text-muted-foreground text-xs">{types[item.type]}</div>
              </td>
              <td className="hidden whitespace-normal @4xl:table-cell">{time}</td>
              <td className="hidden @5xl:table-cell">
                <QualificationTag ticket={item} />
              </td>
              <td className="hidden @5xl:table-cell">{item.businessStatus ?? "未提供"}</td>
              <td className="text-muted-foreground space-y-1 text-xs wrap-anywhere whitespace-normal">
                <div className="text-foreground text-sm font-medium">{item.title}</div>
                <div>{item.id}</div>
                <div className="@3xl:hidden">
                  {item.project ?? "未记录"} · {stationName}
                </div>
                <div className="@xl:hidden">
                  {types[item.type]} · {item.subtype ?? "细分未提供"} · {statusLabel(item)} · 归档 {item.archivedOn}
                </div>
                <div className="@4xl:hidden">完成时间 {time}</div>
                <div className="@5xl:hidden">
                  合格 <QualificationTag ticket={item} /> · 业务状态 {item.businessStatus ?? "未提供"}
                </div>
              </td>
              <td className="hidden @xl:table-cell">{statusLabel(item)}</td>
              <td className="hidden @xl:table-cell">{item.archivedOn}</td>
              <td className="text-right">
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      className="text-(--series-primary)"
                      aria-label={`查看 ${item.id} 详情与 PDF 预览`}
                      onClick={() => open(item)}
                    >
                      <Eye />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>查看</TooltipContent>
                </Tooltip>
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
