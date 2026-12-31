import { useState } from "react";

import { ChevronRight, RefreshCw } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useResource } from "@/hooks/use-resource";
import { localIdentity } from "@/lib/api";
import { roles, timestamp } from "@/lib/power";

import { restoreButtonFocus } from "../_components/return-focus";
import { useStation } from "../_components/scope";
import { Empty, Failure, Pending } from "../_components/state";
import { TrialEditor } from "./account-trial-editor";
import {
  menuNames,
  type TrialDraft,
  type TrialEntry,
  type TrialHistory,
  type TrialList,
  type TrialOrganization,
  trialPath,
  trialRoot,
  validTrial,
  validTrialHistory,
} from "./account-trial-model";
import { namedId } from "./department-model";
import { DirectoryAction, DirectoryMore, focusDirectoryTitle } from "./directory-actions";
import { State } from "./filters";
import { names } from "./organization";

export function useAccountTrial(data: TrialOrganization) {
  const { role, station, actorId } = useStation();
  const path = data.stationId === station.id ? trialPath(localIdentity, role, station.id, actorId) : null;
  const { data: list, replace } = useResource<TrialList>(role, path, `${actorId}-${data.version}`);
  // 未开启演练、旧服务和其他管理人都不展示账号信息。
  if (!path || !actorId || list?.available !== true || list.actorId !== actorId || list.stationId !== station.id)
    return null;
  return { list: validTrial(list, actorId, data) ? list : null, replace };
}

type Props = {
  data: TrialOrganization;
  trial: NonNullable<ReturnType<typeof useAccountTrial>>;
  refresh: () => void;
  readOnly?: boolean;
};
type Selection =
  | { row: TrialEntry; mode: TrialDraft["kind"] }
  | { row: TrialEntry; mode: "history"; trigger: HTMLButtonElement | null };

export function AccountTrial({ data, trial, refresh, readOnly }: Props) {
  const [selection, select] = useState<Selection | undefined>(undefined);
  const { list, replace } = trial;
  if (!list)
    return (
      <div className="@3xl:col-span-2">
        <Failure
          failure={{ message: "本机账号与一站目录的版本或关联不符，请重新加载后再核对。", conflict: true }}
          onRefresh={refresh}
        />
      </div>
    );
  const close = () => select(undefined);
  return (
    <details className="panel group min-w-0 @3xl:col-span-2">
      <summary className="flex cursor-pointer items-center gap-3 p-4">
        <ChevronRight className="size-4 shrink-0 group-open:rotate-90" />
        <span className="min-w-0 space-y-1">
          <span className="panel-title block">本机账号演练 · {list.accounts.length} 个</span>
        </span>
      </summary>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t px-4 py-2 text-sm">
        <span className="text-muted-foreground">虚构账号 · 不含本人 · 保存后需重新登录</span>
        <Button
          variant="outline"
          size="icon"
          className="size-[32px]"
          aria-label="刷新目录"
          title="刷新目录"
          onClick={refresh}
        >
          <RefreshCw className="size-[16px]" />
        </Button>
      </div>
      {!list.accounts.length && <Empty>暂无其他虚构账号</Empty>}
      <ul className="divide-y border-t">
        {list.accounts.map((row) => {
          const { binding } = row;
          return (
            <li
              key={row.actorId}
              className="grid min-w-0 items-center gap-3 px-4 py-3 text-xs leading-5 wrap-anywhere @3xl:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)_auto]"
            >
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-x-2">
                  <strong className="text-sm">{roles[row.role].name}</strong>
                  <State enabled={row.enabled} />
                  <span className="text-muted-foreground">账号 V{row.version}</span>
                </div>
                <p id={`trial-${row.actorId}`} className="font-mono select-all">
                  {row.actorId}
                </p>
                <p>
                  基本站点 {row.stations.join("、")} ·{" "}
                  <strong>有效站点 {row.effectiveStations.join("、") || "无"}</strong>
                </p>
                {!!list.menuPageIds?.length && <p>不显示的菜单 · {menuNames(row.hiddenPages)}</p>}
              </div>
              <div className="space-y-1">
                <p className="font-medium">
                  {binding.profileId ? namedId(data.users, binding.profileId) : "未绑定档案"}
                  {row.profileEnabled === false && " · 档案已停用"} · 关联 V{binding.version}
                </p>
                {binding.profileId && <p>一站授权部门 · {names(data.departments, binding.departmentIds)}</p>}
                <p className="text-muted-foreground">来源并集 · {names(data.departments, row.sourceIds)}</p>
              </div>
              <div data-row-actions="">
                <Button
                  size="sm"
                  variant="ghost"
                  aria-describedby={`trial-${row.actorId}`}
                  disabled={readOnly}
                  onClick={() => select({ row, mode: "accounts" })}
                >
                  账号设置
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  aria-describedby={`trial-${row.actorId}`}
                  disabled={readOnly}
                  onClick={() => select({ row, mode: "bindings" })}
                >
                  档案绑定
                </Button>
                <DirectoryMore label={row.actorId}>
                  <DirectoryAction
                    name="版本历史"
                    label={`版本历史 · ${row.actorId}`}
                    select={(trigger) => select({ row, mode: "history", trigger })}
                  />
                </DirectoryMore>
              </div>
            </li>
          );
        })}
      </ul>
      {selection?.mode === "history" && (
        <History
          trigger={selection.trigger}
          row={selection.row}
          data={data}
          menuPageIds={list.menuPageIds}
          close={close}
          refresh={refresh}
        />
      )}
      {selection && selection.mode !== "history" && (
        <TrialEditor
          data={data}
          list={list}
          row={selection.row}
          mode={selection.mode}
          readOnly={readOnly}
          close={close}
          refresh={refresh}
          saved={(updated, verified) => {
            replace(updated);
            close();
            toast.success(verified ? "已重读，账号及关联与本次设置一致" : "已保存并核对本机账号设置");
          }}
        />
      )}
    </details>
  );
}

function History({
  trigger,
  row,
  data,
  menuPageIds,
  close,
  refresh,
}: {
  trigger: HTMLButtonElement | null;
  row: TrialEntry;
  data: TrialOrganization;
  menuPageIds?: string[];
  close: () => void;
  refresh: () => void;
}) {
  const { role } = useStation();
  const log = useResource<TrialHistory>(role, `${trialRoot}/history/${row.actorId}`);
  const history = log.data;
  const when = (at: string | null) => (at ? timestamp(at) : "初始版本，时间未记录");
  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent
        onOpenAutoFocus={focusDirectoryTitle}
        onCloseAutoFocus={trigger ? (event) => restoreButtonFocus(trigger, event) : undefined}
        className="max-h-[90dvh] min-w-0 grid-cols-1 overflow-y-auto wrap-anywhere sm:max-w-xl"
      >
        <DialogHeader>
          <DialogTitle tabIndex={-1}>账号版本历史</DialogTitle>
          <DialogDescription>{row.actorId} · 东八区 · 关联编号取自保存时</DialogDescription>
        </DialogHeader>
        {history === undefined && <Pending {...log} />}
        {history !== undefined &&
          (validTrialHistory(history, row, data.version, menuPageIds) ? (
            <>
              <section>
                <h3 className="font-medium">账号设置</h3>
                <ol className="divide-y text-sm">
                  {history.accounts.map((item) => (
                    <li className="py-2" key={item.version}>
                      V{item.version} · {roles[item.role].name} · {item.enabled ? "启用" : "停用"} · 基本站点{" "}
                      {item.stations.join("、")}
                      {!!menuPageIds?.length && <p>不显示的菜单 · {menuNames(item.hiddenPages)}</p>}
                      <p className="text-muted-foreground">{when(item.changedAt)}</p>
                    </li>
                  ))}
                </ol>
              </section>
              <section>
                <h3 className="font-medium">档案绑定</h3>
                {!history.bindings.length && <p className="text-muted-foreground mt-2">暂无绑定记录</p>}
                <ol className="divide-y text-sm">
                  {history.bindings.map((item) => (
                    <li className="py-2" key={item.version}>
                      V{item.version} · {item.profileId ?? "解除绑定"} · 组织 V{item.organizationVersion}
                      {item.profileId && <p>一站授权部门 · {item.departmentIds.join("、") || "无"}</p>}
                      <p className="text-muted-foreground">{when(item.changedAt)}</p>
                    </li>
                  ))}
                </ol>
              </section>
            </>
          ) : (
            <Failure
              failure={{ message: "历史与当前账号、关联版本不符，请重新加载。", conflict: true }}
              onRefresh={() => {
                close();
                refresh();
              }}
            />
          ))}
      </DialogContent>
    </Dialog>
  );
}
