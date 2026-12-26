"use client";

import { useState } from "react";

import { ArrowLeft, ArrowUpRight, Copy, Plus } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { useResource } from "@/hooks/use-resource";
import { localIdentity, stationPath } from "@/lib/api";
import { roles } from "@/lib/power";

import { PageHeading } from "../../_components/controls";
import { useStation } from "../../_components/scope";
import { Empty, Pending } from "../../_components/state";
import { useMenuApplication } from "../../_components/workspace/menu-application";
import { pageFor } from "../../_components/workspace/navigation";
import { WorkspaceLink } from "../../_components/workspace/workspace";
import { Editor } from "./editor";
import type { Pair } from "./photos";
import {
  type Case,
  can,
  conclusion,
  isBatch,
  isMark,
  labels,
  type Overview,
  type Scope,
  states,
  taskName,
  validOverview,
} from "./records";

function DefectLink({ id, stationId }: { id: string; stationId: string }) {
  const { update, station } = useStation();
  if (station.id !== stationId) return null;
  return (
    <Button size="sm" variant="outline" asChild>
      <WorkspaceLink href="/dashboard/defects" onNavigate={() => update({ recordDefectId: id })}>
        查看缺陷单 <ArrowUpRight />
      </WorkspaceLink>
    </Button>
  );
}

export function History({ row, data }: { row: Case; data: Overview }) {
  const menu = useMenuApplication();
  const defect = row.defectId;
  return (
    <section className="panel min-w-0 space-y-3 p-4 [overflow-wrap:anywhere]">
      <h2 className="panel-title">判读与复核历史 · {row.history.length}</h2>
      <p className="text-muted-foreground text-xs">影像记录 {row.id} · 东八区</p>
      {defect && (
        <div className="bg-muted flex flex-wrap items-center gap-2 rounded-md p-3 text-sm">
          <strong>已生成虚构缺陷单</strong>
          <code className="select-all">{defect}</code>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              if (!navigator.clipboard) {
                toast.error("请手动复制单号。");
                return;
              }
              void navigator.clipboard.writeText(defect).then(
                () => toast.success("已复制单号"),
                () => toast.error("请手动复制单号。"),
              );
            }}
          >
            <Copy />
            复制单号
          </Button>
          {menu && pageFor("/dashboard/defects", menu.available) && (
            <DefectLink id={defect} stationId={row.stationId} />
          )}
        </div>
      )}
      <ol className="divide-y">
        {row.history
          .slice()
          .reverse()
          .map((step) => (
            <li className="space-y-1 py-3 text-sm" key={step.version}>
              <div className="flex flex-wrap items-baseline justify-between gap-1">
                <span className="font-medium">
                  V{step.version} · {labels[step.action]} · {roles[step.role].name}
                </span>
                <time className="text-muted-foreground text-xs" dateTime={step.at}>
                  {step.at.slice(0, 19).replace("T", " ")}
                </time>
              </div>
              {isBatch(step) ? (
                <p>
                  {taskName(data, step.taskId)} · {step.visible.name} / {step.thermal.name}
                </p>
              ) : (
                <>
                  {isMark(step) && (
                    <p>
                      {conclusion(step)} · 标记（{step.x}, {step.y}）
                      {step.categoryName && ` · ${step.categoryName} V${step.categoryVersion}`}
                    </p>
                  )}
                  <p>{step.note}</p>
                </>
              )}
              <details className="text-muted-foreground text-xs">
                <summary className="cursor-pointer">核对本次记录</summary>
                <p>操作身份 {step.actorId ?? "演示角色"}</p>
                <p>请求号 {step.requestId}</p>
                {isBatch(step) && (
                  <>
                    <p>
                      任务号 {step.taskId} · 设备 {step.deviceId}
                    </p>
                    <p>
                      可见光 · {step.visible.size} 字节 · SHA-256 {step.visible.sha256}
                    </p>
                    <p>
                      红外 · {step.thermal.size} 字节 · SHA-256 {step.thermal.sha256}
                    </p>
                  </>
                )}
              </details>
            </li>
          ))}
      </ol>
    </section>
  );
}

export function CaseList({ data, scope, open }: { data: Overview; scope: Scope; open: (id: string) => void }) {
  const operator = can(scope, "capture");
  return (
    <div className="panel @container min-w-0 overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 p-4">
        <h2 className="panel-title">影像记录 · {data.items.length}</h2>
        {operator && (
          <Button size="sm" disabled={!data.tasks.length || !data.devices.length} onClick={() => open("new")}>
            <Plus />
            登记首批影像
          </Button>
        )}
      </div>
      {!data.tasks.length && <Empty>本站暂无已完成任务。请运行员在“航巡演练”中登记任务并填报完成回执。</Empty>}
      {!!data.tasks.length && !data.devices.length && <Empty>本站暂无可选设备。</Empty>}
      {!!data.tasks.length && !!data.devices.length && !data.items.length && (
        <Empty>本站尚未登记影像，可由运行员选择已完成任务和设备登记首批。</Empty>
      )}
      {!!data.items.length && (
        <table className="data-table daily-table table-fixed" aria-label="本站航巡影像记录">
          <thead>
            <tr>
              <th className="w-[42%]">首批任务与设备</th>
              <th>进度与判读</th>
              <th className="w-20 text-right @lg:w-28">操作</th>
            </tr>
          </thead>
          <tbody>
            {data.items.map((row) => {
              const mark = row.history.filter(isMark).at(-1);
              const active = row.allowedActions.some((a) => can(scope, a, row));
              return (
                <tr key={row.id}>
                  <td className="[overflow-wrap:anywhere] whitespace-normal">
                    <p className="font-medium">{taskName(data, row.taskId)}</p>
                    <span className="text-muted-foreground text-xs">
                      {data.devices.find((d) => d.id === row.deviceId)?.name} · {row.deviceId}
                    </span>
                  </td>
                  <td className="[overflow-wrap:anywhere] whitespace-normal">
                    <p className={active ? "font-medium text-(--series-primary)" : undefined}>
                      {states[row.status]} · V{row.version}
                    </p>
                    <span className="text-muted-foreground text-xs">
                      {mark && `${labels[mark.action]}${conclusion(mark)} · `}
                      {row.defectId ? "已建单" : `${row.history.filter(isBatch).length} 批`}
                    </span>
                  </td>
                  <td className="text-right">
                    <Button variant={active ? "outline" : "ghost"} size="sm" onClick={() => open(row.id)}>
                      {active ? "办理" : "查看"}
                    </Button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );
}

function Board({ scope, onChoose }: { scope: Scope; onChoose?: () => void }) {
  const overview = useResource<Overview>(scope.role, stationPath(scope.stationId, "imagery"));
  const [selection, select] = useState<string>();
  const [reserve, keep] = useState<Pair>();
  const data = overview.data && validOverview(overview.data, scope.stationId) ? overview.data : undefined;
  const row = data?.items.find((r) => r.id === selection);
  function open(id: string) {
    onChoose?.();
    select(id);
  }
  function close() {
    onChoose?.();
    keep(undefined);
    select(undefined);
    overview.reload();
  }
  return (
    <div className="min-w-0 space-y-4">
      <PageHeading
        title="航巡影像判读"
        detail="已完成任务 · 双通道对照 · 人工复核"
        reload={selection ? undefined : overview.reload}
      />
      <div className="bg-muted/50 text-muted-foreground space-y-1 rounded-lg border p-3 text-xs">
        <p>
          仅限本机虚构演练。请勿选择现场或人员照片，原图会保留附加信息。图内标记不代表地理位置，红外色块不表示温度。
        </p>
        <p>复核确认异常会生成一张本站虚构缺陷单，并计入本机缺陷统计。</p>
        {scope.actorId === undefined && <p role="alert">未能核实账号身份，仅可查阅，请重新登录。</p>}
        {scope.role === "manager" && <p>管理者仅可查阅本站影像和历史。</p>}
      </div>
      {!data && (
        <Pending
          error={overview.error ?? (overview.data !== undefined ? "影像清单与本站或历史记录不符。" : undefined)}
          reload={overview.reload}
        />
      )}
      {data && !selection && <CaseList data={data} scope={scope} open={open} />}
      {data && selection && (row || selection === "new") && (
        <>
          <Editor
            key={`${selection}-${row?.version ?? 0}`}
            row={row}
            data={data}
            scope={scope}
            reserve={reserve}
            close={close}
            update={(latest, saved, pair) => {
              overview.replace(latest);
              if (saved) {
                keep(saved.status === "pending" || saved.status === "interpreted" ? pair : undefined);
                select(saved.id);
              }
            }}
          />
          {row && <History row={row} data={data} />}
        </>
      )}
      {data && selection && !row && selection !== "new" && (
        <Empty>
          本站记录已变化。
          <Button onClick={close}>
            <ArrowLeft />
            返回清单
          </Button>
        </Empty>
      )}
    </div>
  );
}

export function Imagery({ onChoose }: { onChoose?: () => void }) {
  const { role, station, actorId, username } = useStation();
  return (
    <Board
      key={JSON.stringify([station.id, role, username, actorId])}
      onChoose={onChoose}
      scope={{ role, stationId: station.id, actorId: localIdentity ? actorId : null }}
    />
  );
}
