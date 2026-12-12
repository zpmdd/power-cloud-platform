import { useState } from "react";

import { ArrowRight, Save, ScanEye } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useOperation } from "@/hooks/use-resource";
import { jsonRequest, stationPath } from "@/lib/api";
import { timestamp } from "@/lib/power";

import { useStation } from "../_components/scope";
import { Empty, Failure } from "../_components/state";
import {
  actionNames,
  ancestry,
  changes,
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

function identical(a: Plan, b: Plan) {
  return same(a.departmentIds, b.departmentIds) && same(a.roleIds, b.roleIds) && same(a.userIds, b.userIds);
}

const hints = {
  departmentIds: "勾选直接授权部门。下级继承上级，兼职与主部门的范围合并。",
  roleIds: "勾选允许纳入本站的业务角色。各角色仍需满足部门授权和数据范围。",
  userIds: "个人直授规则待确认。此处仅记录提议，不计入预览权限。",
};

export function Grants({ data, save, refresh, onEdit }: EditorProps & { onEdit: (editing: boolean) => void }) {
  const { station, stations, role } = useStation();
  const { busy, execute, failure } = useOperation();
  const [kind, setKind] = useState<keyof Plan>("departmentIds");
  const [changeset, setChangeset] = useState<Plan | undefined>(undefined);
  const [trial, setTrial] = useState<Preview | undefined>(undefined);
  const stored = data.draft ?? data.baseline;
  const plan = changeset ?? stored;
  const editable = role === "operator";
  const locked = !editable || busy || Boolean(failure?.conflict);
  const preview = changeset ? trial : data.preview;
  const result = preview?.version === data.version ? preview : undefined;
  const path = stationPath(station.id, "organization");
  const body = { ...plan, version: data.version };
  function edit(next: Plan) {
    const changed = !identical(stored, next);
    setChangeset(changed ? next : undefined);
    setTrial(undefined);
    onEdit(changed);
  }
  function calculate() {
    void execute((signal) => jsonRequest<Preview>(role, `${path}/preview`, signal, { method: "POST", body }), setTrial);
  }
  function persist() {
    if (!result || !changeset || locked) return;
    void execute(
      (signal) => jsonRequest<Directory>(role, `${path}/draft`, signal, { method: "PUT", body }),
      (next) => {
        save(next);
        setChangeset(undefined);
        setTrial(undefined);
        onEdit(false);
        toast.success("本站授权草案已保存", { description: "仅更新虚构方案，实际访问权限保持不变。" });
      },
    );
  }
  function choices() {
    if (kind === "departmentIds")
      return data.departments.map((item) => {
        const sources = result?.departmentSources[item.id]?.filter((id) => id !== item.id) ?? [];
        const inherited = sources.length > 0 ? ` · 继承自${names(data.departments, sources)}` : "";
        return {
          id: item.id,
          name: item.name,
          description: item.enabled ? item.kind + inherited : "停用",
          disabled: !item.enabled,
          depth: ancestry(data.departments, item).length,
        };
      });
    if (kind === "roleIds")
      return data.roles
        .filter((r) => r.permissions.includes("station.read"))
        .map((item) => ({
          id: item.id,
          name: item.name,
          description: scopes[item.scope] + (item.assignable ? "" : " · 仅原有分配"),
          disabled: false,
          depth: 0,
        }));
    return data.users.map((item) => ({
      id: item.id,
      name: item.name,
      description: names(data.departments, [item.primaryDepartmentId]) + (item.enabled ? "" : " · 已停用"),
      disabled: false,
      depth: 0,
    }));
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <h2 className="panel-title">{station.name} · 授权草案</h2>
          <p className="text-muted-foreground text-xs">
            管理部门为{names(data.departments, [data.ownerDepartmentId])} · 当前模拟身份可访问{" "}
            {stations.map((site) => site.id).join("、")} ·{" "}
            {data.savedAt ? `上次保存于 ${timestamp(data.savedAt)}` : "尚未保存，默认展示样例基准"}
          </p>
        </div>
        {editable && (
          <div className="flex flex-wrap gap-2">
            <Button
              variant="ghost"
              disabled={locked || identical(plan, data.baseline)}
              onClick={() => edit(data.baseline)}
            >
              恢复基准
            </Button>
            <Button variant="outline" disabled={locked || !changeset} onClick={() => edit(stored)}>
              撤销修改
            </Button>
            <Button variant="outline" disabled={locked || !changeset || Boolean(result)} onClick={calculate}>
              <ScanEye />
              预览影响
            </Button>
            <Button disabled={locked || !changeset || !result} onClick={persist}>
              <Save />
              保存草案
            </Button>
          </div>
        )}
      </div>
      <Failure failure={failure} onRefresh={refresh} />
      <div className="grid items-start gap-4 @4xl:grid-cols-[17rem_minmax(0,1fr)]">
        <section className="panel">
          <div className="space-y-3 border-b p-4">
            <ToggleGroup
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
            <p className="text-muted-foreground text-xs leading-5">{hints[kind]}</p>
          </div>
          <fieldset disabled={locked} className="min-w-0 space-y-1 p-2">
            <legend className="sr-only">{station.name}授权对象</legend>
            {choices().map((item) => (
              <label
                key={item.id}
                style={{ paddingLeft: 10 + item.depth * 16 }}
                className="has-checked:bg-muted/70 hover:has-enabled:bg-accent flex items-center gap-2.5 rounded-lg py-2 pr-2 has-enabled:cursor-pointer"
              >
                <input
                  type="checkbox"
                  className="accent-primary size-4 shrink-0"
                  disabled={item.disabled}
                  checked={plan[kind].includes(item.id)}
                  onChange={() => edit({ ...plan, [kind]: toggle(plan[kind], item.id) })}
                />
                <span className="text-sm">
                  {item.name}
                  <span className="text-muted-foreground block text-xs">{item.description}</span>
                </span>
              </label>
            ))}
          </fieldset>
        </section>
        <section className="panel overflow-hidden">
          <div className="space-y-1 p-4">
            <h2 className="panel-title">相对样例基准的影响</h2>
            <p className="text-muted-foreground text-xs leading-5">
              {plan.departmentIds.length} 个直接授权部门 · {plan.roleIds.length} 个候选角色 · {plan.userIds.length}{" "}
              条个人提议 · 仅预览
            </p>
          </div>
          {busy && (
            <p role="status" className="px-4 pb-4 text-sm">
              {result ? "正在保存草案…" : "正在计算影响…"}
            </p>
          )}
          {result && <ImpactList data={data} result={result} />}
          {!result && !busy && <Empty>选择已变更，请先预览影响。确认结果后可保存草案。</Empty>}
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
  return (
    <details className="group px-4 py-3">
      <summary className="cursor-pointer text-[0.8125rem]">
        <span className="ml-1 inline-flex w-[calc(100%-1.5rem)] flex-wrap items-center justify-between gap-2 align-middle">
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <strong>{names(data.users, [row.userId])}</strong>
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
            { title: "拟定方案", value: after },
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
