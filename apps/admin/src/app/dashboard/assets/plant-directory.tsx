import { useEffect, useId, useState } from "react";

import { ChevronRight, Folder, PanelLeftClose, PanelLeftOpen } from "lucide-react";

import { Button } from "@/components/ui/button";

import { validPositions } from "./area-frames";
import { type Area, type Asset, flattenAreas } from "./assets";
import { isLineNode } from "./plant-lines";
import { areaBranch, findPlantNode, type PlantNode, plantNodes, validAssignment } from "./plant-nodes";
import { StationDirectory } from "./station-directory";

export function plantDirectory(root: Area | undefined, rows?: Asset[], error?: string) {
  if (!root) return { nodes: [] };
  if (!rows && !error) return { nodes: [], notice: "正在读取本站设备归属…" };
  const ids = flattenAreas(root).flatMap((area) => area.deviceIds ?? []);
  if (
    !rows ||
    !validPositions(root, root, rows) ||
    rows.length !== root.deviceCount ||
    ids.length !== rows.length ||
    new Set(ids).size !== ids.length ||
    flattenAreas(root).some((area) => !Array.isArray(area.deviceIds)) ||
    rows.some((item) => item.plantAssignment !== undefined && !validAssignment(item.plantAssignment))
  ) {
    return { nodes: root.children.map(areaBranch), notice: error ?? "归属清单与本站设备未能核对，暂按原分区显示。" };
  }
  const supported = rows.every((item) => item.plantAssignment !== undefined);
  return {
    nodes: plantNodes(root, rows),
    ledger: supported ? rows : undefined,
    notice: supported
      ? "分组按虚构归属登记。未核定设备保留在原分区。"
      : "未提供完整归属资料，未核定设备仍按原分区显示。",
  };
}

type TreeProps = { nodes: PlantNode[]; selected: string; choose: (node: PlantNode) => void };

function PlantBranch({ node, selected, choose }: Omit<TreeProps, "nodes"> & { node: PlantNode }) {
  const containsSelection = !!findPlantNode(node.children, selected);
  const [open, setOpen] = useState(containsSelection);
  useEffect(() => {
    if (containsSelection) setOpen(true);
  }, [containsSelection]);
  const id = useId();
  return (
    <li>
      <div className="flex items-center">
        {node.children.length ? (
          <Button
            aria-expanded={open}
            aria-controls={id}
            aria-label={`${open ? "折叠" : "展开"}${node.name}`}
            size="icon-sm"
            variant="ghost"
            onClick={() => setOpen(!open)}
          >
            <ChevronRight className={open ? "rotate-90" : ""} />
          </Button>
        ) : (
          <Folder aria-hidden className="text-muted-foreground mx-2 size-3.5 shrink-0" />
        )}
        <button
          type="button"
          title={node.note}
          aria-pressed={selected === node.key}
          onClick={() => choose(node)}
          className="hover:bg-muted min-w-0 flex-1 rounded-md px-1 py-1.5 text-left wrap-anywhere aria-pressed:bg-(--series-primary)/10 aria-pressed:text-(--series-primary)"
        >
          {node.name}
          {node.members && (
            <span className="text-muted-foreground ml-1 text-xs tabular-nums">
              {!node.preset && "未核定 "}
              {isLineNode(node) && "成员 "}
              {node.members.length} 台
            </span>
          )}
        </button>
      </div>
      {node.children.length > 0 && (
        <ul hidden={!open} id={id} className="ml-2 border-l">
          {node.children.map((child) => (
            <PlantBranch key={child.key} node={child} selected={selected} choose={choose} />
          ))}
        </ul>
      )}
    </li>
  );
}

export function PlantDirectory({
  title,
  blocked,
  nodes = [],
  selected = "",
  choose,
  pick,
  notice,
}: Partial<TreeProps> & {
  title: string;
  blocked?: string;
  pick: (id: string) => void;
  notice?: string;
}) {
  const [collapsed, setCollapsed] = useState(false);
  const id = useId();
  return (
    <aside className="panel peer relative min-w-0 p-2 @5xl:data-[collapsed=false]:w-60" data-collapsed={collapsed}>
      <Button
        size="icon-sm"
        variant="ghost"
        aria-expanded={!collapsed}
        aria-controls={id}
        aria-label={`${collapsed ? "展开" : "收起"}${title}栏`}
        className={collapsed ? "" : "absolute top-3 right-1"}
        onClick={() => setCollapsed(!collapsed)}
      >
        {collapsed ? <PanelLeftOpen /> : <PanelLeftClose />}
      </Button>
      <div id={id} hidden={collapsed}>
        <StationDirectory blocked={blocked} title={title} pick={pick} selected={selected}>
          {choose && nodes.length > 0 && (
            <ul className="ml-1 border-l">
              {nodes.map((node) => (
                <PlantBranch key={node.key} node={node} selected={selected} choose={choose} />
              ))}
            </ul>
          )}
        </StationDirectory>
        {notice && <p className="text-muted-foreground mt-2 text-xs">{notice}</p>}
      </div>
    </aside>
  );
}
