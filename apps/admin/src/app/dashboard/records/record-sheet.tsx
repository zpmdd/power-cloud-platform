import Link from "next/link";

import { ArrowUpRight, RefreshCw, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { useResource } from "@/hooks/use-resource";

import { useStation } from "../_components/scope";
import { Pending } from "../_components/state";
import { matchesRetention } from "../inspections/inspection";
import { productionStatus } from "../production/production";
import { hasTaskHistory, hasTaskItems } from "../tasks/_components/task-history";
import { RecordBody } from "./record-detail";
import { matches, type RecordDetail, type Row, recordPath, type Section, sections } from "./records";

type Props = { section: Section; item: Row; reload: () => void };

function BusinessLink({ section, id }: { section: Section; id: string }) {
  const { station, update } = useStation();
  const view = sections[section];
  const href =
    section === "production" ? { pathname: view.href, query: { taskId: id, station: station.id } } : view.href;

  function select() {
    if (section === "inspections") update({ taskId: id });
    if (section === "defects") update({ recordDefectId: id });
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3">
      <Button variant="outline" size="sm" asChild>
        <Link href={href} onNavigate={select}>
          前往{view.link}
          {section === "production" && "维护详情"}
          <ArrowUpRight />
        </Link>
      </Button>
      {section === "defects" && <span className="text-muted-foreground text-xs">在当前标签页按本站完整单号定位</span>}
    </div>
  );
}

function Detail({ section, item, reload }: Props) {
  const { role, station } = useStation();
  const resource = useResource<RecordDetail>(role, recordPath(station.id, section, item.id));
  const record = resource.data;
  if (!record) return <Pending {...resource} />;
  if (!matches(record, station.id, section, item.id)) {
    return <Pending error="详情与所选站点或记录不符，请重新加载列表。" reload={reload} />;
  }
  const inspection = "assignedAt" in record ? record : undefined;
  if (item.retainedInspection && (!inspection || !matchesRetention(item.retainedInspection, inspection))) {
    return <Pending error="原号的撤派资料待核，未能确认留存版本或计划，请重新加载列表。" reload={reload} />;
  }
  if (
    section === "production" &&
    item.status === "withdrawn" &&
    (!("startDate" in record) ||
      productionStatus(record) !== "withdrawn" ||
      record.version !== item.version ||
      record.startDate !== item.day ||
      record.endDate !== item.endDate ||
      record.history.at(-1)?.note !== item.withdrawalReason)
  ) {
    return <Pending error="未能核实原号的撤派版本、计划或原因，请重新加载列表。" reload={reload} />;
  }
  return (
    <div className="space-y-4">
      {record.version !== item.version && (
        <div role="status" className="bg-muted flex flex-wrap items-center gap-2 rounded-lg p-3 text-xs">
          记录已从 V{item.version} 更新至 V{record.version}，下方为最新详情。
          <Button size="sm" variant="outline" onClick={reload}>
            <RefreshCw />
            刷新列表
          </Button>
        </div>
      )}
      {(!inspection || (hasTaskHistory(inspection) && hasTaskItems(inspection))) && (
        <BusinessLink section={section} id={record.id} />
      )}
      <RecordBody record={record} />
    </div>
  );
}

export function RecordSheet({ section, item, reload }: Props) {
  const { station } = useStation();
  return (
    <Sheet>
      <SheetTrigger asChild>
        <Button
          size="sm"
          variant="ghost"
          className="text-(--series-primary)"
          aria-label={`查看${sections[section].label} ${item.id} 详情`}
        >
          查看详情
        </Button>
      </SheetTrigger>
      <SheetContent showCloseButton={false} className="gap-0 data-[side=right]:w-full data-[side=right]:sm:max-w-xl">
        <SheetHeader className="shrink-0 gap-1 border-b pr-12">
          <SheetTitle>{sections[section].label}详情</SheetTitle>
          <SheetDescription className="text-xs leading-relaxed [overflow-wrap:anywhere]">
            {station.name} · 只读 · 东八区
            <br />
            <span className="select-all">#{item.id}</span>
          </SheetDescription>
          <SheetClose asChild>
            <Button className="absolute top-3 right-3" variant="ghost" size="icon-sm" aria-label="关闭详情">
              <X />
            </Button>
          </SheetClose>
        </SheetHeader>
        <div className="min-h-0 overflow-y-auto p-4">
          <Detail section={section} item={item} reload={reload} />
        </div>
      </SheetContent>
    </Sheet>
  );
}
