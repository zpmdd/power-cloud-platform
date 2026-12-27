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
import { useResource } from "@/hooks/use-resource";
import { stationPath } from "@/lib/api";

import { restoreButtonFocus } from "../_components/return-focus";
import { useStation } from "../_components/scope";
import { Pending } from "../_components/state";
import { AssessmentDialog } from "./assessment-dialog";
import { type Assessment, type Detail, kinds, type Supplement, statuses, yuan } from "./assessments";
import { type Group, groupStatuses, itemStatuses } from "./group-rows";
import { originalForService } from "./original";
import { AssessmentAmount } from "./original-fields";
import { Attachment } from "./supplement";

type ItemProps = {
  row: Assessment;
  view: () => void;
  original: boolean;
  allowItemName: boolean;
};

function ItemRow({ reload, ...item }: ItemProps & { reload: () => void }) {
  const { row, original } = item;
  const { role } = useStation();
  const source = useResource<Detail>(
    role,
    row.hasSupplement ? stationPath(row.stationId, `assessments/${encodeURIComponent(row.id)}`) : null,
  );
  const detail = source.data;
  if (row.hasSupplement && !detail)
    return (
      <tr>
        <td colSpan={original ? 9 : 8}>
          <Pending {...source} />
        </td>
      </tr>
    );
  if (
    row.hasSupplement &&
    (!detail?.supplement ||
      detail.stationId !== row.stationId ||
      detail.month !== row.month ||
      detail.id !== row.id ||
      detail.version !== row.version ||
      (original && detail.groupProgress?.version !== row.groupProgress?.version))
  ) {
    return (
      <tr>
        <td colSpan={original ? 9 : 8}>
          <Pending error="明细或整组进度已变化，请刷新后核对。" reload={reload} />
        </td>
      </tr>
    );
  }
  return <GroupItem {...item} material={detail?.supplement} />;
}

export function GroupItem({ row, view, original, allowItemName, material }: ItemProps & { material?: Supplement }) {
  const data = original && row.original ? originalForService(row.original, allowItemName) : undefined;
  const itemName = data?.itemName ?? row.itemName;
  return (
    <tr>
      <td>
        <Button
          variant="link"
          className="h-auto p-0 text-left wrap-anywhere whitespace-pre-wrap"
          onClick={view}
          title="查看登记与处理记录"
        >
          {itemName}
        </Button>
        <div className="text-muted-foreground text-xs">{statuses[row.status]}</div>
      </td>
      <td>{kinds[row.kind]}</td>
      <td>{data ? (data.value ?? "未提供") : row.value}</td>
      <td>{data?.unit ?? row.unit}</td>
      <td>{material?.unitPrice ?? "未提供"}</td>
      <td>{original ? <AssessmentAmount amount={data?.amountYuan} /> : yuan(row.amountFen)}</td>
      {original && (
        <td>
          <AssessmentAmount amount={data?.totalYuan} />
        </td>
      )}
      <td>
        <Attachment image={material?.attachment} item={itemName} />
      </td>
      <td className="min-w-32 wrap-anywhere whitespace-pre-wrap">{material?.remark ?? "未提供"}</td>
    </tr>
  );
}

export type GroupView = { group: Group; onCloseAutoFocus: (event: Event) => void };

export function groupView(group: Group, trigger: HTMLButtonElement): GroupView {
  return { group, onCloseAutoFocus: (event) => restoreButtonFocus(trigger, event) };
}

export function GroupDetail({
  group,
  onCloseAutoFocus,
  name,
  close,
  reload,
  supportsOriginal,
  supportsOriginalItemName,
  supportsGroupProgress,
}: GroupView & {
  supportsGroupProgress?: boolean;
  supportsOriginal?: boolean;
  supportsOriginalItemName?: boolean;
  name: string;
  close: () => void;
  reload: () => void;
}) {
  const [selected, select] = useState<Assessment>();
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent
        onCloseAutoFocus={onCloseAutoFocus}
        className="max-h-[90dvh] grid-cols-[minmax(0,1fr)] overflow-y-auto sm:max-w-5xl"
      >
        <DialogHeader>
          <DialogTitle>查看两个细则详情</DialogTitle>
          <DialogDescription>
            选择考核项可查整数台账和处理记录。单价、原单金额和总额各自登记，不推算结算金额。
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap justify-between gap-2 text-sm">
          <span>电站名称　{name}</span>
          <span>考核月份　{group.month}</span>
          <span>
            数值来源　{group.original ? "原单" : "整数台账"} {group.reference}
          </span>
          <span>
            考核状态（整组）　{groupStatuses[group.groupStatus]}
            {group.progress && ` · V${group.progress.version}`}
          </span>
          <span>逐笔状态　{itemStatuses[group.status]}</span>
          <span>
            总金额（元）　
            <AssessmentAmount amount={group.total} conflicting={group.conflicting} />
          </span>
        </div>
        <h3 className="panel-title">考核明细</h3>
        <div className="flex flex-wrap gap-4 text-sm tabular-nums">
          <span>
            奖励金额（元）　
            <AssessmentAmount amount={group.reward?.amount} />
          </span>
          <span>
            惩罚金额（元）　
            <AssessmentAmount amount={group.penalty?.amount} />
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="data-table tabular-nums" aria-label="考核明细">
            <thead>
              <tr>
                {[
                  "考核项",
                  "考核类型",
                  "考核值",
                  "考核单位",
                  "单价（元）",
                  "考核金额（元）",
                  ...(group.original ? ["原单总额（元，勿累加）"] : []),
                  "附件",
                  "备注",
                ].map((h) => (
                  <th key={h} scope="col">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {group.items.map((row) => (
                <ItemRow
                  key={row.id}
                  row={row}
                  original={group.original}
                  allowItemName={supportsOriginalItemName === true}
                  view={() => select(row)}
                  reload={reload}
                />
              ))}
            </tbody>
          </table>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={close}>
            关闭
          </Button>
        </DialogFooter>
        {selected && (
          <AssessmentDialog
            key={selected.id}
            selection={{
              id: selected.id,
              month: group.month,
              originalView: group.original,
              supportsOriginal,
              supportsOriginalItemName,
              supportsGroupProgress,
            }}
            target={{ id: group.site.id, name, month: group.month }}
            close={() => select(undefined)}
            refresh={reload}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
