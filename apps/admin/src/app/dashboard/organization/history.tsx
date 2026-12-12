import { useState } from "react";

import { Button } from "@/components/ui/button";
import { useResource } from "@/hooks/use-resource";
import { stationPath } from "@/lib/api";
import { timestamp } from "@/lib/power";

import { useStation } from "../_components/scope";
import { Empty, Pending } from "../_components/state";
import { Filter, SearchBox } from "./filters";
import {
  type Access,
  actionNames,
  type Directory,
  type Impact,
  names,
  type Plan,
  type Profile,
  type ProfileRole,
} from "./organization";

type Forecast = { userId: string; name: string; permissions: string[]; reason: string };
type UserChange = {
  kind: "user";
  after: Profile;
  impact: Impact & { stationId: string; applied: boolean; version: number };
} & ({ created: true; before: (Profile & { exists: false }) | null } | { created?: false; before: Profile });
type Adjustment = {
  stationId: string;
  applied: boolean;
  version: number;
  at: string;
  subjectId: string | null;
  labels: Record<string, string>;
} & (
  | UserChange
  | { kind: "role"; before: ProfileRole; after: ProfileRole }
  | { kind: "draft"; before: Plan | null; after: Plan; forecast?: Forecast[] }
);
const kinds = {
  user: "用户档案",
  created: "新增人员档案",
  revised: "修订人员档案",
  role: "角色信息",
  draft: "授权草案",
};
const choices = Object.entries(kinds).map(([id, name]) => ({ id, name }));

function adjustmentType(entry: Adjustment) {
  if (entry.kind !== "user") return entry.kind;
  return entry.created ? "created" : "revised";
}

function matches(entry: Adjustment, kind: string, q: string, exactId: boolean) {
  const type = adjustmentType(entry);
  if (kind !== "all" && kind !== entry.kind && kind !== type) return false;
  if (!q) return true;
  const ids = Object.keys(entry.labels);
  if (entry.subjectId) ids.push(entry.subjectId);
  if (exactId) return ids.some((id) => id.toLowerCase() === q);
  const values = [kinds[entry.kind], kinds[type], ...ids, ...Object.values(entry.labels)];
  if (entry.kind !== "draft") {
    values.push(entry.after.name);
    // 新建记录的兼容占位值不是历史姓名。
    if (entry.kind === "role" || !entry.created) values.push(entry.before.name);
  }
  return values.some((value) => value.toLowerCase().includes(q));
}

function validEntry(entry: Adjustment, stationId: string) {
  if (!entry || entry.stationId !== stationId || entry.applied !== false || !entry.labels || !entry.after) return false;
  if (entry.kind === "draft") return entry.subjectId === null;
  if (!entry.subjectId || entry.after.id !== entry.subjectId) return false;
  if (entry.kind === "role") return entry.before?.id === entry.subjectId;
  if (entry.kind !== "user") return false;
  const { impact, subjectId } = entry;
  if (
    !impact ||
    impact.stationId !== stationId ||
    impact.applied !== false ||
    impact.userId !== subjectId ||
    impact.version + 1 !== entry.version ||
    !impact.before ||
    !impact.after ||
    !Array.isArray(impact.before.permissions) ||
    !Array.isArray(impact.after.permissions)
  )
    return false;
  if (entry.created) {
    const previous = entry.before;
    return previous === null || (previous && previous.exists === false && previous.id === subjectId);
  }
  return entry.before?.id === subjectId && !("exists" in entry.before && entry.before.exists === false);
}

function describe(data: Directory, entry: Adjustment) {
  const details: string[][] = [];
  function add(label: string, before: string, after: string) {
    if (before !== after) details.push([label, before, after]);
  }
  function references(ids: string[]) {
    return ids.map((id) => (entry.labels[id] ? `${entry.labels[id]}（${id}）` : id)).join("、") || "无";
  }
  const state = (value: boolean) => (value ? "启用" : "停用");
  if (entry.kind === "user") {
    const before = entry.created ? null : entry.before;
    const { after } = entry;
    const departments = (ids: string[]) => names(data.departments, ids);
    add("姓名", before?.name ?? "", after.name);
    add("状态", before ? state(before.enabled) : "", state(after.enabled));
    add("主部门", before ? departments([before.primaryDepartmentId]) : "", departments([after.primaryDepartmentId]));
    add("兼职部门", before ? departments(before.otherDepartmentIds) : "", departments(after.otherDepartmentIds));
    add("档案角色", before ? references(before.roleIds) : "", references(after.roleIds));
  } else if (entry.kind === "role") {
    const { before, after } = entry;
    add("角色名称", before.name, after.name);
    add("权限字符", before.code, after.code);
    add("新分配", state(before.assignable), state(after.assignable));
  } else {
    const { before, after } = entry;
    add("直接授权部门", before ? references(before.departmentIds) : "未保存", references(after.departmentIds));
    add("候选角色", before ? references(before.roleIds) : "未保存", references(after.roleIds));
    add("个人提议", before ? references(before.userIds) : "未保存", references(after.userIds));
  }
  return details;
}

function SavedImpact({ data, entry }: { data: Directory; entry: UserChange }) {
  const { impact, created } = entry;
  const result = (access: Access) => access.reason || actionNames(data, access.permissions);
  return (
    <div className="bg-muted/30 mt-3 space-y-1 rounded-lg border p-3 text-xs leading-5">
      <h3 className="font-medium">保存时的本站动作试算 · 不生效</h3>
      {!created && <p>修订前 · {result(impact.before)}</p>}
      <p>
        {created ? "建档时" : "修订后"} · {result(impact.after)}
      </p>
      {impact.pending && <p>个人提议待确认，未参与试算。</p>}
      <p className="text-muted-foreground">虚构档案仅供模拟，不开通登录，也不改变实际访问权限。</p>
    </div>
  );
}

export function History({ data }: { data: Directory }) {
  const { station, role } = useStation();
  const resource = useResource<Adjustment[]>(role, stationPath(station.id, "organization/history"));
  const [kind, setKind] = useState("all");
  const [keyword, setKeyword] = useState("");
  const q = keyword.trim().toLowerCase();
  const history = resource.data;
  if (history === undefined) return <Pending {...resource} />;
  if (
    data.stationId !== station.id ||
    !Array.isArray(history) ||
    history.some((entry) => !validEntry(entry, station.id))
  ) {
    return <Pending error="调整历史的站点、档案或试算版本不符，请重新核对本站记录。" reload={resource.reload} />;
  }
  // 完整档案号优先精确匹配，避免误选编号前缀相同的其他档案。
  const exactId = Boolean(
    q &&
      (data.users.some((user) => user.id.toLowerCase() === q) ||
        history.some((entry) => entry.subjectId?.toLowerCase() === q)),
  );
  const rows = history.filter((entry) => matches(entry, kind, q, exactId));
  return (
    <section className="panel overflow-hidden">
      <div className="flex flex-wrap items-center gap-2 p-4">
        <h2 className="panel-title mr-auto">调整历史 · {rows.length} 条</h2>
        <SearchBox label="搜索名称或编号" value={keyword} change={setKeyword} />
        <Filter label="全部调整" options={choices} value={kind} change={setKind} />
        {(keyword || kind !== "all") && (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              setKeyword("");
              setKind("all");
            }}
          >
            清除筛选
          </Button>
        )}
      </div>
      {history.some((entry) => entry.version > data.version) && (
        <p role="status" className="px-4 pb-3 text-xs">
          历史中有更新的记录，请点“刷新数据”同步本站目录。
        </p>
      )}
      {!rows.length && <Empty>{history.length ? "未找到匹配的调整" : "本站尚无调整记录"}</Empty>}
      <div className="divide-y border-t">
        {rows.map((entry) => {
          const details = describe(data, entry);
          const created = entry.kind === "user" && entry.created;
          return (
            <details key={entry.version} className="px-4 py-3">
              <summary className="cursor-pointer text-sm">
                <span className="ml-1 inline-flex w-[calc(100%-1.5rem)] flex-wrap items-center justify-between gap-2 align-middle">
                  <span className="flex min-w-0 flex-wrap items-center gap-2">
                    <span className="text-xs text-(--series-primary) tabular-nums">V{entry.version}</span>
                    {entry.kind === "user" && (
                      <span className="bg-muted rounded-md px-1.5 py-0.5 text-xs">{kinds[adjustmentType(entry)]}</span>
                    )}
                    <strong className="wrap-anywhere">{entry.kind === "draft" ? kinds.draft : entry.after.name}</strong>
                    {entry.subjectId && (
                      <span className="text-muted-foreground text-xs">
                        {entry.kind === "user" && "档案号 "}
                        {entry.subjectId}
                      </span>
                    )}
                    <span className="text-muted-foreground text-xs">
                      {created ? "此前未建档" : details.map(([field]) => field).join("、")}
                    </span>
                  </span>
                  <time dateTime={entry.at} className="text-muted-foreground text-xs tabular-nums">
                    {timestamp(entry.at)}
                  </time>
                </span>
              </summary>
              <div className="mt-3 overflow-x-auto rounded-lg border">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>{created ? "档案项" : "调整项"}</th>
                      {!created && <th>修改前</th>}
                      <th>{created ? "建档时" : "修改后"}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {details.map(([field, left, right]) => (
                      <tr key={field}>
                        <td>{field}</td>
                        {!created && <td className="min-w-32 [overflow-wrap:anywhere] whitespace-normal">{left}</td>}
                        <td className="min-w-32 [overflow-wrap:anywhere] whitespace-normal">{right}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {entry.kind === "user" && <SavedImpact data={data} entry={entry} />}
              {entry.kind === "draft" &&
                (entry.forecast ? (
                  <div className="mt-3 space-y-1 text-xs leading-5">
                    <h3 className="font-medium">保存时的草案预计 · 未生效</h3>
                    {entry.forecast.map((row) => (
                      <p key={row.userId}>
                        {row.name}（{row.userId}） · {row.reason || actionNames(data, row.permissions)}
                      </p>
                    ))}
                  </div>
                ) : (
                  <p className="text-muted-foreground mt-3 text-xs">早期草案仅保留当时的选择，未记录预计动作。</p>
                ))}
            </details>
          );
        })}
      </div>
      <p className="text-muted-foreground border-t px-4 py-3 text-xs">
        只记录本站虚构目录与草案的保存操作。同名人员可按完整档案号区分。单独试算和未保存的修改不留记录，早期版本不补录历史。
      </p>
    </section>
  );
}
