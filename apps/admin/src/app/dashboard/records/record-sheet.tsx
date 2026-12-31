import Link from "next/link";

import { ArrowUpRight, Info, RefreshCw, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { useResource } from "@/hooks/use-resource";

import { useStation } from "../_components/scope";
import { Pending } from "../_components/state";
import { matchesRetention } from "../inspections/inspection";
import { RowInfo } from "../organization/list-tools";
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
    <SheetFooter className="shrink-0 flex-row justify-end border-t py-3">
      <Button variant="outline" className="h-auto min-h-[36px] max-w-full py-1.5 whitespace-normal" asChild>
        <Link href={href} onNavigate={select}>
          前往{view.link}
          {section === "production" && "维护详情"}
          <ArrowUpRight />
        </Link>
      </Button>
    </SheetFooter>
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
    <>
      <section
        aria-label={sections[section].label}
        // biome-ignore lint/a11y/noNoninteractiveTabindex: 键盘可直接滚动长记录，无需先跳到照片或业务入口。
        tabIndex={0}
        className="focus-visible:outline-ring min-h-[6rem] flex-1 space-y-4 overflow-y-auto overscroll-contain p-4 wrap-anywhere focus-visible:outline-2 focus-visible:-outline-offset-2 [@media(max-height:30rem)]:flex-none"
      >
        {record.version !== item.version && (
          <div
            role="status"
            className="bg-muted flex flex-wrap items-center gap-2 rounded-lg p-3 text-[length:var(--work-body)]"
          >
            记录已从 V{item.version} 更新至 V{record.version}，下方为最新详情。
            <Button size="sm" variant="outline" onClick={reload}>
              <RefreshCw />
              刷新列表
            </Button>
          </div>
        )}
        <RecordBody record={record} />
      </section>
      {(!inspection || (hasTaskHistory(inspection) && hasTaskItems(inspection))) && (
        <BusinessLink section={section} id={record.id} />
      )}
    </>
  );
}

export function RecordSheet({ section, item, reload }: Props) {
  return (
    <Sheet>
      <SheetTrigger asChild>
        <Button
          size="sm"
          variant="ghost"
          className="text-(--series-primary)"
          aria-label={`查看${sections[section].label} ${item.id} 详情`}
        >
          查看
        </Button>
      </SheetTrigger>
      <SheetContent
        showCloseButton={false}
        aria-describedby={undefined}
        className="gap-0 data-[side=right]:w-full data-[side=right]:sm:max-w-[min(92vw,680px)]"
      >
        <SheetHeader className="flex-row items-center gap-2 border-b py-3">
          <SheetTitle className="flex-1">{sections[section].label}详情</SheetTitle>
          <RowInfo label="记录编号与时区" icon={<Info aria-hidden />}>
            <code className="break-all select-all">{item.id}</code>
            <p>只读 · 东八区（UTC+8）</p>
          </RowInfo>
          <SheetClose asChild>
            <Button variant="ghost" size="icon-sm" aria-label="关闭详情">
              <X />
            </Button>
          </SheetClose>
        </SheetHeader>
        <Detail section={section} item={item} reload={reload} />
      </SheetContent>
    </Sheet>
  );
}
