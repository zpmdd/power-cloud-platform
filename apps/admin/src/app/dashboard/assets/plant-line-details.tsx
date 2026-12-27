import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useResource } from "@/hooks/use-resource";
import { stationPath } from "@/lib/api";

import { useStation } from "../_components/scope";
import { Empty, Pending } from "../_components/state";
import { LedgerDetail, LedgerFields } from "./asset-details";
import { ComponentRows } from "./component-specs";
import { type LineRecord, type LineTarget, lineRows } from "./plant-lines";
import { findPlantNode, type PlantNode, targetKey } from "./plant-nodes";

function LineParameters({ items = [] }: { items?: { name: string; value: string }[] }) {
  if (
    !Array.isArray(items) ||
    items.length > 10 ||
    !items.every(
      (item) =>
        typeof item?.name === "string" &&
        item.name.trim() &&
        typeof item.value === "string" &&
        item.value.trim() &&
        Array.from(item.value).length <= 200 &&
        !/[\p{C}\p{Zl}\p{Zp}]/u.test(item.value),
    ) ||
    new Set(items.map((item) => item.name)).size !== items.length
  )
    return <Empty>本体参数格式不一致，请返回清单重新核对。</Empty>;
  return (
    <>
      {items.length < 10 && (
        <p className="text-muted-foreground mb-2 text-sm">
          {items.length ? `仅显示已登记的 ${items.length} 项，其余线路参数未提供。` : "本体档案未提供线路参数。"}
        </p>
      )}
      <ComponentRows parts={[]} lines={items.map(({ name, value }) => ({ name, value, unit: "" }))} />
    </>
  );
}

export function LineProfile({ stationName, row }: { stationName: string; row: LineRecord }) {
  const profile = row.profile;
  if (!profile) return <Empty>未登记线路本体档案</Empty>;
  return (
    <Tabs defaultValue="components" className="@container/details min-w-0 gap-4">
      <h3 className="panel-title">虚构线路本体档案 · V{row.version}</h3>
      <LedgerFields
        fields={[
          ["电站名称", stationName],
          ["设备间隔编码", profile.bayCode || "未提供"],
          ["设备名称", profile.name],
          ["设备类型", profile.type || "未提供"],
          ["型号厂家", profile.manufacturer || "未提供"],
          ["设备型号", profile.model || "未提供"],
          ["运行状态（登记值，非实时）", profile.runState],
          ["额定容量/数量", "未提供"],
          ["备注", "未提供"],
        ]}
      />
      <TabsList aria-label="设备台账详情">
        <TabsTrigger value="components">设备部件</TabsTrigger>
      </TabsList>
      <TabsContent value="components" className="min-w-0">
        <LineParameters items={profile.lineParameters} />
      </TabsContent>
    </Tabs>
  );
}

export function PlantLineDetails({ line, nodes }: { line: LineTarget; nodes: PlantNode[] }) {
  const { station, role } = useStation();
  const node =
    line.stationId === station.id && line.kind === "outgoing" ? findPlantNode(nodes, targetKey(line)) : undefined;
  const records = useResource<LineRecord[]>(role, node ? stationPath(station.id, "assets/plant-lines") : null);
  const row =
    node && records.data && lineRows(node, station.id, records.data)?.find((item) => item.line.key === node.key)?.row;
  return (
    <LedgerDetail label={`送出线路 · ${line.lineName}`} matched={!!row?.profile}>
      {!node && <Empty>当前目录未找到此送出线路，请返回清单刷新核对。</Empty>}
      {node && records.data === undefined && <Pending {...records} />}
      {node && records.data !== undefined && !row && (
        <Pending error="线路档案与本站目录不一致，请重读。" reload={records.reload} />
      )}
      {row && <LineProfile stationName={station.name} row={row} />}
    </LedgerDetail>
  );
}
