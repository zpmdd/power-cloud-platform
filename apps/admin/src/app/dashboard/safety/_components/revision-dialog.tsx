import { type FormEvent, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useOperation } from "@/hooks/use-resource";
import { jsonRequest } from "@/lib/api";

import { useStation } from "../../_components/scope";
import { Failure } from "../../_components/state";
import { AssignmentFields, PlanFields, ReturnReason } from "./record-fields";
import { HazardSource, Status } from "./records";
import {
  assignmentFields,
  canRevise,
  type DialogProps,
  isInspection,
  kindOf,
  planFields,
  revisionTitle,
  type SafetyRecord,
  type Snapshot,
  safetyPath,
} from "./safety";

type Props = DialogProps & { row: SafetyRecord; back: () => void };

export function RevisionDialog({ row, back, saved, close, refresh }: Props) {
  const { station, role } = useStation();
  const { busy, failure, execute } = useOperation();
  const check = isInspection(row);
  const [due, setDue] = useState(check ? "" : row.dueDate);
  const [invalid, setInvalid] = useState("");
  const blocked = busy || Boolean(failure?.conflict) || !canRevise(role, row) || row.stationId !== station.id;
  const badDate = !check && Boolean(due) && due < row.foundDate;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (blocked || badDate) return;
    const form = new FormData(event.currentTarget);
    const reason = String(form.get("reason") ?? "").trim();
    if (!reason) {
      setInvalid("请填写变更原因，不能只输入空格。");
      return;
    }
    const current: Snapshot = row;
    const changes: Snapshot = {};
    for (const key of check ? planFields : assignmentFields) {
      const value = String(form.get(key) ?? "").trim();
      if (!value && key !== "project" && key !== "inspector") {
        setInvalid("必填字段不能为空或只含空格。");
        return;
      }
      if (value !== (current[key] ?? "")) changes[key] = value;
    }
    if (!Object.keys(changes).length) {
      setInvalid(check ? "请至少修改一项检查计划内容。" : "请调整整改责任人或整改期限。");
      return;
    }
    setInvalid("");
    const path = safetyPath(station.id, `${kindOf(row)}/${encodeURIComponent(row.id)}`);
    void execute(
      (signal) =>
        jsonRequest<SafetyRecord>(role, path, signal, {
          method: "PUT",
          body: { ...changes, version: row.version, reason },
        }),
      (next) => saved(next, check ? "检查计划已修改" : "整改安排已调整"),
    );
  }

  return (
    <Dialog
      open
      onOpenChange={(value) => {
        if (!value && !busy) close();
      }}
    >
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg" showCloseButton={!busy}>
        <DialogHeader className="min-w-0 pr-6">
          <DialogTitle className="flex flex-wrap items-center gap-2">
            {revisionTitle(row)}
            <Status row={row} />
          </DialogTitle>
          <DialogDescription className="text-xs [overflow-wrap:anywhere]">
            {station.name} · #{check ? row.id.slice(0, 8) : row.id} · V{row.version} · 仅填写虚构演示信息
          </DialogDescription>
        </DialogHeader>
        {!check && (
          <div className="bg-muted/50 min-w-0 space-y-1 rounded-lg p-3 text-[0.8125rem] [overflow-wrap:anywhere]">
            <p className="font-medium whitespace-pre-wrap">{row.description}</p>
            <p className="text-muted-foreground">
              {row.location} · 发现于 {row.foundDate}
            </p>
            <HazardSource inspectionId={row.inspectionId} />
            <p>
              调整前 · 责任人 {row.owner} · 整改期限 {row.dueDate}
            </p>
          </div>
        )}
        {!check && <ReturnReason hazard={row} />}
        <form id="safety-revise" className="min-w-0 space-y-3" onSubmit={submit} onInput={() => setInvalid("")}>
          <fieldset className="grid min-w-0 gap-4 sm:grid-cols-2" disabled={blocked}>
            {check ? (
              <PlanFields plan={row} />
            ) : (
              <AssignmentFields owner={row.owner} due={due} changeDue={setDue} foundDate={row.foundDate} />
            )}
            <div className="min-w-0 space-y-2 sm:col-span-2">
              <Label htmlFor="safety-reason">变更原因（必填）</Label>
              <Textarea
                id="safety-reason"
                name="reason"
                required
                maxLength={1000}
                placeholder={check ? "请说明修改检查计划的原因" : "请说明调整责任人或期限的原因"}
              />
              <p className="text-muted-foreground text-xs">保存后状态不变，变更前后的内容和原因可在处理记录中查看。</p>
            </div>
          </fieldset>
          {invalid && (
            <p role="alert" className="text-destructive text-sm">
              {invalid}
            </p>
          )}
          <Failure failure={failure} onRefresh={refresh} />
        </form>
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={failure?.conflict ? close : back}>
            {failure?.conflict ? "关闭" : "返回详情"}
          </Button>
          <Button type="submit" form="safety-revise" disabled={blocked || badDate}>
            {busy ? "保存中…" : "保存变更"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
