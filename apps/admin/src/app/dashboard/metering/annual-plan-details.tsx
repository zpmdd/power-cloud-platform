import { useLayoutEffect, useRef, useState } from "react";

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
import { ApiError, jsonRequest, stationPath } from "@/lib/api";
import { trimFormText } from "@/lib/service-text";

import { useScopeChangeNotice, useStation } from "../_components/scope";
import { Failure } from "../_components/state";
import { decimal } from "./metering";
import { type PlanLine, type PlanNote, planTypes } from "./plan-rows";

type Props = {
  line: PlanLine;
  label: string;
  editable: boolean;
  close: () => void;
  reload: () => void;
};

export function AnnualPlanDetails({ line, label, editable, close, reload }: Props) {
  const { role } = useStation();
  const { site, year, kind, annualNote } = line;
  const displayedNote = annualNote ? (annualNote.note ?? "未提供") : "当前服务未提供年度备注";
  const [editing, setEditing] = useState(false);
  const noteInput = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    if (editing) noteInput.current?.focus();
  }, [editing]);
  const [value, setValue] = useState(annualNote?.note ?? "");
  const { busy, failure, execute } = useOperation();
  const note = trimFormText(value) || null;
  const dirty = editing && note !== annualNote?.note;
  useScopeChangeNotice(dirty || busy ? "请先保存或取消年度备注。" : undefined, { navigation: true, month: true });

  function save() {
    if (!editable || !annualNote || !dirty || busy || failure?.conflict) return;
    const path = stationPath(site.id, `metering/annual-plans/${year}/${kind}/note`);
    void execute(
      async (signal) => {
        const saved = await jsonRequest<(PlanNote & { stationId: string; year: string; kind: string }) | null>(
          role,
          path,
          signal,
          {
            method: "PUT",
            body: { version: annualNote.version, note },
          },
        );
        if (
          saved?.stationId !== site.id ||
          saved.year !== year ||
          saved.kind !== kind ||
          saved.version !== annualNote.version + 1 ||
          saved.note !== note
        )
          throw new ApiError("年度备注回执与计划不符，请刷新后核对。", 409);
      },
      () => {
        toast.success(`${year} 年${planTypes[kind]}备注已保存`);
        reload();
      },
    );
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
    >
      <DialogContent
        className="max-h-[90dvh] overflow-y-auto sm:max-w-3xl"
        showCloseButton={!busy}
        onInteractOutside={(event) => {
          if (dirty) event.preventDefault();
        }}
      >
        <DialogHeader>
          <DialogTitle>{editing ? "编辑年度备注" : "年度计划详情"}</DialogTitle>
          <DialogDescription className="wrap-anywhere">
            {label} · {year} 年 · {planTypes[kind]}（万 kWh）
          </DialogDescription>
        </DialogHeader>
        <dl className="grid gap-x-5 text-sm tabular-nums min-[420px]:grid-cols-2 sm:grid-cols-3">
          {line.months.map(({ month, kwh }) => (
            <div key={month} className="flex min-w-0 items-baseline justify-between gap-2 border-b py-2">
              <dt className="text-muted-foreground shrink-0">{Number(month.slice(5))} 月</dt>
              <dd className="text-right wrap-anywhere">{decimal(kwh, "万 kWh") || "—"}</dd>
            </div>
          ))}
          <div className="col-span-full flex justify-between gap-2 py-3 font-semibold">
            <dt>已建计划合计</dt>
            <dd>{decimal(line.total, "万 kWh") || "—"}</dd>
          </div>
          <div className="col-span-full grid min-w-0 gap-2 border-t pt-3">
            <dt className="text-muted-foreground">年度备注</dt>
            <dd className="wrap-anywhere whitespace-pre-wrap">
              {editing ? (
                <>
                  <Textarea
                    ref={noteInput}
                    aria-label="年度备注"
                    placeholder="选填，最多 1000 字"
                    maxLength={1000}
                    value={value}
                    disabled={busy}
                    onChange={(event) => setValue(event.target.value)}
                  />
                  {dirty && !note && (
                    <p className="text-destructive mt-2 text-sm">保存将清空本项年度备注，历史版本保留。</p>
                  )}
                </>
              ) : (
                displayedNote
              )}
            </dd>
          </div>
        </dl>
        <Failure failure={failure} onRefresh={reload} />
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={close}>
            {editing ? "取消" : "关闭"}
          </Button>
          {editing ? (
            <Button disabled={!dirty || busy || failure?.conflict} onClick={save}>
              {busy ? "正在保存…" : "保存年度备注"}
            </Button>
          ) : (
            editable &&
            annualNote && (
              <Button onClick={() => setEditing(true)}>{annualNote.note ? "修改年度备注" : "填写年度备注"}</Button>
            )
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
