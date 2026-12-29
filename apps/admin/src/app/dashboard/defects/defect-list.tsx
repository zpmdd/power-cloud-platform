import { useEffect, useRef, useState } from "react";

import { ChevronLeft, ChevronRight } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

import { CurrentDuration } from "./current-duration";
import { type Defect, elapsedText, levels, timeText } from "./defects";
import { StatusLabel } from "./fields";

export const pageSize = 10;

export type OrderTarget = { id: string };

// 小屏上优先把末八位留在同一行，复制时仍是完整单号。
function orderNumber(id: string) {
  if (id.length <= 16) return id;
  return (
    <>
      {id.slice(0, -8)}
      <wbr />
      {id.slice(-8)}
    </>
  );
}

export function OrderLocator({
  review,
  target,
  selected,
  locate,
  saving,
}: {
  review: boolean;
  target: OrderTarget | null;
  selected?: Defect;
  locate: (target: OrderTarget | null) => void;
  saving: boolean;
}) {
  const [input, setInput] = useState(target?.id ?? "");
  const label = review ? "待审核单号" : "缺陷单号";
  const id = input.trim().replace(/^#/, "");
  const missing = target !== null && !selected;
  const edited = target !== null && id !== target.id;
  return (
    <form
      aria-label={`${label}定位`}
      className="panel flex flex-wrap items-center gap-2 px-4 py-3"
      data-order-filters=""
      onSubmit={(event) => {
        event.preventDefault();
        if (!saving) locate({ id });
      }}
    >
      <label htmlFor="defect-review-id" className="text-sm font-medium">
        {label}
      </label>
      <Input
        id="defect-review-id"
        className="min-w-0 flex-[1_1_18rem] @3xl:max-w-sm"
        placeholder="在当前结果中定位完整单号"
        autoComplete="off"
        spellCheck={false}
        value={input}
        aria-description="定位仅限当前结果，不改变统计与导出范围"
        aria-describedby={target ? "defect-review-match" : undefined}
        aria-invalid={missing && !edited}
        disabled={saving}
        onChange={(event) => setInput(event.target.value)}
      />
      <Button size="sm" type="submit" disabled={saving}>
        定位
      </Button>
      <Button
        variant="outline"
        size="sm"
        type="button"
        disabled={saving || (!target && !input)}
        onClick={() => {
          if (target) locate(null);
          else setInput("");
        }}
      >
        清除定位
      </Button>
      {target && (
        <span id="defect-review-match" role="status" className="text-muted-foreground text-sm">
          {edited && "单号已修改，请重新定位。"}
          {!edited && !target.id && "请输入完整缺陷单号。"}
          {!edited &&
            target.id &&
            !selected &&
            (review ? "当前筛选结果中没有匹配的待审核工单。" : "当前筛选结果中未找到唯一匹配的缺陷工单。")}
          {!edited && selected && <span className="[overflow-wrap:anywhere]">已定位 #{orderNumber(selected.id)}</span>}
        </span>
      )}
    </form>
  );
}

export function DefectList({
  records,
  stationId,
  selected,
  saving,
  review,
  linked,
  target,
  pick,
}: {
  records: Defect[];
  stationId: string;
  selected?: Defect;
  saving: boolean;
  review: boolean;
  linked: boolean;
  target: OrderTarget | null;
  pick: (id: string) => void;
}) {
  const [browsePage, setBrowsePage] = useState(0);
  const selectedButton = useRef<HTMLButtonElement>(null);
  const pages = Math.ceil(records.length / pageSize);
  const page = selected ? Math.floor(records.indexOf(selected) / pageSize) : Math.min(browsePage, pages - 1);
  const pageRows = records.slice(page * pageSize, (page + 1) * pageSize);
  function move(next: number) {
    if (selected) pick(records[next * pageSize].id);
    else setBrowsePage(next);
  }
  useEffect(() => {
    if ((target || linked) && selected) selectedButton.current?.scrollIntoView({ block: "nearest" });
  }, [target, linked, selected]);
  return (
    <section className="panel overflow-hidden">
      <h2 className="panel-title border-b px-4 py-3">
        缺陷记录{" "}
        <span className="text-muted-foreground ml-1 text-xs font-normal">
          站号 {stationId} · {records.length} 条
        </span>
      </h2>
      <div
        key={page}
        className="@container max-h-60 divide-y overflow-y-auto @3xl:max-h-[max(22rem,calc(100dvh-25rem))]"
      >
        {pageRows.map((item) => (
          <button
            key={item.id}
            type="button"
            aria-pressed={selected?.id === item.id}
            disabled={saving}
            ref={selected?.id === item.id ? selectedButton : undefined}
            onClick={() => pick(item.id)}
            className="hover:bg-muted/50 block w-full space-y-1.5 px-4 py-3.5 text-left focus-visible:-outline-offset-2 aria-pressed:bg-(--row-selected) aria-pressed:inset-shadow-[3px_0_var(--series-primary)]"
          >
            <span className="flex items-center justify-between gap-2 text-sm font-medium">
              <span className="min-w-0 wrap-anywhere">
                {item.deviceName} · {item.categoryName}
              </span>
              <StatusLabel status={item.status} />
            </span>
            <span className="line-clamp-2 text-[0.8125rem] [overflow-wrap:anywhere] text-(--axis-ink)">
              {item.description}
            </span>
            <span className="text-muted-foreground grid gap-1 text-xs [overflow-wrap:anywhere] tabular-nums">
              <span>
                缺陷位置 <span className="whitespace-pre-wrap text-(--axis-ink)">{item.location || "未填写"}</span>
              </span>
              <span className="flex flex-wrap justify-between gap-x-2 gap-y-0.5">
                <span title={item.id}>
                  {levels[item.level]} · #{orderNumber(item.id)}
                </span>
                <span>报缺时{item.shutdown ? "已停机" : "未停机"}</span>
              </span>
              <span className="grid gap-x-3 gap-y-1 @lg:grid-cols-2">
                <span className="grid gap-0.5">
                  <span>发现时间 {timeText(item.discoveredAt)}</span>
                  <span>本次恢复时刻 {timeText(item.recoveredAt)}</span>
                  <span>发现至记录恢复 {elapsedText(item.recoverySeconds)}</span>
                  <CurrentDuration item={item} />
                </span>
                <span className="grid gap-0.5">
                  <time dateTime={item.reportedAt}>报缺时间 {timeText(item.reportedAt)}</time>
                  <span>归档时间 {timeText(item.archivedAt)}</span>
                  <span>报缺至归档 {elapsedText(item.elapsedSeconds)}</span>
                </span>
              </span>
            </span>
          </button>
        ))}
      </div>
      {pages > 1 && (
        <nav
          aria-label={review ? "待审核缺陷分页" : "缺陷记录分页"}
          className="flex flex-wrap items-center justify-between gap-2 border-t px-4 py-3"
        >
          <Button
            variant="outline"
            size="icon-sm"
            aria-label="上一页"
            disabled={saving || page === 0}
            onClick={() => move(page - 1)}
          >
            <ChevronLeft />
          </Button>
          <span role="status" className="text-muted-foreground text-xs tabular-nums">
            第 {page + 1} / {pages} 页
          </span>
          <Button
            variant="outline"
            size="icon-sm"
            aria-label="下一页"
            disabled={saving || page + 1 === pages}
            onClick={() => move(page + 1)}
          >
            <ChevronRight />
          </Button>
        </nav>
      )}
    </section>
  );
}
