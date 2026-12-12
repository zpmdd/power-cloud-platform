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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useOperation, useResource } from "@/hooks/use-resource";
import { jsonRequest, stationPath } from "@/lib/api";
import { monthLabel, number, roles, timestamp } from "@/lib/power";

import { useStation } from "../_components/scope";
import { Failure, Pending } from "../_components/state";
import { type Detail, type Item, kinds, parseFen, statuses, yuan } from "./assessments";

export type Selection = { items: Item[] } | { id: string; month: string };

function RecordDetails({ record }: { record: Detail }) {
  return (
    <div className="space-y-4">
      <dl className="bg-muted/60 grid grid-cols-2 gap-3 rounded-lg p-3 text-[0.8125rem] tabular-nums">
        {[
          ["考核项", record.itemName],
          ["考核值", `${number(record.value)} ${record.unit}`],
          [`${kinds[record.kind]}金额`, `${yuan(record.amountFen)} 元`],
          ["处理状态", statuses[record.status]],
        ].map(([title, value]) => (
          <div key={title}>
            <dt className="text-muted-foreground text-xs">{title}</dt>
            <dd className="mt-1 font-medium">{value}</dd>
          </div>
        ))}
      </dl>
      <div>
        <h3 className="font-medium">处理记录</h3>
        <ol className="divide-y">
          {record.history.map((event) => (
            <li key={event.version} className="space-y-1.5 py-3 last:pb-0">
              <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                <span className="text-(--series-primary)">{event.action === "register" ? "登记" : "确认处理"}</span>
                <span className="text-muted-foreground text-xs tabular-nums">
                  {roles[event.role].name} · {timestamp(event.at)} · V{event.version}
                </span>
              </div>
              <p className="[overflow-wrap:anywhere] whitespace-pre-wrap">{event.note}</p>
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}

export function AssessmentDialog({
  selection,
  close,
  refresh,
}: {
  selection: Selection;
  close: () => void;
  refresh: () => void;
}) {
  const { role, station, month } = useStation();
  const base = stationPath(station.id, "assessments");
  const path = "id" in selection ? `${base}/${encodeURIComponent(selection.id)}` : null;
  const detail = useResource<Detail>(role, path);
  const { busy, failure, execute } = useOperation();
  const [itemId, setItemId] = useState("");
  const [kind, setKind] = useState("");
  const [value, setValue] = useState("");
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");

  const register = "items" in selection && role === "operator";
  const confirm = detail.data?.status === "pending" && role === "reviewer";
  const amountFen = parseFen(amount);
  const validValue = /^[1-9]\d{0,8}$/.test(value);
  const validEntry = register && itemId && kind && validValue && amountFen !== null;
  const ready = (validEntry || confirm) && Boolean(note.trim()) && !busy && !failure?.conflict;
  const submitLabel = register ? "保存登记" : "确认处理";
  const item = register ? selection.items.find((option) => option.id === itemId) : undefined;

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
    >
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md" showCloseButton={!busy}>
        <DialogHeader>
          <DialogTitle>{register ? "登记奖惩" : "考核明细"}</DialogTitle>
          <DialogDescription>
            {station.name} · {monthLabel("month" in selection ? selection.month : month)} · 本机虚构台账
          </DialogDescription>
        </DialogHeader>
        {path && !detail.data && <Pending {...detail} />}
        {detail.data && <RecordDetails record={detail.data} />}
        {(register || confirm) && (
          <form
            id="assessment-write"
            className="space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              if (!ready) return;
              const body = register
                ? { month, itemId, kind, value: Number(value), amountFen, note: note.trim() }
                : { version: detail.data?.version, note: note.trim() };
              void execute(
                (signal) =>
                  jsonRequest<Detail>(role, register ? base : `${path}/confirm`, signal, { method: "POST", body }),
                (saved) => {
                  if (register) close();
                  else detail.replace(saved);
                  refresh();
                  toast.success(register ? "已登记，待审核员确认" : "已确认处理", {
                    description: `${saved.itemName} · ${kinds[saved.kind]} ${yuan(saved.amountFen)} 元`,
                  });
                },
              );
            }}
          >
            {register && (
              <>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-2">
                    <Label htmlFor="assessment-item">考核项</Label>
                    <Select required disabled={busy} value={itemId} onValueChange={setItemId}>
                      <SelectTrigger id="assessment-item" className="w-full">
                        <SelectValue placeholder="选择考核项" />
                      </SelectTrigger>
                      <SelectContent position="popper">
                        {selection.items.map((option) => (
                          <SelectItem key={option.id} value={option.id}>
                            {option.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="assessment-kind">奖惩类型</Label>
                    <Select required disabled={busy} value={kind} onValueChange={setKind}>
                      <SelectTrigger id="assessment-kind" className="w-full">
                        <SelectValue placeholder="选择类型" />
                      </SelectTrigger>
                      <SelectContent position="popper">
                        {Object.entries(kinds).map(([key, name]) => (
                          <SelectItem key={key} value={key}>
                            {name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="assessment-value">考核值{item && `（${item.unit}）`}</Label>
                  <Input
                    id="assessment-value"
                    required
                    disabled={busy}
                    inputMode="numeric"
                    value={value}
                    placeholder="输入正整数"
                    aria-invalid={Boolean(value) && !validValue}
                    onChange={(event) => setValue(event.target.value)}
                  />
                  {value && !validValue && <p className="text-destructive text-xs">请输入 1 至 999,999,999 的整数。</p>}
                </div>
                <div className="space-y-2">
                  <Label htmlFor="assessment-amount">金额（元）</Label>
                  <Input
                    id="assessment-amount"
                    required
                    disabled={busy}
                    inputMode="decimal"
                    value={amount}
                    placeholder="0.00"
                    aria-invalid={Boolean(amount) && amountFen === null}
                    aria-describedby="assessment-amount-hint"
                    onChange={(event) => setAmount(event.target.value)}
                  />
                  <p
                    id="assessment-amount-hint"
                    className={
                      amount && amountFen === null ? "text-destructive text-xs" : "text-muted-foreground text-xs"
                    }
                  >
                    {amountFen === null
                      ? "请输入 0.01 至 9,999,999.99 元，最多两位小数。"
                      : `对应 ${number(amountFen)} 分，按登记金额保存。`}
                  </p>
                </div>
              </>
            )}
            <div className="space-y-2">
              <Label htmlFor="assessment-note">{register ? "登记说明" : "处理意见"}</Label>
              <Textarea
                id="assessment-note"
                required
                maxLength={1000}
                disabled={busy}
                value={note}
                placeholder={register ? "填写奖惩事由" : "填写核对结果，确认后无法重复处理"}
                onChange={(event) => setNote(event.target.value)}
              />
            </div>
            <Failure
              failure={failure}
              onRefresh={() => {
                close();
                refresh();
              }}
            />
          </form>
        )}
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={close}>
            {register ? "取消" : "关闭"}
          </Button>
          {(register || confirm) && (
            <Button type="submit" disabled={!ready} form="assessment-write">
              {busy ? "正在保存…" : submitLabel}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
