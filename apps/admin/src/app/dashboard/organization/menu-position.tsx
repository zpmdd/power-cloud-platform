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

import { useDiscardChanges } from "../_components/discard-changes";
import { useScopeChangeNotice } from "../_components/scope";
import { directorySelectClass } from "./directory-actions";
import { moveMenu } from "./menu-layout";
import type { LayoutNode } from "./menu-navigation";

export function MenuPosition({
  nodes,
  item,
  change,
  close,
}: {
  nodes: LayoutNode[];
  item: LayoutNode;
  change: (next: LayoutNode[]) => void;
  close: () => void;
}) {
  const [parent, setParent] = useState(item.parentId);
  const [sort, setSort] = useState(item.sort);
  const groups = nodes.filter((node) => !node.parentId);
  const siblings = nodes.filter((node) => node.parentId === parent && node.id !== item.id);
  const dirty = parent !== item.parentId || sort !== item.sort;
  const { confirmDiscard, discardDialog } = useDiscardChanges(
    dirty,
    "将放弃本次位置选择，已加入菜单方案的其它修改会保留。",
  );
  useScopeChangeNotice(dirty ? "请先完成菜单位置调整或取消。" : undefined, { navigation: true });
  const dismiss = () => confirmDiscard(close);
  return (
    <Dialog open onOpenChange={(open) => !open && dismiss()}>
      <DialogContent className="max-h-[90dvh] grid-cols-1 overflow-y-auto wrap-anywhere sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="leading-snug">调整位置 · {item.name}</DialogTitle>
          <DialogDescription>同级位置包含已停用和筛选外的节点。</DialogDescription>
        </DialogHeader>
        {parent !== null && (
          <div className="space-y-1.5">
            <span className="block font-medium">所属分组</span>
            <Select
              value={parent}
              onValueChange={(id) => {
                setParent(id);
                setSort(id === item.parentId ? item.sort : 1);
              }}
            >
              <SelectTrigger aria-label="所属分组" className={directorySelectClass}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent
                position="popper"
                className="max-w-[min(30rem,90vw)] [&_[role=option]]:wrap-anywhere [&_[role=option]]:whitespace-normal"
              >
                {groups.map((group) => (
                  <SelectItem key={group.id} value={group.id}>
                    {group.name}
                    {!group.enabled && "（已停用）"}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}
        <div className="space-y-1.5">
          <span className="block font-medium">同级位置</span>
          <Select value={String(sort)} onValueChange={(value) => setSort(Number(value))}>
            <SelectTrigger aria-label="同级位置" className={directorySelectClass}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent
              position="popper"
              className="max-w-[min(30rem,90vw)] [&_[role=option]]:wrap-anywhere [&_[role=option]]:whitespace-normal"
            >
              {siblings.map((node, index) => (
                <SelectItem key={node.id} value={String(index + 1)}>
                  第 {index + 1} 位 · {node.name}之前
                </SelectItem>
              ))}
              <SelectItem value={String(siblings.length + 1)}>第 {siblings.length + 1} 位 · 末位</SelectItem>
            </SelectContent>
          </Select>
        </div>
        {groups.some((group) => group.id === parent && !group.enabled) && (
          <p role="status" className="text-muted-foreground">
            该组已停用，预览时隐藏组内入口，保留入口原状态。
          </p>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={dismiss}>
            取消
          </Button>
          <Button
            disabled={!dirty}
            onClick={() => {
              change(moveMenu(nodes, item.id, parent, sort));
              close();
            }}
          >
            应用到草稿
          </Button>
        </DialogFooter>
        {discardDialog}
      </DialogContent>
    </Dialog>
  );
}
