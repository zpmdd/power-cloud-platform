import { Button } from "@/components/ui/button";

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

function breakdown(ledger: Summary, group: Group) {
  if (group === "byPerson") {
    return ledger.byPerson.map((row) => ({
      label: `${row.person} · ${row.personId}`,
      detail: `${row.department} / ${row.project}`,
      counts: row,
    }));
  }
  if (group === "byDepartment") {
    return ledger.byDepartment.map((row) => ({ label: row.department, detail: "", counts: row }));
  }
  return ledger.byCategory.map((row) => ({ label: row.category, detail: "", counts: row }));
}

export function Statistics({
  ledger,
  group,
  setGroup,
}: {
  ledger: Summary;
  group: Group;
  setGroup: (value: Group) => void;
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
        <p className="text-muted-foreground text-xs">按站内人员编号去重，合计人数包含持过期证件的人员。</p>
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
            {rows.map(({ label, detail, counts }) => {
              const share = (100 * counts.total) / total.total;
              return (
                <tr key={label}>
                  <td className="font-medium">
                    {label}
                    {detail && <p className="text-muted-foreground text-xs font-normal">{detail}</p>}
                  </td>
                  <td>
                    <div className="flex items-center gap-2">
                      <div className="bg-muted h-1.5 w-20 overflow-hidden rounded-full" aria-hidden="true">
                        <div className="h-full bg-(--series-primary)" style={{ width: `${share}%` }} />
                      </div>
                      {share.toFixed(1)}%
                    </div>
                  </td>
                  <Totals counts={counts} />
                </tr>
              );
            })}
          </tbody>
          <tfoot className="bg-muted/40 border-t font-medium">
            <tr>
              <td>合计</td>
              <td>100%</td>
              <Totals counts={total} />
            </tr>
          </tfoot>
        </table>
      </div>
    </>
  );
}

function Totals({ counts }: { counts: Counts }) {
  return (
    <>
      <td className="text-right">{counts.people}</td>
      <td className="text-right font-semibold">{counts.total}</td>
      <td className="text-right">{counts.valid}</td>
      <td className="text-right">{counts.due}</td>
      <td className="text-right">{counts.urgent}</td>
      <td className="text-right">{counts.expired}</td>
    </>
  );
}
