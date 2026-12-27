import type { Area, Asset, PlantAssignment, PlantTarget } from "./assets";

export type PlantNode = {
  key: string;
  areaId: string;
  name: string;
  children: PlantNode[];
  members?: string[];
  note?: string;
  preset?: TargetDraft;
};

export const targetNames = {
  primary: "一次设备 · 电压等级组",
  auxiliary: "一次设备 · 站用电系统",
  secondary: "二次设备",
  collector: "集电线路 · 方阵",
  outgoing: "送出线路",
};

export type TargetDraft = { kind: string; voltageKv?: string; lineName?: string; arrayName?: string };

export function plantTarget({ kind, voltageKv, lineName, arrayName }: TargetDraft): PlantTarget | undefined {
  const name = (text?: string) =>
    typeof text === "string" && text.trim() === text && text.length > 0 && text.length <= 40 && !/\p{C}/u.test(text);
  if (
    kind === "primary" &&
    typeof voltageKv === "string" &&
    /^(?:0|[1-9]\d{0,3})(?:\.\d{1,3})?$/.test(voltageKv) &&
    Number(voltageKv) > 0
  )
    return { kind, voltageKv: String(Number(voltageKv)) };
  if (kind === "auxiliary" || kind === "secondary") return { kind };
  if (kind === "outgoing" && lineName && name(lineName)) return { kind, lineName };
  if (kind === "collector" && lineName && arrayName && name(lineName) && name(arrayName))
    return { kind, lineName, arrayName };
}

export function validAssignment(row?: PlantAssignment) {
  if (!row || !Number.isSafeInteger(row.version) || row.version < 0) return false;
  if ("released" in row)
    return row.released === true && row.version > 0 && row.target === null && Object.keys(row).length === 3;
  if (Object.keys(row).length !== 2) return false;
  if (!row.version) return row.target === null;
  const value = row.target;
  if (!value || typeof value !== "object") return false;
  const target = plantTarget(value);
  return !!target && Object.keys(value).length === Object.keys(target).length && targetKey(value) === targetKey(target);
}

// 节点键保留路径各段边界，同名方阵只能在同一条集电线路内合并。
export function targetKey({ kind, voltageKv, lineName, arrayName }: TargetDraft) {
  return JSON.stringify([kind, voltageKv, lineName, arrayName]);
}

export function targetLabel(target: PlantTarget) {
  if (target.kind === "primary") return `一次设备 / ${target.voltageKv} kV 设备`;
  if (target.kind === "collector") return `集电线路 / ${target.lineName} / ${target.arrayName}`;
  if (target.kind === "outgoing") return `送出线路 / ${target.lineName}`;
  return targetNames[target.kind];
}

// 只从整站登记派生的原路径定位成员，显示名和原分区名称都不能作为键。
export function memberPath(node?: PlantNode) {
  if (!node?.preset || !node.members?.length || node.key !== targetKey(node.preset)) return;
  const { kind, voltageKv, lineName, arrayName } = node.preset;
  if (kind === "primary" && voltageKv) return `升压站 / 一次设备 / ${voltageKv} kV 设备`;
  if (kind === "outgoing" && lineName) return `送出线路「${lineName}」`;
  if (kind === "collector" && lineName) {
    const line = `厂区 / 集电线路「${lineName}」`;
    return arrayName ? `${line} / 方阵「${arrayName}」` : line;
  }
}

export function areaBranch(area: Area): PlantNode {
  return { key: area.id, areaId: area.id, name: area.name, children: area.children.map(areaBranch) };
}

// 归属分组可以跨图面区域，始终在本站清单按设备编号取交集。未登记和已解除的设备留在原分区。
export function plantNodes(root: Area, rows: Asset[], operations = false) {
  const assigned = new Set<string>();
  const groups = new Map<string, PlantNode>();
  function group(preset: TargetDraft, name: string, parent?: PlantNode) {
    const key = targetKey(preset);
    const existing = groups.get(key);
    if (existing) return existing;
    const node: PlantNode = { key, name, areaId: root.id, preset, members: [], children: [] };
    groups.set(key, node);
    parent?.children.push(node);
    return node;
  }
  const primary = group({ kind: "primary" }, "一次设备");
  const secondary = group({ kind: "secondary" }, "二次设备");
  const collector = group({ kind: "collector" }, "集电线路");
  const outgoing = group({ kind: "outgoing" }, "送出线路");
  for (const item of rows) {
    const record = item.plantAssignment;
    if (item.stationId !== root.id || !record?.target || !validAssignment(record) || assigned.has(item.id)) continue;
    assigned.add(item.id);
    const target = record.target;
    if (target.kind === "primary") {
      group(target, `${target.voltageKv} kV 设备`, primary).members?.push(item.id);
    } else if (target.kind === "collector") {
      const line = group({ kind: "collector", lineName: target.lineName }, target.lineName, collector);
      group(target, target.arrayName, line).members?.push(item.id);
    } else if (target.kind === "outgoing") {
      group(target, target.lineName, outgoing).members?.push(item.id);
    } else if (target.kind === "auxiliary") {
      group(target, "站用电系统", primary).members?.push(item.id);
    } else {
      secondary.members?.push(item.id);
    }
  }
  group({ kind: "auxiliary" }, "站用电系统", primary);
  function sortAndCount(node: PlantNode): string[] {
    const level = (child: PlantNode) => Number(child.preset?.voltageKv ?? 0);
    node.children.sort((a, b) =>
      node === primary ? level(b) - level(a) : a.name.localeCompare(b.name, "zh-CN", { numeric: true }),
    );
    const descendants = node.children.flatMap(sortAndCount);
    if (operations && node === primary && descendants.length) {
      const members = [...(node.members ?? []), ...descendants];
      // 直属成员留在本级，合计另列，不能把升压区未核定的设备算成一次设备。
      node.children.push({
        ...node,
        key: `${node.key}/total`,
        name: "一次设备成员合计",
        members,
        children: [],
        note: "含本站一次设备本级、电压等级组及站用电系统的登记设备。",
      });
      node.note = "仅列一次设备本级直属设备。下级设备请查看各分组或成员合计。";
      return members;
    }
    if (descendants.length) node.members = descendants;
    node.note = node.members?.length
      ? "按本站虚构台账归属显示，含下级登记设备。此分组不代表电气接线。"
      : "本站此节点尚无明确登记的设备。";
    return node.members ?? [];
  }
  for (const node of [primary, secondary, collector, outgoing]) sortAndCount(node);

  function original(area: Area): PlantNode {
    return {
      key: area.id,
      areaId: area.id,
      name: area.name,
      members: area.deviceIds?.filter((id) => !assigned.has(id)),
      children: area.children.map(original),
      note: "按原分区显示直属设备，厂站归属未核定。",
    };
  }
  const boost = root.children.find((area) => area.id === `${root.id}-A2` && area.name === "升压区");
  const yard = root.children.find((area) => area.id === `${root.id}-A1` && area.name === "发电区");
  const branch = (area: Area | undefined, name: string, children: PlantNode[]): PlantNode => {
    const node = area ? original(area) : { key: `${root.id}/${name}`, areaId: root.id, members: [], children: [] };
    return { ...node, name, children: [...children, ...node.children] };
  };
  const nodes = [
    branch(boost, "升压站", [primary, secondary]),
    branch(yard, "厂区", [collector]),
    outgoing,
    ...root.children.filter((item) => item !== boost && item !== yard).map(original),
  ];
  const direct = root.deviceIds?.filter((id) => !assigned.has(id));
  if (direct?.length)
    nodes.push({
      key: `${root.id}/direct`,
      name: "站直属设备",
      areaId: root.id,
      members: direct,
      children: [],
      note: "厂站归属未核定。",
    });
  return nodes;
}

// 厂站模型直列具名线路。合计仍指向原分组，保留原分区和厂区各自的直属设备。
export function modelYard(nodes: PlantNode[], selected: string) {
  const yard = nodes.find((node) => node.children[0]?.preset?.kind === "collector");
  if (!yard) return;
  const [total, ...areas] = yard.children;
  return {
    node: yard,
    children: [...total.children, ...areas],
    total,
    collapse: selected === yard.key ? nodes.find((node) => node.children[0]?.preset?.kind === "primary") : undefined,
  };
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
  return rows.filter((row) => (node.preset ? row.stationId : row.areaId) === node.areaId && allowed.has(row.id));
}
