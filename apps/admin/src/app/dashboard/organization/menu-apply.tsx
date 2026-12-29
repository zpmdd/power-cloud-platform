import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { localIdentity } from "@/lib/api";
import { roles } from "@/lib/power";

import { useStation } from "../_components/scope";
import { useMenuApplication } from "../_components/workspace/menu-application";
import { menuMarker, workspaceGroups } from "../_components/workspace/menu-apply";
import { type MenuLayout, menuProjection } from "./menu-navigation";

export function LocalMenu({ layout, blocked }: { layout: MenuLayout; blocked: boolean }) {
  const { station, role } = useStation();
  const menu = useMenuApplication();
  const [confirming, setConfirming] = useState(false);
  const { status, key, check } = menu ?? {};
  const applied = status?.layout;
  const active = !!key && !!applied && menuMarker(key, layout) === menuMarker(key, applied);
  // 本页保存、重读或另一窗口调整后，核对已应用的版本。不能跟随新方案自动启用。
  const different = !!applied && !active;
  useEffect(() => {
    if (different) check?.();
  }, [different, check]);
  if (!menu?.key || layout.stationId !== station.id) {
    return <p className="text-muted-foreground text-xs">无法核对当前身份或站点，使用默认导航。</p>;
  }
  const disabled = blocked || !layout.savedAt || !status || !!status.checking || active;
  const scope = `${station.name}（${station.id}） · ${localIdentity ? "本机账号" : "演示角色"} · ${roles[role].name}`;
  return (
    <div className="bg-muted/40 flex min-w-0 flex-wrap items-center gap-3 rounded-lg border px-3 py-2">
      <div className="min-w-0 flex-1 basis-60 space-y-1 text-xs leading-5 [overflow-wrap:anywhere]">
        <p className="font-medium" role="status">
          {scope} · {applied ? `本机菜单 V${applied.version}` : "默认导航"}
          {status?.checking && " · 正在核对方案…"}
        </p>
        <p className="text-muted-foreground">
          {!layout.savedAt && "先保存菜单方案，再应用到本机。"}
          {blocked && !!layout.savedAt && "请先处理菜单修改并核对保存结果。"}
          只调整本机侧栏、搜索和标签入口。未列入方案的功能照常保留，岗位筛选仅用于预览。
        </p>
        {status?.error && (
          <p role="alert" className="text-destructive">
            {status.error}
          </p>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        {(status?.stored || status?.checking) && (
          <Button size="sm" variant="outline" onClick={menu.restore}>
            {status.stored ? "恢复默认导航" : "取消应用"}
          </Button>
        )}
        <Button size="sm" variant="outline" disabled={disabled} onClick={() => setConfirming(true)}>
          {active ? "已应用到本机" : "应用到本机工作台"}
        </Button>
      </div>
      {confirming && !blocked && (
        <Dialog open onOpenChange={setConfirming}>
          <DialogContent className="max-h-[90dvh] grid-cols-1 overflow-y-auto wrap-anywhere sm:max-w-xl">
            <DialogHeader className="pr-6">
              <DialogTitle>确认将菜单 V{layout.version} 应用到本机？</DialogTitle>
              <DialogDescription className="[overflow-wrap:anywhere]">
                {scope}
                。仅此浏览器的当前站点和身份使用该虚构方案。不会发布到其他工作台，也不改变服务端授权或业务页内操作。
              </DialogDescription>
            </DialogHeader>
            <LocalPreview layout={layout} />
            <p className="text-muted-foreground text-xs leading-5">
              侧栏底部可随时恢复默认导航。重载时会重新核对版本，方案过期或无法核实时使用默认导航。
            </p>
            <DialogFooter>
              <Button variant="outline" onClick={() => setConfirming(false)}>
                取消
              </Button>
              <Button
                disabled={disabled}
                onClick={() => {
                  setConfirming(false);
                  menu.check(layout);
                }}
              >
                确认应用
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}

function LocalPreview({ layout }: { layout: MenuLayout }) {
  const visible = new Set(menuProjection(layout.nodes).map((node) => node.id));
  const hidden = layout.nodes.filter((node) => node.component && !visible.has(node.id));
  return (
    <div className="min-w-0 space-y-2 text-sm [overflow-wrap:anywhere]">
      {hidden.length > 0 && (
        <p className="bg-muted rounded-lg p-2">
          将隐藏 {hidden.length} 个入口（含停用组下的入口） · {hidden.map((item) => item.name).join("、")}
        </p>
      )}
      <ol className="divide-y rounded-lg border px-3">
        {workspaceGroups(layout).map((group, index) => (
          <li key={group.id} className="py-2">
            <div className="font-medium">
              {index + 1}. {group.label}
            </div>
            <p className="text-muted-foreground text-xs leading-5">
              {group.items.map((page) => page.title).join("、")}
            </p>
          </li>
        ))}
      </ol>
    </div>
  );
}
