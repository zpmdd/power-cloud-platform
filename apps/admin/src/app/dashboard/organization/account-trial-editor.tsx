import { useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useOperation } from "@/hooks/use-resource";
import { roles } from "@/lib/power";

import { useDiscardChanges } from "../_components/discard-changes";
import { useScopeChangeNotice } from "../_components/scope";
import { Failure } from "../_components/state";
import {
  menuNames,
  roleStations,
  sameMenus,
  type TrialChange,
  type TrialDraft,
  type TrialEntry,
  type TrialList,
  type TrialOrganization,
  trialChange,
  trialDraft,
} from "./account-trial-model";
import { saveTrial, verifyTrial } from "./account-trial-write";
import { namedId } from "./department-model";
import { directorySelectClass, useDraftFocus, useReviewTitle } from "./directory-actions";
import { names, toggle } from "./organization";

type Props = {
  data: TrialOrganization;
  list: TrialList;
  row: TrialEntry;
  mode: TrialDraft["kind"];
  readOnly?: boolean;
  close: () => void;
  refresh: () => void;
  saved: (list: TrialList, verified: boolean) => void;
};

function Settings({
  draft,
  change,
  menuPageIds,
  original = [],
}: {
  draft: Extract<TrialDraft, { kind: "accounts" }>;
  change: (draft: TrialDraft) => void;
  menuPageIds?: string[];
  original?: string[];
}) {
  const fixed = draft.role !== "manager";
  const selected = draft.hiddenPages ?? [];
  const menus = useDraftFocus<HTMLDetailsElement>("summary");
  function resetMenus(hiddenPages: string[]) {
    change({ ...draft, hiddenPages });
    menus.restore();
  }
  return (
    <>
      <label className="flex items-center gap-2 font-medium">
        <input
          data-edit-start=""
          type="checkbox"
          className="accent-primary size-4"
          checked={draft.enabled}
          onChange={(e) => change({ ...draft, enabled: e.target.checked })}
        />
        启用账号
      </label>
      <fieldset className="space-y-1">
        <legend className="mb-1 font-medium">内置岗位</legend>
        {(["operator", "reviewer", "manager"] as const).map((role) => (
          <label
            key={role}
            className="has-checked:bg-muted/60 flex cursor-pointer items-center gap-2 rounded-lg border p-2.5"
          >
            <input
              type="radio"
              name="trial-role"
              className="accent-primary size-4 shrink-0"
              checked={draft.role === role}
              onChange={() => change({ ...draft, role, stations: roleStations(role, draft.stations) })}
            />
            <span>
              {roles[role].name}
              <span className="text-muted-foreground block">{roles[role].description}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <fieldset className="flex flex-wrap gap-4">
        <legend className="mb-2 font-medium">基本站点 · {fixed ? "限一站" : "可选一站或两站"}</legend>
        {["S1", "S2"].map((id) => (
          <label key={id} className="flex items-center gap-2">
            <input
              type="checkbox"
              className="accent-primary size-4"
              disabled={fixed}
              checked={draft.stations.includes(id)}
              onChange={() => change({ ...draft, stations: toggle(draft.stations, id).sort() })}
            />
            {id === "S1" ? "一站" : "二站"}（{id}）
          </label>
        ))}
      </fieldset>
      {menuPageIds && menuPageIds.length > 0 && (
        <details ref={menus.region} className="rounded-lg border p-3">
          <summary className="cursor-pointer font-medium">不显示的菜单 · 已选 {selected.length} 项</summary>
          <p className="text-muted-foreground mt-2 text-sm">
            重新登录后生效，仅隐藏入口，不撤销权限。清空后沿用工作台方案。
          </p>
          <div className="my-2 flex flex-wrap gap-2">
            <Button size="sm" variant="outline" disabled={!selected.length} onClick={() => resetMenus([])}>
              清空选择
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={sameMenus(original, selected)}
              onClick={() => resetMenus(original)}
            >
              撤销菜单修改
            </Button>
          </div>
          <fieldset className="grid min-w-0 gap-1 sm:grid-cols-2">
            <legend className="sr-only">不显示的菜单</legend>
            {menuPageIds.map((id) => (
              <label key={id} className="has-checked:bg-muted/60 flex cursor-pointer items-center gap-2 rounded-lg p-2">
                <input
                  type="checkbox"
                  className="accent-primary size-4 shrink-0"
                  checked={selected.includes(id)}
                  onChange={() => {
                    const next = toggle(selected, id);
                    change({ ...draft, hiddenPages: menuPageIds.filter((page) => next.includes(page)) });
                  }}
                />
                {menuNames([id])}
              </label>
            ))}
          </fieldset>
        </details>
      )}
    </>
  );
}

function Binding({
  data,
  list,
  row,
  draft,
  change,
}: Pick<Props, "data" | "list" | "row"> & {
  draft: Extract<TrialDraft, { kind: "bindings" }>;
  change: (draft: TrialDraft) => void;
}) {
  const profile = data.users.find((user) => user.id === draft.profileId);
  const occupied = new Set(
    list.accounts.filter((other) => other.actorId !== row.actorId).map((other) => other.binding.profileId),
  );
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium">一站人员档案</span>
        {draft.profileId && (
          <Button variant="outline" size="sm" onClick={() => change({ ...draft, profileId: null, departmentIds: [] })}>
            {row.binding.profileId ? "解除绑定" : "取消选择"}
          </Button>
        )}
      </div>
      <Select
        value={draft.profileId ?? ""}
        onValueChange={(profileId) => change({ ...draft, profileId, departmentIds: [] })}
      >
        <SelectTrigger data-edit-start="" aria-label="一站人员档案" className={directorySelectClass}>
          <SelectValue placeholder="按档案号选择虚构人员" />
        </SelectTrigger>
        <SelectContent position="popper" className="max-h-64 max-w-[80vw]">
          {data.users.map((user) => (
            <SelectItem
              key={user.id}
              value={user.id}
              disabled={occupied.has(user.id)}
              className="wrap-anywhere whitespace-normal"
            >
              {namedId(data.users, user.id)}
              {!user.enabled && " · 已停用"}
              {occupied.has(user.id) && " · 已绑定其他账号"}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {!data.users.length && <p>一站暂无人员档案。</p>}
      {profile && (
        <>
          <p className="text-muted-foreground">
            主职 · {names(data.departments, [profile.primaryDepartmentId])}　兼职 ·{" "}
            {names(data.departments, profile.otherDepartmentIds)}
          </p>
          <fieldset className="min-w-0">
            <legend className="mb-1 font-medium">一站授权部门 · 已选 {draft.departmentIds.length} 个</legend>
            <p className="text-muted-foreground mb-2 text-sm">
              一站来源含有效主职、兼职及启用的上级。更换档案需重选部门。
            </p>
            <div className="grid gap-2 sm:grid-cols-2">
              {data.departments.map((dept) => {
                const checked = draft.departmentIds.includes(dept.id);
                return (
                  <label
                    className="has-checked:bg-muted/60 flex items-center gap-2 rounded-lg border p-2.5"
                    key={dept.id}
                  >
                    <input
                      type="checkbox"
                      className="accent-primary size-4 shrink-0"
                      checked={checked}
                      disabled={!dept.enabled && !checked}
                      onChange={() => change({ ...draft, departmentIds: toggle(draft.departmentIds, dept.id) })}
                    />
                    <span>
                      {dept.name}
                      <span className="text-muted-foreground block">
                        {dept.id}
                        {!dept.enabled && " · 停用"}
                      </span>
                    </span>
                  </label>
                );
              })}
            </div>
          </fieldset>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={!draft.departmentIds.length}
              onClick={() => change({ ...draft, departmentIds: [] })}
            >
              清空部门
            </Button>
            <span className="text-muted-foreground text-sm">不选部门会保留绑定并撤销一站访问。</span>
          </div>
        </>
      )}
      {!profile && <p className="text-muted-foreground text-sm">未绑定时按账号状态、岗位和基本站点核定。</p>}
    </>
  );
}

function Comparison({ data, row, next }: Pick<Props, "data" | "row"> & { next: TrialEntry }) {
  const profile = (id: string | null) => (id ? namedId(data.users, id) : "未绑定");
  const departments = (ids: string[]) => ids.map((id) => namedId(data.departments, id)).join("、") || "无";
  const fields = [
    ["账号状态", row.enabled ? "启用" : "停用", next.enabled ? "启用" : "停用"],
    ["岗位", roles[row.role].name, roles[next.role].name],
    ["基本站点", row.stations.join("、"), next.stations.join("、")],
    ["不显示的菜单", menuNames(row.hiddenPages), menuNames(next.hiddenPages)],
    ["一站档案", profile(row.binding.profileId), profile(next.binding.profileId)],
    ["一站授权部门", departments(row.binding.departmentIds), departments(next.binding.departmentIds)],
    ["来源并集", departments(row.sourceIds), departments(next.sourceIds)],
    ["有效站点", row.effectiveStations.join("、") || "无", next.effectiveStations.join("、") || "无"],
  ];
  return (
    <section className="bg-muted/40 space-y-2 rounded-lg border p-3 text-sm" aria-live="polite">
      <h3 className="text-sm font-medium">当前设置 → 变更后预计</h3>
      {fields
        .filter(([label, a, b]) => a !== b || label === "有效站点" || label === "来源并集")
        .map(([label, a, b]) => (
          <p key={label}>
            <span className="text-muted-foreground">{label}　</span>
            {a} → <strong>{b}</strong>
          </p>
        ))}
      {!next.enabled && <p className="text-destructive">停用后该账号将无法登录。</p>}
      {next.profileEnabled === false && (
        <p className="text-destructive">档案已停用，绑定后该账号无法登录，所有站点均不可用。</p>
      )}
      {next.profileEnabled && !next.sourceIds.length && <p>当前没有匹配的部门来源，账号将不能访问一站。</p>}
      {row.binding.profileId && !next.binding.profileId && <p>将解除档案限制，恢复账号本身允许的访问范围。</p>}
    </section>
  );
}

export function TrialEditor({ data, list, row, mode, close, refresh, saved, readOnly }: Props) {
  const [draft, setDraft] = useState(() => trialDraft(row, mode));
  const [review, setReview] = useState<TrialChange | undefined>(undefined);
  const heading = useReviewTitle(!!review);
  const [pending, setPending] = useState(false);
  const { busy, execute, failure } = useOperation();
  const proposed = trialChange(data, list, row, draft);
  const dirty = proposed !== null;
  const submitLabel = pending ? "重读核对" : "确认保存";
  const conflict = failure?.conflict ?? false;
  const blocked = busy || readOnly || conflict;
  const { confirmDiscard, discardDialog } = useDiscardChanges(
    dirty,
    pending ? "结果尚未确认。离开将清除当前输入，请先重读核对。" : "继续会放弃本次虚构账号的修改。",
  );
  useScopeChangeNotice(dirty ? "请先核对或放弃账号演练修改。" : undefined, { navigation: true });
  function leave() {
    if (busy) return;
    confirmDiscard(() => {
      close();
      if (pending || conflict) refresh();
    });
  }
  function submit() {
    if (!review || blocked) return;
    void execute(
      (signal) =>
        pending
          ? verifyTrial(data, list.actorId, review, signal)
          : saveTrial(data, list.actorId, row, review, signal, () => setPending(true)),
      (updated) => saved(updated, pending),
    );
  }
  return (
    <Dialog open onOpenChange={(open) => !open && leave()}>
      <DialogContent
        className="max-h-[90dvh] min-w-0 grid-cols-1 grid-rows-[auto_minmax(0,1fr)_auto] overflow-y-auto wrap-anywhere sm:max-w-xl"
        showCloseButton={!busy}
      >
        <DialogHeader>
          <DialogTitle ref={heading} tabIndex={-1}>
            {review && "核对"}
            {mode === "accounts" ? "账号设置" : "档案绑定"} · 本机演练
          </DialogTitle>
          <DialogDescription>
            {row.actorId}
            <br />
            账号 V{row.version} · 关联 V{row.binding.version} · 组织 V{data.version}
          </DialogDescription>
        </DialogHeader>
        <div
          key={review ? "review" : "edit"}
          className="min-h-0 space-y-3 overflow-y-auto overscroll-contain px-1 py-1"
        >
          {!review &&
            (draft.kind === "accounts" ? (
              <Settings draft={draft} change={setDraft} menuPageIds={list.menuPageIds} original={row.hiddenPages} />
            ) : (
              <Binding data={data} list={list} row={row} draft={draft} change={setDraft} />
            ))}
          {typeof proposed === "string" && (
            <p role="alert" className="text-destructive">
              {proposed}
            </p>
          )}
          {proposed && typeof proposed !== "string" && (
            <Comparison data={data} row={row} next={review?.expected ?? proposed.expected} />
          )}
          {review && <p>仅修改本机演练库，保存后目标账号须重新登录。</p>}
          {review && mode === "accounts" && !!list.menuPageIds?.length && (
            <p className="text-muted-foreground text-sm">菜单仅影响导航，实际权限由岗位和站点决定。</p>
          )}
        </div>
        <DialogFooter className="flex-col flex-nowrap sm:flex-col">
          <Failure failure={failure} onRefresh={leave} />
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="outline" onClick={leave} disabled={busy}>
              {pending || conflict ? "关闭并刷新" : "取消"}
            </Button>
            {review && !pending && (
              <Button variant="outline" disabled={busy} onClick={() => setReview(undefined)}>
                返回修改
              </Button>
            )}
            {review ? (
              <Button disabled={blocked} onClick={submit}>
                {busy ? "正在核对…" : submitLabel}
              </Button>
            ) : (
              <Button
                disabled={blocked || !proposed || typeof proposed === "string"}
                onClick={() => proposed && typeof proposed !== "string" && setReview(proposed)}
              >
                核对变更
              </Button>
            )}
          </div>
        </DialogFooter>
      </DialogContent>
      {discardDialog}
    </Dialog>
  );
}
