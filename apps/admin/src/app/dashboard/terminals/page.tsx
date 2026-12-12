"use client";

import { useState } from "react";

import { Download, LoaderCircle, Plus, RotateCcw } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useOperation } from "@/hooks/use-resource";
import { download } from "@/lib/api";
import { downloadName } from "@/lib/download-name";
import { timestamp } from "@/lib/power";

import { PageHeading } from "../_components/controls";
import { useStation } from "../_components/scope";
import { Empty, Failure, Pending } from "../_components/state";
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
  const query = queryFor(filters);
  const list = useTerminalList(role, station.id, query);
  const rows = list.data?.rows;
  const exportPath = rows?.length ? list.data?.exportPath : undefined;
  const enabled = rows?.filter((row) => row.status === "enabled").length;

  function refresh() {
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
        reload={refresh}
      >
        {writable && (
          <Button onClick={() => setPanel({ view: "create" })}>
            <Plus />
            新增终端
          </Button>
        )}
      </PageHeading>
      <section className="panel overflow-hidden" aria-label="终端档案">
        <div className="grid grid-cols-2 items-end gap-3 border-b p-4 @xl:px-5 @3xl:grid-cols-[1fr_1fr_auto_auto_auto]">
          <div className="min-w-0 space-y-2">
            <Label htmlFor="filter-code">终端编号</Label>
            <Input
              id="filter-code"
              maxLength={40}
              placeholder="按编号筛选"
              value={filters.code}
              onChange={(event) => setFilters({ ...filters, code: event.target.value })}
            />
          </div>
          <div className="min-w-0 space-y-2">
            <Label htmlFor="filter-name">终端名称</Label>
            <Input
              id="filter-name"
              maxLength={60}
              placeholder="按名称筛选"
              value={filters.name}
              onChange={(event) => setFilters({ ...filters, name: event.target.value })}
            />
          </div>
          {(["taskType", "status"] as const).map((key) => (
            <div key={key} className="space-y-2">
              <Label htmlFor={key}>{key === "taskType" ? "任务类型" : "台账状态"}</Label>
              <Select value={filters[key]} onValueChange={(value) => setFilters({ ...filters, [key]: value })}>
                <SelectTrigger id={key} className="w-full @3xl:min-w-28">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent position="popper">
                  <SelectItem value="all">{key === "taskType" ? "全部类型" : "全部状态"}</SelectItem>
                  {Object.entries(key === "taskType" ? taskNames : statusNames).map(([value, label]) => (
                    <SelectItem key={value} value={value}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          ))}
          <Button
            variant="outline"
            className="col-span-2 @3xl:col-auto"
            disabled={!query && !filters.code && !filters.name}
            onClick={() => setFilters(initial)}
          >
            <RotateCcw />
            重置筛选
          </Button>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 @xl:px-5">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <h2 className="panel-title">{query ? "筛选结果" : "本站终端"}</h2>
            {rows && (
              <span className="text-muted-foreground text-xs tabular-nums" aria-live="polite">
                共 {rows.length} 台 · 启用 {enabled} 台
              </span>
            )}
          </div>
          <TerminalExport key={`${role}:${exportPath ?? ""}`} path={exportPath} refresh={refresh} />
        </div>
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
              <Button variant="outline" size="sm" onClick={() => setFilters(initial)}>
                查看本站全部终端
              </Button>
            )}
          </Empty>
        )}
        {rows && rows.length > 0 && (
          <div className="overflow-x-auto">
            <table className="data-table">
              <thead>
                <tr>
                  <th>终端名称 / 编号</th>
                  <th className="hidden @md:table-cell">任务类型</th>
                  <th>台账状态 / 绑定人员</th>
                  <th className="hidden @4xl:table-cell">更新时间</th>
                  <th className="text-right">操作</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id}>
                    <td>
                      <div className="max-w-40 truncate font-medium @xl:max-w-64" title={row.name}>
                        {row.name}
                      </div>
                      <div className="text-muted-foreground max-w-40 truncate text-xs @xl:max-w-64" title={row.code}>
                        {row.code}
                      </div>
                      <div className="text-muted-foreground text-xs @md:hidden">{taskNames[row.taskType]}</div>
                      {row.codeConflict && (
                        <p className="text-destructive mt-1 text-xs">
                          历史编号重复 · {writable ? "请维护编号" : "待处理"}
                        </p>
                      )}
                    </td>
                    <td className="hidden @md:table-cell">{taskNames[row.taskType]}</td>
                    <td>
                      <span
                        className={
                          row.status === "enabled" ? "font-medium text-(--series-secondary)" : "text-muted-foreground"
                        }
                      >
                        {statusNames[row.status]}
                      </span>
                      <p className="text-muted-foreground text-xs">
                        {row.boundPerson === undefined ? "暂无绑定信息" : (row.boundPerson?.name ?? "未绑定")}
                      </p>
                    </td>
                    <td className="text-muted-foreground hidden @4xl:table-cell">{timestamp(row.updatedAt)}</td>
                    <td className="text-right">
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label={`${row.code} 详情`}
                        onClick={() => setPanel({ view: "detail", id: row.id })}
                      >
                        详情
                      </Button>
                      {writable && (
                        <>
                          <Button
                            size="sm"
                            variant="ghost"
                            className="text-(--series-primary)"
                            aria-label={`${row.code} 维护`}
                            onClick={() => setPanel({ view: "edit", id: row.id })}
                          >
                            维护
                          </Button>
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
