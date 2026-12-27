import { Eye } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

import { restoreButtonFocus } from "../_components/return-focus";
import { useWorkSelection } from "../tasks/_components/work-selection";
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

export type ArchiveView = { items: Ticket[]; onCloseAutoFocus: (event: Event) => void };

export function archiveView(items: Ticket[], trigger: HTMLButtonElement): ArchiveView {
  return {
    items,
    onCloseAutoFocus(event) {
      // 查看所选时可以切换档案，关闭仍回到这次打开详情的按钮。
      restoreButtonFocus(trigger, event);
    },
  };
}

type Props = { items: Ticket[]; stationName: string; open: (view: ArchiveView) => void };

export function ArchiveToolbar({
  selected,
  open,
  clear,
}: {
  selected: Ticket[];
  open: Props["open"];
  clear: () => void;
}) {
  const ticket = selected.length === 1 ? selected[0] : undefined;
  return (
    <div className="flex flex-wrap items-center gap-2 px-4 pb-3 text-sm">
      <span role="status" className="min-w-0 wrap-anywhere tabular-nums">
        本页已选 {selected.length} 条
        {ticket && ` · ${ticket.id} · 档案状态 ${statusLabel(ticket)} · 业务状态 ${ticket.businessStatus ?? "未提供"}`}
      </span>
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={!selected.length}
        onClick={(event) => open(archiveView(selected, event.currentTarget))}
      >
        <Eye /> {selected.length > 1 ? "逐条查看所选" : "查看所选来源档案"}
      </Button>
      {selected.length > 0 && (
        <Button type="button" size="sm" variant="ghost" onClick={clear}>
          清空勾选
        </Button>
      )}
      <span className="text-muted-foreground text-xs">勾选仅供本页查阅，翻页清空。导出仍按全部筛选结果。</span>
      <p className="text-muted-foreground w-full text-xs leading-relaxed">
        原票作废状态随来源保留，原附件随原票留存。档案页只读，不提供删除操作。
      </p>
    </div>
  );
}

export function Archive({ items, stationName, open }: Props) {
  const { selected, marked, setChecked, header, checkbox } = useWorkSelection(items, items);
  const table = (
    <table className="data-table daily-table [&_input]:accent-primary [&_input]:size-4 [&_input]:cursor-pointer">
      <caption className="sr-only">两票档案，按归档日期从新到旧排列</caption>
      <thead>
        <tr>
          <th scope="col" className="w-10 text-center" title="全选或取消选择本页档案">
            {header("全选本页档案")}
          </th>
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
            <tr key={item.id} className={marked.has(item) ? "bg-(--series-primary)/8" : undefined}>
              <td className="text-center">{checkbox(item, `选择档案 ${item.id}（${item.title}）`)}</td>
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
                      onClick={(event) => open(archiveView([item], event.currentTarget))}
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
  return (
    <>
      <ArchiveToolbar selected={selected} open={open} clear={() => setChecked([])} />
      <div className="overflow-x-auto">{table}</div>
    </>
  );
}

export function SelectionNav({
  index,
  total,
  change,
}: {
  index: number;
  total: number;
  change: (index: number) => void;
}) {
  if (total < 2) return null;
  return (
    <nav aria-label="查看所选档案" className="flex flex-wrap items-center justify-center gap-2">
      <Button type="button" size="sm" variant="outline" disabled={index === 0} onClick={() => change(index - 1)}>
        上一条
      </Button>
      <span role="status" className="text-sm tabular-nums">
        已选档案 {index + 1} / {total}
      </span>
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={index === total - 1}
        onClick={() => change(index + 1)}
      >
        下一条
      </Button>
    </nav>
  );
}
