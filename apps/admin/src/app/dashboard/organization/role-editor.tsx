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
import { useOperation } from "@/hooks/use-resource";
import { jsonRequest, stationPath } from "@/lib/api";

import { useStation } from "../_components/scope";
import { Failure } from "../_components/state";
import type { Directory, EditorProps, ProfileRole } from "./organization";

export function RoleEditor({
  data,
  item,
  refresh,
  save,
  close,
}: EditorProps & { item: ProfileRole; close: () => void }) {
  const { role, station } = useStation();
  const { busy, failure, execute } = useOperation();
  const [name, setName] = useState(item.name);
  const [code, setCode] = useState(item.code);
  const [assignable, setAssignable] = useState(item.assignable);
  const count = data.users.filter((u) => u.roleIds.includes(item.id)).length;
  const locked = role !== "operator" || busy || Boolean(failure?.conflict);
  const dirty = name.trim() !== item.name || code.toUpperCase() !== item.code || assignable !== item.assignable;
  const validCode = /^[A-Za-z][A-Za-z0-9_-]{0,31}$/.test(code);
  const canSave = Boolean(name.trim()) && validCode && dirty && !locked;
  function submit() {
    if (!canSave) return;
    void execute(
      (signal) =>
        jsonRequest<Directory>(
          role,
          stationPath(station.id, `organization/roles/${encodeURIComponent(item.id)}`),
          signal,
          {
            method: "PUT",
            body: { version: data.version, name: name.trim(), code, assignable },
          },
        ),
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
        if (!open && !busy) close();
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
        <Failure failure={failure} onRefresh={refresh} />
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={close}>
            取消
          </Button>
          <Button disabled={!canSave} onClick={submit}>
            {busy ? "正在保存…" : "保存角色"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
