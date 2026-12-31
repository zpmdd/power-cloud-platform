import { useLayoutEffect, useState } from "react";

import { ArrowRight, Save } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { timestamp } from "@/lib/power";

import { useDiscardChanges } from "../_components/discard-changes";
import { useStation } from "../_components/scope";
import { Empty, Failure } from "../_components/state";
import { catalogRows } from "./catalog-archive-model";
import { useDraftFocus } from "./directory-actions";
import {
  actionNames,
  ancestry,
  changes,
  choiceName,
  type Directory,
  type EditorProps,
  type Impact,
  names,
  type Plan,
  type Preview,
  same,
  scopes,
  toggle,
} from "./organization";
import { useDirectoryWrite } from "./use-directory-write";
import { PreviewStatus, usePreview } from "./use-preview";

function identical(a: Plan, b: Plan) {
  return same(a.departmentIds, b.departmentIds) && same(a.roleIds, b.roleIds) && same(a.userIds, b.userIds);
}

export type DraftState = "clean" | "editing" | "saving" | "unverified";

export function Grants({
  data,
  save,
  refresh,
  onEdit,
  kind,
  setKind,
}: EditorProps & {
  onEdit: (state: DraftState) => void;
  kind: keyof Plan;
  setKind: (kind: keyof Plan) => void;
}) {
  const { station, role } = useStation();
  const { busy, write, failure, locked, unverified } = useDirectoryWrite(data);
  const [changeset, setChangeset] = useState<{ plan: Plan; version: number } | undefined>(undefined);
  const stored = data.draft ?? data.baseline;
  const plan = changeset?.plan ?? stored;
  const departments = catalogRows(data, "departments");
  const roles = catalogRows(data, "roles");
  const unavailable =
    !!data.catalogArchive &&
    (plan.departmentIds.some((id) => !departments.some((item) => item.id === id)) ||
      plan.roleIds.some((id) => !roles.some((item) => item.id === id)));
  const stale = changeset && changeset.version !== data.version;
  const editable = role === "operator";
  const trial = usePreview<Preview & { stationId: string; applied: boolean }>(
    "organization/preview",
    changeset && !stale && !unavailable ? { ...plan, version: changeset.version } : null,
  );
  const invalid =
    trial.data &&
    (trial.data.version !== data.version || trial.data.stationId !== station.id || trial.data.applied !== false);
  const proposed = invalid ? undefined : trial.data;
  const result = changeset ? proposed : data.preview;
  const { confirmDiscard, discardDialog } = useDiscardChanges(
    !!changeset,
    "将放弃本站草案尚未保存的部门、角色和个人提议。",
  );
  useLayoutEffect(() => {
    if (busy) onEdit("saving");
    else if (unverified) onEdit("unverified");
    else onEdit(changeset !== undefined ? "editing" : "clean");
  }, [busy, changeset, onEdit, unverified]);
  function edit(next: Plan) {
    const changed = !identical(stored, next);
    setChangeset(changed ? { plan: next, version: data.version } : undefined);
  }
  const choicesFocus = useDraftFocus('[data-state="on"]');
  function replaceSelection(next: Plan) {
    edit(next);
    choicesFocus.restore();
  }
  function persist() {
    if (!result || !changeset || stale || locked || unavailable) return;
    write(
      "draft",
      plan,
      ({ draft }) => !!draft && identical(plan, draft),
      (next) => {
        save(next);
        setChangeset(undefined);
        toast.success("本站授权草案已保存", { description: "仅更新虚构方案，实际访问权限保持不变。" });
      },
    );
  }
  function choices() {
    if (kind === "departmentIds")
      return departments.map((item) => {
        const sources = result?.departmentSources[item.id]?.filter((id) => id !== item.id) ?? [];
        const inherited = sources.length > 0 ? ` · 继承自${names(data.departments, sources)}` : "";
        return {
          id: item.id,
          name: choiceName(data.departments, item),
          description: item.enabled ? item.kind + inherited : "停用",
          disabled: !item.enabled,
          depth: ancestry(data.departments, item).length,
        };
      });
    if (kind === "roleIds")
      return roles
        .filter((r) => r.permissions.includes("station.read"))
        .map((item) => ({
          id: item.id,
          name: item.name,
          description:
            `${scopes[item.scope]} · 已分配 ${data.users.filter((u) => u.roleIds.includes(item.id)).length} 人` +
            (item.assignable ? "" : " · 仅原有分配"),
          disabled: false,
          depth: 0,
        }));
    return data.users.map((item) => ({
      id: item.id,
      name: item.name,
      description: `${item.id} · ${names(data.departments, [item.primaryDepartmentId])}${item.enabled ? "" : " · 已停用"}`,
      disabled: false,
      depth: 0,
    }));
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1 wrap-anywhere">
          <h2 className="panel-title">管理部门 · {names(data.departments, [data.ownerDepartmentId])}</h2>
          <span className="text-muted-foreground text-sm">
            {data.savedAt ? `上次保存 ${timestamp(data.savedAt)}` : "未保存 · 样例基准"}
          </span>
        </div>
        {editable && (
          <div className="flex flex-wrap gap-2">
            <Button
              variant="ghost"
              disabled={locked || stale || identical(plan, data.baseline)}
              onClick={() => confirmDiscard(() => replaceSelection(data.baseline))}
            >
              恢复基准
            </Button>
            <Button
              variant="outline"
              disabled={locked || !changeset}
              onClick={() => confirmDiscard(() => replaceSelection(stored))}
            >
              撤销修改
            </Button>
            <Button disabled={locked || stale || unavailable || !changeset || !result} onClick={persist}>
              <Save />
              保存草案
            </Button>
          </div>
        )}
      </div>
      <Failure failure={failure} onRefresh={refresh} />
      {unavailable && <p role="alert">原选部门或角色已不在现行目录，已保留原号。请先撤销修改或重新核对目录。</p>}
      {stale && !unavailable && (
        <div role="alert" className="bg-muted flex flex-wrap items-center justify-between gap-2 rounded-lg p-3 text-sm">
          <p>
            这份草案基于 V{changeset.version}，本站目录已更新至 V{data.version}
            。已保留原勾选，请重新试算并核对动作变化。
          </p>
          <Button size="sm" variant="outline" disabled={locked} onClick={() => replaceSelection(plan)}>
            按 V{data.version} 重新试算
          </Button>
        </div>
      )}
      {invalid && (
        <Failure
          failure={{ message: "试算结果与当前站点或版本不一致，请重新加载。", conflict: true }}
          onRefresh={refresh}
        />
      )}
      {discardDialog}
      <div className="grid min-w-0 items-start gap-3 @4xl:grid-cols-[clamp(240px,27%,340px)_minmax(0,1fr)]">
        <section className="panel">
          <div className="space-y-3 border-b p-4">
            <ToggleGroup
              ref={choicesFocus.region}
              type="single"
              value={kind}
              onValueChange={(value) => {
                if (value) setKind(value as keyof Plan);
              }}
              aria-label="选择授权对象"
              className="w-full"
              variant="outline"
              size="sm"
              spacing={0}
            >
              <ToggleGroupItem className="flex-1" value="departmentIds">
                部门
              </ToggleGroupItem>
              <ToggleGroupItem className="flex-1" value="roleIds">
                角色
              </ToggleGroupItem>
              <ToggleGroupItem className="flex-1" value="userIds">
                用户
              </ToggleGroupItem>
            </ToggleGroup>
            {kind === "userIds" && (
              <p className="text-muted-foreground text-sm">个人直授规则待确认，提议不计入试算。</p>
            )}
          </div>
          <fieldset
            disabled={locked || stale || unavailable}
            className="max-h-[60dvh] min-w-0 space-y-1 overflow-auto p-2"
          >
            <legend className="sr-only">{station.name}授权对象</legend>
            {choices().map((item) => (
              <label
                key={item.id}
                style={{ paddingLeft: `min(${10 + item.depth * 16}px, 30%)` }}
                className="has-checked:bg-muted/70 hover:has-enabled:bg-accent flex items-center gap-2.5 rounded-lg py-2 pr-2 has-enabled:cursor-pointer"
              >
                <input
                  type="checkbox"
                  className="accent-primary size-4 shrink-0"
                  disabled={item.disabled}
                  checked={plan[kind].includes(item.id)}
                  onChange={() => edit({ ...plan, [kind]: toggle(plan[kind], item.id) })}
                />
                <span className="min-w-0 text-sm wrap-anywhere">
                  {item.name}
                  <span className="text-muted-foreground block text-xs">{item.description}</span>
                </span>
              </label>
            ))}
          </fieldset>
        </section>
        <section className="panel overflow-hidden">
          <div className="space-y-1 p-4">
            <h2 className="panel-title">相对样例基准的变化</h2>
            <p className="text-muted-foreground text-sm">
              {plan.departmentIds.length} 个直接授权部门 · {plan.roleIds.length} 个候选角色 · {plan.userIds.length}{" "}
              条个人提议 · 保存不改变权限
            </p>
          </div>
          {(trial.pending || trial.failure) && (
            <div className="px-4 pb-4">
              <PreviewStatus {...trial} refresh={refresh} />
            </div>
          )}
          {busy && (
            <p role="status" className="px-4 pb-4 text-sm">
              正在保存草案…
            </p>
          )}
          {result && <ImpactList data={data} result={result} />}
        </section>
      </div>
    </div>
  );
}

function ImpactList({ data, result }: { data: Directory; result: Preview }) {
  const [differences, setDifferences] = useState(false);
  const { added, removed, changed, unchanged } = result.counts;
  const rows = result.users.filter((item) => !differences || item.change !== "unchanged" || item.pending);
  return (
    <>
      <div className="bg-muted/40 flex flex-wrap items-center justify-between gap-2 border-y px-4 py-3 text-xs">
        <p className="font-medium tabular-nums" aria-live="polite">
          拟新增 {added} 人 · 拟移除 {removed} 人 · 动作调整 {changed} 人 · 无变化 {unchanged} 人
        </p>
        <label className="flex items-center gap-1.5">
          <input
            type="checkbox"
            className="accent-primary"
            checked={differences}
            onChange={(e) => setDifferences(e.target.checked)}
          />
          仅变化与提议
        </label>
      </div>
      <div className="divide-y">
        {rows.map((row) => (
          <ImpactRow key={row.userId} row={row} data={data} />
        ))}
        {!rows.length && <Empty>没有符合条件的档案</Empty>}
      </div>
    </>
  );
}

function ImpactRow({ row, data }: { row: Impact; data: Directory }) {
  const { before, after } = row;
  const person = data.users.find((user) => user.id === row.userId);
  return (
    <details className="group px-4 py-3 wrap-anywhere">
      <summary className="cursor-pointer text-[0.8125rem]">
        <span className="ml-1 inline-flex w-[calc(100%-1.5rem)] flex-wrap items-center justify-between gap-2 align-middle">
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <strong>{person?.name ?? "—"}</strong>
            <span className="text-muted-foreground text-xs">{row.userId}</span>
            <span
              className={row.change === "unchanged" ? "text-muted-foreground" : "font-medium text-(--series-primary)"}
            >
              {changes[row.change]}
            </span>
            {row.pending && <span className="text-xs">个人提议待确认</span>}
            {after.reason && <span className="text-muted-foreground text-xs">{after.reason}</span>}
          </span>
          <span className="text-muted-foreground inline-flex items-center gap-1 text-xs tabular-nums">
            {before.permissions.length}
            <ArrowRight className="size-3" />
            {after.permissions.length} 项动作
          </span>
        </span>
      </summary>
      <div className="bg-muted/50 mt-3 space-y-2 rounded-lg p-3 text-xs leading-5">
        {row.addedPermissions.length > 0 && <p>拟增加 · {actionNames(data, row.addedPermissions)}</p>}
        {row.removedPermissions.length > 0 && <p>拟减少 · {actionNames(data, row.removedPermissions)}</p>}
        <div className="grid gap-3 @2xl:grid-cols-2">
          {[
            { title: "样例基准", value: before },
            { title: "草案预计", value: after },
          ].map(({ title, value }) => (
            <div key={title}>
              <h3 className="font-medium">{title}</h3>
              <p>授权来源 · {names(data.departments, value.sourceIds)}</p>
              <p>匹配角色 · {names(data.roles, value.roleIds)}</p>
              <p>站点动作 · {value.reason || actionNames(data, value.permissions)}</p>
            </div>
          ))}
        </div>
      </div>
    </details>
  );
}
