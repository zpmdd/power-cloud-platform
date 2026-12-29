import { useMemo, useState } from "react";

import { RefreshCw } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useResource } from "@/hooks/use-resource";
import { stationPath } from "@/lib/api";
import { statusNames } from "@/lib/power";

import { useStation } from "../_components/scope";
import { Empty, Pending } from "../_components/state";
import { useMenuApplication } from "../_components/workspace/menu-application";
import { statuses as defectStatuses } from "../defects/defects";
import { inspectionScope } from "../inspections/inspection";
import { DefectAttributes, DefectTimes } from "../records/defect-summary";
import { RecordSheet } from "../records/record-sheet";
import {
  allPlans,
  annualList,
  nameChoice,
  names,
  type Row,
  type Section,
  type Source,
  sections,
  summarize,
} from "../records/records";
import { recordsPath } from "./assets-view";
import { FilterField, filterGrid } from "./filter-field";

type Filters = { status: string; choice: string; query: string };
const emptyFilters: Filters = { status: "all", choice: "", query: "" };

export function StationRecords({ section }: { section: Section }) {
  const { station, month, role } = useStation();
  const [year, setYear] = useState(month.slice(0, 4));
  const [filters, setFilters] = useState(emptyFilters);
  const [withdrawals, setWithdrawals] = useState(false);
  const menu = useMenuApplication();
  const view = sections[section];
  const visible = !menu?.status?.checking && menu?.available.some((item) => item.id === "records");
  // 原单抽屉内有业务跳转，目标菜单不可见时仅显示本站记录。
  const canOpen = menu?.available.some(
    (item) => item.url === view.href || (section === "production" && item.id === "production/tasks"),
  );
  const resource = useResource<Source>(role, visible ? stationPath(station.id, recordsPath(section, year)) : null);
  const rows = useMemo(
    () => resource.data && annualList(resource.data, station.id, section, year, withdrawals),
    [resource.data, station.id, section, year, withdrawals],
  );
  if (!visible) return <Empty>{menu?.status?.checking ? "正在核对本站菜单…" : "当前菜单未提供站内记录。"}</Empty>;

  const summary = rows && resource.data && !Array.isArray(resource.data) ? resource.data.summary : undefined;
  // 站点和页签切换由外层 key 重建，缺陷换年仍使用同一份本站清单。
  function changeYear(step: number) {
    setFilters(emptyFilters);
    setYear(String(Number(year) + step));
  }

  return (
    <>
      <div className="flex flex-wrap items-center gap-2 border-b px-4 py-3 text-sm">
        <h2 className="panel-title mr-auto min-w-0 wrap-anywhere">
          {station.name} · {view.label}
        </h2>
        <Button size="sm" variant="outline" disabled={year === "1000"} onClick={() => changeYear(-1)}>
          上一年
        </Button>
        <span className="tabular-nums">{year} 年</span>
        <Button size="sm" variant="outline" disabled={year === "9999"} onClick={() => changeYear(1)}>
          下一年
        </Button>
        <Button
          size="icon-sm"
          variant="outline"
          title="刷新本站记录"
          aria-label="刷新本站记录"
          onClick={resource.reload}
        >
          <RefreshCw />
        </Button>
        {section === "inspections" && (
          <Button
            variant="outline"
            size="sm"
            aria-pressed={withdrawals}
            onClick={() => {
              setFilters(emptyFilters);
              setWithdrawals(!withdrawals);
            }}
          >
            {withdrawals ? "返回有效清单" : "查看撤派留存"}
          </Button>
        )}
        <p className="text-muted-foreground w-full text-(length:--work-note)">
          全站 · 按{view.date}归年 · 东八区 · 虚构记录
          {summary
            ? ` · ${inspectionScope(summary)} · ${withdrawals ? "撤派留存（只读）" : "有效清单"}`
            : rows && ` · 共 ${rows.length} 条`}
        </p>
      </div>
      {!resource.data && <Pending {...resource} />}
      {resource.data && !rows && (
        <Pending error="记录与当前站点、年度或汇总不符，请重新加载。" reload={resource.reload} />
      )}
      {rows?.length === 0 && (
        <Empty>
          {withdrawals ? "本年度未单列巡检撤派留存" : `本站 ${year} 年暂无${summary ? "有效" : ""}${view.label}`}
        </Empty>
      )}
      {rows && rows.length > 0 && (
        <StationRecordList
          rows={rows}
          section={section}
          filters={filters}
          setFilters={setFilters}
          canOpen={canOpen}
          reload={resource.reload}
        />
      )}
    </>
  );
}

export function StationRecordList({
  rows,
  section,
  filters,
  setFilters,
  canOpen,
  reload,
}: {
  rows: Row[];
  section: Section;
  filters: Filters;
  setFilters: (filters: Filters) => void;
  canOpen?: boolean;
  reload: () => void;
}) {
  const view = sections[section];
  const defects = section === "defects";
  const { choiceLabel, searchLabel } = view;
  const { status, choice, query } = filters;
  const { selected, planNames, deviceTypes } = summarize(
    rows,
    0,
    status,
    query,
    allPlans,
    defects ? "" : choice,
    defects ? choice : "",
  );
  const options = defects ? deviceTypes : planNames;
  return (
    <>
      <div className="@container min-w-0 border-b p-4">
        <fieldset className={filterGrid} aria-label={`筛选${view.label}`}>
          {!rows[0]?.retainedInspection && (
            <FilterField label="当前状态">
              <Select value={status} onValueChange={(status) => setFilters({ ...filters, status })}>
                <SelectTrigger size="sm" aria-label="筛选当前状态">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent position="popper">
                  <SelectItem value="all">全部状态</SelectItem>
                  {Object.entries(defects ? defectStatuses : statusNames).map(([key, label]) => (
                    <SelectItem key={key} value={key}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </FilterField>
          )}
          <FilterField label={choiceLabel}>
            <Select
              disabled={!choice && !options.length}
              value={choice ? `name:${choice}` : "all"}
              onValueChange={(value) => setFilters({ ...filters, choice: value === "all" ? "" : value.slice(5) })}
            >
              <SelectTrigger
                size="sm"
                aria-label={`按${choiceLabel}筛选`}
                title={choice || undefined}
                className="max-w-full min-w-0 @xl:max-w-52"
              >
                <SelectValue>
                  <span className="truncate whitespace-pre">
                    {choice ? nameChoice(choice) : `全部${choiceLabel}`}
                    {choice && !options.includes(choice) && "（本年度无记录）"}
                  </span>
                </SelectValue>
              </SelectTrigger>
              <SelectContent position="popper" collisionPadding={8} className="max-w-[min(26rem,90vw)]">
                <SelectItem value="all">全部{choiceLabel}</SelectItem>
                {options.map((name) => (
                  <SelectItem
                    key={name}
                    value={`name:${name}`}
                    textValue={name}
                    className="[overflow-wrap:anywhere] whitespace-pre-wrap"
                  >
                    {nameChoice(name)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </FilterField>
          <FilterField label="关键字">
            <Input
              type="search"
              className="min-w-0"
              aria-label={`按${searchLabel}筛选`}
              placeholder={searchLabel}
              title="输入关键词查找，加 # 只查编号"
              value={query}
              onChange={(event) => setFilters({ ...filters, query: event.target.value })}
            />
          </FilterField>
          <div className="flex items-center gap-3">
            <Button
              size="sm"
              className="h-[36px]"
              variant="outline"
              disabled={status === "all" && !choice && !query}
              onClick={() => setFilters(emptyFilters)}
            >
              清空筛选
            </Button>
            <span className="text-muted-foreground text-(length:--work-body) tabular-nums" aria-live="polite">
              符合 {selected.length} 条
            </span>
          </div>
        </fieldset>
      </div>
      {!selected.length ? (
        <Empty>没有符合当前筛选条件的记录</Empty>
      ) : (
        <div className="overflow-x-auto">
          <table
            className="data-table @max-2xl:block @max-2xl:[&_td]:border-0 @max-2xl:[&_td]:py-1"
            aria-label={view.label}
          >
            <thead className="@max-2xl:sr-only">
              <tr>
                <th>{defects ? "设备与缺陷" : "任务"} / 编号</th>
                <th>{defects ? "发现与恢复（东八区）" : "计划起止"}</th>
                <th>当前状态</th>
                {canOpen && <th className="text-right">操作</th>}
              </tr>
            </thead>
            <tbody className="@max-2xl:block">
              {selected.map((item) => (
                <tr
                  key={item.id}
                  className="@max-2xl:grid @max-2xl:grid-cols-[minmax(0,1fr)_auto] @max-2xl:items-center @max-2xl:border-b @max-2xl:py-2 @max-2xl:last:border-0"
                >
                  <td className="col-span-full min-w-0 [overflow-wrap:anywhere] whitespace-normal @2xl:max-w-80">
                    <p className="font-medium">{item.title}</p>
                    <p className="text-muted-foreground text-xs select-all">
                      #{item.id}
                      {item.retainedInspection && ` · V${item.version}`}
                    </p>
                    {item.category && <p className="mt-1 text-xs whitespace-pre-wrap">任务类别 {item.category}</p>}
                    {item.planName && (
                      <p className="mt-1 text-xs whitespace-pre-wrap">
                        {choiceLabel} {item.planName}
                      </p>
                    )}
                    {item.inspectionPlan && (
                      <p className="text-muted-foreground mt-1 text-xs">
                        派单日 <time dateTime={item.day}>{item.day}</time>
                      </p>
                    )}
                    {item.defect && (
                      <div className="mt-1 space-y-1">
                        {item.defect.deviceType && (
                          <p className="text-xs whitespace-pre-wrap">设备类型 {item.defect.deviceType}</p>
                        )}
                        <DefectAttributes item={item.defect.record} />
                      </div>
                    )}
                  </td>
                  <td className="col-span-full whitespace-normal @2xl:w-64">
                    {item.defect ? (
                      <DefectTimes item={item.defect.record} />
                    ) : (
                      <div className="text-xs leading-5">
                        <span className="text-muted-foreground @2xl:hidden">计划起止 </span>
                        {item.inspectionPlan ? (
                          item.inspectionPlan.period.label
                        ) : (
                          <>
                            <time dateTime={item.day}>{item.day}</time>
                            {item.endDate && (
                              <>
                                {" "}
                                至 <time dateTime={item.endDate}>{item.endDate}</time>
                              </>
                            )}
                          </>
                        )}
                      </div>
                    )}
                  </td>
                  <td>{Object.hasOwn(names, item.status) ? names[item.status] : "状态不明"}</td>
                  {canOpen && (
                    <td className="text-right">
                      <RecordSheet item={item} section={section} reload={reload} />
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
