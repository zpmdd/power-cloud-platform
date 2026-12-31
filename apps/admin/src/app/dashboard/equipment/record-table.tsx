import {
  type ComponentProps,
  cloneElement,
  type ReactElement,
  type ReactNode,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { cn } from "cn";
import { History, PencilLine } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { timestamp } from "@/lib/power";

import { restoreButtonFocus } from "../_components/return-focus";
import { useStation } from "../_components/scope";
import { useTableRows } from "../organization/list-tools";
import { RowCommand, RowMore } from "../safety/_components/row-more";
import {
  accidentOptions,
  eventStatuses,
  eventTypes,
  type Incident,
  inspectable,
  type Kind,
  type Results,
  retirementBlock,
  type Tool,
  toolStatuses,
} from "./records";
import { CheckDue, EventStatus } from "./status";
import { focusLoanEntry, LoanCell } from "./tool-loans";

export type ToolView = {
  id: string;
  inspection?: Tool;
  startEditing?: boolean;
  retirement?: Tool;
  onCloseAutoFocus: (event: Event) => void;
};

export function toolView(id: string, trigger: HTMLButtonElement): ToolView {
  return { id, onCloseAutoFocus: (event) => restoreButtonFocus(trigger, event) };
}

export function toolMaintenance(tool: Tool, trigger: HTMLButtonElement, action: "edit" | "retire"): ToolView {
  return { ...toolView(tool.id, trigger), startEditing: true, retirement: action === "retire" ? tool : undefined };
}

type TableProps = {
  data?: Results;
  kind: Kind;
  open: (id: string, edit?: boolean) => void;
  onToolView: (view: ToolView) => void;
  onRetire: (tool: Tool) => void;
  reload: () => void;
  onSelection?: (event?: Incident) => void;
  onRetention: (event: Incident) => void;
  children: ReactNode;
};

const cycleHeading = "检验周期（月）";

export function RecordCell({ name, value }: { name: string; value: string | ReactElement }) {
  if (
    typeof value !== "string" ||
    name.endsWith("日期") ||
    name === "类型" ||
    name === "事故类别（自述）" ||
    name === "台账状态"
  ) {
    return <td className="whitespace-nowrap">{value || "—"}</td>;
  }
  if (name.endsWith("时间")) {
    return (
      <td title={value}>
        <span className="whitespace-pre">{value.replace(" ", "\n") || "—"}</span>
      </td>
    );
  }
  if (name === cycleHeading) return <td className="text-right">{value || "—"}</td>;
  return (
    <td>
      <div
        className={cn(
          "max-w-60 wrap-anywhere whitespace-pre-wrap",
          name === "事件描述" || name === "编号" ? "min-w-[7em]" : "min-w-[4em]",
        )}
        title={value}
      >
        {value || "—"}
      </div>
    </td>
  );
}

export function Records(props: TableProps) {
  const { station } = useStation();
  const rows = props.data?.items ?? [];
  if (props.kind === "events")
    return (
      <RecordTable<Incident>
        {...props}
        rows={rows.filter((item) => "description" in item)}
        fields={{
          项目部: (item) => item.project,
          电站名称: () => station.name,
          类型: (item) => eventTypes[item.type],
          "事故类别（自述）": (item) => accidentOptions[item.accidentType ?? "unrecorded"],
          事件描述: (item) => item.description,
          发生时间: (item) => timestamp(item.occurredAt),
          发现时间: (item) => (item.foundAt ? timestamp(item.foundAt) : "未知"),
          完成时间: (item) => (item.completedAt ? timestamp(item.completedAt) : ""),
          状态: (item) => eventStatuses[item.status],
        }}
      />
    );
  return (
    <RecordTable<Tool>
      {...props}
      rows={rows.filter((item) => "code" in item)}
      fields={{
        项目部: (item) => item.project,
        名称: (item) => item.name,
        编号: (item) => item.code,
        规格型号: (item) => item.model,
        存放位置: (item) => item.location,
        [cycleHeading]: (item) => String(item.cycleMonths),
        最后一次校验日期: (item) => item.lastCheckDate ?? "",
        下次校验日期: (item) => item.nextCheckDate ?? "",
        台账状态: (item) => toolStatuses[item.status],
      }}
    />
  );
}

export function RecordAction({
  kind,
  label,
  title,
  ...props
}: ComponentProps<typeof Button> & { kind: Kind; label: string; title: string }) {
  const name = `${title} ${label}`;
  if (kind !== "tools") return <Button {...props} aria-label={name} title={title} />;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button {...props} aria-label={name} />
      </TooltipTrigger>
      <TooltipContent>{title}</TooltipContent>
    </Tooltip>
  );
}

export function EditRecord({ id, open }: { id?: string; open: TableProps["open"] }) {
  return (
    <Button size="sm" variant="outline" disabled={id === undefined} onClick={() => id !== undefined && open(id, true)}>
      <PencilLine /> 修改
    </Button>
  );
}

export function eventTarget(row?: Incident | Tool) {
  if (
    row &&
    "description" in row &&
    row.status === "reported" &&
    row.completedAt === null &&
    row.actions.includes("analyze")
  )
    return row;
}

export function EventRetention({ event, open }: { event?: Incident; open: TableProps["onRetention"] }) {
  return (
    <Button
      type="button"
      size="sm"
      variant="outline"
      disabled={!event}
      aria-label={event ? `事件留存 · 核对原说明与更正依据 ${event.id}` : "事件留存"}
      onClick={() => event && open(event)}
    >
      <History /> 事件留存
    </Button>
  );
}

export function RetireTool({
  tool,
  row,
  onRetire,
}: {
  tool?: Tool;
  row?: boolean;
  onRetire: (tool: Tool, trigger: HTMLButtonElement) => void;
}) {
  const blocked = tool ? retirementBlock(tool) : "请在本页选中一件工器具";
  function choose(trigger: HTMLButtonElement) {
    if (tool && !blocked) onRetire(tool, trigger);
  }
  if (row && tool)
    return (
      <RowCommand
        type="button"
        size="sm"
        variant="ghost"
        disabled={!!blocked}
        aria-label={`报废 ${tool.code}${blocked ? ` · ${blocked}` : ""}`}
        title={blocked ?? "报废"}
        choose={choose}
      >
        报废{blocked && <span className="text-xs wrap-anywhere"> · {blocked}</span>}
      </RowCommand>
    );
  return (
    <>
      <Button
        type="button"
        disabled={!!blocked}
        onClick={(event) => choose(event.currentTarget)}
        size="sm"
        variant="outline"
        aria-label={tool ? `报废所选工器具 ${tool.code}` : "报废"}
        title={blocked}
      >
        报废
      </Button>
      {tool && (
        <span className="text-muted-foreground text-xs wrap-anywhere" role="status">
          {tool.code} · {blocked ?? "报废需单独确认，保留台账"}
        </span>
      )}
    </>
  );
}

export function InspectionAction({
  tool,
  tableId,
  open,
}: {
  tool: Tool;
  tableId: string;
  open: TableProps["onToolView"];
}) {
  if (!inspectable(tool)) return null;
  const id = `${tableId}-${encodeURIComponent(JSON.stringify([tool.stationId, tool.id, tool.code]))}`;
  return (
    <RecordAction
      id={id}
      type="button"
      kind="tools"
      label={tool.code}
      title="登记检验"
      size="sm"
      variant="ghost"
      onClick={(event) => {
        const doc = event.currentTarget.ownerDocument;
        open({
          id: tool.id,
          inspection: tool,
          onCloseAutoFocus: (event) => {
            // 保存后清单可能重绘，只回到同一张表中仍可见的同站、同件、同号入口。
            const button = doc.getElementById(id);
            if (button instanceof HTMLButtonElement) restoreButtonFocus(button, event);
          },
        });
      }}
    >
      登记检验
    </RecordAction>
  );
}

function RecordTable<T extends Tool | Incident>({
  data,
  kind,
  open,
  onToolView,
  onRetire,
  reload,
  onSelection,
  onRetention,
  children,
  rows,
  fields,
}: TableProps & { rows: T[]; fields: Record<string, (item: T) => string> }) {
  const { role } = useStation();
  const tableId = useId();
  const { visible, heading, pager } = useTableRows(rows, fields);
  const [picked, setPicked] = useState<T[]>([]);
  const list = useRef<HTMLElement>(null);
  const pendingLoan = useRef<string | null>(null);
  // 重读时行和原按钮都会卸载，只在本次清单重新挂载后接续一次。
  useLayoutEffect(() => {
    if (!data || !list.current || pendingLoan.current === null) return;
    const id = pendingLoan.current;
    pendingLoan.current = null;
    focusLoanEntry(list.current, id);
  }, [data]);
  const operator = role === "operator";
  const editable = (item: T) => operator && ("code" in item || !!eventTarget(item));
  const available = visible.filter(editable);
  const selected = available.filter((row) => picked.includes(row));
  const single = selected.length === 1 ? selected[0] : undefined;
  const event = eventTarget(single);
  useLayoutEffect(() => {
    onSelection?.(event);
  }, [onSelection, event]);
  if (!data) return null;
  const all = available.length > 0 && selected.length === available.length;
  const loans = kind === "tools" && data.supportsLoans;
  return (
    <>
      {operator && (
        <div className="flex flex-wrap items-center gap-2 px-4 pb-3 @xl:px-5">
          {!onSelection && <EditRecord id={single?.id} open={open} />}
          {!onSelection && kind === "events" && <EventRetention event={event} open={onRetention} />}
          {kind === "tools" && (
            <RetireTool tool={single && "code" in single ? single : undefined} onRetire={onRetire} />
          )}
          <span className="text-muted-foreground text-sm" aria-live="polite">
            本页已选 {selected.length} 条{kind === "events" && !selected.length && " · 仅流转前可更正"}
            {event && (
              <span className="wrap-anywhere">
                · 事件编号 {event.id} · V{event.version}
              </span>
            )}
          </span>
        </div>
      )}
      <section
        ref={list}
        aria-label={kind === "events" ? "不安全事件表格，可横向滚动" : "安全工器具台账表格，可横向滚动"}
        className="overflow-x-auto"
        // biome-ignore lint/a11y/noNoninteractiveTabindex: 键盘可聚焦表格滚动区，横向查看完整列。
        tabIndex={0}
      >
        <table
          data-ledger=""
          className="data-table [&_th[aria-sort]>button>svg]:shrink-0"
          aria-label={kind === "events" ? "不安全事件" : "安全工器具台账"}
        >
          <thead>
            <tr>
              {operator && (
                <th className="w-[40px] text-center">
                  <input
                    type="checkbox"
                    aria-label="全选本页可修改记录"
                    checked={all}
                    ref={(box) => {
                      if (box) box.indeterminate = selected.length > 0 && !all;
                    }}
                    disabled={!available.length}
                    onChange={() => setPicked(all ? [] : available)}
                  />
                </th>
              )}
              {Object.keys(fields).map((name) =>
                cloneElement(heading(name), {
                  key: name,
                  className: cn(
                    name === cycleHeading && "text-right",
                    name.length > 4
                      ? "[&>button]:min-w-[calc(4em+1rem)] [&>button]:text-balance [&>button]:whitespace-normal"
                      : "[&>button]:whitespace-nowrap",
                  ),
                }),
              )}
              {kind === "tools" && <th>到期提示</th>}
              {loans && <th>领用演练</th>}
              <th className="border-l text-right">操作</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((item) => {
              const label = "code" in item ? item.code : item.description;
              const tracking = "actions" in item && item.actions.length > 0;
              const checked = selected.includes(item);
              return (
                <tr key={item.id} data-tool-id={kind === "tools" ? item.id : undefined}>
                  {operator && (
                    <td className="text-center">
                      <input
                        type="checkbox"
                        aria-label={`选择 ${label}`}
                        disabled={!editable(item)}
                        checked={checked}
                        onChange={() =>
                          setPicked(checked ? selected.filter((row) => row !== item) : [...selected, item])
                        }
                      />
                    </td>
                  )}
                  {Object.entries(fields).map(([name, value]) => (
                    <RecordCell
                      key={name}
                      name={name}
                      value={
                        name === "状态" && "description" in item ? <EventStatus status={item.status} /> : value(item)
                      }
                    />
                  ))}
                  {"code" in item && (
                    <td className="whitespace-nowrap">
                      <CheckDue tool={item} />
                    </td>
                  )}
                  {loans && "code" in item && (
                    <LoanCell
                      tool={item}
                      reload={() => {
                        pendingLoan.current = item.id;
                        reload();
                      }}
                    />
                  )}
                  <td className="border-l text-right">
                    <RecordAction
                      data-tool-view={kind === "tools" ? "" : undefined}
                      kind={kind}
                      label={label}
                      variant="ghost"
                      className="text-(--series-primary)"
                      size="sm"
                      title={tracking ? "处理跟踪" : "查看"}
                      onClick={(event) =>
                        kind === "tools" ? onToolView(toolView(item.id, event.currentTarget)) : open(item.id)
                      }
                    >
                      {tracking ? "处理跟踪" : "查看"}
                    </RecordAction>
                    {editable(item) &&
                      (kind === "tools" && "code" in item ? (
                        <>
                          <InspectionAction tool={item} tableId={tableId} open={onToolView} />
                          <RowMore label={item.code}>
                            <RowCommand
                              size="sm"
                              variant="ghost"
                              aria-label={`修改 ${item.code}`}
                              choose={(trigger) => onToolView(toolMaintenance(item, trigger, "edit"))}
                            >
                              修改
                            </RowCommand>
                            <RetireTool
                              row
                              tool={item}
                              onRetire={(tool, trigger) => onToolView(toolMaintenance(tool, trigger, "retire"))}
                            />
                          </RowMore>
                        </>
                      ) : (
                        <RecordAction
                          kind={kind}
                          label={label}
                          title="修改"
                          size="sm"
                          variant="ghost"
                          onClick={() => open(item.id, true)}
                        >
                          修改
                        </RecordAction>
                      ))}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>
      {!rows.length && children}
      {pager}
    </>
  );
}
