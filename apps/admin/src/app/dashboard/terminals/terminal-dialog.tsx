import { useState } from "react";

import { Info } from "lucide-react";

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
import { useOperation, useResource } from "@/hooks/use-resource";
import { jsonRequest, stationPath } from "@/lib/api";
import { timestamp } from "@/lib/power";

import { useStation } from "../_components/scope";
import { Failure, Pending } from "../_components/state";
import { RowInfo } from "../organization/list-tools";
import { BindingFields, BindingHistory } from "./binding";
import { type Panel, type Person, statusNames, type Terminal, taskNames } from "./terminal";

function Details({ record }: { record: Terminal }) {
  const fields = [
    ["终端编号", record.code],
    ["终端名称", record.name],
    ["任务类型", taskNames[record.taskType]],
    ["台账状态", `${statusNames[record.status]}（与在线情况无关）`],
    ["当前绑定", record.boundPerson === undefined ? "暂无绑定信息" : (record.boundPerson?.name ?? "未绑定")],
    ["备注", record.note || "未填写"],
    ["登记时间", timestamp(record.createdAt)],
    ["更新时间", timestamp(record.updatedAt)],
    ["档案版本", `V${record.version}`],
  ];
  return (
    <>
      {record.codeConflict && <p className="text-destructive">历史编号重复，维护编号后才能启用或绑定人员。</p>}
      <dl className="divide-y">
        {fields.map(([label, value]) => (
          <div key={label} className="grid grid-cols-[5rem_1fr] gap-3 py-2">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="min-w-0 [overflow-wrap:anywhere]">{value}</dd>
          </div>
        ))}
      </dl>
      {record.bindingHistory && <BindingHistory entries={record.bindingHistory} />}
    </>
  );
}

const codeRule = "编号在系统内唯一，保存为大写。以英文字母或数字开头，可含点、短横线和下划线。";

function Fields({ record, busy }: { record?: Terminal; busy: boolean }) {
  return (
    <fieldset disabled={busy} className="min-w-0 space-y-4">
      <div className="space-y-2">
        <div className="flex items-center gap-1">
          <Label htmlFor="terminal-code">终端编号</Label>
          <RowInfo label="终端编号规则" icon={<Info aria-hidden />}>
            {codeRule}
          </RowInfo>
        </div>
        <Input
          id="terminal-code"
          name="code"
          defaultValue={record?.code}
          required
          maxLength={40}
          aria-description={codeRule}
          placeholder="例如 PAD-001"
        />
        {record?.codeConflict && (
          <p className="text-destructive text-sm">历史编号重复。请换用唯一编号，原档案和绑定历史将保留。</p>
        )}
      </div>
      <div className="space-y-2">
        <Label htmlFor="terminal-name">终端名称</Label>
        <Input
          id="terminal-name"
          name="name"
          required
          defaultValue={record?.name}
          maxLength={60}
          placeholder="填写虚构的终端名称"
        />
      </div>
      <div className="space-y-2">
        <Label htmlFor="terminal-task">任务类型</Label>
        <Select name="taskType" defaultValue={record?.taskType ?? "inspection"} disabled={busy} required>
          <SelectTrigger id="terminal-task" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent position="popper">
            {Object.entries(taskNames).map(([key, label]) => (
              <SelectItem key={key} value={key}>
                {label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="space-y-2">
        <Label htmlFor="terminal-note">备注（选填）</Label>
        <Input
          id="terminal-note"
          name="note"
          defaultValue={record?.note}
          maxLength={200}
          placeholder="最多 200 字，不填写真实设备或人员信息"
        />
      </div>
    </fieldset>
  );
}

export function TerminalDialog({
  panel,
  close,
  refresh,
  saved,
}: {
  panel: Panel;
  close: () => void;
  refresh: () => void;
  saved: (record: Terminal) => void;
}) {
  const { role, station } = useStation();
  const root = stationPath(station.id, "terminals");
  const path = "id" in panel ? `${root}/${encodeURIComponent(panel.id)}` : null;
  const detail = useResource<Terminal>(role, path);
  const record = detail.data;
  const { busy, failure, execute } = useOperation();
  const [selected, choose] = useState<Person | null>();
  const target = panel.view === "status" && panel.row.status === "enabled" ? "disabled" : "enabled";
  const titles = {
    detail: "终端详情",
    create: "新增终端",
    edit: "维护终端",
    status: `确认${statusNames[target]}终端台账`,
    binding: "终端人员绑定",
  };
  const ready = !path || Boolean(record);
  const writable = role === "operator" && panel.view !== "detail";
  const showSubmit = writable && ready && (panel.view !== "binding" || selected !== undefined);
  const canSubmit = showSubmit && !busy && !failure?.conflict;
  let submitLabel = "保存档案";
  if (panel.view === "status") submitLabel = `确认${statusNames[target]}`;
  if (panel.view === "binding") {
    submitLabel = panel.row.boundPerson ? "确认换绑" : "确认绑定";
    if (selected === null) submitLabel = "确认解绑";
  }

  function submit(data: FormData) {
    if (!canSubmit) return;
    if (panel.view === "status" || panel.view === "binding") {
      const { row } = panel;
      const change = panel.view === "status" ? { status: target } : { personId: selected?.id ?? null };
      void execute(
        (signal) =>
          jsonRequest<Terminal>(role, `${root}/${encodeURIComponent(row.id)}/${panel.view}`, signal, {
            method: "PUT",
            body: { version: row.version, ...change, confirmed: true },
          }),
        saved,
      );
      return;
    }
    const fields = Object.fromEntries(data);
    void execute(
      (signal) =>
        jsonRequest<Terminal>(role, path ?? root, signal, {
          method: record ? "PUT" : "POST",
          body: record ? { ...fields, version: record.version } : fields,
        }),
      saved,
    );
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
    >
      <DialogContent showCloseButton={!busy} className="max-h-[90dvh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{titles[panel.view]}</DialogTitle>
          <DialogDescription>
            {station.name} · {station.id}
            {panel.view === "create" && " · 默认停用"}
            {panel.view === "edit" && record && ` · 保持${statusNames[record.status]}状态`}
          </DialogDescription>
        </DialogHeader>
        {!ready && <Pending {...detail} />}
        {panel.view === "detail" && record && <Details record={record} />}
        {writable && ready && (
          <form
            id="save-terminal"
            className="space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              submit(new FormData(event.currentTarget));
            }}
          >
            {panel.view === "status" && (
              <>
                <div className="bg-muted/60 space-y-1 rounded-lg p-3 [overflow-wrap:anywhere]">
                  <p className="font-medium">{panel.row.name}</p>
                  <p className="text-muted-foreground">
                    {panel.row.code} · {taskNames[panel.row.taskType]}
                  </p>
                </div>
                <p>
                  将台账状态从「{statusNames[panel.row.status]}」改为「{statusNames[target]}
                  」。本次操作不会控制设备或更改现场 PAD 作业。
                </p>
                {target === "disabled" && panel.row.boundPerson && (
                  <p className="text-destructive">
                    停用将同时解除与{panel.row.boundPerson.name}的绑定，历史记录会保留。
                  </p>
                )}
                {target === "enabled" && panel.row.boundPerson !== undefined && (
                  <p className="text-muted-foreground text-sm">启用后需重新绑定人员，不恢复旧绑定。</p>
                )}
              </>
            )}
            {panel.view === "binding" && (
              <BindingFields row={panel.row} selected={selected} choose={choose} busy={busy} />
            )}
            {(panel.view === "create" || panel.view === "edit") && <Fields record={record} busy={busy} />}
            <Failure failure={failure} onRefresh={refresh} />
          </form>
        )}
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={close}>
            {writable ? "取消" : "关闭"}
          </Button>
          {showSubmit && (
            <Button
              type="submit"
              form="save-terminal"
              disabled={!canSubmit}
              variant={target === "disabled" || selected === null ? "destructive" : "default"}
            >
              {busy ? "正在保存…" : submitLabel}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
