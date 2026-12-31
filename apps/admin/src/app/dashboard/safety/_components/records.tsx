import { type ComponentProps, type Ref, useState } from "react";

import { cn } from "cn";
import { Ban, ChevronDown, FileUp, History, PencilLine, Plus } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { type Role, timestamp } from "@/lib/power";

import { restoreButtonFocus } from "../../_components/return-focus";
import { useStation } from "../../_components/scope";
import { Empty, Pending } from "../../_components/state";
import { ListTools } from "../../organization/list-tools";
import { HazardExport } from "./hazard-export";
import { HazardConditions } from "./hazard-filters";
import { HazardTemplate } from "./hazard-import";
import {
  closedTime,
  completionTime,
  emptyHazardFilters,
  hazardFilterError,
  lastSubmission,
  matchesHazard,
  validDay,
} from "./hazard-ledger";
import { cancellationTarget } from "./inspection-cancellation";
import { InspectionConditions, type InspectionFilters, matchesInspection } from "./inspection-filters";
import {
  actionsFor,
  canRevise,
  type DialogState,
  type Hazard,
  hazardLabels,
  type Inspection,
  inspectionLabels,
  isInspection,
  type Kind,
  labelOf,
  type Report,
  retainedInspection,
  revisionTitle,
  type SafetyRecord,
} from "./safety";
import { LedgerStation, ProjectSelect } from "./scope-select";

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
    <span
      className={cn(
        "inline-flex shrink-0 rounded-md px-1.5 py-0.5 text-xs font-medium whitespace-nowrap",
        retainedInspection(row) ? tones.archived : tones[row.status],
      )}
    >
      {labelOf(row)}
    </span>
  );
}

export function HazardSource({ inspectionId }: Pick<Hazard, "inspectionId">) {
  let source = "来源未记录";
  if (inspectionId === null) source = "独立登记，未关联检查";
  else if (inspectionId?.trim()) source = `关联检查 #${inspectionId}`;
  return (
    <details className="space-y-1 wrap-anywhere">
      <summary className="cursor-pointer font-medium">隐患来源 · {source}</summary>
      <p className="text-muted-foreground text-sm leading-relaxed">
        调整责任人和期限会保留原号、发现日期和检查关联。历次调整、整改、退回与复查销号可在处理记录中查看。
      </p>
    </details>
  );
}

type OpenLedger = (next: DialogState, trigger?: HTMLButtonElement) => void;

// 重读期间工具栏会卸载。只在焦点仍空闲时等待本区入口重新挂载。
export function restoreLedgerFocus(
  trigger: HTMLButtonElement,
  loading: boolean,
  add: HTMLButtonElement | null,
  tab: HTMLButtonElement | null,
) {
  const doc = trigger.ownerDocument;
  restoreButtonFocus(trigger);
  if (doc.activeElement !== doc.body) return "done";
  if (loading) return "waiting";
  restoreButtonFocus(add);
  restoreButtonFocus(tab);
  return "done";
}

export function HazardSourceButton({ selected, open }: { selected: SafetyRecord[]; open: OpenLedger }) {
  const row = selected.length === 1 && !isInspection(selected[0]) ? selected[0] : undefined;
  return (
    <Button
      size="sm"
      variant="outline"
      title={row ? `查看隐患 #${row.id} 的来源与留存` : "请在本页勾选一条隐患"}
      disabled={!row}
      onClick={(event) => row && open({ type: "detail", kind: "hazards", id: row.id }, event.currentTarget)}
    >
      <History />
      查看来源与留存
    </Button>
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

function ledgerDay(row: SafetyRecord) {
  if (!isInspection(row)) return row.foundDate;
  return row.status === "planned" ? row.plannedDate : row.checkedDate;
}

function checkedDayLabel(row: Inspection) {
  if (row.status === "planned") return "尚未执行";
  return validDay(row.checkedDate) ? row.checkedDate : "未记录检查日";
}

function LedgerTime({ value }: { value: string }) {
  const [day, clock] = value.split(" ");
  return (
    <>
      <span className="whitespace-nowrap">{day}</span>
      {clock && " "}
      {clock && <span className="whitespace-nowrap">{clock}</span>}
    </>
  );
}

type ExtraConditions = ComponentProps<typeof HazardConditions>;

export function RecordTools({
  children,
  extra,
  ...tools
}: ComponentProps<typeof ListTools> & { extra?: ExtraConditions }) {
  return (
    <ListTools {...tools}>
      {children}
      {extra && (
        <div className="order-last min-w-0 basis-full">
          <HazardConditions {...extra} />
        </div>
      )}
    </ListTools>
  );
}

export function Records({
  kind,
  items,
  errorMessage,
  refresh,
  toolbar,
  projects,
  changeProject,
  project,
  period,
  expectedPeriod,
  open,
  addRef,
}: {
  kind: Kind;
  items?: SafetyRecord[];
  errorMessage?: string;
  refresh: () => void;
  toolbar: boolean;
  projects: string[];
  changeProject?: (name: string) => void;
  project: string;
  period?: Report;
  expectedPeriod?: string;
  open: OpenLedger;
  addRef?: Ref<HTMLButtonElement>;
}) {
  const { role, station } = useStation();
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("all");
  const [limitPeriod, setLimitPeriod] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [filters, setFilters] = useState(emptyHazardFilters);
  const [inspectionFilters, setInspectionFilters] = useState<InspectionFilters>({});
  const [checked, setChecked] = useState<Set<SafetyRecord>>(new Set());
  if (!items) return <Pending error={errorMessage} reload={refresh} />;
  const checks = kind === "inspections";
  const labels = checks ? inspectionLabels : hazardLabels;
  const keyword = query.trim().toLowerCase();
  if (
    items.some((row) => row.stationId !== station.id || !row.id || isInspection(row) !== checks) ||
    new Set(items.map((row) => row.id)).size !== items.length
  ) {
    return (
      <p className="text-destructive p-4 text-sm" role="alert">
        {checks ? "检查台账的站点、类型或编号不符，已停止展示。" : "隐患台账的站点、类型或编号不符，已停止展示和导出。"}
        请刷新本站数据。
      </p>
    );
  }
  const owners = expanded
    ? [...new Set(items.flatMap((row) => (!isInspection(row) && row.owner?.trim() ? [row.owner] : [])))].sort((a, b) =>
        a.localeCompare(b, "zh-CN"),
      )
    : [];
  const extraCount = Object.values(filters).filter((value) => value !== "").length;
  const periodMismatch =
    period &&
    (period.stationId !== station.id ||
      (expectedPeriod !== undefined && period.period !== expectedPeriod) ||
      !validDay(period.startDate) ||
      !validDay(period.endDate) ||
      period.startDate > period.endDate);
  const error = checks ? "" : hazardFilterError(filters, query);
  const unavailable = (!checks || limitPeriod) && periodMismatch;
  const pending = limitPeriod && !period;
  const hasDates = filters.foundFrom || filters.foundTo || filters.closedFrom || filters.closedTo;
  const filtered =
    error || pending || unavailable
      ? []
      : items.filter((item) => {
          if (retainedInspection(item)) return false;
          if (project && item.project !== project) return false;
          if (limitPeriod) {
            const date = ledgerDay(item);
            if (!period || !date || !validDay(date) || date < period.startDate || date > period.endDate) return false;
          }
          if (!isInspection(item)) {
            if (!changeProject) return matchesHazard(item, filters, keyword);
            return (
              matchesHazard(item, filters, "") &&
              (!keyword ||
                [item.location, item.description].some(
                  (text) => typeof text === "string" && text.toLowerCase().includes(keyword),
                ))
            );
          }
          if (!matchesInspection(item, inspectionFilters)) return false;
          return (
            !keyword ||
            (changeProject
              ? [item.unit, item.content]
              : [item.id, item.project, item.unit, item.inspector, item.content, item.result]
            ).some((value) => value?.toLowerCase().includes(keyword))
          );
        });
  const rows = filtered.filter((row) => status === "all" || row.status === status);
  const selected = rows.filter((row) => checked.has(row));
  const target = checks && role === "operator" ? cancellationTarget(selected, station.id) : undefined;
  const editable = selected.length === 1 && canRevise(role, selected[0]) ? selected[0] : undefined;
  const hasFilters = Boolean(
    (Boolean(changeProject) && Boolean(project)) ||
      query ||
      status !== "all" ||
      limitPeriod ||
      extraCount ||
      inspectionFilters.unit !== undefined ||
      inspectionFilters.inspector !== undefined,
  );
  function clear() {
    changeProject?.("");
    setChecked(new Set());
    setQuery("");
    setStatus("all");
    setLimitPeriod(false);
    setFilters(emptyHazardFilters);
    setInspectionFilters({});
    setExpanded(false);
  }
  const editPrompt = checks ? "请选择一条待检查计划" : "请选择一条待整改或已退回的隐患";
  const workHint = checks ? "检查单位 / 检查内容" : "位置 / 内容";
  const legacyHint = checks ? "检查内容、单位、检查人或编号" : "位置、隐患内容、责任人或编号";
  const conditions = (
    <>
      {changeProject && (
        <>
          <div data-field="">
            项目部
            <ProjectSelect value={project} projects={projects} change={changeProject} />
          </div>
          <div data-field="">
            电站名称
            <LedgerStation />
          </div>
        </>
      )}
      <div data-field="">
        状态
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
      </div>
      <div data-field="">
        <Label htmlFor={`safety-search-${kind}`}>关键字</Label>
        <Input
          id={`safety-search-${kind}`}
          type="search"
          aria-label={checks ? "搜索检查" : "搜索隐患"}
          placeholder={changeProject ? workHint : legacyHint}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </div>
      {checks && (
        <InspectionConditions
          items={items.filter(isInspection)}
          filters={inspectionFilters}
          change={setInspectionFilters}
        />
      )}
    </>
  );
  const fields = (
    <>
      {toolbar && !checks ? (
        <div data-filters={changeProject ? "hazards" : "report-hazards"}>{conditions}</div>
      ) : (
        conditions
      )}
      <div data-actions="" data-wide={checks ? undefined : ""}>
        <Button
          type="button"
          variant={limitPeriod ? "secondary" : "outline"}
          aria-pressed={limitPeriod}
          disabled={!period && !limitPeriod}
          onClick={() => setLimitPeriod(!limitPeriod)}
        >
          {limitPeriod ? `仅看 ${period?.period ?? "本期"}` : "仅看本期"}
        </Button>
        {!checks && (
          <Button
            type="button"
            variant={extraCount ? "secondary" : "outline"}
            aria-expanded={expanded}
            aria-controls={expanded ? "hazard-conditions" : undefined}
            onClick={() => setExpanded(!expanded)}
          >
            附加条件（{extraCount}）
            <ChevronDown className={cn("size-4", expanded && "rotate-180")} />
          </Button>
        )}
      </div>
    </>
  );
  const summary = !error && !unavailable && !pending && (
    <span role="status" className="text-muted-foreground text-sm tabular-nums">
      {limitPeriod && (checks ? "按检查日，未执行按计划日" : "按发现日")}
      {!limitPeriod && (hasDates ? "指定日期" : "全部日期")}
      {` · ${rows.length} 条`}
      {selected.length > 0 && ` · 已选 ${selected.length} 条`}
    </span>
  );
  const download = !checks && <HazardExport rows={rows.filter((row): row is Hazard => !isInspection(row))} />;
  const archive = checks && (
    <Button variant="outline" size="sm" onClick={(event) => open({ type: "inspectionArchive" }, event.currentTarget)}>
      <History />
      原号档案
    </Button>
  );
  const extra: ExtraConditions | undefined =
    !checks && expanded
      ? { filters, owners, change: (patch) => setFilters((current) => ({ ...current, ...patch })) }
      : undefined;
  return (
    <>
      {toolbar ? (
        <RecordTools
          extra={extra}
          label={checks ? "安全生产检查" : "隐患排查治理"}
          summary={summary}
          filtering={hasFilters}
          reset={clear}
          refresh={refresh}
          actions={
            <>
              {role === "operator" ? (
                <>
                  <Button
                    ref={addRef}
                    size="sm"
                    onClick={(event) => open({ type: "create", kind }, event.currentTarget)}
                  >
                    <Plus />
                    新增
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    title={editable ? revisionTitle(editable) : editPrompt}
                    disabled={!editable}
                    onClick={(event) =>
                      editable && open({ type: "detail", kind, id: editable.id, edit: true }, event.currentTarget)
                    }
                  >
                    <PencilLine />
                    修改
                  </Button>
                  {checks ? (
                    <Button
                      size="sm"
                      variant="outline"
                      title={
                        target ? `核对误排计划 #${target.id}` : "请选择本页一条履历完整、未执行且无关联隐患的待检查计划"
                      }
                      disabled={!target}
                      onClick={(event) => target && open({ type: "cancelPlan", row: target }, event.currentTarget)}
                    >
                      <Ban />
                      撤销计划
                    </Button>
                  ) : (
                    <HazardSourceButton selected={selected} open={open} />
                  )}
                  {!checks && (
                    <Button size="sm" variant="outline" onClick={() => open({ type: "import" })}>
                      <FileUp />
                      导入隐患 CSV
                    </Button>
                  )}
                </>
              ) : (
                !checks && <HazardTemplate />
              )}
              {archive}
              {download}
            </>
          }
        >
          {fields}
        </RecordTools>
      ) : (
        <div className="flex flex-wrap items-center gap-2 p-4 @xl:px-5">
          <div data-filters="">{fields}</div>
          {hasFilters && (
            <Button variant="ghost" size="sm" onClick={clear}>
              清除筛选
            </Button>
          )}
          <div className="ml-auto flex flex-wrap items-center gap-2">
            {summary}
            {archive}
            {download}
          </div>
        </div>
      )}
      {!toolbar && extra && <HazardConditions {...extra} />}
      {(error || unavailable) && (
        <p role="alert" className="text-destructive px-4 py-3 text-sm @xl:px-5">
          {error || "报表站点或周期与当前选择不符，请刷新后重试。"}
        </p>
      )}
      {!error && !unavailable && pending && <Empty>正在读取本期起止日期。</Empty>}
      {!error && !unavailable && !pending && (
        <div className="overflow-x-auto">
          <table data-ledger="" className="data-table" aria-label={checks ? "安全生产检查台账" : "隐患排查治理台账"}>
            <thead>
              <tr>
                {toolbar ? (
                  <>
                    <th className="w-px">
                      <input
                        type="checkbox"
                        aria-label={checks ? "全选当前检查结果" : "全选当前隐患结果"}
                        disabled={!rows.length}
                        checked={rows.length > 0 && selected.length === rows.length}
                        ref={(element) => {
                          if (element) element.indeterminate = selected.length > 0 && selected.length < rows.length;
                        }}
                        onChange={(event) => setChecked(new Set(event.target.checked ? rows : []))}
                      />
                    </th>
                    <th>项目部</th>
                    <th>电站名称</th>
                    {checks ? (
                      <>
                        <th>检查单位</th>
                        <th>检查内容</th>
                        <th>检查时间</th>
                        <th>检查人</th>
                        <th className="text-right">
                          发现问题 / 整改
                          <br />
                          （自述项数）
                        </th>
                        <th>归档时间</th>
                      </>
                    ) : (
                      <>
                        <th>隐患位置</th>
                        <th>隐患内容</th>
                        <th>负责人</th>
                        <th>发现时间</th>
                        <th>
                          完成时间
                          <br />
                          （自述）
                        </th>
                        <th>
                          最近提交 /<br />
                          复查销号
                        </th>
                      </>
                    )}
                  </>
                ) : (
                  <>
                    <th>{checks ? "检查内容" : "隐患内容 / 位置"}</th>
                    <th className="hidden @2xl:table-cell">{checks ? "检查单位" : "责任人"} / 项目部</th>
                    {checks && <th className="hidden @2xl:table-cell">检查人</th>}
                    <th>{checks ? "计划 / 检查日期" : "发现 / 整改期限"}</th>
                    <th>{checks ? "归档时间" : "最近提交 / 复查销号"}</th>
                  </>
                )}
                <th className="w-px">状态</th>
                <th className="text-right">操作</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const inspection = isInspection(row);
                const title = inspection ? row.content : row.description;
                const action = actionLabel(role, row);
                const view = (trigger: HTMLButtonElement) => open({ type: "detail", kind, id: row.id }, trigger);
                return (
                  <tr key={row.id}>
                    {toolbar && (
                      <>
                        <td>
                          <input
                            type="checkbox"
                            aria-label={`选择 ${title} · ${row.id}`}
                            checked={checked.has(row)}
                            onChange={(event) => {
                              const next = new Set(selected);
                              if (event.target.checked) next.add(row);
                              else next.delete(row);
                              setChecked(next);
                            }}
                          />
                        </td>
                        <td className="max-w-44 min-w-14 wrap-anywhere whitespace-normal" title={row.project}>
                          {row.project || "未填项目部"}
                        </td>
                        <td className="max-w-44 min-w-14 wrap-anywhere whitespace-normal" title={station.name}>
                          {station.name}
                        </td>
                        <td
                          className="max-w-48 min-w-14 wrap-anywhere whitespace-normal"
                          title={inspection ? row.unit : row.location}
                        >
                          {(inspection ? row.unit : row.location) || "未采集"}
                        </td>
                      </>
                    )}
                    <td className="max-w-64 min-w-24">
                      <button
                        type="button"
                        onClick={(event) => view(event.currentTarget)}
                        aria-label={`查看详情 ${title}`}
                        className="block max-w-full text-left font-medium wrap-anywhere whitespace-normal hover:underline"
                      >
                        {title}
                      </button>
                      <div className="text-muted-foreground mt-1 text-xs wrap-anywhere whitespace-normal">
                        #{row.id.slice(0, 8)}
                        {!toolbar && !inspection && ` · ${row.location || "未记录位置"}`}
                      </div>
                      {!toolbar && inspection && (
                        <div className="text-muted-foreground mt-1 text-xs wrap-anywhere whitespace-normal @2xl:hidden">
                          检查单位 {row.unit || "—"} · 检查人 {row.inspector || "—"}
                        </div>
                      )}
                    </td>
                    {toolbar ? (
                      <WorkColumns row={row} />
                    ) : (
                      <>
                        <td className="hidden max-w-48 @2xl:table-cell">
                          <div className="wrap-anywhere whitespace-normal" title={inspection ? row.unit : row.owner}>
                            {inspection ? row.unit || "—" : row.owner || "未记录责任人"}
                          </div>
                          <div className="text-muted-foreground mt-1 text-xs wrap-anywhere whitespace-normal">
                            {row.project || "未填项目部"}
                          </div>
                        </td>
                        {inspection && (
                          <td
                            className="hidden max-w-36 min-w-14 wrap-anywhere whitespace-normal @2xl:table-cell"
                            title={row.inspector || "未填检查人"}
                          >
                            {row.inspector || "—"}
                          </td>
                        )}
                        <td className="whitespace-nowrap">
                          {inspection ? row.plannedDate : (validDay(row.foundDate) && row.foundDate) || "—"}
                          <div className="text-muted-foreground mt-1 text-xs">
                            {inspection ? checkedDayLabel(row) : row.dueDate}
                          </div>
                        </td>
                      </>
                    )}
                    <td>
                      {inspection ? (
                        <LedgerTime value={row.archivedAt ? timestamp(row.archivedAt).slice(0, 16) : "—"} />
                      ) : (
                        <>
                          <LedgerTime value={lastSubmission(row) || "—"} />
                          <div className="text-muted-foreground mt-1 text-xs">
                            <LedgerTime value={closedTime(row) || "—"} />
                          </div>
                        </>
                      )}
                    </td>
                    <td>
                      <Status row={row} />
                    </td>
                    <td className="text-right whitespace-normal">
                      {canRevise(role, row) && (
                        <Button
                          variant="ghost"
                          size="sm"
                          title={revisionTitle(row)}
                          aria-label={`${revisionTitle(row)} ${title}`}
                          onClick={(event) =>
                            open({ type: "detail", kind, id: row.id, edit: true }, event.currentTarget)
                          }
                        >
                          {inspection ? "修改计划" : "调整"}
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant="ghost"
                        className="text-(--series-primary)"
                        onClick={(event) => {
                          if (role === "operator" && row.status === "executed") {
                            open({ type: "create", kind: "hazards", inspectionId: row.id }, event.currentTarget);
                          } else {
                            view(event.currentTarget);
                          }
                        }}
                        aria-label={`${action} ${title}`}
                      >
                        {action}
                      </Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {!rows.length && (
            <Empty>
              {hasFilters ? "没有符合筛选条件的记录" : "暂无数据"}
              {hasFilters && (
                <Button size="sm" variant="outline" onClick={clear}>
                  清除台账筛选
                </Button>
              )}
            </Empty>
          )}
        </div>
      )}
    </>
  );
}

export function WorkColumns({ row }: { row: SafetyRecord }) {
  return isInspection(row) ? (
    <>
      <td className="whitespace-nowrap">
        {checkedDayLabel(row)}
        <div className="text-muted-foreground text-xs">计划 {row.plannedDate}</div>
      </td>
      <td className="max-w-44 min-w-14 wrap-anywhere whitespace-normal" title={row.inspector}>
        {row.inspector?.trim() ? row.inspector : "未采集"}
      </td>
      <td className="text-right">
        {row.problemCount ?? "未填"} / {row.rectifiedCount ?? "未填"}
      </td>
    </>
  ) : (
    <>
      <td className="max-w-44 min-w-14 wrap-anywhere whitespace-normal" title={row.owner}>
        {row.owner || "未采集"}
      </td>
      <td className="whitespace-nowrap">
        {validDay(row.foundDate) ? row.foundDate : "未采集"}
        <div className="text-muted-foreground text-xs">期限 {row.dueDate}</div>
      </td>
      <td title="最近一次提交整改时自述的实际完成时间（北京时间）">
        <LedgerTime value={completionTime(row) || "未填"} />
      </td>
    </>
  );
}
