import { useState } from "react";

import { BookMinus, Pencil } from "lucide-react";
import { Switch } from "radix-ui";

import { Button } from "@/components/ui/button";

import { useStation } from "../_components/scope";
import { Failure } from "../_components/state";
import { ViewHint } from "../_components/view-hint";
import { FaultHoursCell, FaultHoursHeader } from "../defects/current-duration";
import { StatusLabel } from "../defects/fields";
import { RowCommand } from "../defects/row-command";
import { DirectoryMore } from "../organization/directory-actions";
import { type KnowledgeCase, recorded } from "./case-info";
import { ShareDialog, useSharePreview } from "./case-table";
import { ShareNoteDialog } from "./share-note-dialog";
import { noteTarget } from "./share-notes";
import { faultHours, type Query, type WorkRow, workStatus } from "./work-data";

type Props = {
  rows: WorkRow[];
  manage: boolean;
  query: Query;
  refresh: () => void;
  view: (row: WorkRow, trigger: HTMLButtonElement) => void;
};

export function WorkViewButton({
  row,
  manage,
  busy,
  view,
}: Pick<Props, "manage" | "view"> & { row: WorkRow; busy: boolean }) {
  const trigger = (
    <Button
      size="sm"
      variant="ghost"
      title={manage ? undefined : "查看"}
      aria-label={`查看 ${row.deviceName} · ${row.id}`}
      disabled={busy}
      onClick={(event) => view(row, event.currentTarget)}
    >
      查看
    </Button>
  );
  if (!manage) return trigger;
  return <ViewHint sideOffset={4}>{trigger}</ViewHint>;
}

type WithdrawScope = { checked: KnowledgeCase[] } | { row: WorkRow };

export function withdrawTargets(scope: WithdrawScope) {
  const rows = "row" in scope ? [scope.row] : scope.checked;
  return rows.filter((row): row is KnowledgeCase => "source" in row && row.shared === true);
}

export function WithdrawButton(
  props: WithdrawScope & { blocked?: boolean; preview: ReturnType<typeof useSharePreview>["preview"] },
) {
  const targets = withdrawTargets(props);
  const disabled = targets.length === 0 || props.blocked;
  const open = disabled ? undefined : () => props.preview(false, targets);
  if ("checked" in props) {
    return (
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={disabled}
        aria-description="勾选已共享案例可取消共享，保留原案例"
        onClick={open}
      >
        <BookMinus />
        取消共享（{targets.length}）
      </Button>
    );
  }

  const { row } = props;
  const unavailable = "source" in row ? "尚未共享，保留原案例" : "未归档，保留原工单";
  const hint = targets.length ? "从本站知识中心移除，保留原案例" : unavailable;
  return (
    <RowCommand
      name="取消共享"
      label={`取消共享 ${row.deviceName} · ${row.id}`}
      description={props.blocked ? "请等待本次核对完成或刷新清单" : hint}
      select={open}
    />
  );
}

export function WorkTable({ rows, manage, query, refresh, view }: Props) {
  const { role, station } = useStation();
  const [selected, setSelected] = useState<string[]>([]);
  const [editing, setEditing] = useState<{ row: KnowledgeCase; trigger: HTMLButtonElement }>();
  const { deviceType, keyword, shared, discoveredFrom, discoveredTo } = query;
  const filters = Object.fromEntries(
    Object.entries({ deviceType, keyword: keyword.trim(), shared, discoveredFrom, discoveredTo }).filter(
      ([, value]) => value,
    ),
  );
  const eligible = rows.filter((row): row is KnowledgeCase => "source" in row);
  const legacy = eligible.some((row) => !Object.hasOwn(row, "discoveredAt"));
  const { busy, failure, action, setAction, preview } = useSharePreview(
    legacy || !Object.keys(filters).length ? undefined : filters,
  );
  const blocked = busy || failure?.conflict;
  const canWrite = manage && role === "operator";
  const checked = eligible.filter((row) => selected.includes(row.id));
  const single = noteTarget(checked, station.id);
  const empty = manage ? "本站暂无案例或工单" : "本站暂无已共享案例";
  const publish = checked.filter((row) => !row.shared);
  return (
    <>
      <Failure failure={failure} onRefresh={refresh} />
      {canWrite && (
        <div className="flex flex-wrap items-center gap-2 border-t px-4 py-3 [&>button]:h-9">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={blocked || !single}
            title="单选一个有效案例修改共享说明"
            onClick={(event) => single && setEditing({ row: single, trigger: event.currentTarget })}
          >
            <Pencil />
            修改
          </Button>
          <WithdrawButton checked={checked} blocked={blocked} preview={preview} />
          <Button size="sm" disabled={blocked || !publish.length} onClick={() => preview(true, publish)}>
            批量共享（{publish.length}）
          </Button>
          {checked.length > 0 && (
            <span role="status" className="text-muted-foreground text-sm">
              本页已选 {checked.length} 条
            </span>
          )}
        </div>
      )}
      <div className="overflow-x-auto">
        <table
          className="data-table [&_td]:px-2 [&_th]:px-2"
          data-orders={manage ? "shared" : "library"}
          aria-label={manage ? "本站缺陷共享清单" : "本站已共享案例"}
        >
          <thead>
            <tr>
              {canWrite && (
                <th className="w-10 text-center">
                  <input
                    type="checkbox"
                    aria-label="全选本页可共享案例"
                    className="size-4 accent-(--series-primary)"
                    disabled={blocked || !eligible.length}
                    checked={eligible.length > 0 && checked.length === eligible.length}
                    ref={(input) => {
                      if (input) input.indeterminate = checked.length > 0 && checked.length < eligible.length;
                    }}
                    onChange={(e) => setSelected(e.target.checked ? eligible.map((item) => item.id) : [])}
                  />
                </th>
              )}
              <th>电站名称</th>
              <th>设备/缺陷位置</th>
              <th>{manage ? "缺陷故障描述" : "缺陷描述"}</th>
              {manage && (
                <>
                  <th>故障类别</th>
                  <th>发现时间</th>
                  <th>恢复时间</th>
                </>
              )}
              <th className="text-center">{manage && rows.length > 0 ? <FaultHoursHeader /> : "故障时长（h）"}</th>
              {manage && (
                <>
                  <th>状态</th>
                  <th className="text-center">是否共享</th>
                </>
              )}
              <th className="text-right">操作</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={manage ? 10 + Number(canWrite) : 5} className="text-muted-foreground h-24 text-center">
                  {Object.values(query).some(Boolean) ? "没有符合条件的记录" : empty}
                </td>
              </tr>
            )}
            {rows.map((row) => {
              const status = workStatus(row);
              const name = `${row.deviceName} · ${row.id}`;
              const selectedRow = selected.includes(row.id);
              const target = canWrite && noteTarget([row], station.id);
              return (
                <tr key={row.id} className={selectedRow ? "bg-(--series-primary)/5" : undefined}>
                  {canWrite && (
                    <td className="text-center">
                      <input
                        type="checkbox"
                        className="size-4 accent-(--series-primary)"
                        aria-label={`选择 ${name}`}
                        disabled={blocked || !("source" in row)}
                        checked={selectedRow}
                        onChange={(event) =>
                          setSelected(
                            event.target.checked ? [...selected, row.id] : selected.filter((id) => id !== row.id),
                          )
                        }
                      />
                    </td>
                  )}
                  <td className="wrap-anywhere whitespace-normal">{station.name}</td>
                  <td className="wrap-anywhere whitespace-normal">
                    <span className="font-medium">{row.deviceName || "—"}</span>
                    <p className="text-muted-foreground text-xs">{row.location || "—"}</p>
                  </td>
                  <td data-column="description" className="wrap-anywhere whitespace-pre-wrap">
                    {row.description || "—"}
                  </td>
                  {manage && (
                    <>
                      <td className="wrap-anywhere whitespace-normal">{row.categoryName || "—"}</td>
                      <td data-column="time" className="whitespace-normal tabular-nums">
                        {recorded(row.discoveredAt, "—")}
                      </td>
                      <td data-column="time" className="whitespace-normal tabular-nums">
                        {recorded(row.recoveredAt, "—")}
                      </td>
                    </>
                  )}
                  {manage && "status" in row ? (
                    <FaultHoursCell item={row} />
                  ) : (
                    <td
                      className="text-center whitespace-nowrap tabular-nums"
                      title="发现至本次记录恢复，缺少有效起止时刻时不估算"
                    >
                      {faultHours(row)}
                    </td>
                  )}
                  {manage && (
                    <>
                      <td className="whitespace-nowrap">
                        {status === "example" ? "独立案例" : <StatusLabel status={status} />}
                      </td>
                      <td>
                        <div className="flex flex-col items-center gap-1 whitespace-nowrap">
                          {canWrite && (
                            <Switch.Root
                              checked={"source" in row && row.shared}
                              disabled={blocked || !("source" in row)}
                              aria-label={`是否共享 ${name}`}
                              onCheckedChange={(value) => {
                                if ("source" in row) preview(value, [row]);
                              }}
                              className="bg-muted-foreground/90 focus-visible:ring-ring h-5 w-9 shrink-0 rounded-full p-0.5 focus-visible:ring-2 disabled:opacity-50 data-[state=checked]:bg-(--series-primary)"
                            >
                              <Switch.Thumb className="bg-primary-foreground block size-4 rounded-full transition-transform data-[state=checked]:translate-x-4" />
                            </Switch.Root>
                          )}
                          <span className="text-xs">
                            {"source" in row && (row.shared ? "已共享" : "未共享")}
                            {!("source" in row) && "未归档"}
                          </span>
                        </div>
                      </td>
                    </>
                  )}
                  <td>
                    <div className="flex items-center justify-end">
                      <WorkViewButton row={row} manage={manage} busy={busy} view={view} />
                      {canWrite && (
                        <>
                          {target ? (
                            <ViewHint sideOffset={4} text="修改 · 共享说明">
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                aria-label={`修改共享说明 ${name}`}
                                disabled={blocked}
                                onClick={(event) => setEditing({ row: target, trigger: event.currentTarget })}
                              >
                                修改
                              </Button>
                            </ViewHint>
                          ) : (
                            <ViewHint text="修改共享说明需已归档案例或独立案例及有效版本">
                              <span className="inline-flex">
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  disabled
                                  aria-label={`修改共享说明 ${name}`}
                                  aria-description="需已归档案例或独立案例及有效版本"
                                >
                                  修改
                                </Button>
                              </span>
                            </ViewHint>
                          )}
                          <DirectoryMore label={name}>
                            <WithdrawButton row={row} blocked={blocked} preview={preview} />
                          </DirectoryMore>
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {canWrite && editing && <ShareNoteDialog {...editing} close={() => setEditing(undefined)} />}
      {canWrite && action && <ShareDialog action={action} close={() => setAction(undefined)} refresh={refresh} />}
    </>
  );
}
