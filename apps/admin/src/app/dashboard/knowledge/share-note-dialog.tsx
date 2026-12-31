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
import { Textarea } from "@/components/ui/textarea";
import { useOperation } from "@/hooks/use-resource";
import { ApiError, jsonRequest } from "@/lib/api";
import { trimFormText } from "@/lib/service-text";

import { useDiscardChanges } from "../_components/discard-changes";
import { restoreButtonFocus } from "../_components/return-focus";
import { useScopeChangeNotice, useStation } from "../_components/scope";
import { Failure, Pending } from "../_components/state";
import { type KnowledgeCase, sourceLabel } from "./case-info";
import { matchesNotes, noteReference, type ShareNotes, useShareNotes } from "./share-notes";

export function ShareNoteDialog({
  row,
  trigger,
  close,
}: {
  row: KnowledgeCase;
  trigger: HTMLButtonElement;
  close: () => void;
}) {
  const { role } = useStation();
  const { path, current, error, reload } = useShareNotes(row);
  const { busy, failure, execute } = useOperation();
  const noteId = useId();
  const reasonId = useId();
  const [draft, setDraft] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const original = current?.note ?? "";
  const value = draft ?? original;
  const note = trimFormText(value);
  const why = trimFormText(reason);
  const dirty = value !== original || !!reason || confirmed;
  const { confirmDiscard, discardDialog } = useDiscardChanges(dirty, "关闭将清除本次填写的共享说明和变更原因。");
  useScopeChangeNotice(busy || dirty ? "请先完成共享说明修改或关闭编辑窗。" : undefined, {
    month: true,
    navigation: true,
  });
  const ready = !!note && note !== original && !!why && confirmed && !busy && !failure;
  function cancel() {
    if (!busy) confirmDiscard(close);
  }
  function save() {
    if (!ready || !path || !current) return;
    const body = { ...noteReference(row), noteVersion: current.noteVersion, note, reason: why, confirmed };
    void execute(
      async (signal) => {
        const saved = await jsonRequest<ShareNotes>(role, path, signal, { method: "POST", body });
        if (
          !matchesNotes(row, saved) ||
          saved.noteVersion !== current.noteVersion + 1 ||
          saved.note !== note ||
          saved.revisions[0]?.previousNote !== current.note ||
          saved.revisions[0].reason !== why ||
          saved.revisions[0].shareVersion !== row.version ||
          saved.revisions[0].categoryVersion !== row.categoryVersion
        ) {
          throw new ApiError("共享说明回读与本次修改不一致。", 409);
        }
        return saved.noteVersion;
      },
      (version) => {
        toast.success(`共享说明已保存 · V${version}`);
        close();
      },
    );
  }
  return (
    <Dialog open onOpenChange={(open) => !open && cancel()}>
      <DialogContent
        className="sm:max-w-xl"
        showCloseButton={!busy}
        onCloseAutoFocus={(event) => restoreButtonFocus(trigger, event)}
      >
        <DialogHeader>
          <DialogTitle>修改共享说明</DialogTitle>
          <DialogDescription className="wrap-anywhere">
            说明仅限本站管理查阅，不改变共享状态、案例正文或原单。
          </DialogDescription>
        </DialogHeader>
        <div className="bg-muted space-y-1 rounded-md p-3 text-sm wrap-anywhere">
          <p className="font-medium">
            {row.deviceName} · {row.categoryName}
          </p>
          <p>
            {sourceLabel(row)} · 案例编号 {row.id}
          </p>
          <p>
            {row.shared ? "已共享" : "未共享"} · 共享 V{row.version}
          </p>
          {current &&
            (current.note ? (
              <details>
                <summary className="text-primary w-fit cursor-pointer">原说明 · V{current.noteVersion}</summary>
                <p className="mt-2 whitespace-pre-wrap">{current.note}</p>
              </details>
            ) : (
              <p>原说明 · V{current.noteVersion} · 未登记</p>
            ))}
        </div>
        {!current && <Pending error={error} reload={reload} />}
        {current && (
          <>
            <form
              id={`${noteId}-form`}
              className="space-y-4 text-sm"
              onSubmit={(event) => {
                event.preventDefault();
                save();
              }}
            >
              <label className="grid gap-2" htmlFor={noteId}>
                共享说明（必填）
                <Textarea
                  id={noteId}
                  required
                  maxLength={1000}
                  value={value}
                  disabled={busy}
                  onChange={(event) => {
                    setDraft(event.target.value);
                    setConfirmed(false);
                  }}
                />
              </label>
              <label className="grid gap-2" htmlFor={reasonId}>
                变更原因（必填）
                <Textarea
                  id={reasonId}
                  required
                  maxLength={1000}
                  value={reason}
                  disabled={busy}
                  onChange={(event) => {
                    setReason(event.target.value);
                    setConfirmed(false);
                  }}
                />
              </label>
              <label className="flex items-start gap-2">
                <input
                  type="checkbox"
                  className="mt-1 size-4 shrink-0 accent-(--series-primary)"
                  checked={confirmed}
                  disabled={busy}
                  onChange={(event) => setConfirmed(event.target.checked)}
                />
                已核对案例和原说明，确认仅修改本站共享说明
              </label>
              <Failure failure={failure} />
              {failure && <p>请先保留输入，关闭后刷新列表并核对说明修订记录。不会自动重发。</p>}
            </form>
            <DialogFooter>
              <Button type="button" variant="outline" disabled={busy} onClick={cancel}>
                取消
              </Button>
              <Button type="submit" form={`${noteId}-form`} disabled={!ready}>
                {busy ? "正在保存…" : "保存说明"}
              </Button>
            </DialogFooter>
          </>
        )}
        {discardDialog}
      </DialogContent>
    </Dialog>
  );
}
