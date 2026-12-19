import { Fragment, useState } from "react";

import { Button } from "@/components/ui/button";
import { roles, timestamp } from "@/lib/power";

import { statuses } from "../../defects/defects";
import { StatusLabel } from "../../defects/fields";
import { channelName, channels, labels, states } from "../_imagery/records";
import { actions, defectStates, findings, type Item, type Report } from "./report";

function distribution<K extends string>(labels: Record<K, string>, counts: Record<K, number>) {
  return (Object.keys(labels) as K[]).map((k) => (
    <span key={k}>
      {labels[k]} {counts[k]}
    </span>
  ));
}

export function Statistics({ data }: { data: Report }) {
  const s = data.summary;
  return (
    <section className="panel @container min-w-0 overflow-hidden text-sm">
      <div className="space-y-3 p-4">
        <h2 className="panel-title">汇总与月趋势</h2>
        <dl className="grid grid-cols-2 gap-3 tabular-nums @lg:grid-cols-3 @4xl:grid-cols-6">
          {[
            ["命中任务 / 已完成", `${s.coveredTasks} / ${s.completedTasks}`],
            ["命中设备 / 可选", `${s.coveredDevices} / ${s.availableDevices}`],
            ["两批齐备 / 总单", `${s.paired} / ${s.total}`],
            ["已复核", s.approved],
            ["影像退回次数", s.returns],
            ["归档 / 关联工单", `${s.archived} / ${s.defects}`],
          ].map(([label, value]) => (
            <div key={label}>
              <dt className="text-muted-foreground text-xs">{label}</dt>
              <dd className="text-lg font-semibold">{value}</dd>
            </div>
          ))}
        </dl>
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 border-t pt-3 text-xs tabular-nums">
          <dt className="text-muted-foreground">影像状态</dt>
          <dd className="flex flex-wrap gap-x-4 gap-y-1">{distribution(states, s.byStatus)}</dd>
          <dt className="text-muted-foreground">初判</dt>
          <dd className="flex flex-wrap gap-x-4 gap-y-1">{distribution(findings, s.byInitial)}</dd>
          <dt className="text-muted-foreground">最近复检</dt>
          <dd className="flex flex-wrap gap-x-4 gap-y-1">{distribution(findings, s.byFinding)}</dd>
          <dt className="text-muted-foreground">工单状态</dt>
          <dd className="flex flex-wrap gap-x-4 gap-y-1">{distribution(defectStates, s.byDefectStatus)}</dd>
          {!!s.byCategory.length && (
            <>
              <dt className="text-muted-foreground">报缺类别</dt>
              <dd className="flex flex-wrap gap-x-4 gap-y-1 [overflow-wrap:anywhere]">
                {s.byCategory.map((c) => (
                  <span key={JSON.stringify([c.categoryId, c.categoryName])}>
                    {c.categoryName}（{c.categoryId}） {c.count}
                  </span>
                ))}
              </dd>
            </>
          )}
        </dl>
        {!!data.periods.length && (
          <p className="text-muted-foreground text-xs">
            仅列命中的首批月份，按当前状态回看。待更正单仍保留上次复检意见。任务、设备按筛选范围去重，跨月数量不可直接相加。
          </p>
        )}
      </div>
      {!!data.periods.length && (
        <div className="overflow-x-auto">
          <table className="data-table" aria-label="按首批登记月统计">
            <thead>
              <tr>
                <th>首批月</th>
                <th>影像单</th>
                <th>任务 / 设备</th>
                <th>两批齐备</th>
                <th>复检正常 / 异常 / 未判读</th>
                <th>退回次数</th>
                <th>待更正</th>
                <th>已复核</th>
                <th>工单 / 归档</th>
              </tr>
            </thead>
            <tbody>
              {data.periods.map((p) => (
                <tr key={p.month}>
                  <td>{p.month}</td>
                  <td>{p.total}</td>
                  <td>
                    {p.coveredTasks} / {p.coveredDevices}
                  </td>
                  <td>{p.paired}</td>
                  <td>
                    {p.byFinding.clear} / {p.byFinding.abnormal} / {p.byFinding.unknown}
                  </td>
                  <td>{p.returns}</td>
                  <td>{p.byStatus.returned}</td>
                  <td>{p.approved}</td>
                  <td>
                    {p.defects} / {p.archived}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function History({ row, number, tasks }: { row: Item; number: string; tasks: Map<string, Report["tasks"][number]> }) {
  const defect = row.defect;
  return (
    <div className="space-y-3 text-sm [overflow-wrap:anywhere] whitespace-normal">
      <div>
        <p className="font-semibold select-text">
          影像单 {row.id} · 退回 {row.returnCount} 次
        </p>
        <p className="text-muted-foreground text-xs">图件序号仅对应本次报告。跨报告请核对影像单号与原图号。</p>
      </div>
      <ol className="space-y-3 border-l pl-3">
        {row.history.map((s, i) => {
          const task = "visible" in s ? tasks.get(s.taskId) : undefined;
          const correction = s.action === "compare" && row.history[i - 1]?.action === "return";
          return (
            <li key={s.version} className="space-y-1">
              <p className="flex flex-wrap items-center gap-x-3">
                <strong className="font-medium">
                  V{s.version} · {correction ? "更正复检意见" : labels[s.action]}
                </strong>
                <span className="text-muted-foreground text-xs">
                  {roles[s.role].name} · {timestamp(s.at)}
                </span>
              </p>
              {"visible" in s ? (
                <>
                  <p>
                    {task?.code} · {task?.name} · {s.taskId}
                  </p>
                  {task?.deviceIds && (
                    <div className="text-muted-foreground text-xs [overflow-wrap:anywhere]">
                      <p>
                        计划日期 {task.plannedDate} · 计划 V{task.planVersion}（{task.planId}）
                      </p>
                      <p>
                        模板 {task.templateName} V{task.templateVersion}（{task.templateId}）
                      </p>
                      <p>任务登记时的设备次序　{task.deviceIds.join(" → ")}</p>
                    </div>
                  )}
                  <div className="grid min-w-0 gap-2 @2xl:grid-cols-2">
                    {channels.map((key, index) => {
                      const file = s[key];
                      return (
                        <div key={key} className="bg-muted/50 space-y-1 rounded-md p-2 text-xs">
                          <p>
                            {number}-{(s.action === "capture" ? 1 : 3) + index} · {channelName[key]} · {file.name}
                          </p>
                          <p>
                            原图号 <span className="select-all">{file.id}</span> · {file.size} 字节
                          </p>
                          <p className="text-muted-foreground">
                            SHA-256 <span className="select-all">{file.sha256}</span>
                          </p>
                        </div>
                      );
                    })}
                  </div>
                </>
              ) : (
                <p className="whitespace-pre-wrap">
                  {"finding" in s && (
                    <span className="font-medium">
                      {findings[s.finding]}
                      {s.categoryName && ` · ${s.categoryName}`}　
                    </span>
                  )}
                  {s.note}
                </p>
              )}
            </li>
          );
        })}
      </ol>
      {defect ? (
        <div className="space-y-2 border-t pt-3">
          <p className="font-medium">
            关联缺陷单 {defect.id} · V{defect.version} <StatusLabel status={defect.status} />
          </p>
          <p>
            {defect.categoryName}（{defect.categoryId}） · 报缺于 {timestamp(defect.reportedAt)}
          </p>
          <p className="whitespace-pre-wrap">最近提交的消缺结果　{defect.result || "尚未提交"}</p>
          <ol className="space-y-2 border-l pl-3">
            {defect.history.map((h) => (
              <li key={h.version}>
                <p>
                  V{h.version} · {actions[h.action]} · {statuses[h.status]}{" "}
                  <span className="text-muted-foreground text-xs">
                    {roles[h.role].name} · {timestamp(h.at)}
                  </span>
                </p>
                {h.note && <p className="whitespace-pre-wrap">{h.note}</p>}
              </li>
            ))}
          </ol>
        </div>
      ) : (
        <p className="text-muted-foreground">未关联缺陷单</p>
      )}
    </div>
  );
}

export function Cases({ data, only }: { data: Report; only: (id: string) => void }) {
  const [opened, open] = useState<string | undefined>(data.filters.caseId);
  const tasks = new Map(data.tasks.map((t) => [t.id, t]));
  const devices = new Map(data.devices.map((d) => [d.id, d]));
  return (
    <section className="panel @container min-w-0 overflow-hidden">
      <h2 className="panel-title p-4">影像明细 · {data.items.length} 单</h2>
      <table className="data-table daily-table table-fixed" aria-label="影像与工单核对">
        <thead>
          <tr>
            <th className="w-[42%]">任务与设备</th>
            <th>判读与工单</th>
            <th className="w-24 text-right @xl:w-44">操作</th>
          </tr>
        </thead>
        <tbody>
          {data.items.map((row, i) => {
            const expanded = row.id === opened;
            const task = tasks.get(row.taskId);
            const number = String(i + 1).padStart(3, "0");
            return (
              <Fragment key={row.id}>
                <tr>
                  <td className="space-y-1 [overflow-wrap:anywhere] whitespace-normal">
                    <p className="font-medium">
                      {number} · {task?.code} · {task?.name}
                    </p>
                    {row.recaptureTaskId && row.recaptureTaskId !== row.taskId && (
                      <p>复检 · {tasks.get(row.recaptureTaskId)?.code}</p>
                    )}
                    <p className="text-muted-foreground text-xs">
                      {devices.get(row.deviceId)?.name} · {row.deviceId}
                    </p>
                    <p className="text-muted-foreground text-xs">首批 {timestamp(row.capturedAt)}</p>
                  </td>
                  <td className="space-y-1 [overflow-wrap:anywhere] whitespace-normal">
                    <p className="font-medium">
                      {states[row.status]} · V{row.version}
                    </p>
                    <p className="text-muted-foreground text-xs">
                      初判{findings[row.initialFinding ?? "unknown"]} · 复检{findings[row.finding ?? "unknown"]}
                    </p>
                    {row.defect ? <StatusLabel status={row.defect.status} /> : <span className="text-xs">未建单</span>}
                  </td>
                  <td>
                    <div className="flex flex-wrap justify-end gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        aria-expanded={expanded}
                        aria-label={`${expanded ? "收起" : "查看"}第${number}单明细`}
                        onClick={() => open(expanded ? undefined : row.id)}
                      >
                        {expanded ? "收起" : "明细"}
                      </Button>
                      {!data.filters.caseId && (
                        <Button variant="ghost" size="sm" onClick={() => only(row.id)}>
                          仅看此单
                        </Button>
                      )}
                    </div>
                  </td>
                </tr>
                {expanded && (
                  <tr>
                    <td colSpan={3}>
                      <History row={row} number={number} tasks={tasks} />
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}
