import { useState } from "react";

import { Download, FileUp, Info } from "lucide-react";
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
import { useOperation } from "@/hooks/use-resource";
import { ApiError, download, jsonRequest, stationPath } from "@/lib/api";

import { useDiscardChanges } from "../_components/discard-changes";
import { restoreButtonFocus } from "../_components/return-focus";
import { useScopeChangeNotice, useStation } from "../_components/scope";
import { Failure } from "../_components/state";
import { readSample } from "../devices/register-import-file";
import { RowInfo } from "../organization/list-tools";
import { resumeTaskFocus } from "../tasks/_components/task-focus";

type Target = { deviceId?: string; disabled?: boolean; onSaved?: () => void };
type Receipt = { stationId: string; deviceId: string; version: number; previewId: string };
type Reading = { value: string; unit: string };
type Change = Reading & {
  sourceLine: number;
  version: number;
  partId: string;
  lineId: string;
  name: string;
  previous: Reading | null;
};
type Preview = Receipt & { changes: Change[] };

function isChange(row: Partial<Change> | null, version: number): row is Change {
  return (
    row?.version === version + 1 &&
    Number.isSafeInteger(row.sourceLine) &&
    (row.sourceLine ?? 0) > 1 &&
    typeof row.partId === "string" &&
    typeof row.lineId === "string" &&
    Boolean(row.partId) !== Boolean(row.lineId) &&
    typeof row.name === "string" &&
    typeof row.value === "string" &&
    typeof row.unit === "string" &&
    (row.previous === null || (typeof row.previous?.value === "string" && typeof row.previous.unit === "string"))
  );
}

export function ComponentImportPreview({ report }: { report: Preview }) {
  return (
    <div className="min-w-0 space-y-2">
      <p
        ref={resumeTaskFocus}
        tabIndex={-1}
        role="status"
        className="focus-visible:outline-ring focus-visible:outline-2 focus-visible:outline-offset-2"
      >
        共 {report.changes.length} 项变更 · 参数版本 v{report.version} → v{report.version + 1}
      </p>
      <div className="max-h-[40dvh] overflow-auto rounded-lg border">
        <table className="data-table" aria-label="部件与线路参数变更">
          <thead className="bg-card sticky top-0">
            <tr>
              <th>行号</th>
              <th>登记对象</th>
              <th>参数名称</th>
              <th>原值及单位</th>
              <th>本次值及单位</th>
            </tr>
          </thead>
          <tbody>
            {report.changes.map((row) => (
              <tr key={row.sourceLine} className="[&>td]:wrap-anywhere [&>td]:whitespace-pre-wrap">
                <td>{row.sourceLine}</td>
                <td className="min-w-24">{row.partId ? `部件 ${row.partId}` : `线路 ${row.lineId}`}</td>
                <td className="min-w-28">{row.name}</td>
                <td className="min-w-24">{row.previous ? `${row.previous.value} ${row.previous.unit}` : "未登记"}</td>
                <td className="min-w-24">
                  {row.value} {row.unit || (row.previous?.unit && <span className="text-destructive">将清空单位</span>)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function ImportDialog({
  trigger,
  deviceId,
  close,
  reset,
}: {
  deviceId: string;
  close: (refresh: boolean) => void;
  trigger: HTMLButtonElement;
  reset: () => void;
}) {
  const { station, role } = useStation();
  const path = stationPath(station.id, `assets/${encodeURIComponent(deviceId)}/specifications`);
  const [file, setFile] = useState<File>();
  const [checked, setChecked] = useState<{ csv: string; report: Preview }>();
  const { busy, failure, execute } = useOperation();
  const { confirmDiscard, discardDialog } = useDiscardChanges(
    Boolean(file),
    "继续会清除本次文件选择和预检结果，原文件不受影响。",
  );
  useScopeChangeNotice(file || busy ? "请先完成部件导入或取消本次选择。" : undefined, { navigation: true });

  function dismiss() {
    if (!busy) confirmDiscard(() => close(Boolean(failure && (failure.conflict || checked))));
  }

  function getTemplate() {
    void execute(
      (signal) => download(role, `${path}/template`, signal, `电力云平台-部件与线路参数-${deviceId}（虚构样表）.csv`),
      () => toast.success("已请求下载本设备的虚构空白样表"),
    );
  }

  function preview() {
    if (!file || checked || busy) return;
    void execute(async (signal) => {
      if (!file.name.toLowerCase().endsWith(".csv")) throw new ApiError("请选择 CSV 部件样表", 400);
      const source = await readSample(file, station.id, signal);
      if (!("csv" in source.content)) throw new ApiError("请选择 CSV 部件样表", 400);
      const { csv } = source.content;
      const report = await jsonRequest<Preview | null>(role, `${path}/import`, signal, {
        method: "POST",
        body: { csv, preview: true },
      });
      if (
        report?.stationId !== station.id ||
        report.deviceId !== deviceId ||
        report.previewId !== source.digest ||
        !Number.isSafeInteger(report.version) ||
        report.version < 0 ||
        !Array.isArray(report.changes) ||
        !report.changes.length ||
        !report.changes.every((row) => isChange(row, report.version))
      )
        throw new ApiError("预检结果与本设备或样表不符，请重新预检", 400);
      return { csv, report };
    }, setChecked);
  }

  function save() {
    if (!checked || failure || busy) return;
    const { csv, report } = checked;
    void execute(
      async (signal) => {
        const result = await jsonRequest<(Receipt & { imported: number }) | null>(role, `${path}/import`, signal, {
          method: "POST",
          body: { csv, preview: false, previewId: report.previewId, version: report.version },
        });
        if (
          result?.stationId !== station.id ||
          result.deviceId !== deviceId ||
          result.previewId !== report.previewId ||
          result.version !== report.version + 1 ||
          result.imported !== report.changes.length
        ) {
          throw new ApiError("导入回执无法核对，请关闭并查看设备详情", 409);
        }
        return result;
      },
      (result) => {
        toast.success(`已登记 ${result.imported} 项参数 · v${result.version}`);
        close(true);
      },
    );
  }

  return (
    <Dialog open onOpenChange={(open) => !open && dismiss()}>
      <DialogContent
        className="max-h-[90dvh] grid-cols-1 overflow-y-auto sm:max-w-3xl"
        showCloseButton={!busy}
        onCloseAutoFocus={(event) => restoreButtonFocus(trigger, event)}
      >
        <DialogHeader>
          <DialogTitle>{checked ? "核对部件导入" : "部件导入"}</DialogTitle>
          <DialogDescription className="wrap-anywhere">
            {station.name} · {deviceId} · 仅限虚构数据。追加参数版本，原设备台账不变。
          </DialogDescription>
        </DialogHeader>
        {!checked && (
          <>
            <Button
              type="button"
              className="w-fit"
              size="sm"
              variant="outline"
              onClick={getTemplate}
              disabled={busy || failure?.conflict}
            >
              <Download />
              下载虚构空白样表
            </Button>
            <div className="flex items-center gap-1">
              <Label htmlFor="component-csv">CSV 样表（UTF-8，最多 24 KiB）</Label>
              <RowInfo label="参数填写规则" icon={<Info aria-hidden />}>
                <p>每行一个参数。铭牌用已有部件编号。线路行留空部件编号，同一线路沿用本设备内的关联标识。</p>
                <p>值和单位都留空时保留原记录。修改值时，空单位按空保存。</p>
              </RowInfo>
            </div>
            <Input
              ref={resumeTaskFocus}
              type="file"
              id="component-csv"
              accept=".csv"
              disabled={busy || failure?.conflict}
              onChange={(event) => setFile(event.target.files?.[0])}
            />
          </>
        )}
        {checked && <ComponentImportPreview report={checked.report} />}
        <Failure failure={failure} />
        {checked && failure && <p>请先核对设备详情中的登记版本和参数值，避免重复导入。</p>}
        <DialogFooter className="flex-wrap">
          <Button type="button" variant="outline" disabled={busy} onClick={dismiss}>
            关闭
          </Button>
          {(checked || failure?.conflict) && (
            <Button type="button" variant="outline" disabled={busy} onClick={() => confirmDiscard(reset)}>
              重新选择
            </Button>
          )}
          {checked ? (
            <Button type="button" disabled={busy || !!failure} onClick={save}>
              确认导入
            </Button>
          ) : (
            <Button type="button" disabled={busy || !file || failure?.conflict} onClick={preview}>
              预检变更
            </Button>
          )}
        </DialogFooter>
        {discardDialog}
      </DialogContent>
    </Dialog>
  );
}

function ImportButton({ deviceId, disabled, onSaved }: Target) {
  const [dialog, setDialog] = useState<{ step: number; trigger: HTMLButtonElement }>();
  return (
    <>
      <Button
        type="button"
        size="sm"
        variant="outline"
        aria-haspopup="dialog"
        disabled={!deviceId || disabled}
        onClick={(event) => setDialog({ step: 1, trigger: event.currentTarget })}
      >
        <FileUp />
        部件导入
      </Button>
      {deviceId && dialog && (
        <ImportDialog
          key={dialog.step}
          trigger={dialog.trigger}
          deviceId={deviceId}
          reset={() => setDialog({ ...dialog, step: dialog.step + 1 })}
          close={(refresh) => {
            setDialog(undefined);
            if (refresh) onSaved?.();
          }}
        />
      )}
    </>
  );
}

export function ComponentImport(props: Target) {
  const { role, station, username, actorId } = useStation();
  if (role !== "operator") return null;
  return <ImportButton key={JSON.stringify([station.id, actorId, username, props.deviceId])} {...props} />;
}
