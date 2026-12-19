import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useResource } from "@/hooks/use-resource";
import { stationPath } from "@/lib/api";

import { useStation } from "../../_components/scope";
import { Empty, Pending } from "../../_components/state";
import { Editor } from "./editor";
import { calendarDay, inCatalog } from "./order";
import { OrderList } from "./order-list";
import type { Change } from "./plan-changes";
import { PlanEditor } from "./plan-editor";
import {
  collection,
  occurrence,
  type Plan,
  type Planning,
  planWarning,
  type Revision,
  revisionHistory,
  validPlanning,
} from "./planning";
import { findItem, type Overview } from "./records";

function RevisionInfo({ row, data }: { row: Revision; data: Overview }) {
  return (
    <div className="space-y-1 text-xs">
      {row.kind === "plan" && (
        <>
          <p>
            {row.enabled ? "启用" : "停用"} ·{" "}
            {row.schedule === "once"
              ? `单次 · ${row.startDate}`
              : `${row.startDate} 至 ${row.endDate} · 每 ${row.intervalDays} 天`}
          </p>
          <p>
            {row.templateName} V{row.templateVersion} · 机巢 {findItem(data, "nest", row.nestId)?.code} · 无人机{" "}
            {findItem(data, "drone", row.droneId)?.code} · 关联 V{row.bindingVersion}
          </p>
        </>
      )}
      <details>
        <summary className="cursor-pointer text-(--series-primary)">设备次序 · {row.deviceIds.length} 台</summary>
        <OrderList devices={row.devices} />
      </details>
    </div>
  );
}

function Versions({
  row,
  data,
  close,
  refresh,
}: {
  row: Revision;
  data: Overview;
  close: () => void;
  refresh: () => void;
}) {
  const { role, station } = useStation();
  const history = useResource<Revision[]>(
    role,
    stationPath(station.id, `aerial/${collection[row.kind]}/${row.id}/history`),
  );
  const rows = history.data;
  return (
    <Dialog open onOpenChange={(v) => !v && close()}>
      <DialogContent className="max-h-[90dvh] grid-cols-1 overflow-y-auto [overflow-wrap:anywhere]">
        <DialogHeader>
          <DialogTitle>{row.code} · 版本历史</DialogTitle>
          <DialogDescription>{station.name} · 虚构演练 · 按保存时的设备次序查阅</DialogDescription>
        </DialogHeader>
        {rows === undefined && <Pending {...history} />}
        {rows !== undefined && !revisionHistory(rows, row) && (
          <Pending error="历史与当前记录不符，请重新读取。" reload={refresh} />
        )}
        {rows && revisionHistory(rows, row) && (
          <ol className="divide-y">
            {rows
              .slice()
              .reverse()
              .map((item) => (
                <li key={item.version} className="space-y-2 py-3">
                  <p className="font-medium">
                    V{item.version} · {item.name}
                  </p>
                  <RevisionInfo data={data} row={item} />
                  <p className="text-muted-foreground text-xs">
                    {item.at.slice(0, 19).replace("T", " ")} · 运行员 · {item.actorId ?? "演示身份"}
                  </p>
                </li>
              ))}
          </ol>
        )}
      </DialogContent>
    </Dialog>
  );
}

type Props = { data: Overview; operator: boolean; showTask: (id: string, latest?: Overview) => void };
type Open = { edit: (change: Change) => void; history: (row: Revision) => void; issue: (plan: Plan) => void };

export function PlanTables({
  data,
  operator,
  list,
  showTask,
  edit,
  history,
  issue,
}: Props & Open & { list: Planning }) {
  const create = !!list.templates.length && !!data.drones.length;
  return (
    <div className="divide-y">
      <section>
        <div className="flex flex-wrap items-center justify-between gap-2 p-4">
          <h2 className="panel-title">设备次序模板 · {list.templates.length}</h2>
          {operator && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => edit({ kind: "template" })}
              disabled={!list.devices.length}
            >
              登记模板
            </Button>
          )}
        </div>
        {!list.devices.length && <Empty>本站暂无可选设备</Empty>}
        {list.devices.length > 0 && !list.templates.length && (
          <Empty>尚未登记模板，运行员可按次序选择本站虚构设备。</Empty>
        )}
        {!!list.templates.length && (
          <table className="data-table daily-table table-fixed" aria-label="设备次序模板">
            <thead>
              <tr>
                <th>模板</th>
                <th>设备清单</th>
                <th className="w-24 text-right @lg:w-36">操作</th>
              </tr>
            </thead>
            <tbody>
              {list.templates.map((row) => (
                <tr key={row.id}>
                  <td className="[overflow-wrap:anywhere] whitespace-normal">
                    {row.name}
                    <p className="text-muted-foreground text-xs">
                      {row.code} · V{row.version}
                    </p>
                  </td>
                  <td className="[overflow-wrap:anywhere] whitespace-normal">
                    <RevisionInfo row={row} data={data} />
                    {!inCatalog(row, list.devices) && (
                      <p className="text-destructive text-xs">设备档案已变化，请改版。</p>
                    )}
                  </td>
                  <td>
                    <div className="flex flex-wrap justify-end gap-1">
                      {operator && (
                        <Button size="xs" variant="outline" onClick={() => edit({ kind: "template", row })}>
                          改版
                        </Button>
                      )}
                      <Button size="xs" variant="ghost" onClick={() => history(row)}>
                        历史
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
      <section>
        <div className="flex flex-wrap items-center justify-between gap-2 p-4">
          <h2 className="panel-title">航巡计划 · {list.plans.length}</h2>
          {operator && (
            <Button size="sm" onClick={() => edit({ kind: "plan" })} disabled={!create}>
              登记计划
            </Button>
          )}
        </div>
        {!create && <p className="text-muted-foreground px-4 pb-3 text-xs">登记计划前请先登记模板、机巢与无人机。</p>}
        {!list.plans.length && <Empty>本站暂无航巡计划</Empty>}
        {!!list.plans.length && (
          <table className="data-table daily-table table-fixed" aria-label="航巡计划">
            <thead>
              <tr>
                <th>计划与快照</th>
                <th className="w-[30%]">当期状态</th>
                <th className="w-24 text-right @xl:w-48">操作</th>
              </tr>
            </thead>
            <tbody>
              {list.plans.map((row) => {
                const due = list.due.find((d) => d.planId === row.id);
                const existing = occurrence(data, row, list.date);
                const warning = due?.reason ?? planWarning(row, list, data);
                let status = row.enabled ? "未到期" : "已停用";
                if (due) status = { ready: "可登记", registered: "已登记", blocked: "暂不可登记" }[due.status];
                return (
                  <tr key={row.id}>
                    <td className="space-y-1 [overflow-wrap:anywhere] whitespace-normal">
                      <strong>{row.name}</strong>
                      <p>
                        {row.code} · 当前计划 V{row.version}
                      </p>
                      <RevisionInfo row={row} data={data} />
                    </td>
                    <td className="space-y-1 [overflow-wrap:anywhere] whitespace-normal">
                      <p>{status}</p>
                      {row.enabled && warning && (
                        <p className="text-xs text-amber-800 dark:text-amber-300">{warning}</p>
                      )}
                      {existing && (
                        <p className="text-xs">
                          {existing.code} · 登记时计划 V{existing.planVersion}
                          {existing.planVersion !== row.version && (
                            <span className="text-muted-foreground block">按任务登记时的设备次序核对。</span>
                          )}
                        </p>
                      )}
                    </td>
                    <td>
                      <div className="flex flex-wrap justify-end gap-1">
                        {existing && (
                          <Button size="xs" onClick={() => showTask(existing.id)}>
                            查看任务
                          </Button>
                        )}
                        {operator && due?.status === "ready" && (
                          <Button size="xs" onClick={() => issue(row)}>
                            登记任务
                          </Button>
                        )}
                        {operator && (
                          <Button variant="outline" size="xs" onClick={() => edit({ kind: "plan", row })}>
                            {row.enabled ? "改版" : "改版启用"}
                          </Button>
                        )}
                        {operator && row.enabled && (
                          <Button
                            variant="outline"
                            size="xs"
                            onClick={() => edit({ kind: "plan", row, disable: true })}
                          >
                            停用
                          </Button>
                        )}
                        <Button variant="ghost" size="xs" onClick={() => history(row)}>
                          历史
                        </Button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}

export function Planner({
  date,
  setDate,
  refresh,
  ...props
}: Props & { date: string; setDate: (date: string) => void; refresh: () => void }) {
  const { data } = props;
  const { role, station } = useStation();
  const plans = useResource<Planning>(
    role,
    calendarDay(date) ? stationPath(station.id, `aerial/planning?date=${date}`) : null,
  );
  const [change, edit] = useState<Change>();
  const [row, history] = useState<Revision>();
  const [plan, issue] = useState<Plan>();
  const list = plans.data && validPlanning(plans.data, data, date) ? plans.data : undefined;
  return (
    <>
      <div className="flex flex-wrap items-center gap-3 border-b p-4">
        <label htmlFor="aerial-date">核对日期</label>
        <Input
          id="aerial-date"
          type="date"
          className="w-40"
          value={date}
          onChange={(e) => setDate(e.target.value)}
          disabled={!!(plan || change || row)}
        />
        <p className="text-muted-foreground text-xs">
          {list && `当日到期 ${list.due.length} 项 · `}仅按选定日期查询，任务须人工登记，不会自动执行。
        </p>
      </div>
      {!calendarDay(date) && <Empty>请选择有效核对日期</Empty>}
      {calendarDay(date) && !list && (
        <Pending
          error={
            plans.error ?? (plans.data !== undefined ? "核对日期、设备归属或版本与本站资料不一致，请刷新。" : undefined)
          }
          reload={refresh}
        />
      )}
      {list && (
        <>
          <PlanTables {...props} list={list} edit={edit} history={history} issue={issue} />
          {row && <Versions row={row} data={data} close={() => history(undefined)} refresh={refresh} />}
          {change && (
            <PlanEditor
              data={data}
              list={list}
              change={change}
              close={(reload) => {
                edit(undefined);
                if (reload) refresh();
              }}
            />
          )}
          {plan && (
            <Editor
              edit={{ action: "register", kind: "task", occurrence: { plan, list } }}
              data={data}
              finish={(latest) => {
                issue(undefined);
                const task = latest && occurrence(latest, plan, date);
                if (task) props.showTask(task.id, latest);
                else if (latest !== data) refresh();
              }}
            />
          )}
        </>
      )}
    </>
  );
}
