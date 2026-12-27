import type { Area, Asset, Model } from "./assets";

export type PlantNode = {
  key: string;
  areaId: string;
  name: string;
  children: PlantNode[];
  members?: string[];
  note?: string;
  unavailable?: boolean;
};

type Primary = Pick<Asset, "id" | "type" | "model">;
export const primaryTypes = new Set(["主变", "箱变", "SVG"]);

export function voltageGroups(devices: Primary[], models: Model[]) {
  const groups = new Map<number, string[]>();
  for (const item of devices) {
    const model = models.find(
      (row) =>
        row.model === item.model &&
        row.type === item.type &&
        Array.isArray(row.deviceIds) &&
        row.deviceIds.includes(item.id),
    );
    const voltage = model?.parameters?.find((p) => p.name === "高压侧电压" || p.name === "额定电压");
    if (voltage?.unit !== "kV" || !Number.isFinite(voltage.value) || voltage.value <= 0) continue;
    const members = groups.get(voltage.value) ?? [];
    members.push(item.id);
    groups.set(voltage.value, members);
  }
  return [...groups.entries()].sort(([left], [right]) => right - left);
}

export function areaBranch(area: Area): PlantNode {
  return { key: area.id, areaId: area.id, name: area.name, children: area.children.map(areaBranch) };
}

// 厂站树是对现有区域的只读导航。分组键仅供界面选中，不作为区域编号发给服务。
export function plantNodes(root: Area, primary: Primary[] = [], models: Model[] = []) {
  const boost = root.children.find((area) => area.id === `${root.id}-A2` && area.name === "升压区");
  const yard = root.children.find((area) => area.id === `${root.id}-A1` && area.name === "发电区");
  if (!boost?.deviceIds || !yard?.deviceIds || boost.children.length) return root.children.map(areaBranch);
  function pending(area: Area, name: string, children: PlantNode[] = []): PlantNode {
    return {
      key: `${area.id}/${name}`,
      areaId: area.id,
      name,
      children,
      members: [],
      unavailable: true,
      note: `本站未提供${name}归属，暂不能核对该节点设备。`,
    };
  }
  const ids = primary.map((item) => item.id);
  const primaryNode: PlantNode = {
    key: `${boost.id}/primary`,
    areaId: boost.id,
    name: "一次设备",
    members: ids,
    note: "虚构分类按升压区的主变、箱变和 SVG 筛选。电压取型号高压侧或额定电压，缺项只列在一次设备中。",
    children: voltageGroups(primary, models).map(([kv, members]) => ({
      key: `${boost.id}/kv/${kv}`,
      areaId: boost.id,
      name: `${kv} kV 设备`,
      members,
      children: [],
      note: "按型号高压侧电压或额定电压归类，未核定接线关系。",
    })),
  };
  primaryNode.children.push(pending(boost, "站用电系统"));
  const collector = pending(yard, "集电线路", yard.children.map(areaBranch));
  collector.note = "下列方阵取自发电区。线路归属未提供，暂按区域浏览方阵。";
  const nodes: PlantNode[] = [
    {
      ...areaBranch(boost),
      name: "升压站",
      members: boost.deviceIds.filter((id) => !ids.includes(id)),
      note: "升压区直属设备中已归入一次设备的记录请展开查看。",
      children: [primaryNode, pending(boost, "二次设备")],
    },
    {
      ...areaBranch(yard),
      name: "厂区",
      members: yard.deviceIds,
      note: "仅显示发电区直属设备，展开集电线路查看方阵。",
      children: [collector],
    },
    pending(root, "送出线路"),
    ...root.children.filter((item) => item !== boost && item !== yard).map(areaBranch),
  ];
  return nodes;
}

export function findPlantNode(items: PlantNode[], key: string): PlantNode | undefined {
  for (const item of items) {
    if (item.key === key) return item;
    const child = findPlantNode(item.children, key);
    if (child) return child;
  }
}

export function nodeDevices(rows: Asset[], node?: PlantNode) {
  if (!node?.members) return rows;
  const allowed = new Set(node.members);
  return rows.filter((row) => row.areaId === node.areaId && allowed.has(row.id));
}
