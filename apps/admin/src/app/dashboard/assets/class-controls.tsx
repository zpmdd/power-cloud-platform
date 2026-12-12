import { useState } from "react";

import { FolderPlus, History, PencilLine } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

import { useStation } from "../_components/scope";
import { type ClassNode, classLabels } from "./class-catalog";
import { ClassEditor } from "./class-editor";
import { ClassHistory } from "./class-history";

export function ClassControls({
  rows,
  selected,
  choose,
  saved,
  reload,
}: {
  rows: ClassNode[];
  selected: string;
  choose: (id: string) => void;
  saved: (rows: ClassNode[], id: string) => void;
  reload: () => void;
}) {
  const { role, station } = useStation();
  const [mode, setMode] = useState<"create" | "rename" | "history">();
  const current = rows.find((item) => item.id === selected);
  const parentId = current?.parentId ?? current?.id ?? "";
  const name = current && classLabels(rows)(current);
  const label = current?.parentId ? `${current.type} / ${name}` : name;
  const editable = role === "operator";
  function close(refresh = false) {
    setMode(undefined);
    if (refresh) reload();
  }

  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2 border-t px-4 py-2 text-xs">
      <div className="mr-auto min-w-0 [overflow-wrap:anywhere]">
        <span className="font-medium whitespace-pre-wrap">{label ?? "全部模型分类"}</span>
        <span className="text-muted-foreground">
          {current?.custom && ` · 自建组 V${current.version}`}
          {current?.parentId && !current.custom && " · 预置分类"}
          {current?.parentId === null && " · 含下级设备"}
          {" · "}目录 V{rows[0].catalogVersion}
        </span>
      </div>
      {current?.parentId && (
        <Button size="sm" variant="ghost" onClick={() => choose(parentId)}>
          查看同类设备
        </Button>
      )}
      {current?.custom && (
        <>
          <Button size="sm" variant="outline" onClick={() => setMode("history")}>
            <History />
            分组历史
          </Button>
          {editable && (
            <Button size="sm" variant="outline" onClick={() => setMode("rename")}>
              <PencilLine />
              改名
            </Button>
          )}
        </>
      )}
      {editable && (
        <Button size="sm" variant="outline" onClick={() => setMode("create")}>
          <FolderPlus />
          新增分组
        </Button>
      )}
      {mode === "history" && current?.custom && (
        <Dialog open onOpenChange={(value) => !value && close()}>
          <DialogContent className="max-h-[90dvh] grid-cols-1 overflow-y-auto sm:max-w-lg">
            <DialogHeader>
              <DialogTitle>模型分组修订记录</DialogTitle>
              <DialogDescription>
                {station.name} · {current.type} · 名称修订不改变设备归属
              </DialogDescription>
            </DialogHeader>
            <ClassHistory group={current} />
            <DialogFooter>
              <Button variant="outline" onClick={() => close(true)}>
                刷新目录
              </Button>
              <Button onClick={() => close()}>关闭</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
      {editable && (mode === "create" || (mode === "rename" && current?.custom)) && (
        <ClassEditor
          initial={rows}
          parentId={parentId}
          renameId={mode === "rename" ? selected : undefined}
          close={close}
          saved={(next, id) => {
            close();
            saved(next, id);
          }}
        />
      )}
    </div>
  );
}
