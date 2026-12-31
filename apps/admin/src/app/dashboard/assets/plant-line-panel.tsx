import { useId, useLayoutEffect, useState } from "react";

import { toast } from "sonner";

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
import { stationPath } from "@/lib/api";

import { useDiscardChanges } from "../_components/discard-changes";
import { restoreButtonFocus } from "../_components/return-focus";
import { useStation } from "../_components/scope";
import { Empty, Failure, Pending } from "../_components/state";
import { type ManualRow, runStates, validManual } from "../devices/register-manual";
import { focusDirectoryTitle } from "../organization/directory-actions";
import { LineArchive } from "./plant-line-archive";
import {
  type LineRecord,
  type LineTarget,
  lineFields,
  lineFieldsFrom,
  lineRows,
  sameFields,
  saveLine,
} from "./plant-lines";
import type { PlantNode } from "./plant-nodes";
import { PlantAction } from "./plant-table";
import { RowAction, RowMore } from "./row-actions";

type Notice = (notice?: string) => void;

function LineEditor({
  row,
  trigger,
  reportEdit,
  close,
}: {
  row: LineRecord;
  trigger: HTMLButtonElement;
  reportEdit: Notice;
  close: (reload: boolean) => void;
}) {
  const { role, station } = useStation();
  const { busy, failure, execute } = useOperation();
  const id = useId();
  const manual = useResource<ManualRow[]>(role, stationPath(station.id, "assets/register/manual"));
  const options =
    Array.isArray(manual.data) && manual.data.every((item) => validManual(item, station.id)) ? manual.data : undefined;
  const [source, setSource] = useState("");
  const selected = options?.find((item) => item.id === source);
  const [values, setValues] = useState(() => lineFieldsFrom(row.profile));
  const [confirmed, confirm] = useState(false);
  const profile = lineFieldsFrom(values);
  const dirty = !sameFields(profile, lineFieldsFrom(row.profile));
  const disabled = busy || !!failure?.conflict || station.id !== row.stationId || role !== "operator";
  const { confirmDiscard, discardDialog } = useDiscardChanges(dirty);
  useLayoutEffect(() => {
    reportEdit(busy ? "正在保存线路本体档案。" : "请先确认或取消线路档案编辑。");
    return () => reportEdit();
  }, [busy, reportEdit]);

  function cancel() {
    if (!busy) confirmDiscard(() => close(!!failure?.conflict));
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) cancel();
      }}
    >
      <DialogContent
        showCloseButton={!busy}
        className="max-h-[90dvh] grid-cols-1 overflow-y-auto sm:max-w-2xl"
        onOpenAutoFocus={focusDirectoryTitle}
        onCloseAutoFocus={(event) => restoreButtonFocus(trigger, event)}
      >
        <DialogHeader>
          <DialogTitle tabIndex={-1}>
            {row.profile ? "修订" : "登记"}线路本体 · {row.lineName}
          </DialogTitle>
          <DialogDescription>
            {station.name} · {row.kind === "collector" ? "集电线路" : "送出线路"} · 档案 V{row.version}
          </DialogDescription>
        </DialogHeader>
        <form
          id={id}
          className="min-w-0 space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (disabled || !dirty || !confirmed || !profile.name) return;
            void execute(
              (signal) => saveLine(role, row, profile, signal),
              (saved) => {
                toast.success(`线路档案已保存 · V${saved.version}`);
                close(true);
              },
            );
          }}
        >
          <fieldset disabled={disabled} className="min-w-0 space-y-4">
            {options?.length ? (
              <div className="bg-muted space-y-2 rounded-md p-3">
                <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto]">
                  <select
                    className="bg-background h-8 w-full min-w-0 rounded-md border px-2"
                    aria-label="选择本站手工台账"
                    value={source}
                    onChange={(e) => {
                      setSource(e.currentTarget.value);
                      confirm(false);
                    }}
                  >
                    <option value="">本站手工台账（选填）</option>
                    {options.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name} · {item.assetCode}
                      </option>
                    ))}
                  </select>
                  <Button
                    variant="outline"
                    type="button"
                    disabled={!selected}
                    onClick={() => {
                      if (!selected) return;
                      confirmDiscard(() => {
                        setValues(lineFieldsFrom(selected));
                        confirm(false);
                      });
                    }}
                  >
                    带入资料
                  </Button>
                </div>
                <p className="text-muted-foreground text-sm">带入会覆盖草稿，不改原台账，不同步后续变更。</p>
              </div>
            ) : (
              <p className="text-muted-foreground text-sm">{options ? "本站暂无手工台账" : "手工台账暂未提供"}</p>
            )}
            <div className="grid items-end gap-3 sm:grid-cols-2">
              {lineFields.map(([field, label, limit]) => (
                <label key={field} htmlFor={id + field} className="grid min-w-0 gap-1">
                  <span>
                    {label}
                    {field === "name" && <span className="text-destructive"> *</span>}
                  </span>
                  <Input
                    id={id + field}
                    required={field === "name"}
                    autoComplete="off"
                    maxLength={limit}
                    value={values[field]}
                    onChange={(event) => {
                      setValues({ ...values, [field]: event.currentTarget.value });
                      confirm(false);
                    }}
                  />
                </label>
              ))}
              <label className="grid min-w-0 gap-1">
                <span>运行状态（档案）</span>
                <select
                  value={values.runState}
                  className="bg-background h-8 w-full min-w-0 rounded-md border px-2"
                  onChange={(e) => {
                    const state = runStates.find((value) => value === e.target.value);
                    if (state) setValues({ ...values, runState: state });
                    confirm(false);
                  }}
                >
                  {runStates.map((state) => (
                    <option key={state}>{state}</option>
                  ))}
                </select>
              </label>
            </div>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                required
                checked={confirmed}
                disabled={!dirty || !profile.name}
                onChange={(event) => confirm(event.currentTarget.checked)}
              />
              已核对线路本体，仅保存虚构档案，不新增设备或改变在线状态
            </label>
          </fieldset>
          <Failure failure={failure} />
          {failure?.conflict && <p>关闭后重新读取目录和线路档案。</p>}
        </form>
        <DialogFooter>
          <Button variant="outline" type="button" disabled={busy} onClick={cancel}>
            取消
          </Button>
          <Button type="submit" form={id} disabled={disabled || !confirmed || !dirty || !profile.name}>
            {busy ? "保存中…" : "确认保存"}
          </Button>
        </DialogFooter>
        {discardDialog}
      </DialogContent>
    </Dialog>
  );
}

function LineDetails({ row }: { row: LineRecord }) {
  const profile = row.profile;
  if (!profile) return null;
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button size="sm" variant="ghost" aria-label={`查看线路本体 ${row.lineName}`}>
          查看
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90dvh] grid-cols-1 overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{row.lineName} · 线路本体</DialogTitle>
          <DialogDescription>
            {row.kind === "collector" ? "集电线路" : "送出线路"} · 档案 V{row.version}
          </DialogDescription>
        </DialogHeader>
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-3 wrap-anywhere text-(length:--work-body)">
          {lineFields.map(([field, label]) => (
            <div className="contents" key={field}>
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="wrap-anywhere">{profile[field] || "—"}</dd>
            </div>
          ))}
          <dt className="text-muted-foreground">运行状态（档案）</dt>
          <dd>{profile.runState}</dd>
        </dl>
      </DialogContent>
    </Dialog>
  );
}

export function ReadOnlyLineTable({ lines }: { lines: NonNullable<ReturnType<typeof lineRows>> }) {
  return (
    <div className="overflow-x-auto">
      <table className="data-table @max-lg:[&_td]:px-2 @max-lg:[&_th]:px-2" aria-label="送出线路本体档案">
        <thead>
          <tr>
            <th>线路名（目录）</th>
            <th>设备名称</th>
            <th>设备类型</th>
            <th>经纬度</th>
            <th>位置标注</th>
            <th>位置锁定</th>
            <th className="text-right">档案</th>
          </tr>
        </thead>
        <tbody>
          {lines.map(({ line, row }) => (
            <tr key={line.key}>
              <td className="max-w-48 wrap-anywhere whitespace-normal">{row.lineName}</td>
              {row.profile ? (
                <>
                  <td className="max-w-56 wrap-anywhere whitespace-normal">{row.profile.name}</td>
                  <td className="max-w-40 wrap-anywhere whitespace-normal">{row.profile.type}</td>
                  <td>未提供</td>
                  <td>未提供</td>
                  <td>未提供</td>
                  <td>
                    <div className="flex items-center justify-end">
                      <LineDetails row={row} />
                      <LineArchive line={row} />
                    </div>
                  </td>
                </>
              ) : (
                <td colSpan={6} className="text-muted-foreground">
                  未登记线路本体档案
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

type PanelProps = {
  node: PlantNode;
  refresh: () => void;
} & (
  | { readOnly: true }
  | {
      readOnly?: false;
      choose: (key: string, members: boolean) => void;
      reportEdit: Notice;
      viewOutgoing: (line: LineTarget) => void;
    }
);

export function PlantLinePanel(props: PanelProps) {
  const { node, refresh } = props;
  const { station, role } = useStation();
  const single = !!node.preset?.lineName;
  const empty = !single && !node.children.length;
  const records = useResource<LineRecord[]>(
    role,
    props.readOnly && empty ? null : stationPath(station.id, "assets/plant-lines"),
  );
  const [editing, setEditing] = useState<{ row: LineRecord; trigger: HTMLButtonElement }>();
  if (empty) return <Empty>{props.readOnly ? "本站尚无送出线路归属目录。" : "本站尚未登记此类线路归属。"}</Empty>;
  if (records.data === undefined) return <Pending error={records.error} reload={records.reload} />;
  const displayed = lineRows(node, station.id, records.data);
  if (!displayed) return <Pending error="线路档案与本站目录不一致，请重读。" reload={refresh} />;
  if (props.readOnly) return <ReadOnlyLineTable lines={displayed} />;
  const { choose, reportEdit, viewOutgoing } = props;
  return (
    <>
      <div className="overflow-x-auto">
        <table
          className="data-table [&_td:not(:last-child)]:max-w-44 [&_td:not(:last-child)]:wrap-anywhere [&_td:not(:last-child)]:whitespace-normal"
          aria-label="线路本体档案"
        >
          <thead>
            <tr>
              {!single && <th>线路名</th>}
              {lineFields.map(([key, label]) => (
                <th key={key}>{label}</th>
              ))}
              <th>运行状态（档案）</th>
              <th className="text-right">操作</th>
            </tr>
          </thead>
          <tbody>
            {displayed.map(({ line, row }) => {
              const actions = (
                <>
                  {role === "operator" && (
                    <RowAction
                      dialog
                      label={`${row.profile ? "修订" : "登记"}线路档案 ${row.lineName}`}
                      choose={(trigger) => setEditing({ row, trigger })}
                    >
                      {row.profile ? "修订档案" : "登记档案"}
                    </RowAction>
                  )}
                  <RowAction label={`查看 ${row.lineName} 的线路成员`} choose={() => choose(line.key, true)}>
                    {`成员 ${line.members?.length} 台`}
                  </RowAction>
                </>
              );
              return (
                <tr key={line.key}>
                  {!single && <td>{row.lineName}</td>}
                  {row.profile ? (
                    <>
                      {lineFields.map(([field]) => (
                        <td key={field}>{row.profile?.[field] || "—"}</td>
                      ))}
                      <td>{row.profile.runState}</td>
                    </>
                  ) : (
                    <td colSpan={lineFields.length + 1} className="text-muted-foreground">
                      未登记线路本体档案
                    </td>
                  )}
                  <td>
                    <div className="flex items-center justify-end">
                      {row.kind === "outgoing" && row.profile ? (
                        <PlantAction
                          action="查看"
                          deviceName={`查看线路本体 ${row.lineName}`}
                          size="sm"
                          variant="ghost"
                          onClick={() =>
                            viewOutgoing({ stationId: row.stationId, kind: row.kind, lineName: row.lineName })
                          }
                        >
                          查看
                        </PlantAction>
                      ) : (
                        <LineDetails row={row} />
                      )}
                      <LineArchive line={row} />
                      {row.profile ? <RowMore label={row.lineName}>{actions}</RowMore> : actions}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {single && node.children.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 border-t p-3 text-sm">
          所属方阵
          {node.children.map((array) => (
            <Button key={array.key} size="sm" variant="outline" onClick={() => choose(array.key, false)}>
              {array.name}
            </Button>
          ))}
        </div>
      )}
      {editing && (
        <LineEditor
          {...editing}
          reportEdit={reportEdit}
          close={(reload) => {
            setEditing(undefined);
            if (reload) refresh();
          }}
        />
      )}
    </>
  );
}
