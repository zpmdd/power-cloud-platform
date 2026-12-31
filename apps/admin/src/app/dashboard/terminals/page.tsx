"use client";

import { useLayoutEffect, useRef, useState } from "react";

import { Download, LoaderCircle, PencilLine, Plus } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useOperation } from "@/hooks/use-resource";
import { download } from "@/lib/api";
import { downloadName } from "@/lib/download-name";
import { timestamp } from "@/lib/power";

import { PageHeading } from "../_components/controls";
import { useStation } from "../_components/scope";
import { Empty, Failure, Pending } from "../_components/state";
import { useBusinessView } from "../_components/workspace/business-view";
import { FilterField } from "../assets/filter-field";
import { RowAction, RowMore } from "../assets/row-actions";
import { RegisterTools, useRegisterRows } from "../devices/register-list";
import { resumeBindingEntry } from "./binding";
import { initial, type Panel, queryFor, statusNames, type TerminalRow, taskNames } from "./terminal";
import { TerminalDialog } from "./terminal-dialog";
import { TerminalStatusButton } from "./terminal-status-button";
import { useTerminalList } from "./use-terminal-list";

function TerminalExport({ path, refresh }: { path?: string; refresh: () => void }) {
  const { station, role } = useStation();
  const { busy, failure, execute } = useOperation({ readOnly: true });
  const filename = downloadName(`${station.id}-terminals.csv`);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Failure
        failure={
          failure?.conflict
            ? { conflict: true, message: "终端台账或筛选结果已变更，请重新加载并核对后再点击导出 CSV。" }
            : failure
        }
        onRefresh={refresh}
      />
      <Button
        disabled={!path || busy || failure?.conflict}
        title={`导出全部匹配项 · ${filename}`}
        aria-label="导出 CSV（全部匹配项）"
        onClick={() => {
          if (!path || failure?.conflict) return;
          void execute(
            (signal) => download(role, path, signal, filename),
            () => toast.success(`已请求下载 ${filename}`),
          );
        }}
      >
        {busy ? <LoaderCircle className="motion-safe:animate-spin" /> : <Download />}
        导出 CSV
      </Button>
    </div>
  );
}

export default function Page() {
  const { station, role } = useStation();
  const writable = role === "operator";
  const [panel, setPanel] = useState<(Panel & { trigger: HTMLButtonElement }) | undefined>(undefined);
  const [filters, setFilters] = useState(initial);
  const work = useBusinessView() === "terminals";
  const [query, setQuery] = useState("");
  const pending = queryFor(filters) !== query;
  const list = useTerminalList(role, station.id, query);
  const rows = list.data?.rows;
  const table = useRegisterRows(rows ?? []);
  const ledger = useRef<HTMLElement>(null);
  const bindingReturn = useRef<string | undefined>(undefined);
  const exportPath = rows?.length && !pending ? list.data?.exportPath : undefined;
  const one = table.one;
  const enabled = rows?.filter((row) => row.status === "enabled").length;

  // 重读会卸载旧行，按终端 ID 接续一次，避免历史编号重复时找错行。
  useLayoutEffect(() => {
    const id = bindingReturn.current;
    if (!id || (!rows && !list.error)) return;
    bindingReturn.current = undefined;
    if (rows && ledger.current) resumeBindingEntry(ledger.current, id);
  }, [rows, list.error]);

  function reviewStatus(row: TerminalRow, trigger: HTMLButtonElement) {
    setPanel({ view: "status", row, trigger });
  }

  function search(next: typeof initial) {
    bindingReturn.current = undefined;
    setQuery(queryFor(next));
    table.reset();
  }

  function change(next: typeof initial) {
    setFilters(next);
    if (!work) search(next);
  }

  function reset() {
    setFilters(initial);
    search(initial);
  }

  function refresh() {
    bindingReturn.current = panel?.view === "binding" ? panel.row.id : undefined;
    table.clear();
    setPanel(undefined);
    list.reload();
  }

  return (
    <div className="@container space-y-4">
      <PageHeading title={work ? "PAD 终端" : "终端台账"} detail={writable ? null : "只读"} />
      <section ref={ledger} tabIndex={-1} className="panel min-w-0 overflow-hidden" aria-label="终端档案">
        <RegisterTools
          label="PAD终端"
          selected={table.selected}
          search={() => search(filters)}
          pending={pending}
          reset={reset}
          refresh={refresh}
          actions={
            <>
              {writable && (
                <>
                  <Button
                    size="sm"
                    aria-haspopup="dialog"
                    onClick={(event) => setPanel({ view: "create", trigger: event.currentTarget })}
                  >
                    <Plus />
                    新增
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={!one || pending}
                    aria-haspopup="dialog"
                    onClick={(event) => one && setPanel({ view: "edit", id: one.id, trigger: event.currentTarget })}
                  >
                    <PencilLine />
                    修改
                  </Button>
                  <TerminalStatusButton one={one} blocked={pending || !!panel} review={reviewStatus} />
                </>
              )}
              <TerminalExport key={JSON.stringify([role, exportPath])} path={exportPath} refresh={refresh} />
            </>
          }
        >
          <FilterField label="终端编号" htmlFor="filter-code">
            <Input
              id="filter-code"
              aria-label="终端编号"
              maxLength={40}
              placeholder="请输入编号"
              value={filters.code}
              onChange={(event) => change({ ...filters, code: event.target.value })}
            />
          </FilterField>
          <FilterField label="终端名称" htmlFor="filter-name">
            <Input
              id="filter-name"
              aria-label="终端名称"
              maxLength={60}
              placeholder="请输入名称"
              value={filters.name}
              onChange={(event) => change({ ...filters, name: event.target.value })}
            />
          </FilterField>
          {(["status", "taskType"] as const).map((key) => (
            <FilterField key={key} label={key === "status" ? "台账状态" : "任务类型"}>
              <Select value={filters[key]} onValueChange={(value) => change({ ...filters, [key]: value })}>
                <SelectTrigger aria-label={key === "status" ? "台账状态" : "任务类型"}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent position="popper">
                  <SelectItem value="all">{key === "status" ? "全部状态" : "全部类型"}</SelectItem>
                  {Object.entries(key === "status" ? statusNames : taskNames).map(([value, label]) => (
                    <SelectItem key={value} value={value}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </FilterField>
          ))}
        </RegisterTools>
        {rows && (
          <p className="text-muted-foreground px-4 pb-3 text-(length:--work-body) tabular-nums" aria-live="polite">
            匹配 {rows.length} 台 · 启用 {enabled} 台
          </p>
        )}
        {list.data && !list.data.exportPath && (
          <p role="status" className="text-muted-foreground px-4 pb-3 text-sm @xl:px-5">
            当前服务未提供终端清单版本，暂不能导出 CSV。
          </p>
        )}
        {!rows && <Pending {...list} />}
        {rows && !rows.length && (
          <Empty>
            {query ? "没有符合当前条件的终端" : "本站暂无终端档案"}
            {query && (
              <Button variant="outline" size="sm" onClick={reset}>
                查看本站全部终端
              </Button>
            )}
          </Empty>
        )}
        {rows && rows.length > 0 && (
          <div className="overflow-x-auto">
            <table aria-label="终端清单" className="data-table min-w-[880px] table-fixed [&_td]:px-2 [&_th]:px-2">
              <thead>
                <tr>
                  <th className="w-10">{table.all}</th>
                  <th className="w-[15%]">名称</th>
                  <th>任务类型</th>
                  <th>电站名称/项目部</th>
                  <th>编号</th>
                  <th className="w-[76px]">SIM 卡</th>
                  <th className="w-[96px]">台账状态</th>
                  <th>绑定人员</th>
                  <th className="w-[114px]">更新时间</th>
                  <th className={writable ? "w-[156px] text-right" : "w-[72px] text-right"}>操作</th>
                </tr>
              </thead>
              <tbody>
                {table.visible.map((row) => (
                  <tr key={row.id} data-terminal-id={row.id} aria-selected={table.selected.includes(row)}>
                    <td>{table.check(row)}</td>
                    <td className="font-medium">{row.name}</td>
                    <td>{taskNames[row.taskType]}</td>
                    <td>{station.name}</td>
                    <td className="tabular-nums">
                      {row.code}
                      {row.codeConflict && (
                        <p className="text-destructive mt-1 text-xs">
                          历史编号重复 · {writable ? "请维护编号" : "待处理"}
                        </p>
                      )}
                    </td>
                    <td className="text-muted-foreground" title="未提供 SIM 卡资料">
                      —
                    </td>
                    <td>
                      <span
                        className={
                          row.status === "enabled" ? "font-medium text-(--series-secondary)" : "text-muted-foreground"
                        }
                      >
                        {statusNames[row.status]}
                      </span>
                    </td>
                    <td className="text-muted-foreground text-xs">
                      {row.boundPerson === undefined ? "暂无绑定信息" : (row.boundPerson?.name ?? "未绑定")}
                    </td>
                    <td className="text-muted-foreground">{timestamp(row.updatedAt)}</td>
                    <td className="text-right">
                      <RowAction
                        dialog
                        label={`查看 ${row.code} 详情`}
                        title="查看详情"
                        choose={(trigger) => setPanel({ view: "detail", id: row.id, trigger })}
                      >
                        查看
                      </RowAction>
                      {writable && (
                        <>
                          <RowAction
                            dialog
                            label={`${row.code} 修改`}
                            title="修改终端档案"
                            choose={(trigger) => setPanel({ view: "edit", id: row.id, trigger })}
                          >
                            修改
                          </RowAction>
                          <RowMore label={`${row.name} · ${row.code}`}>
                            {row.boundPerson !== undefined && row.status === "enabled" && (
                              <RowAction
                                dialog
                                disabled={row.codeConflict && !row.boundPerson}
                                title={row.codeConflict && !row.boundPerson ? "请先维护重复编号" : undefined}
                                label={`${row.code} ${row.boundPerson ? "换绑或解绑" : "绑定人员"}`}
                                choose={(trigger) => setPanel({ view: "binding", row, trigger })}
                              >
                                {row.boundPerson ? "换绑或解绑" : "绑定人员"}
                              </RowAction>
                            )}
                            <TerminalStatusButton row={row} blocked={!!panel} review={reviewStatus} />
                          </RowMore>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {rows && table.pager}
      </section>
      {panel && (
        <TerminalDialog
          panel={panel}
          close={() => setPanel(undefined)}
          refresh={refresh}
          saved={(record) => {
            refresh();
            let message = "已保存";
            if (panel.view === "status") message = `已${statusNames[record.status]}`;
            if (panel.view === "binding") {
              message = record.boundPerson ? `已绑定${record.boundPerson.name}` : "已解绑";
            }
            toast.success(`${record.code} 台账${message}`, {
              description: `${record.name} · ${statusNames[record.status]} · V${record.version}`,
            });
          }}
        />
      )}
    </div>
  );
}
