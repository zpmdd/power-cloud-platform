import { Button } from "@/components/ui/button";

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
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 pb-4">
        <div className="flex gap-1">
          {(Object.keys(groups) as Group[]).map((key) => (
            <Button
              size="sm"
              key={key}
              aria-pressed={group === key}
              variant={group === key ? "secondary" : "ghost"}
              onClick={() => setGroup(key)}
            >
              按{groups[key]}
            </Button>
          ))}
        </div>
        <p className="text-muted-foreground text-xs">点击证件数查看明细。人数按站内编号去重，含持过期证件人员。</p>
      </div>
      <div className="overflow-x-auto">
        <table className="data-table" aria-label={`按${groups[group]}统计持证情况`}>
          <thead>
            <tr>
              <th>{groups[group]}</th>
              <th>证件占比</th>
              <th className="text-right">人数</th>
              <th className="text-right">证件数</th>
              <th className="text-right">有效</th>
              <th className="text-right">即将到期</th>
              <th className="text-right">其中 7 天内</th>
              <th className="text-right">已过期</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ label, detail, counts, criteria }) => {
              const share = (100 * counts.total) / total.total;
              return (
                <tr key={label}>
                  <td className="font-medium whitespace-pre-wrap">
                    {label}
                    {detail && <p className="text-muted-foreground text-xs font-normal">{detail}</p>}
                  </td>
                  <td>
                    <div className="flex items-center gap-2">
                      <div className="bg-muted h-1.5 w-20 overflow-hidden rounded-full" aria-hidden="true">
                        <div className="h-full bg-(--series-primary)" style={{ width: `${share}%` }} />
                      </div>
                      {(Math.round((1000 * counts.total) / total.total) / 10).toFixed(1)}%
                    </div>
                  </td>
                  <Totals counts={counts} row={{ label, criteria }} open={open} />
                </tr>
              );
            })}
          </tbody>
          <tfoot className="bg-muted/40 border-t font-medium">
            <tr>
              <td>合计</td>
              <td>100%</td>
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
            {counts[key] ? (
              <Button
                size="xs"
                variant="link"
                className="min-w-6 px-0 text-(--series-primary)"
                aria-label={`${label} ${counts[key]} 证，查看明细`}
                onClick={() => open({ label, criteria })}
              >
                {counts[key]}
              </Button>
            ) : (
              "0"
            )}
          </td>
        );
      })}
    </>
  );
}
