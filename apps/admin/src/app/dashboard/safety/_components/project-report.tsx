import { useState } from "react";

import { RotateCcw, Search } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useResource } from "@/hooks/use-resource";

import { useStation } from "../../_components/scope";
import { Empty, Pending } from "../../_components/state";
import { type ProjectData, ProjectTable, ReportBasis, ReportDownload, validProjectRows } from "./project-table";
import { reportQuery, safetyPath, weeksInMonth, weeksInYear } from "./safety";
import { ProjectSelect } from "./scope-select";

type Props = {
  week: string;
  department: string;
  project: string;
  projects: string[];
  initialMonth: string;
  weekly: boolean;
  apply: (month: string, week: string, project: string, department: string) => void;
};

export function reportSearchMonth(month: string, period: string | ReturnType<typeof weeksInMonth>[number] | undefined) {
  if (typeof period === "string") return /^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(period) ? period : undefined;
  if (!period) return;
  return weeksInMonth(month).some((item) => item.value === period.value) ? month : period.start.slice(0, 7);
}

export function ProjectReport({ week, department, project, projects, initialMonth, weekly, apply }: Props) {
  const { station, role, month } = useStation();
  const [division, setDivision] = useState(department);
  const [name, setName] = useState(project);
  const [period, setPeriod] = useState(month);
  const [type, setType] = useState(week ? "week" : "month");
  const [year, setYear] = useState((week || month).slice(0, 4));
  const [choice, setChoice] = useState(week);
  const weeks = weeksInYear(year);
  const selected = weeks.find((item) => item.value === choice) ?? weeks[0];
  const isWeek = type === "week";
  const target = reportSearchMonth(month, isWeek ? selected : period);
  let searchHint = "请先选定统计周期";
  if (target) searchHint = target === month ? "搜索保留当前月" : `搜索将同步至 ${target}`;
  const dirty =
    division !== department ||
    name !== project ||
    (isWeek ? week !== selected?.value : Boolean(week) || period !== month);
  const query = new URLSearchParams(reportQuery(month, week, ""));
  const requestedDepartment = division && department;
  if (requestedDepartment) query.set("productionDepartment", requestedDepartment);
  const result = useResource<ProjectData>(role, safetyPath(station.id, `project-report?${query}`));
  const data = result.data;
  const range = week
    ? weeksInMonth(month).find((item) => item.value === week)
    : {
        start: `${month}-01`,
        end: new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).toISOString().slice(0, 10),
      };
  const invalid =
    data !== undefined &&
    (!data ||
      data.stationId !== station.id ||
      data.periodType !== (week ? "week" : "month") ||
      data.period !== (week || month) ||
      data.startDate !== range?.start ||
      data.endDate !== range?.end ||
      !validProjectRows(data) ||
      (requestedDepartment &&
        (data.organization?.productionDepartment !== requestedDepartment ||
          data.organization.project !== project ||
          data.rows.some((row) => row.productionDepartment !== requestedDepartment))));
  const report = invalid ? undefined : data;
  const rows = report?.rows.filter((row) => !project || row.project === project) ?? [];
  const org = report?.organization;
  const departmentLabel = org ? "全部生产部" : "未采集";
  const names =
    division && org
      ? [org.project]
      : [
          ...new Set(
            [...projects, org?.project ?? "", ...(report?.rows.map((row) => row.project) ?? [])].filter(Boolean),
          ),
        ];
  let error = result.error;
  if (invalid) error = "项目报表与本站、生产部或统计周期不符，请重置后重新查询。";
  else if (result.errorStatus === 404) error = "当前服务未提供项目分项表，可展开下方原有统计与明细。";

  return (
    <section className="panel min-w-0 overflow-hidden">
      <form
        className="flex flex-wrap items-center gap-3 border-b p-4 text-sm"
        onSubmit={(event) => {
          event.preventDefault();
          if (!target || (division && division !== org?.productionDepartment)) return;
          apply(target, isWeek ? selected.value : "", division && org ? org.project : name, division);
        }}
      >
        <div className="flex min-w-0 items-center gap-2">
          生产部
          <Select
            disabled={!org}
            value={division ? `#${division}` : "*"}
            onValueChange={(value) => {
              setDivision(value === "*" ? "" : value.slice(1));
              setName("");
            }}
          >
            <SelectTrigger
              aria-label="生产部"
              className="max-w-48"
              title={division || (org ? "全部生产部" : "本站未提供生产部归属")}
            >
              <SelectValue>{division ? `「${division}」` : departmentLabel}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="*">全部生产部</SelectItem>
              {org && <SelectItem value={`#${org.productionDepartment}`}>「{org.productionDepartment}」</SelectItem>}
            </SelectContent>
          </Select>
        </div>
        <div className="flex min-w-0 items-center gap-2">
          项目部
          <ProjectSelect value={name} projects={names} change={setName} />
        </div>
        <div className="flex items-center gap-2">
          统计类型
          <Select value={type} onValueChange={setType}>
            <SelectTrigger aria-label="统计类型">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="week">周</SelectItem>
              <SelectItem value="month">月</SelectItem>
            </SelectContent>
          </Select>
        </div>
        {isWeek ? (
          <>
            <label htmlFor="safety-report-year" className="flex items-center gap-2">
              年份
              <Input
                id="safety-report-year"
                type="number"
                className="w-24"
                required
                min={1000}
                max={9999}
                value={year}
                onChange={(event) => setYear(event.target.value)}
              />
            </label>
            <div className="flex min-w-0 items-center gap-2">
              周
              <Select disabled={!selected} value={selected?.value ?? ""} onValueChange={setChoice}>
                <SelectTrigger className="min-w-0" aria-label="选择统计周">
                  <SelectValue placeholder="请输入年份" />
                </SelectTrigger>
                <SelectContent position="popper">
                  {weeks.map((item) => (
                    <SelectItem key={item.value} value={item.value}>
                      第{Number(item.value.slice(-2))}周（{item.start} 至 {item.end}）
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </>
        ) : (
          <label htmlFor="safety-report-month" className="flex items-center gap-2">
            年月
            <Input
              id="safety-report-month"
              type="month"
              required
              min="1000-01"
              max="9999-12"
              value={period}
              onChange={(event) => setPeriod(event.target.value)}
            />
          </label>
        )}
        <Button type="submit" size="sm">
          <Search />
          搜索
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => {
            const options = weeksInMonth(initialMonth);
            apply(
              initialMonth,
              weekly ? (options.find((item) => item.start.startsWith(initialMonth)) ?? options[0]).value : "",
              "",
              "",
            );
          }}
        >
          <RotateCcw />
          重置
        </Button>
        {!dirty && report && week && rows.length > 0 && (
          <ReportDownload data={report} row={project ? rows[0] : undefined} />
        )}
        <p className="text-muted-foreground w-full text-xs leading-relaxed" aria-live="polite">
          工作台当前月份 {month} · {searchHint} · 重置回本次进入时的 {initialMonth}
        </p>
      </form>
      {dirty && <Empty>条件已修改，请搜索后查看或导出。</Empty>}
      {!dirty && !report && <Pending error={error} reload={result.reload} />}
      {!dirty && report && (
        <>
          <ProjectTable data={report} rows={rows} />
          {!rows.length && <Empty>本期暂无符合条件的项目记录</Empty>}
          <div className="text-muted-foreground space-y-1 border-t px-4 py-3 text-xs leading-relaxed">
            <p>
              {report.startDate} 至 {report.endDate} · 本站按项目部列示 · 版本{" "}
              {(project && rows.length ? rows[0].snapshot : report.snapshot).slice(0, 12)} ·
              下载时核对版本，变更后请重新搜索。
            </p>
            <ReportBasis ticketColumns={report.ticketColumns} />
            <p>生产部仅匹配站点档案的所属项目。项目部未填的记录单列，其他项目不推定生产部。</p>
          </div>
        </>
      )}
    </section>
  );
}
