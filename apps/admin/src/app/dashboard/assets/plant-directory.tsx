import { useEffect, useId, useState } from "react";

import { ChevronRight, Folder, PanelLeftClose, PanelLeftOpen } from "lucide-react";

import { Button } from "@/components/ui/button";
import { errorMessage, jsonRequest, stationPath } from "@/lib/api";

import { useStation } from "../_components/scope";
import { type Area, type Asset, assetQuery, emptyFilters, type Model } from "./assets";
import { areaBranch, type PlantNode, plantNodes, primaryTypes } from "./plant-nodes";
import { StationDirectory } from "./station-directory";

export function usePlantDirectory(root?: Area) {
  const { role, station } = useStation();
  const [result, setResult] = useState<{ root: Area; rows: Asset[]; models: Model[]; error?: string } | undefined>(
    undefined,
  );
  const boost = root?.children.find((item) => item.id === `${station.id}-A2` && item.name === "升压区");
  useEffect(() => {
    if (!root || root.id !== station.id || !boost || !boost.deviceIds) return;
    const controller = new AbortController();
    const signal = controller.signal;
    const base = stationPath(station.id, "assets");
    async function read(area: Area) {
      const assets = await jsonRequest<Asset[]>(role, base + assetQuery(area.id, emptyFilters), signal);
      const rows = assets.filter(
        (row) =>
          row.stationId === station.id &&
          row.areaId === area.id &&
          area.deviceIds?.includes(row.id) &&
          primaryTypes.has(row.type),
      );
      const names = [...new Set(rows.map((row) => row.model))];
      const models = await Promise.all(
        names.map((name) => jsonRequest<Model>(role, `${base}/models/${encodeURIComponent(name)}`, signal)),
      );
      return { rows, models };
    }
    void read(boost).then(
      (value) => {
        if (!signal.aborted) setResult({ root, ...value });
      },
      (error) => {
        if (!signal.aborted) setResult({ root, rows: [], models: [], error: errorMessage(error) });
      },
    );
    return () => controller.abort();
  }, [root, boost, role, station.id]);
  const current = root === result?.root ? result : undefined;
  if (!root) return { nodes: [] };
  if (boost?.deviceIds && !current) return { nodes: [], notice: "正在读取设备分组…" };
  if (!current || current.error) {
    return {
      nodes: root.children.map(areaBranch),
      notice: current?.error ? `型号分组读取失败，暂按原区域显示。 ${current.error}` : undefined,
    };
  }
  return { nodes: plantNodes(root, current.rows, current.models) };
}

type TreeProps = { nodes: PlantNode[]; selected: string; choose: (node: PlantNode) => void };

function PlantBranch({ node, selected, choose }: Omit<TreeProps, "nodes"> & { node: PlantNode }) {
  const [open, setOpen] = useState(false);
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
          {node.unavailable && <span className="text-muted-foreground ml-1 text-xs">待核</span>}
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
