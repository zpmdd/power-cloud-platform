import { Button } from "@/components/ui/button";

import { StatisticsChart } from "../_components/statistics-chart";
import { statuses } from "./certificate-filters";
import { choiceLabel } from "./shared";

type Counts = {
  total: number;
  people: number;
  valid: number;
  due: number;
  urgent: number;
  expired: number;
};

export type Holder = { personId: string; person: string; department: string; project: string };
export type Summary = {
  summary: Counts;
  byCategory: (Counts & { category: string })[];
  byDepartment: (Counts & { department: string })[];
  byPerson: (Counts & Holder)[];
};

const reviewStates = ["valid", "due", "expired"] as const;
const groups = { byCategory: "证件类别", byDepartment: "部门", byPerson: "人员" };
export type Group = keyof typeof groups;
export const exportGroups = { byCategory: "category", byDepartment: "department", byPerson: "person" };
export type Drill = { label: string; criteria: Record<string, string> };

function breakdown(ledger: Summary, group: Group): (Drill & { detail: string; counts: Counts })[] {
  if (group === "byPerson") {
    return ledger.byPerson.map((row) => ({
      label: `${row.person} · ${row.personId}`,
      detail: `${row.department} / ${row.project}`,
      criteria: { personId: row.personId },
      counts: row,
    }));
  }
  if (group === "byDepartment") {
    return ledger.byDepartment.map((row) => ({
      label: choiceLabel(row.department),
      criteria: { department: row.department },
      detail: "",
      counts: row,
    }));
  }
  return ledger.byCategory.map((row) => ({
    label: choiceLabel(row.category),
    criteria: { category: row.category },
    detail: "",
    counts: row,
  }));
}

export function Statistics({
  ledger,
  group,
  setGroup,
  open,
}: {
  ledger: Summary;
  group: Group;
  setGroup: (value: Group) => void;
  open: (value: Drill) => void;
}) {
  const rows = breakdown(ledger, group);
  const total = ledger.summary;
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2 px-4">
        <fieldset aria-label="统计分组" className="bg-muted flex min-w-0 flex-wrap gap-1 rounded-lg p-1">
          {(Object.keys(groups) as Group[]).map((key) => (
            <Button
              size="sm"
              key={key}
              aria-pressed={group === key}
              variant={group === key ? "default" : "ghost"}
              onClick={() => setGroup(key)}
            >
              按{groups[key]}
            </Button>
          ))}
        </fieldset>
        {total.expired > 0 && <p className="text-muted-foreground text-sm">去重人数含持过期证件人员</p>}
      </div>
      <div className="min-w-0 [&>figure]:rounded-none [&>figure]:border-0">
        <StatisticsChart
          key={group}
          title="证件复审状态"
          unit="份"
          kind="horizontal"
          series={reviewStates.map((key) => statuses[key])}
          data={rows.map(({ label, counts }) => ({ label, values: reviewStates.map((key) => counts[key]) }))}
        />
      </div>
      <div className="mb-4 overflow-x-auto border-b">
        <table className="data-table" aria-label={`按${groups[group]}统计持证情况`}>
          <thead>
            <tr>
              <th>{groups[group]}</th>
              <th className="text-right">证件占比</th>
              <th className="text-right">去重人数</th>
              <th className="text-right">证件份数</th>
              <th className="text-right">有效</th>
              <th className="text-right">即将到期</th>
              <th className="text-right">其中 7 天内</th>
              <th className="text-right">已过期</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ label, detail, counts, criteria }) => (
              <tr key={label}>
                <td className="max-w-56 min-w-24 font-medium wrap-anywhere whitespace-pre-wrap">
                  {label}
                  {detail && <p className="text-muted-foreground text-sm font-normal">{detail}</p>}
                </td>
                <td className="text-right">{(Math.round((1000 * counts.total) / total.total) / 10).toFixed(1)}%</td>
                <Totals counts={counts} row={{ label, criteria }} open={open} />
              </tr>
            ))}
          </tbody>
          <tfoot className="bg-muted/40 border-t font-medium">
            <tr>
              <td>合计</td>
              <td className="text-right">100%</td>
              <Totals counts={total} row={{ label: "合计", criteria: {} }} open={open} />
            </tr>
          </tfoot>
        </table>
      </div>
    </>
  );
}

const metrics = { total: "全部证件", valid: "有效", due: "即将到期", urgent: "7 天内复审", expired: "已过期" };

function Totals({ counts, row, open }: { counts: Counts; row: Drill; open: (value: Drill) => void }) {
  return (
    <>
      <td className="text-right">{counts.people}</td>
      {(Object.keys(metrics) as (keyof typeof metrics)[]).map((key) => {
        const criteria = { ...row.criteria };
        if (key === "urgent") criteria.urgent = "1";
        else if (key !== "total") criteria.status = key;
        const label = `${row.label} · ${metrics[key]}`;
        return (
          <td key={key} className="text-right">
            <Count value={counts[key]} label={label} criteria={criteria} open={open} />
          </td>
        );
      })}
    </>
  );
}

function Count({ value, label, criteria, open }: Drill & { value: number; open: (value: Drill) => void }) {
  return value ? (
    <Button
      size="xs"
      variant="link"
      className="min-w-6 px-0 text-(--series-primary)"
      aria-label={`${label} ${value} 证，查看明细`}
      onClick={() => open({ label, criteria })}
    >
      {value}
    </Button>
  ) : (
    "0"
  );
}

type Classification = { department: string; project: string; category: string; personId: string };

// 展示顺序与统计口径分开，只按台账原名计数，未列的证件保留独立列。
const commonCertificates = ["高压证", "低压证", "登高证", "调度证", "电缆试验证", "电气试验证", "继电保护证"];

export function certificateColumns(categories: string[]) {
  return [...new Set([...commonCertificates, ...categories])];
}

export function certificateMatrix(items: Classification[]) {
  const groups = new Map<
    string,
    { department: string; project: string; counts: Map<string, number>; holders: Set<string>; total: number }
  >();
  for (const { department, project, category, personId } of items) {
    const key = JSON.stringify([department, project]);
    const row = groups.get(key) ?? {
      department,
      project,
      counts: new Map<string, number>(),
      holders: new Set<string>(),
      total: 0,
    };
    row.counts.set(category, (row.counts.get(category) ?? 0) + 1);
    row.holders.add(personId);
    row.total++;
    groups.set(key, row);
  }
  return Array.from(groups.values(), ({ holders, ...row }) => ({ ...row, people: holders.size }));
}

export function CertificateMatrix({
  items,
  ledger,
  categories,
  open,
}: {
  items: Classification[];
  ledger?: Pick<Summary, "summary" | "byCategory">;
  categories: string[];
  open: (value: Drill) => void;
}) {
  const rows = certificateMatrix(items);
  function cells(
    label: string,
    criteria: Drill["criteria"],
    counts: Map<string, number>,
    people: number,
    total: number,
  ) {
    return (
      <>
        {categories.map((category) => (
          <td key={category} className="text-right">
            <Count
              value={counts.get(category) ?? 0}
              label={`${label} · ${choiceLabel(category)}`}
              criteria={{ ...criteria, category }}
              open={open}
            />
          </td>
        ))}
        <td className="text-right whitespace-nowrap">
          {people} 人 · <Count value={total} label={`${label} · 合计`} criteria={criteria} open={open} /> 份
        </td>
      </>
    );
  }
  return (
    <>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-4 pb-3">
        <h2 className="panel-title">持证分布</h2>
        <span className="text-muted-foreground text-sm">类别按份统计，人数按站内编号去重</span>
      </div>
      <div className="overflow-x-auto">
        <table className="data-table" aria-label="部门和项目部持证情况">
          <thead>
            <tr>
              <th>部门</th>
              <th>项目部</th>
              {categories.length ? (
                categories.map((category) => (
                  <th key={category} className="max-w-56 min-w-28 text-right wrap-anywhere whitespace-pre-wrap">
                    {commonCertificates.includes(category) ? category : choiceLabel(category)}
                  </th>
                ))
              ) : (
                <th>证件类型</th>
              )}
              <th className="text-right">合计（人数 / 证件份数）</th>
            </tr>
          </thead>
          <tbody>
            {!rows.length && (
              <tr>
                <td className="text-muted-foreground text-center" colSpan={3 + Math.max(categories.length, 1)}>
                  暂无数据{!categories.length && " · 当前范围暂无在册证件类型"}
                </td>
              </tr>
            )}
            {rows.map(({ department, project, counts, people, total }) => {
              const label = `${choiceLabel(department)} / ${choiceLabel(project)}`;
              return (
                <tr key={JSON.stringify([department, project])}>
                  <td className="max-w-56 min-w-24 wrap-anywhere whitespace-pre-wrap">{department}</td>
                  <td className="max-w-56 min-w-24 wrap-anywhere whitespace-pre-wrap">{project}</td>
                  {cells(label, { department, project }, counts, people, total)}
                </tr>
              );
            })}
          </tbody>
          {ledger && rows.length > 0 && (
            <tfoot className="bg-muted/40 border-t font-medium">
              <tr>
                <th colSpan={2} scope="row">
                  当前筛选合计
                </th>
                {cells(
                  "当前筛选",
                  {},
                  new Map(ledger.byCategory.map((row) => [row.category, row.total])),
                  ledger.summary.people,
                  ledger.summary.total,
                )}
              </tr>
            </tfoot>
          )}
        </table>
      </div>
    </>
  );
}
