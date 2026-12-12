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
import { type Panel, statusNames, type Terminal, taskNames } from "./terminal";

function Details({ record }: { record: Terminal }) {
  const fields = [
    ["终端编号", record.code],
    ["终端名称", record.name],
    ["任务类型", taskNames[record.taskType]],
    ["台账状态", statusNames[record.status]],
    ["备注", record.note || "未填写"],
    ["登记时间", timestamp(record.createdAt)],
    ["更新时间", timestamp(record.updatedAt)],
    ["档案版本", `V${record.version}`],
  ];
  return (
    <dl className="divide-y">
      {fields.map(([label, value]) => (
        <div key={label} className="grid grid-cols-[5rem_1fr] gap-3 py-2">
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="min-w-0 [overflow-wrap:anywhere]">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function Fields({ record, busy }: { record?: Terminal; busy: boolean }) {
  return (
    <fieldset disabled={busy} className="min-w-0 space-y-4">
      <div className="space-y-2">
        <Label htmlFor="terminal-code">终端编号</Label>
        <Input
          id="terminal-code"
          name="code"
          defaultValue={record?.code}
          required
          maxLength={40}
          aria-describedby="code-help"
          placeholder="例如 PAD-001"
        />
        <p id="code-help" className="text-muted-foreground text-xs">
          以英文字母或数字开头，可含点、短横线和下划线。本站内唯一，保存为大写。
        </p>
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
      <p className="text-muted-foreground text-xs">
        {record
          ? `当前台账为${statusNames[record.status]}，维护档案不改变启停状态。`
          : "新登记的终端默认停用，可在列表中确认启用。"}
      </p>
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
  const target = panel.view === "status" && panel.row.status === "enabled" ? "disabled" : "enabled";
  const titles = {
    detail: "终端详情",
    create: "新增终端",
    edit: "维护终端",
    status: `确认${statusNames[target]}终端台账`,
  };
  const ready = !path || Boolean(record);
  const writable = role === "operator" && panel.view !== "detail";
  const canSubmit = writable && ready && !busy && !failure?.conflict;
  const submitLabel = panel.view === "status" ? `确认${statusNames[target]}` : "保存档案";

  function submit(data: FormData) {
    if (!canSubmit) return;
    if (panel.view === "status") {
      const { row } = panel;
      void execute(
        (signal) =>
          jsonRequest<Terminal>(role, `${root}/${encodeURIComponent(row.id)}/status`, signal, {
            method: "PUT",
            body: { version: row.version, status: target, confirmed: true },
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
            {panel.view === "status" ? (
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
              </>
            ) : (
              <Fields record={record} busy={busy} />
            )}
            <Failure failure={failure} onRefresh={refresh} />
          </form>
        )}
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={close}>
            {writable ? "取消" : "关闭"}
          </Button>
          {writable && ready && (
            <Button
              type="submit"
              form="save-terminal"
              disabled={!canSubmit}
              variant={target === "disabled" ? "destructive" : "default"}
            >
              {busy ? "正在保存…" : submitLabel}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
