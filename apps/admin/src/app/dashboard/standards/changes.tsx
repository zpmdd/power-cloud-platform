import { dispatchSummary } from "../plans/dispatch-counts";
import {
  type CheckItem,
  type Configuration,
  fillLabel,
  objectKey,
  objectLabel,
  type PlanImpact,
  type Standard,
} from "./shared";

type Change = [field: string, before: string, after: string];

function Differences({ rows, before, after }: { rows: Change[]; before: string; after: string }) {
  if (!rows.length) return <p className="text-muted-foreground text-xs">内容和顺序相同。</p>;
  return (
    <div className="overflow-x-auto rounded-lg border">
      <table className="data-table min-w-[28rem] table-fixed">
        <thead>
          <tr>
            <th className="w-[30%]">变更项</th>
            <th>{before}</th>
            <th>{after}</th>
          </tr>
        </thead>
        <tbody className="[overflow-wrap:anywhere] whitespace-normal">
          {rows.map(([key, oldValue, newValue]) => (
            <tr key={JSON.stringify([key, oldValue, newValue])} className="align-top">
              <td>{key}</td>
              <td className="text-muted-foreground">{oldValue || "—"}</td>
              <td className="font-medium text-(--series-primary)">{newValue || "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function itemMap(items: CheckItem[], other: CheckItem[]) {
  return new Map(
    items.map((item, index) => {
      const matches = (row: CheckItem) => row.target === item.target && row.name === item.name;
      const repeated = items.filter(matches).length > 1 || other.filter(matches).length > 1;
      const owner = repeated ? objectKey(item.inspectionObject) : "";
      return [JSON.stringify([owner, item.target, item.name]), { item, index, repeated }] as const;
    }),
  );
}

function fields(item: CheckItem) {
  return {
    所属设备或区域: objectLabel(item.inspectionObject),
    巡视项目: item.project ?? item.name,
    巡视标准: item.standard,
    巡视方法: item.method,
    填报类型: fillLabel(item),
    相机标识: item.photoMark ? "显示" : "",
    选项: item.options.join("、"),
    示例: item.example,
  };
}

export function StandardDiff({ before, after }: { before: Standard; after: Standard }) {
  const rows: Change[] = [];
  if (!!before.referenceStopped !== !!after.referenceStopped) {
    const status = (row: Standard) => (row.referenceStopped ? "已停止新引用" : "未停止新引用");
    rows.push(["引用状态", status(before), status(after)]);
  }
  for (const [key, label] of [
    ["name", "标准名称"],
    ["groupName", "标准分组"],
    ["deviceType", "设备类型"],
    ["inspectionType", "巡检类型"],
    ["sortOrder", "排序号"],
  ] as const) {
    if (before[key] !== after[key]) rows.push([label, String(before[key] ?? ""), String(after[key] ?? "")]);
  }
  const oldAreas = before.inspectionAreas?.join("、") ?? "";
  const newAreas = after.inspectionAreas?.join("、") ?? "";
  if (oldAreas !== newAreas) rows.push(["巡检区域", oldAreas, newAreas]);
  const oldItems = itemMap(before.items, after.items);
  const newItems = itemMap(after.items, before.items);
  for (const key of new Set([...oldItems.keys(), ...newItems.keys()])) {
    const prev = oldItems.get(key);
    const next = newItems.get(key);
    const item = prev?.item ?? next?.item;
    if (!item) continue;
    const prefix = prev?.repeated || next?.repeated ? `${objectLabel(item.inspectionObject)} / ` : "";
    const title = `${prefix}${item.target} / ${item.name}`;
    if (!prev || !next) {
      const summary = Object.values(fields(item)).filter(Boolean).join(" · ");
      rows.push([
        title,
        prev ? `移除第 ${prev.index + 1} 项 · ${summary}` : "",
        next ? `新增第 ${next.index + 1} 项 · ${summary}` : "",
      ]);
      continue;
    }
    if (prev.index !== next.index) rows.push([`${title} · 顺序`, String(prev.index + 1), String(next.index + 1)]);
    const changed = fields(next.item);
    for (const [field, value] of Object.entries(fields(prev.item))) {
      const current = changed[field as keyof typeof changed];
      if (value !== current) rows.push([`${title} · ${field}`, value, current]);
    }
  }
  return <Differences rows={rows} before={`标准 V${before.version}`} after={`标准 V${after.version}`} />;
}

export function PlanDiff({
  before,
  after,
  names,
}: {
  before: Configuration;
  after: Configuration;
  names: Map<string, string>;
}) {
  const rows: Change[] = [];
  if (after.removed && !before.removed) rows.push(["方案目录", "现行", "已移出"]);
  if (before.enabled !== after.enabled)
    rows.push(["派单状态", before.enabled ? "启用" : "停用", after.enabled ? "启用" : "停用"]);
  if ((before.description ?? "") !== (after.description ?? ""))
    rows.push(["方案描述", before.description ?? "", after.description ?? ""]);
  if (before.workPlan !== after.workPlan) rows.push(["生产工作计划", before.workPlan, after.workPlan]);
  if (before.cycle !== after.cycle) rows.push(["执行周期", before.cycle, after.cycle]);
  if ((before.plannedExecutionCount ?? null) !== (after.plannedExecutionCount ?? null))
    rows.push(["计划执行数", String(before.plannedExecutionCount ?? ""), String(after.plannedExecutionCount ?? "")]);
  const describe = (plan: Configuration, id: string) => {
    const position = plan.bindings.findIndex((ref) => ref.id === id);
    return position === -1 ? "" : `第 ${position + 1} 项 · V${plan.bindings[position].version}`;
  };
  for (const id of new Set([...before.bindings, ...after.bindings].map((ref) => ref.id))) {
    const previous = describe(before, id);
    const current = describe(after, id);
    if (previous !== current) rows.push([names.get(id) ?? id, previous, current]);
  }
  return <Differences rows={rows} before={`方案 V${before.version}`} after={`方案 V${after.version}`} />;
}

export function StoppedReferences({ impact, enabling = false }: { impact: PlanImpact; enabling?: boolean }) {
  const { plan, stoppedReferences } = impact;
  if (!stoppedReferences?.length) return null;
  return (
    <section className="space-y-1 rounded-lg border p-3 text-sm wrap-anywhere">
      <h3 className="font-medium">已停止新引用的标准</h3>
      {stoppedReferences.map(({ id, version, stoppedVersion, currentBinding }) => {
        const original = plan.standards.find(
          (s) => s.stationId === plan.stationId && s.id === id && s.version === version,
        );
        if (!original || !plan.bindings.some((ref) => ref.id === id && ref.version === version)) return null;
        const retained = currentBinding && !plan.removed;
        return (
          <p key={id}>
            {original.name} · {id} · V{stoppedVersion} 停止新引用 · {retained && enabling && "启用后"}
            {retained ? "仍沿用" : "仅历史引用"} V{version}
          </p>
        );
      })}
    </section>
  );
}

export function Issued({ impact, readOnly = false }: { impact: PlanImpact; readOnly?: boolean }) {
  const { issued, note, detail, breakdown } = dispatchSummary(impact);
  const { plan, taskCount, versionTaskCount, unversionedTaskCount } = impact;
  const empty = issued === 0 && !note && versionTaskCount === 0 && unversionedTaskCount === 0;
  const pending = issued === "待核";
  const units = (count: number) => (Number.isSafeInteger(count) && count >= 0 ? `${count} 单` : "未提供");
  return (
    <div className="bg-muted/60 space-y-1 rounded-lg p-3 text-sm leading-relaxed wrap-anywhere tabular-nums">
      <p>
        {empty && !readOnly && `方案 V${plan.version} · `}
        全期各版本{pending ? "历史留存" : "累计已派"} <strong>{units(taskCount)}</strong>
        {empty ? (
          <>
            {!detail && " · 状态未分列"}
            {!readOnly && " · 仅影响后续派单"}
          </>
        ) : (
          <>
            {" · "}V{plan.version} {pending ? "留存" : "已派"} {units(versionTaskCount)}
            {" · "}未记录方案版本 {units(unversionedTaskCount)}
          </>
        )}
      </p>
      {!empty && (
        <p>
          {breakdown}
          {detail && "（有效含归档，撤派留存）"}
        </p>
      )}
      {!empty && !readOnly && <p>变更仅影响后续派单，原单及引用保留。</p>}
    </div>
  );
}
