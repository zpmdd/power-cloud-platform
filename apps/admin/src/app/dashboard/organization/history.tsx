import { useState } from "react";

import { Button } from "@/components/ui/button";
import { useResource } from "@/hooks/use-resource";
import { stationPath } from "@/lib/api";
import { timestamp } from "@/lib/power";

import { useStation } from "../_components/scope";
import { Empty, Pending } from "../_components/state";
import { DirectoryField } from "./directory-tools";
import { Filter, SearchBox } from "./filters";
import {
  type Adjustment,
  adjustmentType,
  choices,
  describe,
  kinds,
  legacyChoices,
  matches,
  type UserChange,
  validEntry,
} from "./history-model";
import { type Access, actionNames, type Directory } from "./organization";

function DepartmentImpact({ data, entry }: { data: Directory; entry: Extract<Adjustment, { kind: "department" }> }) {
  const { users } = entry.impact;
  function summary(access: Access) {
    const sources =
      access.sourceIds.map((id) => (entry.labels[id] ? `${entry.labels[id]}（${id}）` : id)).join("、") || "无";
    return `来源 ${sources} · ${access.reason || actionNames(data, access.permissions)}`;
  }
  return (
    <div className="bg-muted/30 mt-3 space-y-2 rounded-lg border p-3 text-xs leading-5">
      <h3 className="font-medium">保存时的部门调整试算 · 不改变登录权限</h3>
      {!users.length && <p>没有档案的授权来源或预计动作发生变化。</p>}
      {users.map((row) => (
        <div key={row.userId} className="space-y-1 border-t pt-2 wrap-anywhere">
          <p className="font-medium">
            {entry.labels[row.userId] ?? "虚构档案"}（{row.userId}）
          </p>
          <p>调整前 · {summary(row.before)}</p>
          <p>调整后 · {summary(row.after)}</p>
          {row.pending && <p>个人提议待确认，未参与试算。</p>}
        </div>
      ))}
    </div>
  );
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
      <p className="text-muted-foreground">建档不创建账号。关联后，启停可能影响登录，主兼职部门可能影响可访问站点。</p>
    </div>
  );
}

export function History({ data }: { data: Directory }) {
  const { station, role } = useStation();
  const departments = data.departmentEditing === true;
  const path = departments ? "organization/history?includeDepartments=true" : "organization/history";
  const resource = useResource<Adjustment[]>(role, stationPath(station.id, path));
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
      (data.departments.some((dept) => dept.id.toLowerCase() === q) ||
        data.users.some((user) => user.id.toLowerCase() === q) ||
        history.some((entry) => entry.subjectId?.toLowerCase() === q)),
  );
  const rows = history.filter((entry) => matches(entry, kind, q, exactId));
  const options = departments ? choices : legacyChoices;
  return (
    <section className="panel @container overflow-hidden">
      <div className="flex flex-wrap items-center gap-2 p-4">
        <h2 className="panel-title mr-auto">调整历史 · {rows.length} 条</h2>
        <div data-directory-fields="" className="flex-1 basis-[480px]">
          <DirectoryField label="关键词">
            <SearchBox label="搜索名称或编号" value={keyword} change={setKeyword} />
          </DirectoryField>
          <DirectoryField label="调整类型">
            <Filter
              label="全部调整"
              options={data.roleCreation ? options : options.filter((option) => option.id !== "newRole")}
              value={kind}
              change={setKind}
            />
          </DirectoryField>
        </div>
        {(keyword || kind !== "all") && (
          <Button
            size="sm"
            variant="outline"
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
          const details = describe(entry);
          const created = entry.kind !== "draft" && entry.created;
          let firstTitle = "此前未建档";
          if (entry.kind === "role") firstTitle = "此前未创建此角色";
          if (entry.kind === "department") firstTitle = "此前无此部门";
          const createdAt = entry.kind === "user" ? "建档时" : "创建时";
          return (
            <details key={entry.version} className="px-4 py-3">
              <summary className="cursor-pointer text-sm">
                <span className="ml-1 inline-flex w-[calc(100%-1.5rem)] flex-wrap items-center justify-between gap-2 align-middle">
                  <span className="flex min-w-0 flex-wrap items-center gap-2">
                    <span className="text-xs text-(--series-primary) tabular-nums">V{entry.version}</span>
                    {entry.kind !== "draft" && (
                      <span className="bg-muted rounded-md px-1.5 py-0.5 text-xs">{kinds[adjustmentType(entry)]}</span>
                    )}
                    <strong className="wrap-anywhere whitespace-pre-wrap">
                      {entry.kind === "draft" ? kinds.draft : entry.after.name}
                    </strong>
                    {entry.subjectId && (
                      <span className="text-muted-foreground text-xs">
                        {entry.kind === "user" && "档案号 "}
                        {entry.kind === "role" && "角色编号 "}
                        {entry.subjectId}
                      </span>
                    )}
                    <span className="text-muted-foreground text-xs">
                      {created ? firstTitle : details.map(([field]) => field).join("、")}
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
                      <th>{created ? createdAt : "修改后"}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {details.map(([field, left, right]) => (
                      <tr key={field}>
                        <td>{field}</td>
                        {!created && <td className="min-w-32 [overflow-wrap:anywhere] whitespace-pre-wrap">{left}</td>}
                        <td className="min-w-32 [overflow-wrap:anywhere] whitespace-pre-wrap">{right}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {entry.kind === "department" && <DepartmentImpact data={data} entry={entry} />}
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
