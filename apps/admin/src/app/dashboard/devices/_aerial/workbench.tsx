import { useState } from "react";

import { cn } from "cn";
import { History, Plus } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useResource } from "@/hooks/use-resource";
import { localIdentity, stationPath } from "@/lib/api";
import { type Role, roles } from "@/lib/power";

import { PageHeading } from "../../_components/controls";
import { useStation } from "../../_components/scope";
import { Empty, Pending } from "../../_components/state";
import { bindingBlock, type Edit, historyPath } from "./actions";
import { Editor } from "./editor";
import { OrderList } from "./order-list";
import { Planner } from "./planner";
import {
  actions,
  collections,
  ended,
  findItem,
  type Item,
  type Kind,
  kinds,
  nextDevice,
  type Overview,
  planned,
  states,
  validHistory,
  validId,
  validOverview,
} from "./records";

const time = (at: string) => at.slice(0, 19).replace("T", " ");

function Summary({ row, data }: { row: Item; data: Overview }) {
  const warning = row.status === "failed" || row.status === "offline" || row.status === "lowBattery";
  const nest = row.nestId && findItem(data, "nest", row.nestId);
  return (
    <div className="space-y-1 text-xs">
      <p className={cn("font-medium", warning ? "text-amber-800 dark:text-amber-300" : "text-foreground")}>
        {states[row.status]}
        {row.kind === "task" && ` · ${row.progress}%`}
        {row.kind !== "task" && row.status === "offline" && row.activeAlerts.includes("lowBattery") && " · 低电未恢复"}
      </p>
      {nest && (
        <p>
          机巢 {nest.code}
          {row.kind === "task" && ` · 无人机 ${findItem(data, "drone", row.droneId)?.code}`}
        </p>
      )}
      {row.kind === "task" ? (
        <>
          {planned(row) && (
            <>
              <p>
                计划日期 {row.plannedDate} · 计划 V{row.planVersion}
              </p>
              <p>
                {row.templateName} V{row.templateVersion} · 已到 {row.visitedDeviceIds.length}/{row.deviceIds.length}
              </p>
              {row.arrivedDeviceId && <p>本次到点 · {row.arrivedDeviceId}</p>}
              {nextDevice(row) && <p>下一台 · {nextDevice(row)?.id}</p>}
              <details>
                <summary className="cursor-pointer text-(--series-primary)">任务快照</summary>
                <p>计划编号 · {row.planId}</p>
                <p>模板编号 · {row.templateId}</p>
                <OrderList devices={row.devices} visited={row.visitedDeviceIds.length} />
              </details>
            </>
          )}
          {row.note && <p>回执 · {row.note}</p>}
          {row.reviewNote && <p>复核 · {row.reviewNote}</p>}
          {ended(row) && !row.reviewNote && <p>暂无复核说明</p>}
        </>
      ) : (
        <p>{row.online ? `电量 ${row.battery}% · 信号 ${row.signal}%` : "电量、信号暂无读数"}</p>
      )}
    </div>
  );
}

function Versions({
  data,
  row,
  close,
  refresh,
}: {
  data: Overview;
  row: Item;
  close: () => void;
  refresh: () => void;
}) {
  const { role } = useStation();
  const history = useResource<Item[]>(role, historyPath(row));
  const rows = history.data;
  const valid = rows !== undefined && validHistory(rows, row, data);
  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent className="max-h-[90dvh] grid-cols-1 overflow-y-auto [overflow-wrap:anywhere] sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>
            {kinds[row.kind]}历史 · {row.code}
          </DialogTitle>
          <DialogDescription>
            {row.name} · {row.id} · 虚构演练 · 按版本倒序（东八区）
          </DialogDescription>
        </DialogHeader>
        {rows === undefined && <Pending {...history} />}
        {rows !== undefined && !valid && (
          <Pending error="历史与本站清单不一致，请重读概览后再查看。" reload={refresh} />
        )}
        {valid && (
          <ol className="divide-y">
            {rows
              .slice()
              .reverse()
              .map((version) => (
                <li key={version.version} className="space-y-2 py-3 text-sm">
                  <div className="flex flex-wrap justify-between gap-1">
                    <strong>
                      V{version.version} · {actions[version.action]}
                    </strong>
                    <span className="text-muted-foreground text-xs">{time(version.at)}</span>
                  </div>
                  <Summary row={version} data={data} />
                  {version.messageId && (
                    <p className="text-xs">
                      回执 #{version.sequence} · {version.messageId}
                    </p>
                  )}
                  <p className="text-muted-foreground text-xs">
                    {roles[version.role].name} · {version.actorId ?? "演示身份"}
                  </p>
                </li>
              ))}
          </ol>
        )}
      </DialogContent>
    </Dialog>
  );
}

type ListProps = {
  data: Overview;
  selectedTask?: string;
  role: Role;
  open: (row: Item) => void;
  edit: (value: Edit) => void;
};
export function Records({ kind, data, role, edit, open, selectedTask }: ListProps & { kind: Kind }) {
  const rows = selectedTask ? data.tasks.filter((row) => row.id === selectedTask) : data[collections[kind]];
  const operator = role === "operator";
  const needsNest = kind === "drone" && !data.nests.length;
  const needsDrone = kind === "task" && !data.drones.length;
  return (
    <section>
      <div className="flex flex-wrap items-center justify-between gap-2 p-4">
        <h2 className="panel-title">
          {kinds[kind]} · {rows.length}
        </h2>
        {operator && !selectedTask && (
          <Button
            size="sm"
            variant={rows.length ? "outline" : "default"}
            disabled={needsNest || needsDrone}
            onClick={() => edit({ action: "register", kind })}
          >
            <Plus />
            登记{kinds[kind]}
          </Button>
        )}
      </div>
      {!rows.length && (
        <Empty>
          {selectedTask ? "所选任务已不可用，请查看全部任务。" : `本站尚未登记${kinds[kind]}`}
          {needsNest && "，请先登记机巢"}
          {needsDrone && "，请先在设备页登记无人机"}
        </Empty>
      )}
      {!!rows.length && (
        <table className="data-table daily-table table-fixed" aria-label={`${kinds[kind]}清单`}>
          <thead>
            <tr>
              <th className="w-[37%]">名称与编码</th>
              <th>{kind === "task" ? "状态与归属" : "最后回执"}</th>
              <th className="w-24 text-right @xl:w-52">操作</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const block = operator && row.kind === "drone" ? bindingBlock(data, row) : undefined;
              const finishLabel = row.kind === "task" && nextDevice(row) ? "报告失败" : "结束任务";
              return (
                <tr key={row.id}>
                  <td className="[overflow-wrap:anywhere] whitespace-normal">
                    <p className="font-medium">{row.name}</p>
                    <p className="text-muted-foreground text-xs">
                      {row.code} · V{row.version}
                    </p>
                    <p className="text-muted-foreground text-xs">
                      {actions[row.action]} · {time(row.at)}
                    </p>
                  </td>
                  <td className="[overflow-wrap:anywhere] whitespace-normal">
                    <Summary row={row} data={data} />
                    {block && <p className="text-muted-foreground mt-1 text-xs">{block}</p>}
                  </td>
                  <td>
                    <div className="flex flex-wrap justify-end gap-1">
                      {operator && row.kind !== "task" && (
                        <Button size="xs" variant="outline" onClick={() => edit({ action: "telemetry", target: row })}>
                          填遥测
                        </Button>
                      )}
                      {operator && row.kind === "drone" && (
                        <Button
                          size="xs"
                          variant="outline"
                          disabled={!!block}
                          onClick={() => edit({ action: "bind", target: row })}
                        >
                          改关联
                        </Button>
                      )}
                      {operator && row.kind === "task" && planned(row) && nextDevice(row) && (
                        <Button size="xs" onClick={() => edit({ action: "arrival", target: row })}>
                          登记到点
                        </Button>
                      )}
                      {operator && row.kind === "task" && !ended(row) && (
                        <Button size="xs" variant="outline" onClick={() => edit({ action: "receipt", target: row })}>
                          {planned(row) ? finishLabel : "填进度"}
                        </Button>
                      )}
                      {role === "reviewer" && row.kind === "task" && ended(row) && !row.reviewNote && (
                        <Button size="xs" variant="outline" onClick={() => edit({ action: "review", target: row })}>
                          填复核
                        </Button>
                      )}
                      <Button variant="ghost" size="xs" aria-label={`${row.code} 版本历史`} onClick={() => open(row)}>
                        <History />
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
  );
}

function Alerts({ data, open }: Pick<ListProps, "data" | "open">) {
  if (!data.alerts.length) return <Empty>本站暂无航巡告警</Empty>;
  return (
    <table className="data-table daily-table table-fixed" aria-label="航巡告警与恢复">
      <thead>
        <tr>
          <th className="w-1/3">设备与告警</th>
          <th>发生 / 恢复</th>
          <th className="w-20">状态</th>
        </tr>
      </thead>
      <tbody>
        {data.alerts.map((a) => {
          const target = findItem(data, a.kind, a.targetId);
          if (!target) return null;
          return (
            <tr key={a.id}>
              <td className="[overflow-wrap:anywhere] whitespace-normal">
                <button
                  type="button"
                  onClick={() => open(target)}
                  className="text-left text-(--series-primary) hover:underline"
                >
                  {kinds[a.kind]} · {target.code}
                </button>
                <p>{a.type === "offline" ? "离线" : "低电量"}</p>
              </td>
              <td className="text-xs whitespace-normal">
                <p>
                  发生 V{a.openedVersion} · {time(a.openedAt)}
                </p>
                {a.recoveredAt && (
                  <p>
                    恢复 V{a.recoveredVersion} · {time(a.recoveredAt)}
                  </p>
                )}
              </td>
              <td
                className={a.status === "active" ? "text-amber-800 dark:text-amber-300" : "text-(--series-secondary)"}
              >
                {a.status === "active" ? "未恢复" : "已恢复"}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

export default function Workbench({ onChoose }: { onChoose?: () => void }) {
  const { role, station, actorId, month } = useStation();
  const [date, setDate] = useState(`${month}-01`);
  const [selectedTask, selectTask] = useState<string>();
  const overview = useResource<Overview>(role, stationPath(station.id, "aerial"));
  const [view, setView] = useState("equipment");
  const [edit, setEdit] = useState<Edit>();
  const [history, open] = useState<Item>();
  const data = overview.data && validOverview(overview.data, station.id) ? overview.data : undefined;
  const identityMissing = localIdentity && !validId(actorId);
  const active = data?.alerts.filter((a) => a.status === "active").length;
  function refresh() {
    open(undefined);
    overview.reload();
  }
  function changeView(next: string) {
    onChoose?.();
    selectTask(undefined);
    setView(next);
  }
  const lists = { role: identityMissing ? ("manager" as const) : role, open, edit: setEdit };
  return (
    <div className="space-y-4">
      <PageHeading
        title="航巡演练"
        detail={`${station.name} · ${roles[role].name}${role === "manager" ? "只读" : ""}`}
        reload={edit ? undefined : refresh}
      />
      <div className="bg-muted/50 space-y-1 rounded-lg border p-3 text-[0.8125rem]">
        <p>
          <strong>本机虚构演练</strong> ·
          仅手工记录样例，不连接或控制设备。在线状态和进度取自最后一次人工回执，时间为东八区。
        </p>
        {identityMissing && <p role="alert">当前身份编号无法核实，仅可查阅。请重新登录。</p>}
        {role === "reviewer" && !identityMissing && <p>审核员可为已结束的任务补充一次复核说明。</p>}
        {data && (
          <p>电量 ≤ {data.lowBatteryThreshold}% 触发低电告警。重新在线解除离线告警，电量高于阈值解除低电告警。</p>
        )}
      </div>
      {!data && (
        <Pending
          error={
            overview.error ?? (overview.data !== undefined ? "航巡记录与本站或关联资料不匹配，请重试。" : undefined)
          }
          reload={refresh}
        />
      )}
      {data && (
        <>
          <Tabs value={view} onValueChange={changeView} className="panel @container min-w-0 gap-0 overflow-hidden">
            <div className="overflow-x-auto border-b px-3 pt-2 pb-1">
              <TabsList variant="line" aria-label="航巡记录" className="h-auto max-w-full flex-wrap">
                <TabsTrigger value="equipment">设备</TabsTrigger>
                <TabsTrigger value="planning">计划与模板</TabsTrigger>
                <TabsTrigger value="tasks">任务 · {data.tasks.length}</TabsTrigger>
                <TabsTrigger value="alerts">告警 · {active} 未恢复</TabsTrigger>
              </TabsList>
            </div>
            <TabsContent value="equipment" className="divide-y">
              <Records data={data} {...lists} kind="nest" />
              <Records data={data} {...lists} kind="drone" />
            </TabsContent>
            <TabsContent value="planning">
              {view === "planning" && (
                <Planner
                  data={data}
                  operator={lists.role === "operator"}
                  date={date}
                  setDate={(next) => {
                    onChoose?.();
                    setDate(next);
                  }}
                  refresh={refresh}
                  showTask={(id, latest) => {
                    if (latest) overview.replace(latest);
                    else onChoose?.();
                    selectTask(id);
                    setView("tasks");
                  }}
                />
              )}
            </TabsContent>
            <TabsContent value="tasks">
              {selectedTask && (
                <Button variant="outline" size="sm" className="mt-3 ml-4" onClick={() => changeView("tasks")}>
                  查看全部任务
                </Button>
              )}
              <Records data={data} {...lists} selectedTask={selectedTask} kind="task" />
            </TabsContent>
            <TabsContent value="alerts">
              <Alerts data={data} open={open} />
            </TabsContent>
          </Tabs>
          {edit && (
            <Editor
              data={data}
              edit={edit}
              finish={(latest) => {
                setEdit(undefined);
                if (latest) overview.replace(latest);
                else overview.reload();
              }}
            />
          )}
          {history && <Versions data={data} row={history} close={() => open(undefined)} refresh={refresh} />}
        </>
      )}
    </div>
  );
}
