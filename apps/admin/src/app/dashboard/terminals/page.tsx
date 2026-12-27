"use client";

import { useState } from "react";

import { Download, Eye, LoaderCircle, PencilLine, Plus } from "lucide-react";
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
import { RegisterTools, UnavailableDelete, useRegisterRows } from "../devices/register-list";
import { initial, type Panel, queryFor, statusNames, taskNames } from "./terminal";
import { TerminalDialog } from "./terminal-dialog";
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
        title={filename}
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
  const [panel, setPanel] = useState<Panel>();
  const [filters, setFilters] = useState(initial);
  const work = useBusinessView() === "terminals";
  const [query, setQuery] = useState("");
  const pending = queryFor(filters) !== query;
  const list = useTerminalList(role, station.id, query);
  const rows = list.data?.rows;
  const table = useRegisterRows(rows ?? []);
  const exportPath = rows?.length && !pending ? list.data?.exportPath : undefined;
  const one = table.one;
  const enabled = rows?.filter((row) => row.status === "enabled").length;

  function search(next: typeof initial) {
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
    table.clear();
    setPanel(undefined);
    list.reload();
  }

  return (
    <div className="space-y-5">
      <PageHeading
        title="终端台账"
        detail={
          <>
            {station.name} · {station.id}
            {!writable && " · 只读"}　绑定人员仅用于本机演示。台账状态不代表设备在线，不影响现场 PAD 作业。
          </>
        }
      />
      <section className="panel min-w-0 overflow-hidden" aria-label="终端档案">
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
                  <Button variant="outline" size="sm" onClick={() => setPanel({ view: "create" })}>
                    <Plus />
                    新增
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={!one || pending}
                    onClick={() => one && setPanel({ view: "edit", id: one.id })}
                  >
                    <PencilLine />
                    修改
                  </Button>
                  <UnavailableDelete count={table.selected.length} />
                </>
              )}
              <TerminalExport key={JSON.stringify([role, exportPath])} path={exportPath} refresh={refresh} />
            </>
          }
        >
          <label htmlFor="filter-code" className="flex min-w-0 flex-1 basis-40 items-center gap-2">
            <span className="shrink-0">编号</span>
            <Input
              id="filter-code"
              aria-label="终端编号"
              maxLength={40}
              placeholder="请输入编号"
              value={filters.code}
              onChange={(event) => change({ ...filters, code: event.target.value })}
            />
          </label>
          <label htmlFor="filter-name" className="flex min-w-0 flex-1 basis-40 items-center gap-2">
            <span className="shrink-0">名称</span>
            <Input
              id="filter-name"
              aria-label="终端名称"
              maxLength={60}
              placeholder="请输入名称"
              value={filters.name}
              onChange={(event) => change({ ...filters, name: event.target.value })}
            />
          </label>
          {(["status", "taskType"] as const).map((key) => (
            <div key={key} className="flex items-center gap-2">
              {key === "status" ? "状态" : "任务类型"}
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
            </div>
          ))}
        </RegisterTools>
        <p className="text-muted-foreground px-4 pb-3 text-xs" aria-live="polite">
          {rows && `匹配 ${rows.length} 台 · 启用 ${enabled} 台。`}
          导出包含全部匹配结果，不限本页或勾选项。{writable && "删除未开放。"}
        </p>
        {list.data && !list.data.exportPath && (
          <p role="status" className="text-muted-foreground px-4 pb-3 text-sm @xl:px-5">
            当前服务未提供终端清单版本，仍可查阅台账。为避免下载与页面不一致，暂不能导出 CSV。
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
            <table className="data-table [&_td]:px-2.5 [&_th]:px-2.5">
              <thead>
                <tr>
                  <th>{table.all}</th>
                  <th>名称</th>
                  <th>任务类型</th>
                  <th>电站名称/项目部</th>
                  <th>编号</th>
                  <th>SIM卡</th>
                  <th>状态</th>
                  <th>绑定人员</th>
                  <th>更新时间</th>
                  <th className="text-right">操作</th>
                </tr>
              </thead>
              <tbody>
                {table.visible.map((row) => (
                  <tr key={row.id} className={table.selected.includes(row) ? "bg-blue-500/7" : undefined}>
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
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        title="查看详情"
                        aria-label={`${row.code} 详情`}
                        onClick={() => setPanel({ view: "detail", id: row.id })}
                      >
                        <Eye />
                      </Button>
                      {writable && (
                        <>
                          <Button
                            size="icon-sm"
                            variant="ghost"
                            title="修改终端档案"
                            className="text-(--series-primary)"
                            aria-label={`${row.code} 修改`}
                            onClick={() => setPanel({ view: "edit", id: row.id })}
                          >
                            <PencilLine />
                          </Button>
                          <UnavailableDelete target={row.code} />
                          {row.boundPerson !== undefined && row.status === "enabled" && (
                            <Button
                              size="sm"
                              variant="ghost"
                              disabled={row.codeConflict && !row.boundPerson}
                              aria-label={`${row.code} ${row.boundPerson ? "换绑或解绑" : "绑定人员"}`}
                              onClick={() => setPanel({ view: "binding", row })}
                            >
                              {row.boundPerson ? "换绑 / 解绑" : "绑定"}
                            </Button>
                          )}
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={row.codeConflict && row.status === "disabled"}
                            aria-label={`${row.code} ${row.status === "enabled" ? "停用" : "启用"}`}
                            onClick={() => setPanel({ view: "status", row })}
                          >
                            {row.status === "enabled" ? "停用" : "启用"}
                          </Button>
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
