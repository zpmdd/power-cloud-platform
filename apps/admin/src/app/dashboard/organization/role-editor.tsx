import { useState } from "react";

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

import { useDiscardChanges } from "../_components/discard-changes";
import { useScopeChangeNotice } from "../_components/scope";
import { Failure } from "../_components/state";
import type { EditorProps, ProfileRole } from "./organization";
import { useDirectoryWrite } from "./use-directory-write";

export function RoleEditor({
  data,
  item,
  refresh,
  save,
  close,
}: EditorProps & { item: ProfileRole; close: () => void }) {
  const [version] = useState(data.version);
  const { busy, failure, write, locked: savingLocked, unverified } = useDirectoryWrite(data);
  const stale = data.version !== version;
  const locked = savingLocked || stale;
  const [name, setName] = useState(item.name);
  const [code, setCode] = useState(item.code);
  const [assignable, setAssignable] = useState(item.assignable);
  const count = data.users.filter((u) => u.roleIds.includes(item.id)).length;
  const dirty = name.trim() !== item.name || code.toUpperCase() !== item.code || assignable !== item.assignable;
  useScopeChangeNotice(dirty || busy ? "请先完成角色修改或取消编辑。" : undefined, { navigation: true });
  const { confirmDiscard, discardDialog } = useDiscardChanges(
    dirty,
    unverified
      ? `操作可能已保存。将清除输入并重读目录，请核对调整历史中的 V${unverified}。`
      : "将放弃当前角色未保存的修改。",
  );
  const dismiss = () => !busy && confirmDiscard(unverified ? refresh : close);
  const validCode = /^[A-Za-z][A-Za-z0-9_-]{0,31}$/.test(code);
  const canSave = Boolean(name.trim()) && validCode && dirty && !locked;
  function submit() {
    if (!canSave) return;
    write(
      `roles/${encodeURIComponent(item.id)}`,
      { name: name.trim(), code, assignable },
      ({ roles }) => {
        const row = roles.find((entry) => entry.id === item.id);
        return row?.name === name.trim() && row.code === code.toUpperCase() && row.assignable === assignable;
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
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md" showCloseButton={!busy}>
        <DialogHeader>
          <DialogTitle>修改虚构角色</DialogTitle>
          <DialogDescription>
            角色编号 {item.id} 固定。名称和权限字符用于目录展示与查询，不修改动作和数据范围。
          </DialogDescription>
        </DialogHeader>
        <label htmlFor="org-role-name" className="space-y-1.5">
          角色名称
          <Input
            id="org-role-name"
            disabled={locked}
            required
            value={name}
            maxLength={24}
            onChange={(e) => setName(e.target.value)}
            aria-invalid={!name.trim()}
          />
          {!name.trim() && <span className="text-destructive text-xs">请填写虚构角色名称</span>}
        </label>
        <label htmlFor="org-role-code" className="space-y-1.5">
          权限字符
          <Input
            id="org-role-code"
            disabled={locked}
            required
            value={code}
            maxLength={32}
            onChange={(e) => setCode(e.target.value)}
            aria-invalid={!validCode}
          />
          <span className={validCode ? "text-muted-foreground text-xs" : "text-destructive text-xs"}>
            以英文字母开头，可含数字、下划线和短横线，保存时转为大写。
          </span>
        </label>
        <label className="flex items-center gap-2">
          <input
            className="accent-primary size-4"
            type="checkbox"
            checked={assignable}
            disabled={locked}
            onChange={(e) => setAssignable(e.target.checked)}
          />
          启用角色，允许新分配
        </label>
        <p className="bg-muted/50 rounded-lg p-3 text-xs leading-5">
          当前已分配给 {count} 人。停用只阻止新分配，如需撤销请修改对应的用户档案。
        </p>
        <Failure
          failure={
            stale
              ? {
                  message: `角色编辑基于 V${version}，本站目录已更新至 V${data.version}。请重新加载后核对。`,
                  conflict: true,
                }
              : failure
          }
          onRefresh={() => !busy && confirmDiscard(refresh)}
        />
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={dismiss}>
            取消
          </Button>
          <Button disabled={!canSave} onClick={submit}>
            {busy ? "正在保存…" : "保存角色"}
          </Button>
        </DialogFooter>
        {discardDialog}
      </DialogContent>
    </Dialog>
  );
}
