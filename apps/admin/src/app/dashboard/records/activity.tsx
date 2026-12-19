import { useEffect, useState } from "react";

import { RefreshCw } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ApiError, errorMessage, jsonRequest, localIdentity, stationPath } from "@/lib/api";
import { type Role, roles, timestamp } from "@/lib/power";

import { useStation } from "../_components/scope";
import { Empty, Pending } from "../_components/state";

const resources = {
  task: "巡检任务",
  inspectionPlan: "巡检方案",
  standard: "巡检标准",
  production: "生产任务与方案",
  request: "生产预审",
  energy: "发电日报",
  plan: "发电月计划",
  gridPlan: "上网月计划",
  reading: "独立计量日报",
  asset: "设备台账、分类与位置",
  terminal: "终端档案与绑定",
  organization: "组织档案与草案",
  site: "站点档案",
  defect: "缺陷与消缺",
  share: "缺陷案例共享",
  assessment: "考核奖惩",
  safety: "安全检查",
  hazard: "隐患治理",
  event: "不安全事件",
  tool: "工器具",
  checkCategory: "检查类别",
  checkItem: "检查项",
  monthlyCheck: "月检填报",
  training: "培训记录",
  certificate: "持证管理",
  permitDrills: "两票流程演练",
  aerial: "航巡演练",
  imagery: "航巡影像与复核",
  exchange: "采集与共享演练",
};

type Resource = keyof typeof resources;

function isResource(value: string): value is Resource {
  return Object.hasOwn(resources, value);
}

type Activity = {
  id: number;
  stationId: string;
  at: string;
  role: Role;
  actorId: string | null | undefined;
  resource: Resource | null;
  action: string;
  subjectId: string;
  version: number | null;
};
type ActivityPage = { items: Activity[]; nextBefore: number | null };
type Query = { resource: Resource | "all"; cursors: number[] };
const pageSize = 50;

function readPage(page: unknown, stationId: string, query: Query): ActivityPage | undefined {
  if (!page || typeof page !== "object" || !("items" in page) || !("nextBefore" in page)) return;
  const { items, nextBefore } = page;
  if (!Array.isArray(items) || items.length > pageSize) return;
  if (
    nextBefore !== null &&
    (typeof nextBefore !== "number" || !Number.isSafeInteger(nextBefore) || nextBefore !== items.at(-1)?.id)
  )
    return;
  const rows: Activity[] = [];
  let before = query.cursors.at(-1) ?? Infinity;
  for (const item of items) {
    if (
      item?.stationId !== stationId ||
      !Number.isSafeInteger(item.id) ||
      item.id <= 0 ||
      item.id >= before ||
      typeof item.resource !== "string" ||
      !item.resource.trim() ||
      (query.resource !== "all" && query.resource !== item.resource) ||
      typeof item.role !== "string" ||
      !Object.hasOwn(roles, item.role) ||
      (item.actorId !== null &&
        item.actorId !== undefined &&
        (typeof item.actorId !== "string" || !/^[0-9a-f]{32}$/.test(item.actorId))) ||
      typeof item.action !== "string" ||
      !item.action.trim() ||
      typeof item.subjectId !== "string" ||
      !item.subjectId.trim() ||
      typeof item.at !== "string" ||
      !Number.isFinite(Date.parse(item.at)) ||
      (item.version !== null && (!Number.isSafeInteger(item.version) || item.version < 0))
    )
      return;
    // “全部业务”可含新版服务新增的分类，仅保留页面需要的字段。
    rows.push({
      id: item.id,
      stationId,
      at: item.at,
      role: item.role,
      // 旧记录可能没有操作人字段，不能据此推断为演示操作。
      actorId: Object.hasOwn(item, "actorId") ? item.actorId : undefined,
      resource: isResource(item.resource) ? item.resource : null,
      action: item.action,
      subjectId: item.subjectId,
      version: item.version,
    });
    before = item.id;
  }
  return { items: rows, nextBefore };
}

function activityError(error: unknown, resource: Query["resource"]) {
  if (!(error instanceof ApiError)) return errorMessage(error);
  if (error.status === 400 && resource !== "all") return "当前服务无法按此业务筛选，请切换到“全部业务”或重试。";
  if (error.status === 404) return "当前服务未提供本站操作记录，其他记录仍可查看。";
  if (error.status === 403) return "无权查看本站操作记录，请核对角色和授权站点。";
  if (error.status === 401) return "登录已失效，请重新登录。";
  return "无法读取本站操作记录，请重试。";
}

function ActorNumber({ id }: { id: Activity["actorId"] }) {
  if (id === undefined || id === null) {
    const label = id === null && !localIdentity ? "演示角色" : "未记录";
    return <span className="text-muted-foreground">{label}</span>;
  }
  const short = `${id.slice(0, 6)}…${id.slice(-4)}`;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          size="xs"
          variant="link"
          className="px-0 font-mono underline decoration-dotted"
          aria-label={`查看操作人完整业务编号，${short}`}
        >
          {short}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" aria-label="操作人完整业务编号">
        <p className="text-muted-foreground text-xs">操作人业务编号</p>
        <code className="text-sm break-all select-all">{id}</code>
      </PopoverContent>
    </Popover>
  );
}

function ActivityTable({ items }: { items: Activity[] }) {
  return (
    <div className="max-h-[60vh] overflow-auto">
      <table className="data-table @max-4xl:[&_td]:px-2 @max-4xl:[&_th]:px-2" aria-label="本站操作记录">
        <thead className="bg-card sticky top-0 z-10">
          <tr>
            <th>操作时间</th>
            <th>业务</th>
            <th>操作</th>
            <th>对象编号或日期</th>
            <th>变更后版本</th>
            <th>角色</th>
            <th>操作人业务编号</th>
          </tr>
        </thead>
        <tbody>
          {items.map((item) => (
            <tr key={item.id}>
              <td>
                <time dateTime={item.at}>{timestamp(item.at)}</time>
              </td>
              <td>
                {item.resource === null ? (
                  <span className="text-muted-foreground" title="当前版本尚未识别此分类">
                    其他业务
                  </span>
                ) : (
                  resources[item.resource]
                )}
              </td>
              <td className="max-w-48 min-w-24 font-medium whitespace-normal">{item.action}</td>
              <td className="max-w-64 min-w-32 [overflow-wrap:anywhere] whitespace-normal select-all">
                {item.subjectId}
              </td>
              <td>{item.version ?? "—"}</td>
              <td>{roles[item.role].name}</td>
              <td>
                <ActorNumber id={item.actorId} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function StationActivity() {
  const { station, role } = useStation();
  const [query, setQuery] = useState<Query>({ resource: "all", cursors: [] });
  const [result, setResult] = useState<{ query: Query; data?: ActivityPage; error?: string } | undefined>(undefined);
  const { resource, cursors } = query;
  const current = result?.query === query ? result : undefined;
  const data = current?.data;
  const next = data?.nextBefore;

  function selectResource(value: string) {
    if (value === "all" || isResource(value)) setQuery({ resource: value, cursors: [] });
  }

  useEffect(() => {
    if (role !== "manager") return;
    const controller = new AbortController();
    const { signal } = controller;
    const params = new URLSearchParams({ limit: String(pageSize) });
    if (query.resource !== "all") params.set("resource", query.resource);
    const before = query.cursors.at(-1);
    if (before !== undefined) params.set("before", String(before));
    const path = stationPath(station.id, `activity?${params}`);
    void jsonRequest<unknown>(role, path, signal).then(
      (page) => {
        if (signal.aborted) return;
        const parsed = readPage(page, station.id, query);
        if (parsed) setResult({ query, data: parsed });
        else setResult({ query, error: "操作记录格式异常或与本站查询条件不符，请重试。" });
      },
      (error) => {
        if (!signal.aborted) setResult({ query, error: activityError(error, query.resource) });
      },
    );
    return () => controller.abort();
  }, [role, station.id, query]);

  return (
    <section className="panel overflow-hidden">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b p-4 @xl:px-5">
        <div>
          <h2 className="panel-title">本站业务变更</h2>
          <p className="text-muted-foreground mt-1 text-xs">
            仅展示启用记录后的成功变更，最新在前。操作人业务编号仅区分虚构账号，点击可查看全号。
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Select value={resource} onValueChange={selectResource}>
            <SelectTrigger size="sm" aria-label="按业务分类筛选">
              <SelectValue />
            </SelectTrigger>
            <SelectContent position="popper">
              <SelectItem value="all">全部业务</SelectItem>
              {Object.entries(resources).map(([value, label]) => (
                <SelectItem key={value} value={value}>
                  {label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button size="sm" variant="outline" onClick={() => selectResource(resource)}>
            <RefreshCw />
            刷新到最新
          </Button>
        </div>
      </header>
      {!data && <Pending error={current?.error} reload={() => setQuery({ ...query })} />}
      {data &&
        (data.items.length ? (
          <ActivityTable items={data.items} />
        ) : (
          <Empty>
            {resource === "all" ? "本站暂无操作记录" : "此业务暂无操作记录"}
            {resource !== "all" && (
              <Button size="sm" variant="outline" onClick={() => selectResource("all")}>
                查看全部业务
              </Button>
            )}
          </Empty>
        ))}
      {(data !== undefined || cursors.length > 0) && (
        <footer className="flex flex-wrap items-center justify-between gap-3 border-t px-4 py-3 @xl:px-5">
          <span className="text-muted-foreground text-xs tabular-nums" aria-live="polite">
            第 {cursors.length + 1} 页{data && ` · 本页 ${data.items.length} 条`}
          </span>
          <div className="flex gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={!cursors.length}
              onClick={() => setQuery({ resource, cursors: cursors.slice(0, -1) })}
            >
              上一页
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={!next}
              onClick={() => next && setQuery({ resource, cursors: [...cursors, next] })}
            >
              下一页
            </Button>
          </div>
        </footer>
      )}
    </section>
  );
}
