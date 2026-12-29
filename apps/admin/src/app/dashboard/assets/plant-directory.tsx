import { type CSSProperties, type PointerEvent, useCallback, useEffect, useId, useRef, useState } from "react";

import {
  ChevronRight,
  Folder,
  GripVertical,
  History,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  RotateCcw,
} from "lucide-react";

import { useBusinessView } from "@/app/dashboard/_components/workspace/business-view";
import { Button } from "@/components/ui/button";
import { useResource } from "@/hooks/use-resource";

import { useStation } from "../_components/scope";
import { validPositions } from "./area-frames";
import { type Area, type Asset, flattenAreas } from "./assets";
import { directoryWidth, dragWidth, keyWidth } from "./directory-width";
import { BranchNameDialog, type BranchSelection } from "./plant-branch-dialog";
import { type BranchName, branchNames, branchNamesPath } from "./plant-branch-names";
import { isLineNode } from "./plant-lines";
import {
  areaBranch,
  findPlantNode,
  memberPath,
  modelYard,
  type PlantNode,
  plantNodes,
  validAssignment,
} from "./plant-nodes";
import { StationDirectory } from "./station-directory";

export function plantDirectory(root: Area | undefined, rows?: Asset[], error?: string, operations = false) {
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
    nodes: plantNodes(root, rows, operations),
    ledger: supported ? rows : undefined,
    notice: supported
      ? "分组按虚构归属登记。未核定设备保留在原分区。"
      : "未提供完整归属资料，未核定设备仍按原分区显示。",
  };
}

type TreeProps = {
  nodes: PlantNode[];
  selected: string;
  choose: (node: PlantNode, members?: boolean) => void;
  viewMembers?: (node: PlantNode) => void;
};

export function PlantBranch({
  node,
  selected,
  choose,
  viewMembers,
  names,
  yard,
  operations,
}: Omit<TreeProps, "nodes"> & {
  node: PlantNode;
  names?: {
    byKey: Map<string, BranchName>;
    editable: boolean;
    blocked?: string;
    open: (selection: BranchSelection) => void;
  };
  yard?: ReturnType<typeof modelYard>;
  operations?: { openLine?: string; setOpenLine: (key: string) => void };
}) {
  const yardRow = node === yard?.node ? yard : undefined;
  const path = viewMembers && memberPath(node);
  const row = path && names?.byKey.get(node.key);
  const label = names && `${names.editable ? "编辑显示名与查看历史" : "查看显示名历史"} · ${path}`;
  const memberLabel = path && `清除设备筛选并查看全部成员 · ${path} · ${node.members?.length} 台`;
  const containsSelection = !!findPlantNode(node.children, selected);
  const selectedBranch = !!(operations ?? yardRow) && node.children.length > 0 && selected === node.key;
  const collapse = node === yard?.collapse;
  // 只有同一厂区的具名集电线路共用展开位置，箭头不改变右侧所选节点。
  const line = node.preset?.kind === "collector" && node.preset.lineName && isLineNode(node) ? operations : undefined;
  const [localOpen, setLocalOpen] = useState(containsSelection || selectedBranch);
  const open = line?.openLine === undefined ? localOpen : line.openLine === node.key;
  const expandLine = line?.setOpenLine;
  const setOpen = useCallback(
    (next: boolean) => {
      if (expandLine) expandLine(next ? node.key : "");
      else setLocalOpen(next);
    },
    [expandLine, node.key],
  );
  useEffect(() => {
    if (collapse) setOpen(false);
    else if (containsSelection || selectedBranch) setOpen(true);
  }, [collapse, containsSelection, selectedBranch, setOpen]);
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
          title={row ? `原路径 · ${path} · ${node.note ?? ""}` : node.note}
          aria-pressed={selected === node.key}
          onClick={() => {
            if (selectedBranch) setOpen(true);
            choose(node);
          }}
          className="hover:bg-muted min-w-0 flex-1 rounded-md px-1 py-1.5 text-left wrap-anywhere aria-pressed:bg-(--series-primary)/10 aria-pressed:text-(--series-primary)"
        >
          {row && row.displayName !== node.name ? (
            <>
              {row.displayName}
              <span className="text-muted-foreground block text-xs">原名 · {node.name}</span>
            </>
          ) : (
            node.name
          )}
          {node.members && (
            <span className="text-muted-foreground ml-1 text-xs tabular-nums">
              {!node.preset && "未核定 "}
              {isLineNode(node) && "成员 "}
              {node.members.length} 台
            </span>
          )}
        </button>
        {viewMembers && memberLabel && (
          <Button
            type="button"
            size="xs"
            variant="ghost"
            title={memberLabel}
            aria-label={memberLabel}
            onClick={() => viewMembers(node)}
          >
            成员
          </Button>
        )}
        {names && row && path && (
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label={label}
            aria-haspopup="dialog"
            title={names.blocked ?? label}
            disabled={!!names.blocked}
            onClick={(event) => names.open({ row, path, trigger: event.currentTarget })}
          >
            {names.editable ? <Pencil /> : <History />}
          </Button>
        )}
      </div>
      {node.children.length > 0 && (
        <ul hidden={!open} id={id} className="ml-2 border-l">
          {(yardRow?.children ?? node.children).map((child) => (
            <PlantBranch
              key={child.key}
              node={child}
              selected={selected}
              choose={choose}
              viewMembers={viewMembers}
              names={names}
              operations={operations}
            />
          ))}
          {yardRow && (
            <li>
              <Button
                type="button"
                size="xs"
                variant="ghost"
                className="h-auto w-full justify-start py-1.5 text-left whitespace-normal aria-pressed:bg-(--series-primary)/10 aria-pressed:text-(--series-primary)"
                aria-pressed={selected === yardRow.total.key}
                onClick={() => choose(yardRow.total, true)}
              >
                集电线路成员合计 {yardRow.total.members?.length} 台
              </Button>
            </li>
          )}
        </ul>
      )}
    </li>
  );
}

function DirectoryHandle({ id, width, resize }: { id: string; width: number; resize: (value: number) => void }) {
  const drag = useRef<{ pointer: number; x: number; start: number; rem: number } | null>(null);

  function move(event: PointerEvent<HTMLButtonElement>) {
    const origin = drag.current;
    if (origin?.pointer !== event.pointerId) return;
    resize(dragWidth(origin.start, event.clientX - origin.x, origin.rem));
  }

  return (
    // biome-ignore lint/a11y/useSemanticElements: 可调分隔条需要支持聚焦和键盘操作。
    <button
      type="button"
      role="separator"
      aria-controls={id}
      aria-label="调整站内目录宽度"
      aria-orientation="vertical"
      aria-valuemin={directoryWidth.min}
      aria-valuemax={directoryWidth.max}
      aria-valuenow={width}
      aria-valuetext={`${width} rem`}
      title="左右拖动或按左右方向键调宽，Home / End 调至最窄或最宽，按回车恢复默认"
      className="group before:bg-border hover:before:bg-primary focus-visible:outline-ring active:before:bg-primary absolute inset-y-0 -right-px z-10 hidden w-4 translate-x-full cursor-col-resize touch-none items-center justify-center select-none before:absolute before:inset-y-0 before:w-px focus-visible:outline-2 @5xl/assets:flex"
      onKeyDown={(event) => {
        const next = keyWidth(width, event.key);
        if (next === undefined) return;
        event.preventDefault();
        resize(next);
      }}
      onPointerDown={(event) => {
        if (event.button !== 0 || !event.isPrimary || drag.current) return;
        event.preventDefault();
        event.currentTarget.focus({ preventScroll: true });
        event.currentTarget.setPointerCapture(event.pointerId);
        const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
        drag.current = { pointer: event.pointerId, x: event.clientX, start: width, rem };
      }}
      onPointerMove={move}
      onPointerUp={(event) => {
        if (drag.current?.pointer !== event.pointerId) return;
        move(event);
        drag.current = null;
      }}
      onLostPointerCapture={(event) => {
        if (drag.current?.pointer !== event.pointerId) return;
        resize(drag.current.start);
        drag.current = null;
      }}
    >
      <span className="bg-background text-muted-foreground group-hover:text-primary relative flex h-9 w-4 items-center justify-center rounded-full border shadow-sm">
        <GripVertical aria-hidden className="size-3.5" />
      </span>
    </button>
  );
}

export function PlantDirectory({
  title,
  blocked,
  nodes = [],
  selected = "",
  choose,
  viewMembers,
  assignmentRef,
  pick,
  notice,
}: Partial<TreeProps> & {
  title: string;
  blocked?: string;
  assignmentRef?: (slot: HTMLDivElement | null) => void;
  pick: (id: string) => void;
  notice?: string;
}) {
  const [collapsed, setCollapsed] = useState(false);
  const [width, setWidth] = useState(directoryWidth.initial);
  const business = useBusinessView();
  const { station, role, changeNotice } = useStation();
  const showNames = business === "classifications" && !!viewMembers;
  const directory = useResource<BranchName[]>(role, showNames ? branchNamesPath(station.id) : null);
  const byKey = directory.data && branchNames(station.id, nodes, directory.data);
  const [selection, setSelection] = useState<BranchSelection>();
  const names = byKey && { byKey, editable: role === "operator", blocked: blocked ?? changeNotice, open: setSelection };
  const [openLine, setOpenLine] = useState<string>();
  const operations = business === "operations" ? { openLine, setOpenLine } : undefined;
  const yard =
    operations || business === "classifications" || business === "positions" ? modelYard(nodes, selected) : undefined;
  const id = useId();
  return (
    <aside
      className="panel peer relative min-w-0 p-2 @5xl/assets:data-[collapsed=false]:w-(--directory-width)"
      data-collapsed={collapsed}
      style={{ "--directory-width": `${width}rem` } as CSSProperties}
    >
      <Button
        size="icon-sm"
        variant="outline"
        title={`${collapsed ? "展开" : "收起"}${title}栏`}
        aria-expanded={!collapsed}
        aria-controls={id}
        aria-label={`${collapsed ? "展开" : "收起"}${title}栏`}
        className={`${collapsed ? "" : "absolute top-3 right-1"} size-[32px] [&_svg]:size-[16px]`}
        onClick={() => setCollapsed(!collapsed)}
      >
        {collapsed ? <PanelLeftOpen /> : <PanelLeftClose />}
      </Button>
      {!collapsed && (
        <>
          <Button
            type="button"
            size="icon-sm"
            variant="outline"
            title="恢复目录默认宽度"
            aria-label="恢复目录默认宽度"
            className="absolute top-3 right-[calc(0.25rem+38px)] hidden size-[32px] @5xl/assets:inline-flex [&_svg]:size-[16px]"
            onClick={() => setWidth(directoryWidth.initial)}
          >
            <RotateCcw />
          </Button>
          <DirectoryHandle id={id} width={width} resize={setWidth} />
        </>
      )}
      <div id={id} hidden={collapsed}>
        {assignmentRef && <div ref={assignmentRef} className="mb-1 empty:hidden" />}
        <StationDirectory blocked={blocked} title={title} pick={pick} selected={selected}>
          {choose && nodes.length > 0 && (
            <ul className="ml-1 border-l">
              {nodes.map((node) => (
                <PlantBranch
                  key={node.key}
                  node={node}
                  selected={selected}
                  choose={choose}
                  viewMembers={viewMembers}
                  names={names}
                  yard={yard}
                  operations={operations}
                />
              ))}
            </ul>
          )}
        </StationDirectory>
        {notice && <p className="text-muted-foreground mt-2 text-xs">{notice}</p>}
        {showNames && !byKey && (
          <div className="text-muted-foreground mt-2 text-xs">
            {directory.errorStatus === 404 && "暂未提供分支显示名，沿用原名。"}
            {directory.errorStatus !== 404 && (directory.error !== undefined || directory.data !== undefined) && (
              <>
                {directory.error ?? "显示名与本站原路径未能核对。"} 暂按原名显示。
                <Button type="button" variant="ghost" size="xs" onClick={directory.reload}>
                  重读显示名
                </Button>
              </>
            )}
            {!directory.error && directory.data === undefined && "正在读取分支显示名…"}
          </div>
        )}
      </div>
      {selection && selection.row.stationId === station.id && (
        <BranchNameDialog
          selection={selection}
          nodes={nodes}
          close={(reload) => {
            setSelection(undefined);
            if (reload) directory.reload();
          }}
          saved={(rows) => {
            directory.replace(rows);
            setSelection(undefined);
          }}
        />
      )}
    </aside>
  );
}
