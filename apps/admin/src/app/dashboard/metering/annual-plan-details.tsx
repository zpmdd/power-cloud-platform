import { useState } from "react";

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
import { type PlanLine, type PlanNote, planCells, planHeaders, planTypes } from "./plan-rows";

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
  const headers = [...planHeaders.slice(0, 3), ...planHeaders.slice(4), planHeaders[3]];
  const cells = planCells(line, label);
  const values = [...cells.slice(0, 3), ...cells.slice(4), cells[3]];
  const displayedNote = annualNote ? (annualNote.note ?? "未提供") : "当前服务未提供年度备注";
  const [editing, setEditing] = useState(false);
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
          <DialogTitle>{editing ? "编辑年度备注" : "查看发电计划"}</DialogTitle>
          <DialogDescription>合计只含已建计划，未建月份显示为 —。</DialogDescription>
        </DialogHeader>
        <dl className="grid gap-4 py-2 text-sm tabular-nums sm:grid-cols-2">
          {headers.map((name, index) => (
            <div key={name} className="grid grid-cols-[7rem_minmax(0,1fr)] gap-2">
              <dt className="text-muted-foreground text-right">{name}</dt>
              <dd className="wrap-anywhere">{values[index] || "—"}</dd>
            </div>
          ))}
          <div className="grid grid-cols-[7rem_minmax(0,1fr)] gap-2 sm:col-span-2">
            <dt className="text-muted-foreground text-right">备注</dt>
            <dd className="wrap-anywhere whitespace-pre-wrap">
              {editing ? (
                <>
                  <Textarea
                    aria-label="年度备注"
                    placeholder="选填，仅适用于本电站、本年度和本计划类型"
                    maxLength={1000}
                    value={value}
                    disabled={busy}
                    onChange={(event) => setValue(event.target.value)}
                  />
                  <p className="text-muted-foreground mt-2 text-xs">
                    最多 1000 字，留空保存后显示未提供。仅更新年度备注，保留历史版本。
                  </p>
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
