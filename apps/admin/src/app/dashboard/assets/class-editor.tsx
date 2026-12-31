import { useId, useState } from "react";

import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useOperation } from "@/hooks/use-resource";
import { ApiError, jsonRequest, stationPath } from "@/lib/api";
import type { Role } from "@/lib/power";

import { useDiscardChanges } from "../_components/discard-changes";
import { restoreButtonFocus } from "../_components/return-focus";
import { useScopeChangeNotice, useStation } from "../_components/scope";
import { Failure } from "../_components/state";
import { resumeTaskFocus } from "../tasks/_components/task-focus";
import {
  type ClassChange,
  type ClassNode,
  type ClassRevision,
  classBody,
  classLabels,
  classReceipt,
  classText,
  sameClassName,
  trimClassText,
  validCatalog,
  validClassHistory,
  versioned,
} from "./class-catalog";
import { ClassReview } from "./class-history";
import { ClassPicker } from "./class-picker";

type SaveResult = { kind: "saved"; rows: ClassNode[]; id: string } | { kind: "conflict" | "unknown"; message: string };

async function saveClass(
  role: Role,
  catalog: ClassNode[],
  change: ClassChange,
  signal: AbortSignal,
): Promise<SaveResult> {
  const { parent, original, reason } = change;
  const base = stationPath(parent.stationId, "assets/model-classes");
  const path = original ? `${base}/${encodeURIComponent(original.id)}` : base;
  const unknown = { kind: "unknown", message: "保存结果尚未确认，已暂停提交。请先核对最新目录和分组历史。" } as const;
  let receipt: ClassNode;
  try {
    receipt = await jsonRequest<ClassNode>(role, path, signal, {
      method: original ? "PUT" : "POST",
      body: classBody(change),
    });
  } catch (error) {
    if (signal.aborted) throw error;
    if (error instanceof ApiError && error.status >= 400 && error.status < 500 && error.status !== 408) {
      if (error.status === 409) return { kind: "conflict", message: error.message };
      throw error;
    }
    return unknown;
  }
  if (!classReceipt(receipt, catalog, change)) return unknown;
  // 新编号由服务分配。读回目录及当次修订前，不把一条孤立的回执当作成功。
  try {
    const rows = await jsonRequest<ClassNode[]>(role, base, signal);
    if (
      !validCatalog(
        rows,
        parent.stationId,
        catalog.filter((r) => !r.parentId),
      ) ||
      !versioned(rows)
    )
      return unknown;
    const group = rows.find((row) => row.id === receipt.id);
    if (!group || !classReceipt(group, catalog, change)) return unknown;
    const history = await jsonRequest<ClassRevision[]>(role, `${base}/${encodeURIComponent(group.id)}/history`, signal);
    if (
      !validClassHistory(history, group) ||
      history[0].catalogVersion !== receipt.catalogVersion ||
      history[0].reason !== reason ||
      history[0].previousName !== (original?.name ?? null)
    )
      return unknown;
    return { kind: "saved", rows, id: group.id };
  } catch (error) {
    if (signal.aborted) throw error;
    return unknown;
  }
}

export function ClassSummary({
  id,
  parentName,
  original,
  review,
}: {
  id: string;
  parentName: string;
  original?: ClassNode;
  review?: Pick<ClassChange, "name" | "reason">;
}) {
  return (
    <dl
      id={id}
      className="bg-muted/40 [&>dt]:text-muted-foreground grid min-w-0 grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-2 rounded-lg p-3 wrap-anywhere [&>dd]:whitespace-pre-wrap"
    >
      <dt>上级通用分类</dt>
      <dd>{parentName}</dd>
      {original && (
        <>
          <dt>分组编号</dt>
          <dd>
            {original.id} · <span className="whitespace-nowrap">V{original.version}</span>
          </dd>
          <dt>原名称</dt>
          <dd>{original.name}</dd>
        </>
      )}
      {review && (
        <>
          <dt>{original ? "新名称" : "分组名称"}</dt>
          <dd className="font-medium">{review.name}</dd>
          <dt>变更原因</dt>
          <dd>{review.reason}</dd>
          <dt>生效范围</dt>
          <dd>
            {original
              ? "清单与统计将使用新名称。编号、已绑定设备和绑定版本不变。"
              : "新组没有设备，需另行绑定。现有设备归属不变。"}
          </dd>
        </>
      )}
    </dl>
  );
}

export function ClassEditor({
  trigger,
  initial,
  parentId,
  renameId,
  close,
  saved,
}: {
  trigger: HTMLButtonElement;
  initial: ClassNode[];
  parentId: string;
  renameId?: string;
  close: (reload: boolean) => void;
  saved: (rows: ClassNode[], id: string) => void;
}) {
  const { station, role } = useStation();
  const summaryId = useId();
  const [catalog, setCatalog] = useState(initial);
  const original = renameId ? catalog.find((r) => r.id === renameId) : undefined;
  const [root, setRoot] = useState(parentId);
  const [name, setName] = useState(original?.name ?? "");
  const [reason, setReason] = useState("");
  const [preview, setPreview] = useState(false);
  const [issue, setIssue] = useState<Exclude<SaveResult, { kind: "saved" }>>();
  const { execute, busy, failure } = useOperation();
  const roots = catalog.filter((r) => r.parentId === null);
  const parent = roots.find((r) => r.id === root);
  const title = renameId ? "分组改名" : "新增分组";
  const confirmLabel = renameId ? "确认改名" : "确认新增";
  const dirty = !!issue || root !== parentId || name !== (original?.name ?? "") || reason !== "";
  const { confirmDiscard, discardDialog } = useDiscardChanges(
    dirty,
    issue
      ? "请先核对最新目录和分组历史。放弃后会清除本次输入并刷新目录，已写入的记录不会撤销。"
      : "将清除尚未保存的分组名称和原因。",
  );
  useScopeChangeNotice(dirty || busy ? "请先完成或取消模型分组编辑。" : undefined, { navigation: true });
  const label = trimClassText(name);
  const why = trimClassText(reason);
  let nameError = "";
  if (!classText(label, 40)) nameError = "请输入 1 至 40 个可见字符，避免控制字符。";
  else if (original?.name === label) nameError = "请填写不同的分组名称。";
  else if (parent && sameClassName(catalog, parent.type, label, renameId)) nameError = "本站同类型下已有同名分类。";
  const invalidReason = !classText(why, 200);
  const change =
    parent &&
    parent.stationId === station.id &&
    !nameError &&
    !invalidReason &&
    (!renameId || (original?.custom && original.parentId === root))
      ? { parent, original, name: label, reason: why }
      : undefined;

  function dismiss() {
    if (!busy) confirmDiscard(() => close(!!issue || catalog !== initial));
  }

  function submit() {
    if (!change || !preview || role !== "operator" || busy || issue) return;
    void execute(
      (signal) => saveClass(role, catalog, change, signal),
      (result) => {
        if (result.kind !== "saved") {
          setIssue(result);
          return;
        }
        toast.success(original ? "分组已改名，设备归属保持不变。" : "已新增分组，可从同类型设备中选择绑定。");
        saved(result.rows, result.id);
      },
    );
  }

  return (
    <Dialog open onOpenChange={(value) => !value && dismiss()}>
      <DialogContent
        className="max-h-[90dvh] grid-cols-1 overflow-y-auto sm:max-w-lg"
        showCloseButton={!busy}
        onCloseAutoFocus={(event) => restoreButtonFocus(trigger, event)}
      >
        <DialogHeader>
          <DialogTitle
            ref={preview ? resumeTaskFocus : undefined}
            tabIndex={-1}
            aria-describedby={preview && change ? summaryId : undefined}
            className="focus-visible:outline-ring focus-visible:outline-2 focus-visible:outline-offset-2"
          >
            {title}
            {preview && " · 核对影响"}
          </DialogTitle>
          <DialogDescription>
            {station.name} · 目录 V{catalog[0].catalogVersion} · 仅填写虚构资料
          </DialogDescription>
        </DialogHeader>
        <div className="min-w-0 space-y-4">
          {parent && (original || preview) && (
            <ClassSummary
              id={summaryId}
              parentName={classLabels(catalog)(parent)}
              original={original}
              review={preview ? change : undefined}
            />
          )}
          {!preview && (
            <>
              {!renameId && (
                <div className="space-y-1.5">
                  <Label htmlFor="class-root">上级通用分类</Label>
                  <ClassPicker
                    id="class-root"
                    label="上级通用分类"
                    catalog={catalog}
                    options={roots}
                    value={root}
                    change={setRoot}
                    placeholder="选择设备类型根分类"
                  />
                </div>
              )}
              <div className="space-y-1.5">
                <Label htmlFor="class-name">{original ? "新名称" : "分组名称"}</Label>
                <Input
                  ref={resumeTaskFocus}
                  id="class-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="同类型下名称唯一，最多 40 字"
                  aria-invalid={!!name && !!nameError && name !== original?.name}
                />
                {name && nameError && name !== original?.name && (
                  <p role="alert" className="text-destructive text-sm">
                    {nameError}
                  </p>
                )}
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="class-reason">变更原因</Label>
                <Textarea
                  id="class-reason"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="必填，最多 200 字"
                  aria-invalid={!!reason && invalidReason}
                />
                {reason && invalidReason && (
                  <p role="alert" className="text-destructive text-sm">
                    请输入 1 至 200 字的有效原因，不含换行或控制字符。
                  </p>
                )}
              </div>
            </>
          )}
          {preview && <Failure failure={failure} />}
          {issue && change && (
            <>
              <p role="alert" className="text-destructive text-sm">
                {issue.message}
              </p>
              <ClassReview
                initial={catalog}
                change={change}
                rebase={
                  issue.kind === "conflict"
                    ? (rows) => {
                        setCatalog(rows);
                        setIssue(undefined);
                        setPreview(false);
                      }
                    : undefined
                }
              />
            </>
          )}
        </div>
        <DialogFooter className="flex-wrap">
          <Button type="button" variant="outline" onClick={dismiss} disabled={busy}>
            {issue ? "关闭并刷新" : "取消"}
          </Button>
          {!issue &&
            (preview ? (
              <>
                <Button type="button" variant="outline" onClick={() => setPreview(false)} disabled={busy}>
                  返回修改
                </Button>
                <Button type="button" disabled={busy || !change} onClick={submit}>
                  {busy ? "正在保存…" : confirmLabel}
                </Button>
              </>
            ) : (
              <Button type="button" disabled={!change} onClick={() => setPreview(true)}>
                核对影响
              </Button>
            ))}
        </DialogFooter>
      </DialogContent>
      {discardDialog}
    </Dialog>
  );
}
