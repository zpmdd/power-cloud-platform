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
import { Input } from "@/components/ui/input";

import { useDiscardChanges } from "../_components/discard-changes";
import { useScopeChangeNotice, useStation } from "../_components/scope";
import { type DraftSource, newDeviceFields } from "./register-rows";

export function RegisterDraft({ source, close }: { source: DraftSource | null; close: () => void }) {
  const { station } = useStation();
  const [dirty, setDirty] = useState(false);
  const { confirmDiscard, discardDialog } = useDiscardChanges(dirty, "关闭后将丢失本次填写的新增资料。");
  useScopeChangeNotice(dirty ? "请先关闭新增设备表单。" : undefined, { navigation: true });
  const fields = newDeviceFields(source);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) confirmDiscard(close);
      }}
    >
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>新增设备 · 未保存</DialogTitle>
          <DialogDescription>
            {station.name} · {station.id}
            {source && ` · 复制自 ${source.id}`}。仅填写虚构资料。尚未接入创建设备，关闭后不保留内容。
          </DialogDescription>
        </DialogHeader>
        <div className="grid min-w-0 gap-3 sm:grid-cols-2">
          {Object.entries(fields).map(([title, value]) => (
            <label htmlFor={`new-register-${title}`} key={title} className="space-y-1.5 text-sm">
              <span>{title}</span>
              <Input
                id={`new-register-${title}`}
                defaultValue={value}
                onChange={() => setDirty(true)}
                autoComplete="off"
              />
            </label>
          ))}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => confirmDiscard(close)}>
            关闭
          </Button>
        </DialogFooter>
      </DialogContent>
      {discardDialog}
    </Dialog>
  );
}
