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
import { type Assessment, type Detail, kinds, type Report, type Supplement, statuses, yuan } from "./assessments";
import { listedGroup } from "./group-progress";
import { type Group, groupStatuses, itemStatuses } from "./group-rows";
import { originalForService } from "./original";
import { AssessmentAmount } from "./original-fields";
import { ProgressDialog } from "./progress-dialog";
import { Attachment } from "./supplement";
import { TraceDialog } from "./trace-dialog";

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
      <td className="max-w-56 min-w-[140px] whitespace-normal">
        <Button
          variant="link"
          className="h-auto p-0 text-left wrap-anywhere whitespace-pre-wrap"
          onClick={view}
          aria-label={`查看 ${itemName} · ${row.id} · V${row.version}`}
          title="查看登记与处理记录"
        >
          {itemName}
        </Button>
        <div className="text-muted-foreground text-xs wrap-anywhere">
          {row.id} · V{row.version} · {statuses[row.status]}
          {row.original && " · 已有原单"}
        </div>
      </td>
      <td>{kinds[row.kind]}</td>
      <td className="text-right">{data ? (data.value ?? "未提供") : row.value}</td>
      <td>{data?.unit ?? row.unit}</td>
      <td className="text-right">{material?.unitPrice ?? "未提供"}</td>
      <td className="text-right">{original ? <AssessmentAmount amount={data?.amountYuan} /> : yuan(row.amountFen)}</td>
      {original && (
        <td className="text-right">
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

export type GroupView = {
  group: Group;
  editing?: boolean;
  tracing?: boolean;
  onCloseAutoFocus: (event: Event) => void;
};

export function groupView(group: Group, trigger: HTMLButtonElement): GroupView {
  return { group, onCloseAutoFocus: (event) => restoreButtonFocus(trigger, event) };
}

export function GroupDetail({
  group,
  onCloseAutoFocus,
  name,
  close,
  reload,
  report,
  editing = false,
  tracing = false,
}: GroupView & {
  report?: Pick<
    Report,
    | "supportsOriginal"
    | "supportsOriginalItemName"
    | "supportsGroupProgress"
    | "supportsGroupBasis"
    | "supportsVerifiedGroupProgress"
    | "supportsRecordTrace"
    | "supportsWithdrawal"
    | "groupBases"
  >;
  name: string;
  close: () => void;
  reload: () => void;
}) {
  const [selected, select] = useState<Assessment>();
  const [progressOpen, setProgressOpen] = useState(false);
  const title = editing ? "修改月度奖惩" : "月度奖惩详情";
  const basis =
    report?.supportsGroupBasis === true && report.supportsVerifiedGroupProgress === true
      ? listedGroup(group, report.groupBases)
      : undefined;
  const itemHint = group.items.some((row) => row.status === "pending" && !row.original)
    ? "仅待处理且没有原单的记录可补登一次。"
    : "各笔已有原单或已确认，单笔资料只读。";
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
          <DialogTitle>{tracing ? "选择一笔核对误录" : title}</DialogTitle>
          <DialogDescription className="wrap-anywhere">
            {name} · {group.month} · {group.unit}
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-x-4 gap-y-2 text-sm wrap-anywhere tabular-nums sm:grid-cols-2">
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
        {tracing && <p className="text-sm">仅核对所选一笔，不自动撤回。</p>}
        {!tracing &&
          group.original &&
          (basis ? (
            <Button variant="outline" className="justify-self-start" onClick={() => setProgressOpen(true)}>
              {editing ? "核对整组进度与历史" : "查看整组进度与历史"}
            </Button>
          ) : (
            <p className="text-muted-foreground text-sm">缺少可核对的整组依据或服务能力，仅显示已有进度和逐笔资料。</p>
          ))}
        {editing && (
          <div className="space-y-1 text-sm">
            {!group.original && <p>整数台账不适用整组进度。</p>}
            <p>{report?.supportsOriginal ? itemHint : "当前服务不支持补登，仅可查阅。"}</p>
          </div>
        )}
        <div className="flex flex-wrap items-baseline gap-x-4 gap-y-2 border-t pt-3 text-sm wrap-anywhere tabular-nums">
          <h3 className="panel-title mr-auto">考核明细</h3>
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
                ].map((h, column) => (
                  <th
                    key={h}
                    scope="col"
                    className={
                      column === 2 || column === 4 || column === 5 || (group.original && column === 6)
                        ? "text-right"
                        : undefined
                    }
                  >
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
                  allowItemName={report?.supportsOriginalItemName === true}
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
        {progressOpen && basis && (
          <ProgressDialog
            group={group}
            listed={basis}
            name={name}
            editing={editing}
            close={() => setProgressOpen(false)}
            reload={reload}
          />
        )}
        {tracing && selected && report?.supportsRecordTrace && (
          <TraceDialog
            key={selected.id}
            row={selected}
            site={{ id: group.site.id, name, allowItemName: report.supportsOriginalItemName === true }}
            supportsWithdrawal={report.supportsWithdrawal === true}
            close={() => select(undefined)}
            reload={reload}
          />
        )}
        {!tracing && selected && (
          <AssessmentDialog
            key={selected.id}
            selection={{
              id: selected.id,
              month: group.month,
              version: selected.version,
              hasOriginal: !!selected.original,
              originalView: group.original,
              supportsOriginal: report?.supportsOriginal,
              supportsOriginalItemName: report?.supportsOriginalItemName,
              supportsGroupProgress: report?.supportsGroupProgress,
              supportsGroupBasis: report?.supportsGroupBasis,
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
