import { useState, useSyncExternalStore } from "react";

import { Eye, Pencil, Send, Trash2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { Role } from "@/lib/power";

import { useTableRows } from "../organization/list-tools";
import { FaultHoursCell } from "./current-duration";
import { type Defect, permission, powerText, timeText } from "./defects";
import { StatusLabel } from "./fields";

export type WorkTarget = { item: Defect; process: boolean; summaryOnly?: boolean };

const headers = [
  "电站名称",
  "设备/缺陷位置",
  "缺陷故障描述",
  "故障类别",
  "发现时间",
  "恢复时间",
  "故障时长（h）",
  "状态",
  "操作",
];
const reviewHeaders = ["电站名称", "缺陷描述", "审核类型", "操作"];

const subscribeToHydration = () => () => undefined;

// 静态列表保留原始单元格和读屏说明，挂载后才使用页面的浮签和 Portal。
function useHydrated() {
  return useSyncExternalStore(
    subscribeToHydration,
    () => true,
    () => false,
  );
}

export function UnavailableAction({
  action,
  iconOnly = false,
  label = action,
}: {
  action: "修改" | "删除";
  iconOnly?: boolean;
  label?: string;
}) {
  const Icon = action === "修改" ? Pencil : Trash2;
  const hint = `${action} · 暂未开放`;
  const hydrated = useHydrated();
  const trigger = (
    <span className={iconOnly ? "inline-flex align-middle" : undefined} title={iconOnly ? undefined : hint}>
      <Button
        type="button"
        disabled
        variant={iconOnly ? "ghost" : "outline"}
        size={iconOnly ? "icon-sm" : "sm"}
        aria-label={label}
        aria-description={iconOnly && label === action ? "暂未开放" : undefined}
      >
        <Icon />
        {!iconOnly && action}
      </Button>
    </span>
  );
  if (!iconOnly || !hydrated) return trigger;
  return (
    <Tooltip>
      <TooltipTrigger asChild>{trigger}</TooltipTrigger>
      <TooltipContent sideOffset={4}>{hint}</TooltipContent>
    </Tooltip>
  );
}

export function WorkTable({
  records,
  stationName,
  review,
  role,
  readOnly,
  open,
}: {
  records: Defect[];
  stationName: string;
  review: boolean;
  role: Role;
  readOnly: boolean;
  open: (target: WorkTarget, trigger?: HTMLButtonElement) => void;
}) {
  const { visible, pager } = useTableRows(records, {});
  const [checked, setChecked] = useState(new Set<string>());
  const count = visible.filter((item) => checked.has(item.id)).length;
  const cols = review ? reviewHeaders : headers;
  const maintenance = !review && role === "operator" && !readOnly;
  const hydrated = useHydrated();
  const stationCell = (
    <td className="max-w-48 min-w-28 wrap-anywhere whitespace-pre-wrap" title={review ? stationName : undefined}>
      {stationName}
    </td>
  );
  const stationColumn =
    review || !hydrated ? (
      stationCell
    ) : (
      <Tooltip>
        <TooltipTrigger asChild>{stationCell}</TooltipTrigger>
        <TooltipContent sideOffset={4} className="wrap-anywhere whitespace-pre-wrap">
          {stationName}
        </TooltipContent>
      </Tooltip>
    );

  function toggle(items: Defect[], selected: boolean) {
    const next = new Set(checked);
    for (const item of items) {
      if (selected) next.add(item.id);
      else next.delete(item.id);
    }
    setChecked(next);
  }

  return (
    <>
      {checked.size > 0 && (
        <div className="flex items-center gap-2 px-4 pb-2 text-sm">
          <span role="status">已选 {checked.size} 条</span>
          <Button variant="ghost" size="sm" onClick={() => setChecked(new Set())}>
            清空勾选
          </Button>
        </div>
      )}
      <div className="overflow-x-auto">
        <table aria-label={review ? "消缺审核列表" : "缺陷故障列表"} className="data-table [&_td]:px-2 [&_th]:px-2">
          <thead>
            <tr>
              <th className="w-10 text-center">
                <input
                  type="checkbox"
                  aria-label="全选本页"
                  ref={(node) => {
                    if (node) node.indeterminate = count > 0 && count < visible.length;
                  }}
                  disabled={!visible.length}
                  checked={count > 0 && count === visible.length}
                  onChange={(event) => toggle(visible, event.target.checked)}
                />
              </th>
              {cols.map((name) => (
                <th key={name} scope="col">
                  {name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {visible.map((item) => {
              const reviewType = item.reportReviewType?.trim() ? item.reportReviewType : undefined;
              const canProcess = !readOnly && Boolean(permission(role, item.status));
              const viewButton = (
                <Button
                  size="icon-sm"
                  variant="ghost"
                  title={review ? "查看" : undefined}
                  aria-label={`查看工单 ${item.id}`}
                  onClick={(event) =>
                    open({ item, process: review && canProcess }, review ? undefined : event.currentTarget)
                  }
                >
                  <Eye />
                </Button>
              );
              const processButton = !review && canProcess && (
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label={`处理工单 ${item.id}`}
                  onClick={() => open({ item, process: true })}
                >
                  <Send />
                </Button>
              );
              return (
                <tr key={item.id} className={checked.has(item.id) ? "bg-(--series-primary)/8" : undefined}>
                  <td className="text-center">
                    <input
                      type="checkbox"
                      aria-label={`选择工单 ${item.id}`}
                      checked={checked.has(item.id)}
                      onChange={(event) => toggle([item], event.target.checked)}
                    />
                  </td>
                  {stationColumn}
                  {!review && (
                    <td className="max-w-52 min-w-32 wrap-anywhere whitespace-pre-wrap">
                      {item.deviceName || "—"}
                      <div className="text-muted-foreground text-xs">{item.location || "位置未记录"}</div>
                    </td>
                  )}
                  <td className="max-w-96 min-w-44 wrap-anywhere whitespace-pre-wrap">
                    {item.description}
                    {review && (
                      <div className="text-muted-foreground mt-1 text-xs">
                        设备名称 · {item.deviceName || "未提供"}　设备类型 ·{" "}
                        {item.deviceType?.trim() ? item.deviceType : "未提供"}
                      </div>
                    )}
                    <div title={item.id} className="text-muted-foreground mt-1 text-xs select-all">
                      #{item.id}
                    </div>
                    {(item.discoveredBy ||
                      item.affectedPowerKw != null ||
                      item.safetyMeasures ||
                      (!review && reviewType)) && (
                      <details className="mt-1 space-y-1 text-xs">
                        <summary className="cursor-pointer text-(--series-primary)">报缺补充信息</summary>
                        {item.discoveredBy && <div>发现人 · {item.discoveredBy}</div>}
                        {item.affectedPowerKw != null && <div>影响发电功率 · {powerText(item.affectedPowerKw)} kW</div>}
                        {!review && reviewType && <div>审核类型（原单摘录） · {reviewType}</div>}
                        {item.safetyMeasures && <div>安全措施 · {item.safetyMeasures}</div>}
                      </details>
                    )}
                  </td>
                  {review ? (
                    <td className="max-w-52 min-w-24 wrap-anywhere whitespace-pre-wrap">
                      {reviewType || <span className="text-muted-foreground">未提供</span>}
                    </td>
                  ) : (
                    <>
                      <td className="max-w-44 min-w-20 wrap-anywhere whitespace-pre-wrap">
                        {item.categoryName || "—"}
                      </td>
                      <td className="w-26 min-w-24 whitespace-normal">{timeText(item.discoveredAt)}</td>
                      <td className="w-26 min-w-24 whitespace-normal">{timeText(item.recoveredAt)}</td>
                      <FaultHoursCell item={item} />
                      <td>
                        <StatusLabel status={item.status} />
                      </td>
                    </>
                  )}
                  <td className="w-px">
                    <div className="flex items-center text-(--series-primary)">
                      {!review && hydrated ? (
                        <Tooltip>
                          <TooltipTrigger asChild>{viewButton}</TooltipTrigger>
                          <TooltipContent side="top" sideOffset={4}>
                            查看
                          </TooltipContent>
                        </Tooltip>
                      ) : (
                        viewButton
                      )}
                      {maintenance && <UnavailableAction action="修改" iconOnly />}
                      {processButton && hydrated ? (
                        <Tooltip>
                          <TooltipTrigger asChild>{processButton}</TooltipTrigger>
                          <TooltipContent sideOffset={4}>处理</TooltipContent>
                        </Tooltip>
                      ) : (
                        processButton
                      )}
                      {maintenance && <UnavailableAction action="删除" iconOnly />}
                    </div>
                  </td>
                </tr>
              );
            })}
            {!records.length && (
              <tr>
                <td colSpan={cols.length + 1} className="text-muted-foreground h-16 text-center">
                  暂无数据
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {records.length > 0 && pager}
    </>
  );
}
