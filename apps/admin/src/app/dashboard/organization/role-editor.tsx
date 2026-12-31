import { useRef, useState } from "react";

import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useOperation } from "@/hooks/use-resource";
import { ApiError, jsonRequest, stationPath } from "@/lib/api";

import { useDiscardChanges } from "../_components/discard-changes";
import { useScopeChangeNotice, useStation } from "../_components/scope";
import { Failure } from "../_components/state";
import { useReviewTitle } from "./directory-actions";
import { type Adjustment, validEntry } from "./history-model";
import type { DirectoryReceipt, EditorProps, ProfileRole } from "./organization";
import { matchesNewRole, validRoleName } from "./role-catalog";
import { useDirectoryWrite } from "./use-directory-write";

type RoleEditorProps = EditorProps & {
  item?: ProfileRole;
  focusAssignment?: boolean;
  created: (id: string) => void;
  close: () => void;
};

// 新建时未编辑的字段暂不提示，但仍须通过同一组保存校验。
export function roleFields(name: string | undefined, code: string | undefined, existing: ProfileRole[]) {
  const title = name?.trim() ?? "";
  const normalized = code?.toUpperCase() ?? "";
  let nameError = "";
  let codeError = "";
  if (name !== undefined) {
    if (!validRoleName(title)) nameError = "请填写 1 至 24 个可见字符的角色名称。";
    else if (existing.some((row) => row.name.toLowerCase() === title.toLowerCase())) nameError = "本站角色名称已存在。";
  }
  if (code !== undefined) {
    if (!/^[A-Za-z][A-Za-z0-9_-]{0,31}$/.test(code)) codeError = "英文字母开头，最多 32 位，可含数字、下划线和短横线。";
    else if (existing.some((row) => row.code === normalized)) codeError = "本站权限字符已存在。";
  }
  return { title, normalized, nameError, codeError, valid: !!title && !!normalized && !nameError && !codeError };
}

export function RoleEditor({ data, item, focusAssignment, readOnly, created, refresh, save, close }: RoleEditorProps) {
  const { station, role } = useStation();
  const [{ version, stationId }] = useState(() => ({ version: data.version, stationId: data.stationId }));
  const { busy: saving, failure, write, locked: savingLocked, unverified } = useDirectoryWrite(data);
  const lookup = useOperation({ readOnly: true });
  const busy = saving || lookup.busy;
  const stale = data.version !== version || data.stationId !== stationId || station.id !== stationId;
  const locked = savingLocked || stale || readOnly || (!item && (!data.fictional || !data.roleCreation));
  const [name, setName] = useState(item?.name);
  const [code, setCode] = useState(item?.code);
  const [assignable, setAssignable] = useState(item?.assignable ?? false);
  const assignment = useRef<HTMLInputElement>(null);
  const [review, setReview] = useState(false);
  const heading = useReviewTitle(review);
  const count = item ? data.users.filter((u) => u.roleIds.includes(item.id)).length : 0;
  const { title, normalized, nameError, codeError, valid } = roleFields(name, code, item ? [] : data.roles);
  const dirty = item
    ? title !== item.name || normalized !== item.code || assignable !== item.assignable
    : !!(name || code);
  useScopeChangeNotice(dirty || busy ? "请先完成角色保存或取消编辑。" : undefined, { navigation: true });
  const { confirmDiscard, discardDialog } = useDiscardChanges(
    dirty,
    unverified
      ? `操作可能已保存。将清除输入并重读目录，请核对调整历史中的 V${unverified}。`
      : "将放弃当前角色未保存的修改。",
  );
  const dismiss = () => !busy && confirmDiscard(unverified ? refresh : close);
  const canSave = valid && dirty && !locked;
  const createTitle = review ? "核对新增角色" : "新增目录角色";
  const createLabel = review ? "确认新增" : "核对新增";
  const submitLabel = item ? "保存角色" : createLabel;
  // 回执不明时只按原版次读历史，再核对同号首版。重读不代替首次回执。
  function verifyCreation() {
    if (item || !unverified || stale || busy) return;
    const root = stationPath(stationId, "organization");
    void lookup.execute(
      async (signal) => {
        const history = await jsonRequest<Adjustment[]>(role, `${root}/history`, signal);
        const entry = history.find((row) => row.version === unverified);
        if (
          entry?.kind !== "role" ||
          !entry.created ||
          !validEntry(entry, stationId) ||
          entry.after.name !== title ||
          entry.after.code !== normalized
        )
          throw new ApiError("尚未读到与本次输入相符的新增历史，请核对本站目录。", 502);
        const next = await jsonRequest<DirectoryReceipt>(role, root, signal);
        if (!matchesNewRole(data, next, title, normalized, entry.after))
          throw new ApiError("当前目录与创建时的版本或内容不符，请重读目录并核对后续调整。", 502);
        return { next, id: entry.after.id };
      },
      ({ next, id }) => {
        save(next);
        created(id);
        close();
        toast.info(`目录与新增历史 V${unverified} 相符 · ${id}。原保存回执未确认。`);
      },
    );
  }
  function submit() {
    if (!canSave) return;
    if (!item) {
      if (!review) return setReview(true);
      write(
        "roles",
        { name: title, code: normalized },
        (next) => matchesNewRole(data, next, title, normalized),
        ({ createdRoleId, ...next }) => {
          if (!createdRoleId) return;
          save(next);
          created(createdRoleId);
          close();
          toast.success(`已新增虚构目录角色 · ${createdRoleId}，初始停止新分配`);
        },
      );
      return;
    }
    write(
      `roles/${encodeURIComponent(item.id)}`,
      { name: title, code, assignable },
      ({ roles }) => {
        const row = roles.find((entry) => entry.id === item.id);
        return row?.name === title && row.code === normalized && row.assignable === assignable;
      },
      (next) => {
        save(next);
        close();
        toast.success("虚构角色已更新，已有分配保留");
      },
    );
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) dismiss();
      }}
    >
      <DialogContent
        className="max-h-[90dvh] grid-cols-1 overflow-y-auto wrap-anywhere sm:max-w-lg"
        showCloseButton={!busy}
        onOpenAutoFocus={(event) => {
          if (!focusAssignment || !assignment.current || assignment.current.disabled) return;
          event.preventDefault();
          assignment.current.focus();
        }}
      >
        <DialogHeader>
          <DialogTitle ref={heading} tabIndex={-1}>
            {item ? "修改角色" : createTitle}
          </DialogTitle>
          <DialogDescription className="text-balance">
            {item
              ? `固定编号 ${item.id} · 不改变动作与数据范围。`
              : `${station.name} · 目录 V${version} · 仅建虚构角色，账号、人员和权限不变。`}
          </DialogDescription>
        </DialogHeader>
        {review ? (
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2">
            <dt>角色名称</dt>
            <dd className="whitespace-pre-wrap">{title}</dd>
            <dt>权限字符</dt>
            <dd>{normalized}</dd>
          </dl>
        ) : (
          <>
            <div className="space-y-1.5">
              <label htmlFor="org-role-name" className="block font-medium">
                角色名称
              </label>
              <Input
                id="org-role-name"
                data-edit-start=""
                disabled={locked}
                required
                value={name ?? ""}
                placeholder="1 至 24 个字符"
                onChange={(e) => setName(e.target.value)}
                aria-invalid={!!nameError}
                aria-describedby={nameError ? "org-role-name-error" : undefined}
              />
              {nameError && (
                <p id="org-role-name-error" role="alert" className="text-destructive">
                  {nameError}
                </p>
              )}
            </div>
            <div className="space-y-1.5">
              <label htmlFor="org-role-code" className="block font-medium">
                权限字符
              </label>
              <Input
                id="org-role-code"
                disabled={locked}
                required
                value={code ?? ""}
                placeholder="英文字母开头，最多 32 位"
                maxLength={item ? 32 : undefined}
                onChange={(e) => setCode(e.target.value)}
                aria-invalid={!!codeError}
                aria-describedby={codeError ? "org-role-code-error" : undefined}
              />
              {codeError ? (
                <p id="org-role-code-error" role="alert" className="text-destructive">
                  {codeError}
                </p>
              ) : (
                code && code !== normalized && <p className="text-muted-foreground">将保存为 {normalized}</p>
              )}
            </div>
          </>
        )}
        {item ? (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <label className="flex items-center gap-2 font-medium">
              <input
                ref={assignment}
                className="accent-primary size-4"
                type="checkbox"
                checked={assignable}
                disabled={locked}
                onChange={(e) => setAssignable(e.target.checked)}
              />
              允许新分配
            </label>
            <p className="text-muted-foreground">停止新分配后保留已有 {count} 人的分配。</p>
          </div>
        ) : (
          <p className="text-muted-foreground">初始停止新分配，未配置数据范围和菜单动作。</p>
        )}
        <Failure
          failure={
            stale
              ? {
                  message: `角色编辑基于本站目录 V${version}，当前目录已变化。请重新加载后核对。`,
                  conflict: true,
                }
              : failure
          }
          onRefresh={!item && unverified ? undefined : () => !busy && confirmDiscard(refresh)}
        />
        <Failure failure={lookup.failure} />
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={dismiss}>
            {unverified ? "放弃输入并重读" : "取消"}
          </Button>
          {review && !locked && (
            <Button variant="outline" onClick={() => setReview(false)}>
              返回修改
            </Button>
          )}
          {!item && unverified && !stale && (
            <Button disabled={busy} onClick={verifyCreation}>
              {lookup.busy ? "正在核对…" : "重读目录和历史"}
            </Button>
          )}
          {!unverified && (
            <Button key={submitLabel} disabled={!canSave} onClick={submit}>
              {busy ? "正在保存…" : submitLabel}
            </Button>
          )}
        </DialogFooter>
        {discardDialog}
      </DialogContent>
    </Dialog>
  );
}
