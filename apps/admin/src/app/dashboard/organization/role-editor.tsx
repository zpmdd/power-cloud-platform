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

export function RoleEditor({ data, item, focusAssignment, readOnly, created, refresh, save, close }: RoleEditorProps) {
  const { station, role } = useStation();
  const [{ version, stationId }] = useState(() => ({ version: data.version, stationId: data.stationId }));
  const { busy: saving, failure, write, locked: savingLocked, unverified } = useDirectoryWrite(data);
  const lookup = useOperation({ readOnly: true });
  const busy = saving || lookup.busy;
  const stale = data.version !== version || data.stationId !== stationId || station.id !== stationId;
  const locked = savingLocked || stale || readOnly || (!item && (!data.fictional || !data.roleCreation));
  const [name, setName] = useState(item?.name ?? "");
  const [code, setCode] = useState(item?.code ?? "");
  const [assignable, setAssignable] = useState(item?.assignable ?? false);
  const assignment = useRef<HTMLInputElement>(null);
  const [review, setReview] = useState(false);
  const count = item ? data.users.filter((u) => u.roleIds.includes(item.id)).length : 0;
  const title = name.trim();
  const normalized = code.toUpperCase();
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
  const validCode = /^[A-Za-z][A-Za-z0-9_-]{0,31}$/.test(code);
  const validName = validRoleName(title);
  const usedName = !item && data.roles.some((row) => row.name.toLowerCase() === title.toLowerCase());
  const usedCode = !item && data.roles.some((row) => row.code === normalized);
  const canSave = validName && validCode && !usedName && !usedCode && dirty && !locked;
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
        className="max-h-[90dvh] overflow-y-auto sm:max-w-md"
        showCloseButton={!busy}
        onOpenAutoFocus={(event) => {
          if (!focusAssignment || !assignment.current || assignment.current.disabled) return;
          event.preventDefault();
          assignment.current.focus();
        }}
      >
        <DialogHeader>
          <DialogTitle>{item ? "修改虚构角色" : "新增虚构目录角色"}</DialogTitle>
          <DialogDescription>
            {item
              ? `角色编号 ${item.id} 固定。名称和权限字符用于目录展示与查询，不修改动作和数据范围。`
              : `${station.name} · 目录 V${version}。仅新增本站虚构定义，不创建账号，不绑定人员，不改变访问权限。`}
          </DialogDescription>
        </DialogHeader>
        <label htmlFor="org-role-name" className="space-y-1.5">
          角色名称
          <Input
            id="org-role-name"
            disabled={locked || review}
            required
            value={name}
            maxLength={item ? 24 : undefined}
            onChange={(e) => setName(e.target.value)}
            aria-invalid={!validName || usedName}
          />
          {!validName && <span className="text-destructive text-xs">请填写 1 至 24 个可见字符的虚构角色名称。</span>}
          {usedName && <span className="text-destructive text-xs">本站角色名称已存在。</span>}
        </label>
        <label htmlFor="org-role-code" className="space-y-1.5">
          权限字符
          <Input
            id="org-role-code"
            disabled={locked || review}
            required
            value={code}
            maxLength={item ? 32 : undefined}
            onChange={(e) => setCode(e.target.value)}
            aria-invalid={!validCode || usedCode}
          />
          <span className={validCode ? "text-muted-foreground text-xs" : "text-destructive text-xs"}>
            最多 32 位，以英文字母开头，可含数字、下划线和短横线，保存时转为大写。
          </span>
          {usedCode && <span className="text-destructive block text-xs">本站权限字符已存在。</span>}
        </label>
        {item ? (
          <>
            <label className="flex items-center gap-2">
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
            <p className="bg-muted/50 rounded-lg p-3 text-xs leading-5">
              当前已分配给 {count} 人。取消勾选并保存后停止新分配，已有分配保留。
            </p>
          </>
        ) : (
          <div className="bg-muted/50 space-y-1 rounded-lg p-3 text-sm wrap-anywhere">
            {review && (
              <p className="font-medium">
                请核对新增内容 · {title}（{normalized}）
              </p>
            )}
            <p>停止新分配 · 数据范围未配置 · 无菜单动作</p>
            <p className="text-muted-foreground text-xs">保存后由系统生成固定角色编号和创建时间。</p>
          </div>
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
            <Button disabled={!canSave} onClick={submit}>
              {busy ? "正在保存…" : submitLabel}
            </Button>
          )}
        </DialogFooter>
        {discardDialog}
      </DialogContent>
    </Dialog>
  );
}
