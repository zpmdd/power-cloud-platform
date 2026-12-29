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
        <DialogHeader className="pr-6">
          <DialogTitle className="leading-snug">调整位置 · {item.name}</DialogTitle>
          <DialogDescription>
            位置按完整菜单方案计算，包含停用和筛选隐藏的节点。调整后需预览并确认保存。
          </DialogDescription>
        </DialogHeader>
        {parent !== null && (
          <div className="space-y-1.5">
            <span>所属分组</span>
            <Select
              value={parent}
              onValueChange={(id) => {
                setParent(id);
                setSort(id === item.parentId ? item.sort : 1);
              }}
            >
              <SelectTrigger aria-label="所属分组" className="w-full *:data-[slot=select-value]:min-w-0">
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
          <span>同级位置</span>
          <Select value={String(sort)} onValueChange={(value) => setSort(Number(value))}>
            <SelectTrigger aria-label="同级位置" className="w-full *:data-[slot=select-value]:min-w-0">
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
          <p role="status" className="text-muted-foreground text-xs">
            该组已停用，入口会在导航预览中隐藏，自身启用状态保留。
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
