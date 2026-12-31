import { useId, useLayoutEffect, useState } from "react";

import { Unlink } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useOperation, useResource } from "@/hooks/use-resource";
import { roles, timestamp } from "@/lib/power";

import { useDiscardChanges } from "../_components/discard-changes";
import { useStation } from "../_components/scope";
import { Pending } from "../_components/state";
import type { Asset } from "./assets";
import { validAssignment } from "./plant-nodes";
import {
  type AssignmentChange,
  assignmentPath,
  assignmentPathLabel,
  matchesHistory,
  matchesImpact,
  type ReleaseExpected,
  type ReleaseImpact,
  releaseAssignment,
  releaseReason,
  releaseUnavailable,
} from "./plant-release";
import { RowAction } from "./row-actions";

function destination(row: ReleaseExpected) {
  const name = row.areaId === row.stationId ? "站直属设备" : row.areaName;
  return `${name}（原分区 · ${row.areaPath.join(" / ")}）`;
}

export function AssignmentVersions({ rows }: { rows: AssignmentChange[] }) {
  return (
    <ol className="min-w-0 divide-y text-sm wrap-anywhere">
      {rows.map((row) => (
        <li key={row.version} className="space-y-1 py-3 first:pt-0 last:pb-0">
          <p className="font-medium">
            V{row.version} · {row.action === "release" ? "解除归属" : "登记归属"} · {timestamp(row.at)} ·{" "}
            {roles[row.role].name}
          </p>
          <p>
            变更前 · {row.beforeVersion !== undefined && `V${row.beforeVersion} · `}
            {assignmentPathLabel(row.beforeTarget)}
          </p>
          {row.action === "release" ? (
            <>
              <p>解除后 · {destination(row)}</p>
              <p className="whitespace-pre-wrap">解除原因 · {row.reason}</p>
            </>
          ) : (
            row.target && <p>登记至 · {assignmentPathLabel(row.target)}</p>
          )}
        </li>
      ))}
    </ol>
  );
}

function HistoryBody({ item }: { item: Asset }) {
  const { station, role } = useStation();
  const path = item.stationId === station.id ? `${assignmentPath(item)}/history` : null;
  const history = useResource<AssignmentChange[]>(role, path, String(item.plantAssignment?.version));
  if (path && history.data === undefined) return <Pending {...history} />;
  if (!path || !history.data || !matchesHistory(history.data, item))
    return <p role="alert">归属历史与本站设备或最新版本未能核对，请关闭并刷新清单。</p>;
  return <AssignmentVersions rows={history.data} />;
}

export function AssignmentHistory({ item }: { item: Asset }) {
  if (!item.plantAssignment?.version || !validAssignment(item.plantAssignment)) return null;
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button type="button" size="xs" variant="ghost" aria-label={`查看归属历史 ${item.name} · ${item.id}`}>
          归属历史
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90dvh] grid-cols-1 overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>厂站归属历史</DialogTitle>
          <DialogDescription className="wrap-anywhere">
            {item.stationId} · {item.name} · {item.id}
          </DialogDescription>
        </DialogHeader>
        <HistoryBody item={item} />
      </DialogContent>
    </Dialog>
  );
}

type Source = { row: Asset } | { selected?: Asset };
export function ReleaseButton(props: Source & { review: (item: Asset, button: HTMLButtonElement) => void }) {
  const inline = "row" in props;
  const item = inline ? props.row : props.selected;
  const blocked = item && releaseUnavailable(item);
  if (blocked) return inline ? null : <span className="text-muted-foreground text-xs">{blocked}</span>;
  const action = inline ? "解除本行厂站归属" : "解除所选厂站归属";
  const label = item ? `${action} ${item.name} · ${item.id} · V${item.plantAssignment?.version}` : action;
  if (inline)
    return (
      <RowAction label={label} title={label} dialog choose={(button) => props.review(props.row, button)}>
        解除归属
      </RowAction>
    );
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      aria-label={label}
      aria-haspopup="dialog"
      title={label}
      disabled={!item}
      onClick={item && ((event) => props.review(item, event.currentTarget))}
    >
      <Unlink /> {action}
    </Button>
  );
}

export function ReleaseSummary({ expected }: { expected: ReleaseExpected }) {
  const { beforeTarget, branchMembers, branchRemaining, lineMembers, lineRemaining } = expected;
  const fixed = beforeTarget.kind === "secondary" || beforeTarget.kind === "auxiliary";
  return (
    <div className="bg-muted space-y-2 rounded-lg p-3 text-sm wrap-anywhere">
      <p>
        当前归属 · {assignmentPathLabel(beforeTarget)} · V{expected.beforeVersion}
      </p>
      <p>
        解除后回到 · {destination(expected)} · V{expected.beforeVersion + 1}
      </p>
      <p>
        本站该分支 {branchMembers} 台，解除后余 {branchRemaining} 台。
        {branchRemaining === 0 && (fixed ? "固定节点保留。" : "该成员分支将不再显示。")}
      </p>
      {lineMembers !== undefined && (
        <p>
          本站整条线路 {lineMembers} 台，解除后余 {lineRemaining} 台。
          {lineRemaining === 0
            ? "线路将退出成员目录，已登记的线路档案与历版保留，可在“无成员线路档案”按原名查阅。"
            : "线路及其余成员保留。"}
        </p>
      )}
      <p>仅解除这一台设备的厂站归属。保留设备台账、模型分类绑定、位置标注与锁、线路资料及归属历史。</p>
    </div>
  );
}

export function ReleaseDialog({
  focusTrigger,
  item,
  ledger,
  reportEdit,
  close,
  saved,
}: {
  item: Asset;
  ledger: Asset[];
  focusTrigger: (event: Event) => void;
  reportEdit: (notice?: string) => void;
  close: (reload: boolean) => void;
  saved: (expected: ReleaseExpected) => void;
}) {
  const { station, role } = useStation();
  const reasonId = useId();
  const eligible = role === "operator" && station.id === item.stationId && !releaseUnavailable(item);
  const impact = useResource<ReleaseImpact>(
    role,
    eligible ? `${assignmentPath(item)}/impact` : null,
    String(item.plantAssignment?.version),
  );
  const current = eligible && impact.data && matchesImpact(impact.data, item, ledger) ? impact.data : undefined;
  const [input, setInput] = useState("");
  const reason = releaseReason(input);
  const [confirmed, confirm] = useState(false);
  const { busy, failure, execute } = useOperation();
  const { confirmDiscard, discardDialog } = useDiscardChanges(
    !!input || confirmed,
    failure ? "关闭后将刷新清单，请按原号核对归属历史，勿重复提交。" : "离开将丢失尚未提交的解除原因及确认。",
  );
  useLayoutEffect(() => {
    reportEdit(busy ? "正在核对归属解除结果，请稍候。" : "请先确认或取消解除厂站归属。");
    return () => reportEdit();
  }, [busy, reportEdit]);
  const loading = eligible && impact.data === undefined && !impact.error;
  const refresh = !!failure || (!loading && !current);
  function cancel() {
    if (!busy) confirmDiscard(() => close(refresh));
  }
  return (
    <Dialog open onOpenChange={(open) => !open && cancel()}>
      <DialogContent
        showCloseButton={!busy}
        onCloseAutoFocus={focusTrigger}
        className="max-h-[90dvh] grid-cols-1 overflow-y-auto sm:max-w-xl"
      >
        <DialogHeader>
          <DialogTitle>解除厂站归属</DialogTitle>
          <DialogDescription className="wrap-anywhere">
            {station.name} · {station.id} · {item.name} · {item.id}
          </DialogDescription>
        </DialogHeader>
        {loading && <Pending {...impact} />}
        {!loading && !current && (
          <p role="alert" className="text-destructive text-sm">
            未能核对本站设备、原归属和整站成员，暂不能解除。请关闭并刷新清单，确认服务支持归属核对。
          </p>
        )}
        {current && (
          <>
            <ReleaseSummary expected={current.expected} />
            <fieldset disabled={busy || !!failure} className="min-w-0 space-y-3 text-sm">
              <label htmlFor={reasonId} className="block space-y-1">
                解除原因（必填，单行 1 至 200 字）
                <Input
                  id={reasonId}
                  required
                  autoComplete="off"
                  value={input}
                  aria-invalid={!!input && !reason}
                  onChange={(event) => {
                    setInput(event.target.value);
                    confirm(false);
                  }}
                />
              </label>
              {input && !reason && <p role="alert">请输入 1 至 200 个可显示字符，不能以 =、+、-、@ 开头。</p>}
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  disabled={!reason}
                  checked={confirmed}
                  onChange={(event) => confirm(event.target.checked)}
                />
                已核对设备、归属版本、成员变化和去向，确认只解除该台归属
              </label>
            </fieldset>
          </>
        )}
        {failure && (
          <p role="alert" className="text-destructive text-sm">
            {failure.conflict ? failure.message : "解除结果尚未核清。"} 请关闭并刷新，按原号核对归属历史，勿重复提交。
          </p>
        )}
        <DialogFooter>
          <Button type="button" variant="outline" disabled={busy} onClick={cancel}>
            {refresh ? "关闭并刷新" : "取消"}
          </Button>
          <Button
            type="button"
            disabled={!current || !confirmed || !reason || busy || !!failure}
            onClick={() => {
              if (!current || !confirmed || !reason || busy || failure) return;
              void execute((signal) => releaseAssignment(role, item, current, reason, signal), saved);
            }}
          >
            {busy ? "正在提交并核对…" : "确认解除归属"}
          </Button>
        </DialogFooter>
      </DialogContent>
      {discardDialog}
    </Dialog>
  );
}
