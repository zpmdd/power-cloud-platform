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

import { restoreButtonFocus } from "../_components/return-focus";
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
  const [dialog, setDialog] = useState<{ mode: "create" | "rename" | "history"; trigger: HTMLButtonElement }>();
  const current = rows.find((item) => item.id === selected);
  const parentId = current?.parentId ?? current?.id ?? "";
  const name = current && classLabels(rows)(current);
  const label = current?.parentId ? `${current.type} / ${name}` : name;
  const editable = role === "operator";
  function close(refresh = false) {
    setDialog(undefined);
    if (refresh) reload();
  }

  if (!current && !editable) return null;
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2 border-t px-4 py-2 text-sm">
      <div className="mr-auto min-w-0 [overflow-wrap:anywhere]">
        <span className="font-medium whitespace-pre-wrap">{label ?? "全部模型分类"}</span>
        <span className="text-muted-foreground">
          {current?.custom && " · 自建组"}
          {current?.parentId && !current.custom && " · 预置分类"}
          {current?.parentId === null && " · 含下级设备"}
        </span>
      </div>
      {current?.parentId && (
        <Button size="sm" variant="ghost" onClick={() => choose(parentId)}>
          查看同类设备
        </Button>
      )}
      {current?.custom && (
        <>
          <Button
            size="sm"
            variant="outline"
            aria-haspopup="dialog"
            onClick={(event) => setDialog({ mode: "history", trigger: event.currentTarget })}
          >
            <History />
            分组历史
          </Button>
          {editable && (
            <Button
              size="sm"
              variant="outline"
              aria-haspopup="dialog"
              onClick={(event) => setDialog({ mode: "rename", trigger: event.currentTarget })}
            >
              <PencilLine />
              改名
            </Button>
          )}
        </>
      )}
      {editable && (
        <Button
          size="sm"
          variant="outline"
          aria-haspopup="dialog"
          onClick={(event) => setDialog({ mode: "create", trigger: event.currentTarget })}
        >
          <FolderPlus />
          新增分组
        </Button>
      )}
      {dialog && dialog.mode === "history" && current?.custom && (
        <Dialog open onOpenChange={(value) => !value && close()}>
          <DialogContent
            className="max-h-[90dvh] grid-cols-1 overflow-y-auto sm:max-w-lg"
            onCloseAutoFocus={(event) => restoreButtonFocus(dialog.trigger, event)}
          >
            <DialogHeader>
              <DialogTitle>模型分组修订记录</DialogTitle>
              <DialogDescription>
                {station.name} · {current.type}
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
      {editable && dialog && (dialog.mode === "create" || (dialog.mode === "rename" && current?.custom)) && (
        <ClassEditor
          initial={rows}
          parentId={parentId}
          trigger={dialog.trigger}
          renameId={dialog.mode === "rename" ? selected : undefined}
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
