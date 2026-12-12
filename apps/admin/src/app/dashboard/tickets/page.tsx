"use client";

import { useState } from "react";

import { FileText, History } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useResource } from "@/hooks/use-resource";
import { stationPath } from "@/lib/api";

import { FileButton, PageHeading } from "../_components/controls";
import { useStation } from "../_components/scope";
import { Empty, Pending } from "../_components/state";
import { ArchiveFilters, archiveQuery, initialFilters, statuses, types } from "./archive-filters";
import { AttachmentPreview, type TicketAttachment } from "./attachment-preview";

type Ticket = {
  id: string;
  stationId: string;
  type: keyof typeof types;
  title: string;
  archivedOn: string;
  status?: keyof typeof statuses;
  project?: string | null;
  completedAt?: string | null;
};
type Detail = Ticket & { stationName: string; attachment: TicketAttachment };

function completionTime(ticket: Ticket) {
  if (ticket.status === "voided" || !ticket.completedAt) return "未记录";
  return ticket.completedAt.replace("T", " ").replace(/\+08:00$/, "");
}

function TicketDialog({ id, close }: { id: string; close: () => void }) {
  const { station, role } = useStation();
  const path = stationPath(station.id, `tickets/${encodeURIComponent(id)}`);
  const detail = useResource<Detail>(role, path);
  const ticket = detail.data;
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
            {ticket && ` · ${ticket.archivedOn} 归档 · ${statuses[ticket.status ?? "archived"]}`}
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
        {ticket ? <AttachmentPreview attachment={ticket.attachment} ticketPath={path} /> : <Pending {...detail} />}
        <Button variant="outline" className="justify-self-end" onClick={close}>
          返回清单
        </Button>
      </DialogContent>
    </Dialog>
  );
}

function Archive({ items, open }: { items: Ticket[]; open: (id: string) => void }) {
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
                {types[item.type]} · {statuses[item.status ?? "archived"]} · 归档 {item.archivedOn}
              </div>
              <div className="text-muted-foreground mt-1 text-xs whitespace-normal @5xl:hidden">
                完成时间 {completionTime(item)}
              </div>
            </td>
            <td className="hidden @xl:table-cell">{statuses[item.status ?? "archived"]}</td>
            <td className="hidden @5xl:table-cell">{completionTime(item)}</td>
            <td className="hidden @xl:table-cell">{item.archivedOn}</td>
            <td className="text-right">
              <Button
                variant="ghost"
                size="sm"
                className="text-(--series-primary)"
                aria-label={`${item.id} 详情与 PDF 预览`}
                onClick={() => open(item.id)}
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
  const [selected, select] = useState<string>();
  const [recent, setRecent] = useState<string>();
  const { query, hint, error } = archiveQuery(filters, month);
  const path = stationPath(station.id, "tickets");
  const list = useResource<Ticket[]>(role, query ? `${path}?${query}` : null);
  const projects = useResource<string[]>(role, `${path}/filters/projects`);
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
          key={query}
          path={`${path}/export?includeDetails=1&${query ?? ""}`}
          filename={`${station.id}-tickets.csv`}
          disabled={!query || !list.data?.length}
        />
      </PageHeading>
      <section className="panel overflow-hidden">
        <ArchiveFilters filters={filters} projects={projects.data} change={setFilters} reset={reset} />
        {projects.error && <Pending error={`项目部选项加载失败（${projects.error}）`} reload={projects.reload} />}
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 pb-3 @xl:px-5">
          <span className="text-muted-foreground text-xs tabular-nums" aria-live="polite">
            {list.data && `共 ${list.data.length} 条 · `}按归档日期降序
          </span>
          {recent && (
            <Button size="sm" variant="ghost" className="text-(--series-primary)" onClick={() => select(recent)}>
              <History />
              回看 {recent}
            </Button>
          )}
        </div>
        {error && (
          <p className="text-destructive px-4 pb-4 text-sm" role="alert">
            {error}
          </p>
        )}
        {hint && <Empty>{hint}</Empty>}
        {query && !list.data && <Pending {...list} />}
        {list.data && list.data.length > 0 && <Archive items={list.data} open={select} />}
        {list.data?.length === 0 && (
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
          id={selected}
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
  const { station, role } = useStation();
  return <TicketArchive key={`${role}/${station.id}`} />;
}
