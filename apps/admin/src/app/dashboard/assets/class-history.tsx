import { useState } from "react";

import { RefreshCw } from "lucide-react";

import { Button } from "@/components/ui/button";
import { useResource } from "@/hooks/use-resource";
import { stationPath } from "@/lib/api";
import { roles, timestamp } from "@/lib/power";

import { useStation } from "../_components/scope";
import { Pending } from "../_components/state";
import type { ModelClass } from "./assets";
import {
  type ClassChange,
  type ClassNode,
  type ClassRevision,
  classLabels,
  sameClassName,
  validCatalog,
  validClassHistory,
  versioned,
} from "./class-catalog";
import { ClassPicker } from "./class-picker";

export function ClassHistory({ group }: { group: ClassNode }) {
  const { role, station } = useStation();
  const path = stationPath(station.id, `assets/model-classes/${encodeURIComponent(group.id)}/history`);
  const history = useResource<ClassRevision[]>(role, path, String(group.version));
  const rows = history.data;
  if (rows === undefined) return <Pending {...history} />;
  if (station.id !== group.stationId || !validClassHistory(rows, group))
    return <Pending error="分组历史与当前目录或版本不符，请重新读取目录和历史。" reload={history.reload} />;
  return (
    <section className="min-w-0 space-y-2 text-sm [overflow-wrap:anywhere]">
      <h3 className="panel-title whitespace-pre-wrap">分组历史 · {group.name}</h3>
      <p className="text-muted-foreground text-xs">编号　{group.id}</p>
      <ol className="divide-y">
        {rows.map((entry) => (
          <li key={entry.version} className="space-y-1 py-3">
            <p className="font-medium whitespace-pre-wrap">
              V{entry.version} · {entry.previousName ? `${entry.previousName} → ${entry.name}` : `新增 ${entry.name}`}
            </p>
            <p className="whitespace-pre-wrap">{entry.reason}</p>
            <p className="text-muted-foreground text-xs">
              {roles[entry.role].name} · {timestamp(entry.at)} · 目录 V{entry.catalogVersion}
            </p>
          </li>
        ))}
      </ol>
    </section>
  );
}

export function ClassReview({
  change,
  initial,
  rebase,
}: {
  change: ClassChange;
  initial: ClassNode[];
  rebase?: (rows: ClassNode[]) => void;
}) {
  const { station, role } = useStation();
  const [chosen, setChosen] = useState("");
  const fresh = useResource<ModelClass[]>(role, stationPath(station.id, "assets/model-classes"));
  const rows = fresh.data;
  const { parent, original, name } = change;
  if (rows === undefined) return <Pending {...fresh} />;
  const roots = initial.filter((r) => !r.parentId);
  if (
    !validCatalog(rows, station.id, roots) ||
    !versioned(rows) ||
    rows[0].catalogVersion < parent.catalogVersion ||
    !rows.some((r) => r.id === parent.id && !r.parentId && r.type === parent.type)
  )
    return <Pending error="无法核对本站模型分类目录，请重读。" reload={fresh.reload} />;
  const children = rows.filter((r) => r.parentId === parent.id && r.custom);
  const candidates = original
    ? children.filter((r) => r.id === original.id)
    : children.filter((r) => !initial.some((prev) => prev.id === r.id));
  const current = candidates.find((r) => r.id === chosen) ?? candidates.find((r) => r.name === name) ?? candidates[0];
  const duplicate = sameClassName(rows, parent.type, name, original?.id);
  return (
    <section className="bg-muted/40 space-y-3 rounded-lg p-3 text-sm [overflow-wrap:anywhere]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-medium">只读核对 · 目录 V{rows[0].catalogVersion}</h3>
        <Button
          type="button"
          size="icon-sm"
          variant="outline"
          aria-label="重读目录"
          title="重读目录"
          onClick={fresh.reload}
        >
          <RefreshCw />
        </Button>
      </div>
      {duplicate && <p>本站同类型下已存在「{classLabels(rows)(duplicate)}」。</p>}
      {!original && (
        <p className="text-muted-foreground text-xs">核对该类型下新出现的分组及原因。仅凭同名无法确认本次提交。</p>
      )}
      {!original && candidates.length > 1 && (
        <ClassPicker
          label="核对分组"
          catalog={rows}
          options={candidates}
          value={current?.id ?? ""}
          change={setChosen}
        />
      )}
      {current ? (
        <ClassHistory key={current.id} group={current} />
      ) : (
        <p>{original ? "未找到原分组，请核对目录。" : "暂未读到新组，请稍后重读。"}</p>
      )}
      {rebase && (!original || current) && (
        <Button type="button" variant="outline" size="sm" onClick={() => rebase(rows)}>
          按最新目录继续编辑
        </Button>
      )}
    </section>
  );
}
