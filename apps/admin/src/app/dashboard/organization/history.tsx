import { useState } from "react";

import { useResource } from "@/hooks/use-resource";
import { stationPath } from "@/lib/api";
import { timestamp } from "@/lib/power";

import { useStation } from "../_components/scope";
import { Empty, Pending } from "../_components/state";
import { Filter, SearchBox } from "./filters";
import {
  actionNames,
  type Directory,
  type Impact,
  names,
  type Plan,
  type Profile,
  type ProfileRole,
} from "./organization";

type Forecast = { userId: string; name: string; permissions: string[]; reason: string };
type Adjustment = {
  version: number;
  at: string;
  subjectId: string | null;
  labels: Record<string, string>;
} & (
  | { kind: "user"; before: Profile; after: Profile; impact: Impact }
  | { kind: "role"; before: ProfileRole; after: ProfileRole }
  | { kind: "draft"; before: Plan | null; after: Plan; forecast?: Forecast[] }
);
const kinds = { user: "用户档案", role: "角色信息", draft: "授权草案" };
const choices = Object.entries(kinds).map(([id, name]) => ({ id, name }));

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
    const { before, after, impact } = entry;
    add("名称", before.name, after.name);
    add("状态", state(before.enabled), state(after.enabled));
    add(
      "主部门",
      names(data.departments, [before.primaryDepartmentId]),
      names(data.departments, [after.primaryDepartmentId]),
    );
    add(
      "兼职部门",
      names(data.departments, before.otherDepartmentIds),
      names(data.departments, after.otherDepartmentIds),
    );
    add("档案角色", references(before.roleIds), references(after.roleIds));
    add(
      "本站动作预览",
      impact.before.reason || actionNames(data, impact.before.permissions),
      impact.after.reason || actionNames(data, impact.after.permissions),
    );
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

export function History({ data }: { data: Directory }) {
  const { station, role } = useStation();
  const resource = useResource<Adjustment[]>(role, stationPath(station.id, "organization/history"));
  const [kind, setKind] = useState("all");
  const [keyword, setKeyword] = useState("");
  const q = keyword.trim().toLowerCase();
  if (!resource.data) return <Pending {...resource} />;
  const rows = resource.data.filter((entry) => {
    if (kind !== "all" && kind !== entry.kind) return false;
    const values = entry.kind === "draft" ? [] : [entry.before.name, entry.after.name];
    return [kinds[entry.kind], entry.subjectId, ...values, ...Object.keys(entry.labels), ...Object.values(entry.labels)]
      .join(" ")
      .toLowerCase()
      .includes(q);
  });
  return (
    <section className="panel overflow-hidden">
      <div className="flex flex-wrap items-center gap-2 p-4">
        <h2 className="panel-title mr-auto">调整历史 · {rows.length} 条</h2>
        <SearchBox label="搜索名称或编号" value={keyword} change={setKeyword} />
        <Filter label="全部调整" options={choices} value={kind} change={setKind} />
      </div>
      {!rows.length && <Empty>{resource.data.length ? "未找到匹配的调整" : "本站尚无调整记录"}</Empty>}
      <div className="divide-y border-t">
        {rows.map((entry) => {
          const details = describe(data, entry);
          return (
            <details key={entry.version} className="px-4 py-3">
              <summary className="cursor-pointer text-sm">
                <span className="ml-1 inline-flex w-[calc(100%-1.5rem)] flex-wrap items-center justify-between gap-2 align-middle">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="text-xs text-(--series-primary) tabular-nums">V{entry.version}</span>
                    <strong>{entry.kind === "draft" ? kinds.draft : entry.after.name}</strong>
                    {entry.subjectId && <span className="text-muted-foreground text-xs">{entry.subjectId}</span>}
                    <span className="text-muted-foreground text-xs">{details.map(([field]) => field).join("、")}</span>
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
                      <th>调整项</th>
                      <th>修改前</th>
                      <th>修改后</th>
                    </tr>
                  </thead>
                  <tbody>
                    {details.map(([field, left, right]) => (
                      <tr key={field}>
                        <td>{field}</td>
                        <td className="min-w-32 [overflow-wrap:anywhere] whitespace-normal">{left}</td>
                        <td className="min-w-32 [overflow-wrap:anywhere] whitespace-normal">{right}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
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
        只记录本站虚构目录与草案的保存操作。试算和未保存的修改不留记录，早期版本不补录历史。
      </p>
    </section>
  );
}
