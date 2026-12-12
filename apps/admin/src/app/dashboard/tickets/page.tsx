"use client";

import { useState } from "react";

import { FileText, Search } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useResource } from "@/hooks/use-resource";
import { stationPath } from "@/lib/api";

import { MonthSelect, PageHeading } from "../_components/controls";
import { useStation } from "../_components/scope";
import { Empty, Pending } from "../_components/state";
import { AttachmentPreview, type TicketAttachment } from "./attachment-preview";

const types = { work: "工作票", operation: "操作票" };
type Ticket = {
  id: string;
  stationId: string;
  type: keyof typeof types;
  title: string;
  archivedOn: string;
};
type Detail = Ticket & { stationName: string; attachment: TicketAttachment };

function TicketDialog({ ticket, close }: { ticket: Ticket; close: () => void }) {
  const { station, role } = useStation();
  const path = stationPath(station.id, `tickets/${encodeURIComponent(ticket.id)}`);
  const detail = useResource<Detail>(role, path);

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent className="max-h-[92dvh] grid-cols-[minmax(0,1fr)] overflow-y-auto sm:max-w-3xl">
        <DialogHeader className="pr-6">
          <DialogTitle className="leading-snug">
            {types[ticket.type]} · {ticket.title}
          </DialogTitle>
          <DialogDescription className="tabular-nums">
            {ticket.id} · {detail.data?.stationName ?? station.name} · {ticket.archivedOn} 归档
          </DialogDescription>
        </DialogHeader>
        {detail.data ? (
          <AttachmentPreview attachment={detail.data.attachment} ticketPath={path} />
        ) : (
          <Pending {...detail} />
        )}
      </DialogContent>
    </Dialog>
  );
}

function Archive({ items, open }: { items: Ticket[]; open: (item: Ticket) => void }) {
  return (
    <div className="overflow-x-auto">
      <table className="data-table daily-table">
        <caption className="sr-only">两票档案，按归档日期从新到旧排列</caption>
        <thead>
          <tr>
            <th className="hidden @lg:table-cell">档案编号</th>
            <th>票种</th>
            <th>档案名称</th>
            <th className="hidden @md:table-cell" aria-sort="descending">
              归档日期
            </th>
            <th className="text-right">附件</th>
          </tr>
        </thead>
        <tbody>
          {items.map((item) => (
            <tr key={item.id}>
              <td className="hidden @lg:table-cell">{item.id}</td>
              <td>{types[item.type]}</td>
              <td>
                <div className="font-medium">{item.title}</div>
                <div className="text-muted-foreground text-xs @lg:hidden">{item.id}</div>
                <div className="text-muted-foreground text-xs @md:hidden">{item.archivedOn}</div>
              </td>
              <td className="hidden @md:table-cell">{item.archivedOn}</td>
              <td className="text-right">
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-(--series-primary)"
                  aria-label={`${item.id} 详情与 PDF 预览`}
                  onClick={() => open(item)}
                >
                  <FileText className="hidden @md:block" />
                  <span className="hidden @md:inline">详情与 PDF 预览</span>
                  <span className="@md:hidden">查看</span>
                </Button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function TicketMonth() {
  const { station, role, month, update } = useStation();
  const [kind, setKind] = useState<"all" | Ticket["type"]>("all");
  const [keyword, setKeyword] = useState("");
  const [selected, select] = useState<Ticket>();
  const query = new URLSearchParams({ month });
  if (kind !== "all") query.set("type", kind);
  if (keyword.trim()) query.set("q", keyword.trim());
  const list = useResource<Ticket[]>(role, stationPath(station.id, `tickets?${query}`));
  const filtered = kind !== "all" || Boolean(keyword.trim());

  return (
    <div className="space-y-5">
      <PageHeading title="两票档案" detail={`${station.name} · 只读 · 虚构样例仅供查阅`} reload={list.reload}>
        <MonthSelect />
      </PageHeading>
      <section className="panel overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 @xl:px-5">
          <div className="flex flex-wrap items-center gap-2">
            <div className="bg-muted/70 inline-flex gap-1 rounded-lg p-1">
              {(["all", "work", "operation"] as const).map((value) => (
                <Button
                  key={value}
                  size="sm"
                  variant={kind === value ? "outline" : "ghost"}
                  aria-pressed={kind === value}
                  onClick={() => setKind(value)}
                >
                  {value === "all" ? "全部" : types[value]}
                </Button>
              ))}
            </div>
            {list.data && (
              <span className="text-muted-foreground text-xs tabular-nums" aria-live="polite">
                共 {list.data.length} 条
              </span>
            )}
          </div>
          <div className="relative w-full @lg:w-56">
            <Search className="text-muted-foreground pointer-events-none absolute top-2 left-2.5 size-4" />
            <Input
              type="search"
              aria-label="按档案编号或名称查询"
              placeholder="搜索档案编号或名称"
              className="pl-8"
              value={keyword}
              maxLength={60}
              onChange={(event) => setKeyword(event.target.value)}
            />
          </div>
        </div>
        {!list.data && <Pending {...list} />}
        {list.data && list.data.length > 0 && <Archive items={list.data} open={select} />}
        {list.data?.length === 0 && (
          <Empty>
            {filtered ? "没有符合筛选条件的档案。" : "该站本月暂无两票档案。"}
            {filtered && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setKind("all");
                  setKeyword("");
                }}
              >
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
      {selected && <TicketDialog ticket={selected} close={() => select(undefined)} />}
    </div>
  );
}

export default function Page() {
  const { station, role, month } = useStation();
  return <TicketMonth key={`${role}/${station.id}/${month}`} />;
}
