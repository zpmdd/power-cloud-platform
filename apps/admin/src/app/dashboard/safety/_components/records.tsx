import { useState } from "react";

import { cn } from "cn";
import { ChevronRight, PencilLine, Search } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { type Role, timestamp } from "@/lib/power";

import { useStation } from "../../_components/scope";
import { Empty } from "../../_components/state";
import {
  actionsFor,
  canRevise,
  type DialogState,
  hazardLabels,
  inspectionLabels,
  isInspection,
  type Kind,
  labelOf,
  type Report,
  revisionTitle,
  type SafetyRecord,
} from "./safety";

const tones = {
  planned: "bg-blue-500/10 text-(--series-primary)",
  executed: "bg-teal-500/10 text-(--series-secondary)",
  registered: "bg-amber-500/10 text-amber-800 dark:text-amber-300",
  submitted: "bg-blue-500/10 text-(--series-primary)",
  returned: "bg-red-500/10 text-red-700 dark:text-red-300",
  archived: "bg-muted text-muted-foreground",
};

export function Status({ row }: { row: SafetyRecord }) {
  return (
    <span className={cn("shrink-0 rounded-md px-1.5 py-0.5 text-xs font-medium", tones[row.status])}>
      {labelOf(row)}
    </span>
  );
}

function actionLabel(role: Role, row: SafetyRecord) {
  if (row.status === "executed" && role === "operator") return "关联隐患";
  const [action] = actionsFor(role, row);
  if (action === "execute") return "执行检查";
  if (action === "submit") return row.status === "returned" ? "重新整改" : "提交整改";
  if (action === "return") return "复查";
  if (action === "archive") return "核对归档";
  return "详情";
}

function matches(row: SafetyRecord, keyword: string) {
  const fields = isInspection(row)
    ? [row.unit, row.inspector ?? "", row.content, row.result]
    : [row.location, row.description, row.owner, row.rectification];
  return [row.id, row.project || "", ...fields].some((value) => value.toLowerCase().includes(keyword));
}

export function Records({
  kind,
  items,
  project,
  period,
  open,
}: {
  kind: Kind;
  items: SafetyRecord[];
  project: string;
  period?: Report;
  open: (next: DialogState) => void;
}) {
  const { role } = useStation();
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("all");
  const [limitPeriod, setLimitPeriod] = useState(false);
  const checks = kind === "inspections";
  const labels = checks ? inspectionLabels : hazardLabels;
  const keyword = query.trim().toLowerCase();
  const filtered = items.filter((item) => {
    if (project && item.project !== project) return false;
    if (limitPeriod) {
      const date = isInspection(item) ? (item.checkedDate ?? item.plannedDate) : item.foundDate;
      if (!period || date < period.startDate || date > period.endDate) return false;
    }
    return !keyword || matches(item, keyword);
  });
  const rows = filtered.filter((row) => status === "all" || row.status === status);
  const hasFilters = Boolean(query || status !== "all" || limitPeriod);
  function clear() {
    setQuery("");
    setStatus("all");
    setLimitPeriod(false);
  }
  return (
    <>
      <div className="flex flex-wrap items-center gap-2 p-4 @xl:px-5">
        <div className="relative min-w-0 flex-auto basis-52 @2xl:max-w-80">
          <Search className="text-muted-foreground pointer-events-none absolute top-2 left-2.5 size-4" />
          <Input
            type="search"
            className="pl-8"
            aria-label={checks ? "搜索检查" : "搜索隐患"}
            placeholder={checks ? "检查内容、单位、检查人或编号" : "位置、隐患内容、责任人或编号"}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </div>
        <Select value={status} onValueChange={setStatus}>
          <SelectTrigger aria-label={checks ? "检查状态" : "隐患状态"}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent position="popper">
            <SelectItem value="all">全部状态（{filtered.length}）</SelectItem>
            {Object.entries(labels).map(([key, label]) => (
              <SelectItem key={key} value={key}>
                {label}（{filtered.filter((row) => row.status === key).length}）
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button
          variant={limitPeriod ? "secondary" : "outline"}
          aria-pressed={limitPeriod}
          disabled={!period && !limitPeriod}
          onClick={() => setLimitPeriod(!limitPeriod)}
        >
          {limitPeriod ? `仅看 ${period?.period ?? "本期"}` : "仅看本期"}
        </Button>
        {hasFilters && (
          <Button variant="ghost" size="sm" onClick={clear}>
            清除筛选
          </Button>
        )}
        <span className="text-muted-foreground ml-auto text-xs tabular-nums">
          {limitPeriod && (checks ? "按检查日，未执行按计划日" : "按发现日")}
          {!limitPeriod && "全部日期"}
          {(!limitPeriod || period) && ` · ${rows.length} 条`}
        </span>
      </div>
      {limitPeriod && !period ? (
        <Empty>等待报表的起止日期。也可清除筛选，查看全部日期。</Empty>
      ) : (
        <div className="overflow-x-auto">
          <table
            className="data-table @max-lg:**:is-[td,th]:px-2"
            aria-label={checks ? "安全生产检查台账" : "隐患排查治理台账"}
          >
            <thead>
              <tr>
                <th>{checks ? "检查内容" : "隐患内容 / 位置"}</th>
                <th className="hidden @2xl:table-cell">{checks ? "检查单位及检查人" : "责任人"} / 项目部</th>
                <th className="hidden @xl:table-cell">{checks ? "计划 / 检查日期" : "发现 / 整改期限"}</th>
                <th className="hidden @4xl:table-cell">{checks ? "归档时间" : "销号时间"}</th>
                <th>状态</th>
                <th className="text-right">操作</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const inspection = isInspection(row);
                const title = inspection ? row.content : row.description;
                const action = actionLabel(role, row);
                const view = () => open({ type: "detail", kind, id: row.id });
                return (
                  <tr key={row.id}>
                    <td className="max-w-64">
                      <button
                        type="button"
                        onClick={view}
                        aria-label={`查看详情 ${title}`}
                        className="block max-w-full truncate text-left font-medium hover:underline"
                      >
                        {title}
                      </button>
                      <div className="text-muted-foreground mt-1 truncate text-xs">
                        #{row.id.slice(0, 8)}
                        {!inspection && ` · ${row.location}`}
                      </div>
                    </td>
                    <td className="hidden max-w-48 @2xl:table-cell">
                      <div className="truncate">
                        {inspection ? [row.unit, row.inspector].filter(Boolean).join(" · ") : row.owner}
                      </div>
                      <div className="text-muted-foreground mt-1 truncate text-xs">{row.project || "未填项目部"}</div>
                    </td>
                    <td className="hidden @xl:table-cell">
                      {inspection ? row.plannedDate : row.foundDate}
                      <div className="text-muted-foreground mt-1 text-xs">
                        {inspection ? (row.checkedDate ?? "尚未执行") : row.dueDate}
                      </div>
                    </td>
                    <td className="hidden @4xl:table-cell">
                      {row.archivedAt ? timestamp(row.archivedAt).slice(0, 16) : "—"}
                    </td>
                    <td>
                      <Status row={row} />
                    </td>
                    <td className="text-right">
                      {canRevise(role, row) && (
                        <Button
                          variant="ghost"
                          size="sm"
                          title={revisionTitle(row)}
                          aria-label={`${revisionTitle(row)} ${title}`}
                          onClick={() => open({ type: "detail", kind, id: row.id, edit: true })}
                        >
                          <PencilLine />
                          <span className="hidden @3xl:inline">{inspection ? "修改计划" : "调整责任人和期限"}</span>
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant="ghost"
                        className="text-(--series-primary)"
                        onClick={() => {
                          if (role === "operator" && row.status === "executed") {
                            open({ type: "create", kind: "hazards", inspectionId: row.id });
                          } else {
                            view();
                          }
                        }}
                        aria-label={`${action} ${title}`}
                      >
                        {action}
                        <ChevronRight className="hidden @md:block" />
                      </Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {!rows.length && (
            <Empty>
              {hasFilters ? "没有符合筛选条件的记录" : "当前范围暂无记录"}
              {hasFilters && (
                <Button size="sm" variant="outline" onClick={clear}>
                  查看全部日期和状态
                </Button>
              )}
            </Empty>
          )}
        </div>
      )}
    </>
  );
}
