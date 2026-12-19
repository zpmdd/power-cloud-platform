"use client";

import { useEffect, useState } from "react";

import dynamic from "next/dynamic";

import { FileText, History } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useResource } from "@/hooks/use-resource";
import { ApiError, errorMessage, jsonRequest, stationPath } from "@/lib/api";
import type { Role } from "@/lib/power";

import { FileButton, PageHeading } from "../_components/controls";
import { useStation } from "../_components/scope";
import { Empty, Pending } from "../_components/state";
import {
  ArchiveFilters,
  archiveQuery,
  initialFilters,
  matchesArchive,
  statuses,
  type Ticket,
  ticketCsvName,
  types,
} from "./archive-filters";
import { AttachmentPreview, type TicketAttachment } from "./attachment-preview";

const Drills = dynamic(() => import("./_drills/drills"), {
  loading: () => <p role="status">正在加载本机虚构演练，不构成作业许可。</p>,
});

type Detail = Ticket & { stationName: string; attachment: TicketAttachment };
type ProjectOptions = { data?: string[]; unsupported?: boolean; error?: string };

// 旧服务按档案编号查找 filters。保留 HTTP 状态，避免仅据错误文字回落。
function useProjectOptions(role: Role, path: string) {
  const [revision, setRevision] = useState(0);
  const [state, setState] = useState<ProjectOptions & { revision: number }>({ revision: 0 });
  useEffect(() => {
    const controller = new AbortController();
    const finish = (result: ProjectOptions) => {
      if (!controller.signal.aborted) setState({ ...result, revision });
    };
    void jsonRequest<unknown>(role, path, controller.signal).then(
      (data) => {
        if (Array.isArray(data) && data.every((name) => typeof name === "string" && name.trim())) finish({ data });
        else finish({ error: "返回的项目部清单格式无效" });
      },
      (error) => {
        if (error instanceof ApiError && error.status === 404 && error.message === "档案不存在") {
          finish({ unsupported: true });
        } else {
          finish({ error: errorMessage(error) || "项目部接口未返回错误说明" });
        }
      },
    );
    return () => controller.abort();
  }, [role, path, revision]);
  return { ...(state.revision === revision ? state : undefined), reload: () => setRevision((value) => value + 1) };
}

function statusLabel(ticket: Ticket) {
  return ticket.status ? statuses[ticket.status] : "未提供";
}

function completionTime(ticket: Ticket) {
  if (ticket.status === "voided" || !ticket.completedAt) return "未记录";
  return ticket.completedAt.replace("T", " ").replace(/\+08:00$/, "");
}

function TicketDialog({ item, close }: { item: Ticket; close: () => void }) {
  const { station, role } = useStation();
  const { id } = item;
  const path = stationPath(station.id, `tickets/${encodeURIComponent(id)}`);
  const detail = useResource<Detail>(role, path);
  const data = detail.data;
  const invalid =
    data !== undefined &&
    (!data ||
      data.stationId !== station.id ||
      data.id !== id ||
      data.type !== item.type ||
      data.status !== item.status ||
      data.archivedOn !== item.archivedOn ||
      data.title !== item.title ||
      (data.project ?? null) !== (item.project ?? null) ||
      (data.completedAt ?? null) !== (item.completedAt ?? null) ||
      typeof data.stationName !== "string" ||
      !data.attachment ||
      !data.attachment.id);
  const ticket = invalid ? undefined : data;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent className="max-h-[94dvh] grid-cols-[minmax(0,1fr)] gap-3 overflow-y-auto p-3 sm:max-w-3xl sm:p-4">
        <DialogHeader className="pr-6">
          <DialogTitle className="leading-snug wrap-anywhere">
            {ticket ? `${types[ticket.type]} · ${ticket.title}` : "档案详情"}
          </DialogTitle>
          <DialogDescription className="wrap-anywhere tabular-nums">
            {id} · {ticket?.stationName ?? station.name}
            {ticket && ` · ${ticket.archivedOn} 归档 · ${statusLabel(ticket)}`}
          </DialogDescription>
          {ticket && (
            <div className="flex flex-wrap justify-center gap-x-5 gap-y-1 text-sm sm:justify-start">
              <span className="wrap-anywhere">项目部 {ticket.project ?? "未记录"}</span>
              <span className="tabular-nums">完成时间（东八区） {completionTime(ticket)}</span>
            </div>
          )}
          {ticket?.status === "voided" && (
            <p className="text-muted-foreground text-xs">该虚构档案已标记作废，保留原附件以供回查。</p>
          )}
        </DialogHeader>
        {ticket ? (
          <AttachmentPreview attachment={ticket.attachment} ticketPath={path} />
        ) : (
          <Pending
            error={invalid ? "档案详情与清单不符，已停止预览。请重试或返回清单刷新。" : detail.error}
            reload={detail.reload}
          />
        )}
        <Button variant="outline" className="justify-self-end" onClick={close}>
          返回清单
        </Button>
      </DialogContent>
    </Dialog>
  );
}

function Archive({ items, open }: { items: Ticket[]; open: (item: Ticket) => void }) {
  return (
    <table className="data-table daily-table">
      <caption className="sr-only">两票档案，按归档日期从新到旧排列</caption>
      <thead>
        <tr>
          <th className="hidden @3xl:table-cell">档案编号</th>
          <th className="hidden @xl:table-cell">票种</th>
          <th>档案名称 / 项目部</th>
          <th className="hidden @xl:table-cell">档案状态</th>
          <th className="hidden @5xl:table-cell">完成时间（东八区）</th>
          <th className="hidden @xl:table-cell" aria-sort="descending">
            归档日期
          </th>
          <th className="text-right">附件</th>
        </tr>
      </thead>
      <tbody>
        {items.map((item) => (
          <tr key={item.id}>
            <td className="hidden max-w-48 wrap-anywhere whitespace-normal @3xl:table-cell">{item.id}</td>
            <td className="hidden @xl:table-cell">{types[item.type]}</td>
            <td>
              <div className="font-medium wrap-anywhere whitespace-normal">{item.title}</div>
              <div className="text-muted-foreground mt-0.5 text-xs wrap-anywhere whitespace-normal">
                {item.project ?? "未记录"}
              </div>
              <div className="text-muted-foreground mt-0.5 text-xs wrap-anywhere whitespace-normal @3xl:hidden">
                {item.id}
              </div>
              <div className="text-muted-foreground mt-1 text-xs whitespace-normal @xl:hidden">
                {types[item.type]} · {statusLabel(item)} · 归档 {item.archivedOn}
              </div>
              <div className="text-muted-foreground mt-1 text-xs whitespace-normal @5xl:hidden">
                完成时间 {completionTime(item)}
              </div>
            </td>
            <td className="hidden @xl:table-cell">{statusLabel(item)}</td>
            <td className="hidden @5xl:table-cell">{completionTime(item)}</td>
            <td className="hidden @xl:table-cell">{item.archivedOn}</td>
            <td className="text-right">
              <Button
                variant="ghost"
                size="sm"
                className="text-(--series-primary)"
                aria-label={`${item.id} 详情与 PDF 预览`}
                onClick={() => open(item)}
              >
                <FileText className="hidden @md:block" />
                <span className="hidden @3xl:inline">详情与 PDF 预览</span>
                <span className="@3xl:hidden">查看</span>
              </Button>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function TicketArchive() {
  const { station, role, month, update } = useStation();
  const [filters, setFilters] = useState(initialFilters);
  const [selected, select] = useState<Ticket>();
  const [recent, setRecent] = useState<Ticket>();
  const path = stationPath(station.id, "tickets");
  const projects = useProjectOptions(role, `${path}/filters/projects`);
  const checkingProjects = !projects.data && !projects.unsupported && !projects.error;
  const unsupported = projects.unsupported && (filters.mode === "completed" || filters.project !== "all");
  const { query, hint, error } = unsupported ? {} : archiveQuery(filters, month);
  const list = useResource<Ticket[]>(role, query ? `${path}?${query}` : null);
  const params = new URLSearchParams(query);
  const capabilityConflict =
    projects.unsupported &&
    Array.isArray(list.data) &&
    list.data.some((row) => row && (row.project !== undefined || row.completedAt !== undefined));
  const legacy = Boolean(projects.unsupported && !capabilityConflict);
  const projectError = capabilityConflict ? "项目部接口与档案字段不一致" : projects.error;
  // 只有早期没有状态字段的清单需要等待版本确认。正常清单可先查阅。
  const waitingForStatus =
    checkingProjects && Array.isArray(list.data) && list.data.some((row) => row && row.status === undefined);
  const invalid =
    !waitingForStatus &&
    list.data !== undefined &&
    (!Array.isArray(list.data) ||
      list.data.some((row) => !matchesArchive(row, station.id, params, legacy)) ||
      new Set(list.data.map((row) => row.id)).size !== list.data.length);
  const rows = invalid || waitingForStatus ? undefined : list.data;
  const missingStatus = rows?.some((row) => row.status === undefined);
  const exportPath = `${path}/export?${legacy ? "" : "includeDetails=1&"}${query ?? ""}`;
  const canExport = Boolean(query && rows?.length && !missingStatus && (legacy || projects.data));
  const filtered =
    filters.mode !== "month" ||
    filters.type !== "all" ||
    filters.status !== "all" ||
    filters.project !== "all" ||
    Boolean(filters.keyword.trim());
  const reset = () => setFilters(initialFilters);

  return (
    <div className="space-y-5">
      <PageHeading
        title="两票档案"
        detail={`${station.name} · 只读 · 虚构样例仅供查阅`}
        reload={() => {
          list.reload();
          projects.reload();
        }}
      >
        <FileButton
          key={canExport ? exportPath : "disabled"}
          path={exportPath}
          filename={ticketCsvName(station.id, params, { legacy })}
          disabled={!canExport}
        />
      </PageHeading>
      <section className="panel overflow-hidden">
        <ArchiveFilters filters={filters} projects={projects.data} legacy={legacy} change={setFilters} reset={reset} />
        {canExport && (params.has("project") || params.has("q") || params.has("number")) && (
          <p className="text-muted-foreground px-3 pb-3 text-xs @xl:px-5">
            文件名用短标识区分项目部、编号和关键词，不显示这些筛选内容的原文。
          </p>
        )}
        {legacy && (
          <p role="status" className="text-muted-foreground px-3 pb-3 text-sm @xl:px-5">
            旧版服务不支持按项目部或完成时间查询。
            {unsupported && "请重置筛选后再查询。"}
            {missingStatus && "服务未提供档案状态，无法导出。"}
            {canExport && "导出沿用原有 8 列，不含项目部和完成时间。"}
          </p>
        )}
        {projectError && (
          <Pending error={`项目部选项加载失败（${projectError}），暂时无法导出。请重试。`} reload={projects.reload} />
        )}
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 pb-3 @xl:px-5">
          <span className="text-muted-foreground text-xs tabular-nums" aria-live="polite">
            {rows && `共 ${rows.length} 条 · `}按归档日期降序
          </span>
          {recent && !invalid && !list.error && (
            <Button size="sm" variant="ghost" className="text-(--series-primary)" onClick={() => select(recent)}>
              <History />
              回看 {recent.id}
            </Button>
          )}
        </div>
        {error && (
          <p className="text-destructive px-4 pb-4 text-sm" role="alert">
            {error}
          </p>
        )}
        {hint && <Empty>{hint}</Empty>}
        {query && !rows && (
          <Pending
            error={
              invalid ? "档案的站点、票种、状态、日期或其他信息与查询不符，已停止展示和导出。请重试。" : list.error
            }
            reload={list.reload}
          />
        )}
        {rows && rows.length > 0 && <Archive items={rows} open={select} />}
        {rows?.length === 0 && (
          <Empty>
            {filtered ? "没有符合筛选条件的档案。" : "该站本月暂无两票档案。"}
            {filtered && (
              <Button size="sm" variant="outline" onClick={reset}>
                清空筛选
              </Button>
            )}
            {!filtered && month !== "2026-11" && (
              <Button size="sm" variant="outline" onClick={() => update({ month: "2026-11" })}>
                查看 2026 年 11 月样例
              </Button>
            )}
          </Empty>
        )}
      </section>
      {selected && (
        <TicketDialog
          item={selected}
          close={() => {
            setRecent(selected);
            select(undefined);
          }}
        />
      )}
    </div>
  );
}

export default function Page() {
  const { station, role, username, actorId } = useStation();
  return <TicketTabs key={JSON.stringify([station.id, role, username, actorId])} />;
}

function TicketTabs() {
  const { mayLeave } = useStation();
  const [tab, setTab] = useState("archive");
  return (
    <Tabs value={tab} onValueChange={(next) => mayLeave() && setTab(next)} className="gap-4">
      <TabsList aria-label="两票档案">
        <TabsTrigger value="archive">档案查询</TabsTrigger>
        <TabsTrigger value="drills">流程演练</TabsTrigger>
      </TabsList>
      <TabsContent value="archive" className="min-w-0">
        <TicketArchive />
      </TabsContent>
      <TabsContent value="drills" className="min-w-0">
        {tab === "drills" && <Drills />}
      </TabsContent>
    </Tabs>
  );
}
