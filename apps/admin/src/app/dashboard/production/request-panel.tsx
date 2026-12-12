import { useState } from "react";

import { cn } from "cn";

import { Button } from "@/components/ui/button";
import { timestamp } from "@/lib/power";

import { useStation } from "../_components/scope";
import { Empty } from "../_components/state";
import { Filter, LocatedNumber, ProjectFilter, SearchField } from "./filters";
import { ListExport } from "./list-export";
import { type ApprovalRequest, availableActions, requestStates } from "./preapproval";
import { type Production, type ProductionTask, projectName, taskLabel, taskTab } from "./production";
import { RequestDialog } from "./request-dialog";
import { TaskDialog } from "./task-dialog";

const tones = {
  pending: "bg-amber-500/10 text-amber-800 dark:text-amber-300",
  returned: "bg-red-500/10 text-red-700 dark:text-red-300",
  approved: "bg-teal-500/10 text-(--series-secondary)",
};

type Props = {
  requests: ApprovalRequest[];
  currentProject?: string;
  production: Production;
  locatedId: string;
  clearLocation: () => void;
  locateTask: (task: ProductionTask) => void;
  saved: (request: ApprovalRequest) => void;
  refresh: () => void;
  showPlans: () => void;
};

const scopeNotes = {
  manager: "管理者只读",
  reviewer: "审核员可处理待预审申请",
  operator: "运行员可修改已退回申请并重送",
};
const destinations = { execute: "任务执行", review: "结果审核", history: "维护查询" };

export function RequestPanel({
  requests,
  currentProject,
  production,
  locatedId,
  clearLocation,
  locateTask,
  saved,
  refresh,
  showPlans,
}: Props) {
  const { station, role } = useStation();
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("");
  const [project, setProject] = useState("");
  const [selected, setSelected] = useState<ApprovalRequest>();
  const [task, setTask] = useState<ProductionTask>();
  const needle = query.trim().replace(/^#/, "").toLowerCase();
  const rows = locatedId
    ? requests.filter((row) => row.id === locatedId)
    : requests.filter(
        (row) =>
          (!status || row.status === status) &&
          (!project || projectName(row) === project) &&
          [row.title, row.planName, row.id, row.taskId].some((text) => text?.toLowerCase().includes(needle)),
      );
  const tasks = new Map(
    production.tasks.filter((item) => item.stationId === station.id).map((item) => [item.id, item]),
  );
  const pending = requests.filter((row) => row.status === "pending").length;
  const returned = requests.filter((row) => row.status === "returned").length;
  return (
    <section className="panel overflow-hidden">
      <div className="space-y-3 p-4 @xl:px-5">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h2 className="panel-title">执行前预审</h2>
          <span role="status" className="text-muted-foreground text-xs tabular-nums">
            本站共 {requests.length} 条 · 待预审 {pending} · 已退回 {returned} · 已通过{" "}
            {requests.length - pending - returned}
            {(locatedId || status || project || needle) && ` · 当前显示 ${rows.length} 条`}
          </span>
          <ListExport title="执行前预审" rows={rows} />
        </div>
        <p className="text-muted-foreground text-xs leading-5">
          {scopeNotes[role]} · 本机试用。仅统计选择预审的计划，通过后生成一张生产工单。
        </p>
        {locatedId ? (
          <LocatedNumber kind="申请" id={locatedId} clear={clearLocation} />
        ) : (
          requests.length > 0 && (
            <div className="flex flex-wrap gap-2">
              <SearchField value={query} change={setQuery} placeholder="方案、任务、申请编号或工单编号" />
              <ProjectFilter current={currentProject} rows={requests} value={project} change={setProject} />
              <Filter label="预审状态" value={status} change={setStatus} options={requestStates} />
            </div>
          )
        )}
      </div>
      {!rows.length ? (
        <Empty>
          {locatedId && "本站未找到该申请，请刷新核对。"}
          {!locatedId && (requests.length ? "没有符合筛选条件的预审申请" : "本站暂无预审申请")}
          {!locatedId &&
            (requests.length ? (
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setStatus("");
                  setProject("");
                  setQuery("");
                }}
              >
                重置筛选
              </Button>
            ) : (
              role === "operator" && (
                <Button variant="outline" size="sm" onClick={showPlans}>
                  选择生产方案
                </Button>
              )
            ))}
        </Empty>
      ) : (
        <div className="overflow-x-auto">
          <table className="data-table @max-lg:**:is-[td,th]:px-2">
            <thead>
              <tr>
                <th>送审计划</th>
                <th className="hidden @3xl:table-cell">计划起止日期</th>
                <th>预审状态</th>
                <th className="hidden @4xl:table-cell">最近说明或意见</th>
                <th className="text-right">操作</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const latest = row.history.at(-1);
                const access = availableActions(role, station.id, row, production.plans);
                let action = "详情";
                if (access.review) action = "预审";
                if (access.resubmit) action = "修改重送";
                const candidate = row.taskId ? tasks.get(row.taskId) : undefined;
                const linked =
                  candidate?.approvalRequestId && candidate.approvalRequestId !== row.id ? undefined : candidate;
                const dates = `${row.startDate} 至 ${row.endDate}`;
                return (
                  <tr key={row.id}>
                    <td className="max-w-72 [overflow-wrap:anywhere] whitespace-normal">
                      <p className="font-medium">{row.title}</p>
                      <p className="text-muted-foreground mt-1 text-xs">
                        {row.planName} · 方案 V{row.planVersion}
                      </p>
                      <p className="text-muted-foreground mt-1 text-xs">项目部　{projectName(row)}</p>
                      <p className="text-muted-foreground mt-1 text-xs" title={row.id}>
                        申请 #{row.id.slice(-10)} · V{row.version}
                      </p>
                      <p className="text-muted-foreground mt-1 text-xs @3xl:hidden">{dates}</p>
                    </td>
                    <td className="hidden @3xl:table-cell">{dates}</td>
                    <td>
                      <span className={cn("rounded-md px-1.5 py-0.5 text-xs font-medium", tones[row.status])}>
                        {requestStates[row.status]}
                      </span>
                      {row.status === "pending" && access.outdated && (
                        <p className="text-destructive mt-2 text-xs">方案版本有变</p>
                      )}
                      {row.taskId && (
                        <Button
                          className="mt-1 block h-auto p-0 text-xs text-(--series-primary)"
                          variant="link"
                          title={row.taskId}
                          aria-label={linked ? `查看${taskLabel(linked)}` : `刷新工单 ${row.taskId}`}
                          onClick={() => (linked ? setTask(linked) : refresh())}
                        >
                          工单 #{row.taskId.slice(-10)}
                          {!linked && " · 刷新"}
                        </Button>
                      )}
                      {linked && (
                        <Button
                          variant="link"
                          size="sm"
                          className="h-auto p-0 text-xs text-(--series-primary)"
                          aria-label={`在${destinations[taskTab(linked)]}中定位${taskLabel(linked)}`}
                          onClick={() => locateTask(linked)}
                        >
                          定位到{destinations[taskTab(linked)]}
                        </Button>
                      )}
                    </td>
                    <td className="hidden max-w-52 @4xl:table-cell">
                      <p className="line-clamp-2 [overflow-wrap:anywhere] whitespace-normal">
                        {latest?.note || "未填写意见"}
                      </p>
                      {latest && (
                        <time className="text-muted-foreground mt-1 block text-xs" dateTime={latest.at}>
                          {timestamp(latest.at)}
                        </time>
                      )}
                    </td>
                    <td className="text-right">
                      <Button
                        size="sm"
                        variant="ghost"
                        className="text-(--series-primary)"
                        onClick={() => setSelected(row)}
                        aria-label={`${action} ${row.title} 申请 #${row.id.slice(-10)} · ${dates}`}
                      >
                        {action}
                      </Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {selected && (
        <RequestDialog
          source={selected}
          currentProject={currentProject}
          plans={production.plans}
          saved={saved}
          close={() => setSelected(undefined)}
          refresh={refresh}
        />
      )}
      {task && <TaskDialog task={task} readOnly close={() => setTask(undefined)} refresh={refresh} saved={refresh} />}
    </section>
  );
}
