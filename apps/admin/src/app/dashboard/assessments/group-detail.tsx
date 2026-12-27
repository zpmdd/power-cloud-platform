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

import { useStation } from "../_components/scope";
import { Pending } from "../_components/state";
import { AssessmentDialog } from "./assessment-dialog";
import { type Assessment, type Detail, kinds, statuses, yuan } from "./assessments";
import type { Group } from "./group-rows";
import { Attachment } from "./supplement";

function ItemRow({ row, view, reload }: { row: Assessment; view: () => void; reload: () => void }) {
  const { role } = useStation();
  const source = useResource<Detail>(
    role,
    row.hasSupplement ? stationPath(row.stationId, `assessments/${encodeURIComponent(row.id)}`) : null,
  );
  const detail = source.data;
  if (row.hasSupplement && !detail)
    return (
      <tr>
        <td colSpan={8}>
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
      detail.version !== row.version)
  ) {
    return (
      <tr>
        <td colSpan={8}>
          <Pending error="明细已变化，请刷新后核对。" reload={reload} />
        </td>
      </tr>
    );
  }
  const material = detail?.supplement;
  return (
    <tr>
      <td>
        <Button
          variant="link"
          className="h-auto p-0 text-left whitespace-normal"
          onClick={view}
          title="查看登记与处理记录"
        >
          {row.itemName}
        </Button>
        <div className="text-muted-foreground text-xs">{statuses[row.status]}</div>
      </td>
      <td>{kinds[row.kind]}</td>
      <td>{row.value}</td>
      <td>{row.unit}</td>
      <td>{material?.unitPrice ?? "未提供"}</td>
      <td>{yuan(row.amountFen)}</td>
      <td>
        <Attachment image={material?.attachment} item={row.itemName} />
      </td>
      <td className="min-w-32 wrap-anywhere whitespace-pre-wrap">{material?.remark ?? "未提供"}</td>
    </tr>
  );
}

export function GroupDetail({
  group,
  name,
  close,
  reload,
}: {
  group: Group;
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
      <DialogContent className="max-h-[90dvh] grid-cols-[minmax(0,1fr)] overflow-y-auto sm:max-w-5xl">
        <DialogHeader>
          <DialogTitle>查看两个细则详情</DialogTitle>
          <DialogDescription>选择考核项可查看登记与处理记录。单价和金额各自登记，未提供结算总金额。</DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap justify-between gap-2 text-sm">
          <span>电站名称　{name}</span>
          <span>考核月份　{group.month}</span>
          <span>总金额（元）　未提供</span>
        </div>
        <h3 className="panel-title">考核明细</h3>
        <div className="flex flex-wrap gap-4 text-sm tabular-nums">
          <span>奖励金额　{group.reward ? `${yuan(group.reward.fen)} 元` : "未登记"}</span>
          <span>惩罚金额　{group.penalty ? `${yuan(group.penalty.fen)} 元` : "未登记"}</span>
        </div>
        <div className="overflow-x-auto">
          <table className="data-table tabular-nums" aria-label="考核明细">
            <thead>
              <tr>
                {["考核项", "考核类型", "考核值", "考核单位", "单价（元）", "考核金额（元）", "附件", "备注"].map(
                  (h) => (
                    <th key={h} scope="col">
                      {h}
                    </th>
                  ),
                )}
              </tr>
            </thead>
            <tbody>
              {group.items.map((row) => (
                <ItemRow key={row.id} row={row} view={() => select(row)} reload={reload} />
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
            selection={{ id: selected.id, month: group.month }}
            target={{ id: group.site.id, name, month: group.month }}
            close={() => select(undefined)}
            refresh={reload}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
