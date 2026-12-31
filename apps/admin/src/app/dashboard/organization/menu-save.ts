import { useLayoutEffect, useState } from "react";

import { toast } from "sonner";

import { useOperation } from "@/hooks/use-resource";
import { ApiError, jsonRequest, stationPath } from "@/lib/api";

import { useDiscardChanges } from "../_components/discard-changes";
import { useStation } from "../_components/scope";
import { matchesMenuReadback, matchesMenuSave } from "./menu-layout";
import { isMenuLayout, type LayoutNode, type MenuLayout, menuPayload, sameLayout } from "./menu-navigation";
import type { Directory } from "./organization";

export type MenuState = "clean" | "editing" | "saving" | "unverified";
export type MenuEditorProps = {
  data: Directory;
  layout: MenuLayout;
  report: (state: MenuState) => void;
  reload: () => void;
  replace: (next: MenuLayout) => void;
};

export function useMenuSave({ data, layout, report, reload, replace }: MenuEditorProps) {
  const { station, role } = useStation();
  const [draft, setDraft] = useState<LayoutNode[] | undefined>(undefined);
  const [source, setSource] = useState<number>();
  const [unconfirmed, setUnconfirmed] = useState(false);
  const { busy, execute, failure } = useOperation();
  const [showFailure, setShowFailure] = useState(false);
  const path = stationPath(station.id, "organization/menu-layout");
  const writable =
    data.menuLayoutEditing === true &&
    role === "operator" &&
    data.stationId === station.id &&
    layout.stationId === station.id;
  const editable = writable && !busy && !unconfirmed && !failure?.conflict;
  const expected = layout.version + 1;
  useLayoutEffect(() => {
    if (busy) report("saving");
    else if (unconfirmed) report("unverified");
    else report(draft ? "editing" : "clean");
  }, [busy, draft, report, unconfirmed]);
  const { confirmDiscard, discardDialog } = useDiscardChanges(
    !!draft,
    unconfirmed
      ? `菜单 V${expected} 可能已保存。继续将清除输入并重读方案，请核对菜单历史，勿重复提交。`
      : "将放弃尚未保存的菜单调整。电站授权草案不受影响。",
  );

  function change(next: LayoutNode[], from?: number) {
    if (!editable) return;
    setShowFailure(false);
    setSource(from);
    setDraft(sameLayout(layout.nodes, next) ? undefined : next);
  }

  function refresh() {
    if (busy) return;
    confirmDiscard(() => {
      report("clean");
      reload();
    });
  }

  async function persist() {
    if (!draft || !writable || busy || failure?.conflict || sameLayout(layout.nodes, draft)) return;
    setShowFailure(true);
    await execute(
      async (signal) => {
        // 不明回执只核对原版本，不再发送写请求。写入完成后读取方案及独立历史。
        let receipt: MenuLayout | undefined;
        try {
          if (!unconfirmed) {
            const response = await jsonRequest<unknown>(role, path, signal, {
              method: "PUT",
              body: menuPayload(layout.version, draft),
            });
            if (!matchesMenuSave(response, data, layout, draft)) throw new ApiError("菜单保存回执不符。", 502);
            receipt = response;
          }
          const latest = await jsonRequest<unknown>(role, path, signal);
          if (!isMenuLayout(latest, data)) throw new ApiError("菜单目录或版本不符。", 502);
          const history = await jsonRequest<unknown>(role, `${path}/history`, signal);
          if (!matchesMenuReadback(latest, history, data, layout, draft, receipt))
            throw new ApiError("没有核对到本次调整对应的菜单历史。", 502);
          return latest;
        } catch (error) {
          if (unconfirmed) throw error;
          if (!receipt && error instanceof ApiError && [400, 401, 403, 404, 409].includes(error.status)) throw error;
          if (!signal.aborted) setUnconfirmed(true);
          throw new ApiError("未能核实保存回执或菜单历史。", 502);
        }
      },
      (latest) => {
        setUnconfirmed(false);
        setDraft(undefined);
        setSource(undefined);
        replace(latest);
        const current =
          latest.version === expected
            ? "如需调整本机导航，请单独应用。登录权限不变。"
            : `后续还有调整，当前为菜单 V${latest.version}。`;
        toast.success(`已核对菜单 V${expected}，虚构导航未发布`, {
          description: unconfirmed
            ? `重读只核对方案内容。账号模式下，管理者可查站内操作记录确认保存人。${current}`
            : current,
        });
      },
    );
  }

  return {
    draft,
    source,
    busy,
    unconfirmed,
    editable,
    change,
    persist,
    refresh,
    failure: showFailure ? failure : undefined,
    discardDialog,
    discard: (afterDiscard: () => void) =>
      !busy &&
      confirmDiscard(() => {
        setDraft(undefined);
        setSource(undefined);
        setShowFailure(false);
        afterDiscard();
      }),
    restore: (nodes: LayoutNode[], version: number, preview: () => void) => {
      if (!editable || sameLayout(layout.nodes, nodes)) return;
      confirmDiscard(() => {
        change(nodes, version);
        preview();
      });
    },
  };
}
