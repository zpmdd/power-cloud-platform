import { useLayoutEffect, useMemo, useRef } from "react";

import { Eye, PencilLine, Plus } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { timestamp } from "@/lib/power";

import { restoreButtonFocus } from "../_components/return-focus";
import { useTableRows } from "../organization/list-tools";
import { resumeTaskFocus } from "../tasks/_components/task-focus";
import { useWorkSelection } from "../tasks/_components/work-selection";
import { type initialFilters, statuses, type Ticket, types } from "./archive-filters";
import { type ArchiveRow, filterRegistrations, type Registration, rowKey } from "./registrations";

export function useArchiveTable(filters: typeof initialFilters, tickets?: Ticket[], registrations?: Registration[]) {
  // 本页勾选按对象识别。保留同一次读取的行对象，合并后只分页一次。
  const sources = useMemo(() => tickets?.map((row) => ({ ...row, source: "archive" as const })), [tickets]);
  const local = registrations && filterRegistrations(registrations, filters);
  const combined: ArchiveRow[] = [...(local ?? []), ...(sources ?? [])];
  const table = useTableRows(combined, {});
  return { ...table, total: combined.length, localCount: local?.length };
}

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
    <dl className="grid gap-3 border-b pb-4 sm:grid-cols-3">
      {fields.map(([name, value]) => (
        <div key={name} className="space-y-1 wrap-anywhere">
          <dt className="text-muted-foreground">{name}</dt>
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

export type RegistrationView = { trigger: HTMLButtonElement } & (
  | { mode: "add" }
  | { mode: "edit" | "view"; row: Registration }
);
type Props = {
  items: ArchiveRow[];
  stationName: string;
  open: (view: ArchiveView) => void;
  local?: { writable: boolean; show: (view: RegistrationView) => void };
};

export function ArchiveToolbar({
  selected,
  open,
  clear,
  local,
}: {
  selected: ArchiveRow[];
  open: Props["open"];
  clear: () => void;
  local?: Props["local"];
}) {
  const single = selected.length === 1 ? selected[0] : undefined;
  const registration = single?.source === "local" ? single : undefined;
  const sources = selected.filter((row) => row.source !== "local");
  return (
    <div className="flex flex-wrap items-center gap-2 px-4 pb-3 text-sm">
      {local && (
        <>
          <Button
            size="sm"
            disabled={!local.writable}
            onClick={(event) => local.show({ mode: "add", trigger: event.currentTarget })}
          >
            <Plus /> 新增
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={!local.writable || !registration}
            title="仅可修改单条本地登记"
            onClick={(event) =>
              registration && local.show({ mode: "edit", row: registration, trigger: event.currentTarget })
            }
          >
            <PencilLine /> 修改
          </Button>
        </>
      )}
      <span role="status" className="min-w-0 wrap-anywhere tabular-nums">
        本页已选 {selected.length} 条
        {single &&
          (single.source === "local"
            ? ` · 本地登记 ${single.registrationId} · V${single.version}`
            : ` · ${single.id} · 档案状态 ${statusLabel(single)} · 业务状态 ${single.businessStatus ?? "未提供"}`)}
      </span>
      {registration && local && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={(event) => local.show({ mode: "view", row: registration, trigger: event.currentTarget })}
        >
          <Eye /> 查看所选登记
        </Button>
      )}
      {sources.length === selected.length && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={!selected.length}
          onClick={(event) => open(archiveView(sources, event.currentTarget))}
        >
          <Eye /> {selected.length > 1 ? "逐条查看所选" : "查看所选来源档案"}
        </Button>
      )}
      {!registration && sources.length !== selected.length && <span>请逐行查看。修改时仅勾选一条本地登记。</span>}
      {selected.length > 0 && (
        <Button type="button" size="sm" variant="ghost" onClick={clear}>
          清空勾选
        </Button>
      )}
      {selected.length > 0 && <span className="text-muted-foreground">翻页清空勾选</span>}
      {sources.length > 0 && <span className="text-muted-foreground">来源档案只读，保留原票作废状态和附件。</span>}
    </div>
  );
}

export function Archive({ items, stationName, open, local }: Props) {
  const { selected, marked, setChecked, header, checkbox } = useWorkSelection(items, items);
  const table = (
    <table
      data-ledger=""
      className="data-table daily-table [&_input]:accent-primary [&_input]:size-4 [&_input]:cursor-pointer"
    >
      <caption className="sr-only">两票档案，{local && "本地登记按登记时间倒序，"}来源档案按归档日期倒序</caption>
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
          <th className="hidden @xl:table-cell" aria-sort={local ? undefined : "descending"}>
            {local ? "归档日 / 登记时间" : "归档日期"}
          </th>
          <th className="text-right">操作</th>
        </tr>
      </thead>
      <tbody>
        {items.map((item) => {
          if (item.source === "local") {
            const registered = timestamp(item.registeredAt);
            return (
              <tr key={rowKey(item)} className={marked.has(item) ? "bg-(--series-primary)/8" : undefined}>
                <td className="text-center">{checkbox(item, `选择登记 ${item.registrationId}（${item.title}）`)}</td>
                <td className="hidden wrap-anywhere whitespace-normal @3xl:table-cell">{item.project ?? "未指定"}</td>
                <td className="hidden wrap-anywhere whitespace-normal @3xl:table-cell">{stationName}</td>
                <td className="hidden @xl:table-cell">{types[item.type]}</td>
                <td className="hidden @4xl:table-cell">不适用</td>
                <td className="hidden @5xl:table-cell">不适用</td>
                <td className="hidden @5xl:table-cell">不适用</td>
                <td className="text-muted-foreground space-y-1 text-xs wrap-anywhere whitespace-normal">
                  <div className="text-foreground text-sm font-medium">{item.title}</div>
                  <div className="text-(--series-primary)">本地登记 · V{item.version}</div>
                  <div>{item.registrationId}</div>
                  <div>卷内索引 · {item.fileRef}</div>
                  <div className="@3xl:hidden">
                    {item.project ?? "未指定"} · {stationName}
                  </div>
                  <div className="@xl:hidden">
                    {types[item.type]} · 登记 {registered}
                  </div>
                </td>
                <td className="hidden @xl:table-cell">不适用</td>
                <td className="hidden @xl:table-cell">{registered}</td>
                <td className="text-right">
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={`查看登记 ${item.registrationId} 历版`}
                    onClick={(event) => local?.show({ mode: "view", row: item, trigger: event.currentTarget })}
                  >
                    历版
                  </Button>
                </td>
              </tr>
            );
          }
          const time = completionTime(item).slice(0, 16);
          return (
            <tr key={rowKey(item)} className={marked.has(item) ? "bg-(--series-primary)/8" : undefined}>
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
                <div>
                  {local && "来源档案 · 只读 · "}
                  {item.id}
                </div>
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
                      size="sm"
                      className="text-(--series-primary)"
                      aria-label={`查看 ${item.id} 详情与 PDF 预览`}
                      onClick={(event) => open(archiveView([item], event.currentTarget))}
                    >
                      查看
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
      <ArchiveToolbar selected={selected} open={open} clear={() => setChecked([])} local={local} />
      {items.length > 0 && <div className="overflow-x-auto">{table}</div>}
    </>
  );
}

export function resumeArchiveTurn(source: HTMLButtonElement | null, opposite: HTMLButtonElement | null) {
  if (!source?.disabled || !opposite || opposite.disabled) return;
  if (source.ownerDocument.activeElement === source) opposite.focus({ preventScroll: true });
  else resumeTaskFocus(opposite);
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
  const previous = useRef<HTMLButtonElement>(null);
  const next = useRef<HTMLButtonElement>(null);
  const pressed = useRef<HTMLButtonElement>(null);
  function turn(button: HTMLButtonElement, position: number) {
    pressed.current = button.ownerDocument.activeElement === button ? button : null;
    change(position);
  }

  // 只选两条时，反向按钮要在换票后才可用。
  useLayoutEffect(() => {
    resumeArchiveTurn(pressed.current, index === 0 ? next.current : previous.current);
    pressed.current = null;
  }, [index]);

  if (total < 2) return null;
  return (
    <nav aria-label="查看所选档案" className="flex flex-wrap items-center justify-center gap-2">
      <Button
        ref={previous}
        type="button"
        size="sm"
        variant="outline"
        disabled={index === 0}
        onClick={(event) => turn(event.currentTarget, index - 1)}
      >
        上一条
      </Button>
      <span role="status" className="text-sm tabular-nums">
        已选档案 {index + 1} / {total}
      </span>
      <Button
        ref={next}
        type="button"
        size="sm"
        variant="outline"
        disabled={index === total - 1}
        onClick={(event) => turn(event.currentTarget, index + 1)}
      >
        下一条
      </Button>
    </nav>
  );
}
