import { type MouseEventHandler, type PropsWithChildren, useState } from "react";

import { CircleStop, Pencil, Plus } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { TabsContent } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useResource } from "@/hooks/use-resource";
import { isSnapshot, jsonRequest, stationPath } from "@/lib/api";
import { monthLabel, roles, timestamp } from "@/lib/power";

import { FileButton, MonthSelect } from "../_components/controls";
import { useStation } from "../_components/scope";
import { Empty, Pending } from "../_components/state";
import { useBusinessView } from "../_components/workspace/business-view";
import { ListTools, useTableRows } from "../organization/list-tools";
import { RowCommand, RowMore } from "../safety/_components/row-more";
import { Materials } from "./materials";
import { detailPath } from "./photo-requests";
import { usePhotos } from "./photo-upload";
import { useTrainingOpener } from "./return-focus";
import { choiceLabel, Editor, Field, FilterChoice, Heading, useVisibleSelection } from "./shared";
import { canCheckTermination } from "./termination";
import { TerminationDialog } from "./termination-dialog";
import {
  canMaintainLesson,
  hasPhotoList,
  type Lesson,
  type LessonDetail,
  type LessonEvidence,
  matchesLesson,
  terminationSnapshot,
  validTermination,
  type WorkStatus,
} from "./training-photo";

const stages = { planned: "待签到", held: "待评估", evaluated: "已评估" };
type WorkStatuses = Record<WorkStatus, string>;

function workLabel(value: Lesson["workStatus"], labels?: WorkStatuses) {
  if (value === undefined) return "服务未提供";
  return value === null ? "未登记" : (labels?.[value] ?? "待核对");
}

type TrainingReport = {
  stationId: string;
  month?: string | null;
  dateFrom?: string | null;
  dateTo?: string | null;
  records: Lesson[];
  attendees: number;
  attendedCount?: number;
  completedCount?: number;
  terminatedCount?: number;
  projects?: string[];
  titles?: string[];
  workStatuses?: WorkStatuses;
  snapshot?: string;
};

export function lessonTotals(records: Lesson[]) {
  const totals = { attendees: 0, attendedCount: 0, completedCount: 0, terminatedCount: 0 };
  for (const row of records) {
    totals.attendees += row.attendees;
    if (row.attendees > 0) totals.attendedCount++;
    if (row.terminated) totals.terminatedCount++;
    else if (row.workStatus === "completed") totals.completedCount++;
  }
  return totals;
}

function matchesReport(report: TrainingReport) {
  if (!report.records.every(validTermination)) return false;
  const totals = lessonTotals(report.records);
  if (report.attendees !== totals.attendees) return false;
  if (report.terminatedCount === undefined && report.completedCount === undefined && report.attendedCount === undefined)
    return report.records.every((row) => row.terminated === undefined);
  return (
    report.records.every((row) => row.terminated !== undefined) &&
    report.terminatedCount === totals.terminatedCount &&
    report.completedCount === totals.completedCount &&
    report.attendedCount === totals.attendedCount
  );
}

const projectModes = { projectExact: "项目部全称", project: "项目部关键词" };
type ProjectMode = keyof typeof projectModes;
const emptyFilters = { project: "", keyword: "", dateFrom: "", dateTo: "", titleExact: "", title: "", content: "" };
type Filters = typeof emptyFilters;
const searchLabels = { title: "培训项目名称", content: "培训内容" };
const allTitles = "全部培训项目";

function trainingQuery(month: string, mode: ProjectMode, filters: Filters) {
  const project = filters.project.trim();
  const range = Boolean(filters.dateFrom || filters.dateTo);
  const query = new URLSearchParams(range ? {} : { month });
  for (const key of ["dateFrom", "dateTo", "titleExact", "title", "content", "keyword"] as const) {
    const value = filters[key].trim();
    if (value) query.set(key, value);
  }
  if (project) query.set(mode, project);
  return query;
}

function useTrainingReport(path: string, query: URLSearchParams, invalidRange: boolean) {
  const { role } = useStation();
  const report = useResource<TrainingReport>(role, invalidRange ? null : `${path}?${query}`);

  // 只为旧版按月全称查询使用候选列表。日期范围和分列条件不能在降级时丢失。
  const unsupported = report.error === "不支持该筛选条件";
  const advanced = !query.has("month") || query.has("titleExact") || query.has("title") || query.has("content");
  const project = query.get("projectExact");
  const legacy = unsupported && !advanced && project !== null;
  const fallbackQuery = new URLSearchParams(query);
  fallbackQuery.delete("projectExact");
  if (project) fallbackQuery.set("project", project);
  const fallback = useResource<TrainingReport>(role, legacy ? `${path}?${fallbackQuery}` : null);
  if (unsupported && advanced) {
    return { ...report, error: "当前服务不支持日期范围或分列查询，请重置筛选后按月和综合关键词查找。" };
  }
  if (!legacy) return report;
  if (!fallback.data) return fallback;
  const records = fallback.data.records.filter((item) => item.project === project);
  const totals = lessonTotals(records);
  return {
    ...fallback,
    data: {
      ...fallback.data,
      records,
      snapshot: undefined,
      ...(fallback.data.terminatedCount === undefined ? { attendees: totals.attendees } : totals),
    },
  };
}

export function RecordViewButton({ onClick }: { onClick: MouseEventHandler<HTMLButtonElement> }) {
  const label = "查看";
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant="ghost" size="sm" className="text-(--series-primary)" onClick={onClick}>
          {label}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

export function Records() {
  const { role, month, station, mayLeave } = useStation();
  const work = useBusinessView();
  const editable = role === "operator";
  const [mode, setMode] = useState<ProjectMode>("projectExact");
  const [filters, setFilters] = useState(emptyFilters);
  const [editor, setEditor] = useState<{ entry?: Lesson }>();
  const [detail, setDetail] = useState<{ record: Lesson; workStatuses?: WorkStatuses }>();
  const detailOpener = useTrainingOpener(!!detail);
  const [target, setTarget] = useState<{ record: Lesson; toolbar: boolean }>();
  const terminationOpener = useTrainingOpener(!!target);
  const { project, keyword, dateFrom, dateTo, titleExact } = filters;
  const range = Boolean(dateFrom || dateTo);
  const invalidRange = Boolean(dateFrom && dateTo && dateFrom > dateTo);
  const path = stationPath(station.id, "training/records");
  const query = trainingQuery(month, mode, filters);
  const report = useTrainingReport(path, query, invalidRange);
  const mismatch =
    report.data &&
    (report.data.stationId !== station.id ||
      !matchesReport(report.data) ||
      report.data.records.some((row) => row.stationId !== station.id || (titleExact && row.title !== titleExact)));
  const data = mismatch ? undefined : report.data;
  const table = useTableRows(data?.records ?? [], {});
  const canEdit = (item: Lesson) => canMaintainLesson(role, !!work, item.workStatus, item.terminated);
  const selection = useVisibleSelection(table.visible.filter(canEdit), "选择本页全部可修改记录");
  function checkButton(record?: Lesson, toolbar = false) {
    const available =
      record && canEdit(record) && canCheckTermination(record, station.id) && table.visible.includes(record);
    if (!toolbar && !available) return null;
    const action = (
      <RowCommand
        variant={toolbar ? "outline" : "ghost"}
        size={toolbar ? "default" : "sm"}
        disabled={!available}
        aria-label={available ? `核对终止条件 · ${record.id}` : "核对终止条件 · 请单选本页处理中场次"}
        choose={(trigger) => {
          if (!available) return;
          terminationOpener.current = trigger;
          setTarget({ record, toolbar });
        }}
      >
        {toolbar && <CircleStop />}
        核对终止条件
      </RowCommand>
    );
    return toolbar || !record ? action : <RowMore label={`${record.title} · ${record.id}`}>{action}</RowMore>;
  }
  async function readCurrentList(signal: AbortSignal) {
    const next = await jsonRequest<TrainingReport>(role, `${path}?${query}`, signal);
    if (
      next.stationId !== station.id ||
      next.month !== query.get("month") ||
      (next.dateFrom ?? null) !== query.get("dateFrom") ||
      (next.dateTo ?? null) !== query.get("dateTo") ||
      !isSnapshot(next.snapshot) ||
      next.snapshot === data?.snapshot ||
      !Array.isArray(next.records) ||
      !matchesReport(next) ||
      next.records.some((row) => row.stationId !== station.id || (titleExact && row.title !== titleExact))
    )
      return;
    return { records: next.records, apply: () => report.replace(next) };
  }
  const titles = data?.titles;
  const missingTitle = Boolean(data && titleExact && !titles?.includes(titleExact));
  const selectedTitle = titleExact && choiceLabel(titleExact);
  let titleLabel = selectedTitle || allTitles;
  if (missingTitle) titleLabel = "所选项目已失效";
  else if (invalidRange || report.error || mismatch) titleLabel = "暂不可选";
  else if (!data) titleLabel = selectedTitle || "读取中…";
  else if (!titles) titleLabel = "当前服务不支持";
  else if (!titles.length) titleLabel = "暂无可选项目";
  const exportQuery = new URLSearchParams(query);
  if (data?.snapshot) exportQuery.set("snapshot", data.snapshot);
  if (data?.workStatuses) exportQuery.set("includeProgress", "1");
  const exact = mode === "projectExact";
  const projects = data?.projects ?? [...new Set(data?.records.map((row) => row.project))];
  const filtered = Object.values(filters).some((value) => value.trim());
  function change(key: keyof Filters, value: string) {
    table.first();
    const scopeChanged = key === "project" || key === "dateFrom" || key === "dateTo";
    setFilters((current) => ({ ...current, titleExact: scopeChanged ? "" : current.titleExact, [key]: value }));
  }
  function reset() {
    table.first();
    setMode("projectExact");
    setFilters(emptyFilters);
  }
  function refresh() {
    setDetail(undefined);
    setEditor(undefined);
    report.reload();
  }

  const [year, sequence] = month.split("-").map(Number);
  const lastDay = new Date(Date.UTC(year, sequence, 0)).getUTCDate();
  let period = monthLabel(month);
  if (dateFrom && dateTo) period = `${dateFrom} 至 ${dateTo}`;
  else if (dateFrom) period = `自 ${dateFrom} 起`;
  else if (dateTo) period = `截至 ${dateTo}`;

  return (
    <>
      <Heading>
        {range ? (
          <Button
            variant="outline"
            onClick={() => {
              table.first();
              setFilters({ ...filters, dateFrom: "", dateTo: "", titleExact: "" });
            }}
          >
            返回{monthLabel(month)}
          </Button>
        ) : (
          <MonthSelect />
        )}
      </Heading>
      <TabsContent value="records" className="panel min-w-0 overflow-hidden">
        <ListTools
          label="培训记录"
          summary={
            <>
              {period} 培训记录
              {data && (
                <span className="text-muted-foreground ml-2 text-sm font-normal tabular-nums">
                  {data.records.length} 条记录 · 已签到{" "}
                  {data.attendedCount ?? data.records.filter((row) => row.attendees > 0).length} 场 · 签到{" "}
                  {data.attendees} 人次
                  {data.terminatedCount !== undefined && (
                    <>
                      {" "}
                      · 已完成 {data.completedCount} 场 · 已终止 {data.terminatedCount} 场
                    </>
                  )}
                </span>
              )}
            </>
          }
          filtering={filtered || !exact}
          reset={reset}
          refresh={() => mayLeave() && refresh()}
          onSearch={() => {
            table.first();
            if (!invalidRange) report.reload();
          }}
          actions={
            <>
              <FileButton
                key={exportQuery.toString()}
                path={`${path}/export?${exportQuery}`}
                filename={`${station.id}-training-${range ? `${dateFrom || "start"}_${dateTo || "end"}` : month}.csv`}
                disabled={!data?.snapshot || !data.records.length || missingTitle}
              />
              {editable && (
                <>
                  <Button disabled={invalidRange} onClick={() => setEditor({})}>
                    <Plus />
                    新增培训
                  </Button>
                  <Button
                    variant="outline"
                    disabled={!selection.single}
                    onClick={() => setEditor({ entry: selection.single })}
                  >
                    <Pencil />
                    修改
                  </Button>
                  {checkButton(selection.single, true)}
                </>
              )}
            </>
          }
        >
          <div className="w-full min-w-0 space-y-3">
            <div data-filters="">
              {work && exact && (
                <FilterChoice
                  label="项目部"
                  value={project}
                  userNamed
                  options={projects.map((name) => [name, name])}
                  change={(value) => change("project", value)}
                />
              )}
              <div className="grid min-w-0 gap-2">
                <Label htmlFor="training-date-from">培训日期起</Label>
                <Input
                  type="date"
                  id="training-date-from"
                  min="1000-01-01"
                  max={dateTo || "9999-12-31"}
                  value={dateFrom}
                  aria-invalid={invalidRange}
                  onChange={(event) => change("dateFrom", event.target.value)}
                />
              </div>
              <div className="grid min-w-0 gap-2">
                <Label htmlFor="training-date-to">培训日期止</Label>
                <Input
                  type="date"
                  id="training-date-to"
                  min={dateFrom || "1000-01-01"}
                  max="9999-12-31"
                  value={dateTo}
                  aria-invalid={invalidRange}
                  onChange={(event) => change("dateTo", event.target.value)}
                />
              </div>
              <div className="grid min-w-0 gap-2">
                <Label htmlFor="training-filter-title-exact">培训项目</Label>
                <Select
                  value={`v${titleExact}`}
                  onValueChange={(value) => change("titleExact", value.slice(1))}
                  disabled={!data || (!titles?.length && !titleExact)}
                >
                  <SelectTrigger
                    id="training-filter-title-exact"
                    className="w-full min-w-0 *:data-[slot=select-value]:min-w-0"
                    title={titleLabel}
                  >
                    <SelectValue>
                      <span className="truncate whitespace-pre">{titleLabel}</span>
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent position="popper" className="max-w-[min(30rem,90vw)]">
                    <SelectItem value="v" title={allTitles}>
                      {allTitles}
                    </SelectItem>
                    {titles?.map((name) => {
                      const label = choiceLabel(name);
                      return (
                        <SelectItem
                          key={name}
                          value={`v${name}`}
                          textValue={name}
                          title={label}
                          className="wrap-anywhere whitespace-pre-wrap"
                        >
                          {label}
                        </SelectItem>
                      );
                    })}
                  </SelectContent>
                </Select>
              </div>
              {(Object.keys(searchLabels) as (keyof typeof searchLabels)[])
                .filter((key) => !(work && exact && key === "title"))
                .map((key) => (
                  <div key={key} className="grid min-w-0 gap-2">
                    <Label htmlFor={`training-filter-${key}`}>{searchLabels[key]}关键词</Label>
                    <Input
                      id={`training-filter-${key}`}
                      type="search"
                      placeholder={`输入${searchLabels[key]}关键词`}
                      value={filters[key]}
                      maxLength={100}
                      onChange={(event) => change(key, event.target.value)}
                    />
                  </div>
                ))}
            </div>
            <div data-filters="">
              <fieldset className="bg-muted flex min-w-0 flex-wrap gap-1 rounded-lg p-1">
                <legend className="sr-only">项目部匹配方式</legend>
                {(Object.keys(projectModes) as ProjectMode[]).map((key) => (
                  <Button
                    key={key}
                    type="button"
                    variant={mode === key ? "outline" : "ghost"}
                    size="sm"
                    aria-pressed={mode === key}
                    onClick={() => {
                      if (mode !== key && project.trim()) change("titleExact", "");
                      table.first();
                      setMode(key);
                    }}
                  >
                    {projectModes[key]}
                  </Button>
                ))}
              </fieldset>
              <div data-field="">
                {work && exact ? "培训项目名称关键词" : projectModes[mode]}
                {work && exact ? (
                  <Input
                    type="search"
                    aria-label="培训项目名称关键词"
                    placeholder="培训项目名称关键词"
                    maxLength={100}
                    value={filters.title}
                    onChange={(event) => change("title", event.target.value)}
                    className="min-w-0 flex-1 basis-48"
                  />
                ) : (
                  <Input
                    type="search"
                    aria-label={projectModes[mode]}
                    aria-describedby="training-project-help"
                    placeholder={exact ? "选择或输入项目部全称" : "输入部分项目部名称"}
                    list={exact ? "training-project-options" : undefined}
                    value={project}
                    className="min-w-0 flex-1 basis-48"
                    maxLength={60}
                    onChange={(e) => change("project", e.target.value)}
                  />
                )}
              </div>
              <datalist id="training-project-options">
                {projects.map((name) => (
                  <option key={name} value={name} />
                ))}
              </datalist>
              <div data-field="" data-wide="">
                综合关键词
                <Input
                  type="search"
                  aria-label="综合关键词，搜索培训项目、内容或负责人"
                  placeholder="项目、内容或负责人"
                  className="min-w-0 flex-1 basis-52"
                  value={keyword}
                  maxLength={100}
                  onChange={(e) => change("keyword", e.target.value)}
                />
              </div>
            </div>
            <p id="training-project-help" className="sr-only">
              {exact ? "项目部按全称匹配。" : "项目部按关键词匹配。"}
            </p>
            {data && !titles && (
              <p role="status" className="text-muted-foreground text-xs">
                当前服务未提供培训项目候选，可按月和综合关键词查找。{!data.snapshot && "暂不支持导出培训记录。"}
              </p>
            )}
            {missingTitle && (
              <p role="alert" className="text-destructive text-sm">
                所选培训项目已不在当前范围，请重选培训项目或重置筛选。
              </p>
            )}
          </div>
        </ListTools>
        {invalidRange && (
          <p role="alert" className="text-destructive px-4 pb-4 text-sm">
            培训起始日期不能晚于结束日期，请调整日期范围。
          </p>
        )}
        {!invalidRange && !data && (
          <Pending
            error={mismatch ? "培训记录与本站、项目或统计信息不符，请重新读取。" : report.error}
            reload={report.reload}
          />
        )}
        {data && !data.records.length && <Empty>{filtered ? "未找到匹配的培训记录" : "该站本月暂无培训记录"}</Empty>}
        {data && data.records.length > 0 && (
          <div className="overflow-x-auto">
            <table data-ledger="" className="data-table" aria-label={range ? "日期范围内的培训记录" : "月度培训记录"}>
              <thead>
                <tr>
                  {editable && <th>{selection.header}</th>}
                  <th>项目部</th>
                  <th>培训日期</th>
                  <th>培训内容</th>
                  <th>培训项目</th>
                  <th>负责人</th>
                  <th className="text-right">签到人数</th>
                  <th>签到与评估</th>
                  <th>状态（工作进度）</th>
                  <th className="text-right">操作</th>
                </tr>
              </thead>
              <tbody>
                {table.visible.map((item) => (
                  <tr key={item.id}>
                    {editable && <td>{canEdit(item) && selection.checkbox(item, `${item.date} ${item.title}`)}</td>}
                    <td className="max-w-48 min-w-16 wrap-anywhere whitespace-normal" title={item.project}>
                      {item.project}
                    </td>
                    <td>{item.date}</td>
                    <td className="max-w-96 min-w-16 wrap-anywhere whitespace-normal" title={item.content}>
                      {item.content}
                    </td>
                    <td className="max-w-56 min-w-16 wrap-anywhere whitespace-normal" title={item.title}>
                      {item.title}
                    </td>
                    <td className="max-w-36 min-w-16 wrap-anywhere whitespace-normal" title={item.owner}>
                      {item.owner}
                    </td>
                    <td className="text-right">{item.attendees}</td>
                    <td className="text-muted-foreground">{stages[item.status]}</td>
                    <td className={item.workStatus === "completed" ? "text-(--series-secondary)" : undefined}>
                      {item.terminated && <div className="font-medium">已终止 · 只读</div>}
                      {item.terminated && "原进度 · "}
                      {workLabel(item.workStatus, data.workStatuses)}
                    </td>
                    <td className="text-right">
                      <RecordViewButton
                        onClick={(event) => {
                          detailOpener.current = event.currentTarget;
                          setDetail({ record: item, workStatuses: data.workStatuses });
                        }}
                      />
                      {canEdit(item) && (
                        <Button size="sm" variant="ghost" title="修改" onClick={() => setEditor({ entry: item })}>
                          修改
                        </Button>
                      )}
                      {checkButton(item)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {data && table.pager}
      </TabsContent>
      {target && (
        <TerminationDialog
          record={target.record}
          stage={stages[target.record.status]}
          current={
            canEdit(target.record) &&
            table.visible.includes(target.record) &&
            (!target.toolbar || selection.single === target.record)
          }
          readList={readCurrentList}
          close={(reload) => {
            setTarget(undefined);
            if (reload) report.reload();
          }}
        />
      )}
      {detail && (
        <RecordDetail
          key={detail.record.id}
          {...detail}
          close={() => setDetail(undefined)}
          refresh={refresh}
          saved={(next) => {
            setDetail({ ...detail, record: next });
            report.reload();
          }}
        />
      )}
      {editable && editor && (!editor.entry || canEdit(editor.entry)) && (
        <Editor
          kind="records"
          entry={editor.entry}
          close={() => setEditor(undefined)}
          refresh={refresh}
          saved={() => {
            table.first();
            setFilters({ ...emptyFilters, dateFrom, dateTo });
            setMode("projectExact");
            refresh();
          }}
        >
          <Field
            label="培训日期"
            type="date"
            name="date"
            defaultValue={editor.entry?.date ?? (dateFrom || dateTo || `${month}-01`)}
            min={range ? dateFrom || "1000-01-01" : `${month}-01`}
            max={range ? dateTo || "9999-12-31" : `${month}-${lastDay}`}
          />
          <Field label="项目部" name="project" defaultValue={editor.entry?.project} />
          <div className="sm:col-span-2">
            <Field label="培训项目" name="title" maxLength={100} defaultValue={editor.entry?.title} />
          </div>
          <Field label="负责人" name="owner" defaultValue={editor.entry?.owner} />
          {data?.workStatuses && (
            <div className="grid min-w-0 gap-2">
              <Label htmlFor="training-progress">状态（工作进度）</Label>
              <Select name="workStatus" defaultValue={editor.entry?.workStatus ?? "unregistered"}>
                <SelectTrigger id="training-progress" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {!editor.entry?.workStatus && <SelectItem value="unregistered">未登记</SelectItem>}
                  {Object.entries(data.workStatuses).map(([value, label]) => (
                    <SelectItem key={value} value={value}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          <Field
            label="签到人数"
            name="attendees"
            type="number"
            min={0}
            max={9999}
            step={1}
            defaultValue={editor.entry?.attendees ?? 0}
          />
          <div className="space-y-2 sm:col-span-2">
            <Label htmlFor="training-content">培训内容</Label>
            <Textarea
              id="training-content"
              name="content"
              required
              maxLength={2000}
              rows={4}
              defaultValue={editor.entry?.content}
            />
          </div>
          <div className="space-y-2 sm:col-span-2">
            <Label htmlFor="training-assessment">效果评估（签到后选填）</Label>
            <Textarea
              id="training-assessment"
              name="assessment"
              maxLength={500}
              defaultValue={editor.entry?.assessment}
            />
            <p className="text-muted-foreground text-xs">
              {data?.workStatuses && "工作进度由填报人选择，与签到、评估阶段分开。已完成的记录在工作台仅供查看。"}
              保存时按记录生成进度图和 PDF 摘要，均为虚构样例。
            </p>
          </div>
        </Editor>
      )}
    </>
  );
}

export function TerminationDetails({ item }: { item: LessonEvidence }) {
  const event = item.termination;
  if (!event) return null;
  const saved = terminationSnapshot(item);
  return (
    <section className="bg-muted/50 space-y-1 rounded-lg border p-3 text-sm">
      <h3 className="font-medium">已终止后续填报 · 只读</h3>
      <p>
        终止前 V{event.beforeVersion} → 终止版 V{event.version} · {roles[event.role].name} · {timestamp(event.at)}
      </p>
      <p className="whitespace-pre-wrap">终止原因 · {event.reason}</p>
      <p className="text-muted-foreground text-xs">
        {saved
          ? `终止前资料更新于 ${timestamp(saved.updatedAt)}，原进度、签到与评估已保留。原件清单含图片 ${saved.photos.length} 张、PDF ${saved.pdfs.length} 份。`
          : "终止前快照未能核对，下方仅列本版已存资料。"}
      </p>
    </section>
  );
}

export function RecordDetailLayout({
  description,
  busy,
  onClose,
  children,
}: PropsWithChildren<{ description: string; busy: boolean; onClose: () => void }>) {
  return (
    <>
      <DialogHeader className="min-w-0 pr-6">
        <DialogTitle className="leading-snug wrap-anywhere">查看月度培训工作填报</DialogTitle>
        <DialogDescription className="wrap-anywhere">{description}</DialogDescription>
      </DialogHeader>
      <section
        aria-label="培训详情与附件"
        // biome-ignore lint/a11y/noNoninteractiveTabindex: 让键盘用户可以直接滚动长文，不必先跳到附件按钮。
        tabIndex={0}
        className="focus-visible:outline-ring min-h-0 min-w-0 overflow-y-auto overscroll-contain focus-visible:outline-2 focus-visible:outline-offset-2"
      >
        {children}
      </section>
      <DialogFooter>
        <Button variant="outline" disabled={busy} onClick={onClose}>
          关闭
        </Button>
      </DialogFooter>
    </>
  );
}

function RecordDetail({
  record,
  workStatuses,
  close,
  refresh,
  saved,
}: {
  record: Lesson;
  workStatuses?: WorkStatuses;
  close: () => void;
  refresh: () => void;
  saved: (next: Lesson) => void;
}) {
  const { station, role } = useStation();
  const path = detailPath(station.id, record.id);
  const originals = useResource<LessonDetail>(role, `${path}/originals`);
  // 仅在旧服务明确不认识原件路由时，继续读取原有图片详情。
  const unsupported = originals.errorStatus === 404 && originals.error === "培训或持证资源不存在";
  const legacy = useResource<LessonDetail>(role, unsupported ? path : null);
  const report = unsupported ? legacy : originals;
  const current = report.data;
  const changed =
    current !== undefined &&
    (record.stationId !== station.id ||
      !matchesLesson(current, record) ||
      current.version !== record.version ||
      current.updatedAt !== record.updatedAt);
  const item = changed ? undefined : current;
  const photos = usePhotos(
    item && (unsupported || Array.isArray(item.pdfs)) && hasPhotoList(item) ? item : undefined,
    (next) => {
      report.replace(next);
      saved(next);
    },
  );
  const requestClose = () => photos.requestClose(close, refresh);
  return (
    <>
      <Dialog
        open
        onOpenChange={(open) => {
          if (!open) requestClose();
        }}
      >
        <DialogContent
          showCloseButton={!photos.busy}
          className="max-h-[90dvh] grid-cols-1 grid-rows-[auto_minmax(0,1fr)_auto] overflow-hidden sm:max-w-5xl"
        >
          <RecordDetailLayout
            description={`${station.name} · 培训号 ${record.id} · V${record.version} · 虚构样例`}
            busy={!!photos.busy}
            onClose={requestClose}
          >
            {changed && <Pending error="培训详情与所选记录或版本不符，请刷新列表后重新查看。" reload={refresh} />}
            {current === undefined && <Pending {...report} />}
            {item && (
              <div className="min-w-0 space-y-4 wrap-anywhere">
                <TerminationDetails item={item} />
                <dl className="grid gap-3 sm:grid-cols-3">
                  <div>
                    <dt className="text-muted-foreground text-xs">项目部</dt>
                    <dd>{item.project}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground text-xs">负责人</dt>
                    <dd>{item.owner}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground text-xs">{item.terminated ? "终止前工作进度" : "工作进度"}</dt>
                    <dd>{workLabel(item.workStatus, workStatuses)}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground text-xs">培训日期</dt>
                    <dd>{item.date}</dd>
                  </div>
                  <div className="sm:col-span-2">
                    <dt className="text-muted-foreground text-xs">培训项目</dt>
                    <dd className="whitespace-pre-wrap">{item.title}</dd>
                  </div>
                </dl>
                <div className="space-y-1">
                  <h3 className="font-medium">培训内容</h3>
                  <p className="leading-relaxed whitespace-pre-wrap">{item.content}</p>
                </div>
                <div className="space-y-1">
                  <h3 className="font-medium">
                    效果评估 · 签到 {item.attendees} 人次 · {stages[item.status]}
                  </h3>
                  <p className="leading-relaxed whitespace-pre-wrap">{item.assessment || "暂无评估记录"}</p>
                </div>
                {item.workStatus === null && <p className="text-muted-foreground text-sm">暂无工作进度登记</p>}
                {!!item.workHistory?.length && (
                  <details className="space-y-2">
                    <summary className="cursor-pointer font-medium">
                      工作进度记录 · {item.workHistory.length} 次
                    </summary>
                    <ol className="space-y-1 text-sm">
                      {item.workHistory.map((event) => (
                        <li key={event.version}>
                          V{event.version} · {workLabel(event.workStatus, workStatuses)} · {timestamp(event.at)} ·{" "}
                          {roles[event.role].name}
                        </li>
                      ))}
                    </ol>
                  </details>
                )}
                {photos.section ??
                  (item.photoUploads === undefined && !item.terminated ? (
                    <p className="text-muted-foreground text-sm">
                      当前服务仅显示自动生成材料，升级服务后可追加和查看本机虚构原件。
                    </p>
                  ) : (
                    <Pending error="原件清单缺失或顺序有误，请刷新列表后再查看。" reload={refresh} />
                  ))}
                <h3 className="border-t pt-4 font-medium">自动生成材料 · 培训进度图与 PDF</h3>
                <p className="text-muted-foreground text-xs">
                  根据当前培训记录生成，上传原件另列。
                  {item.terminated && `当前为已终止的 V${item.version}，原件保留上传时的编号和版本。`}
                </p>
                {Array.isArray(item.attachments) && item.attachments.length === 2 ? (
                  <Materials
                    key={item.version}
                    attachments={item.attachments}
                    title={item.title}
                    content={item.content}
                    assessment={item.assessment}
                  />
                ) : (
                  <p role="status">当前记录未提供生成材料。</p>
                )}
                <p className="text-muted-foreground text-xs">
                  V{item.version} · 更新于 {timestamp(item.updatedAt)} · 进度图与 PDF 由虚构记录生成
                </p>
              </div>
            )}
          </RecordDetailLayout>
        </DialogContent>
      </Dialog>
      {photos.discardDialog}
    </>
  );
}
