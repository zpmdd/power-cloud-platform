import { useState } from "react";

import { Folder, List, type LucideIcon, Network, Settings, UserRound, UsersRound } from "lucide-react";

import { Button } from "@/components/ui/button";

import { Empty } from "../_components/state";
import { type BusinessView, businessEntries } from "../_components/workspace/business";
import { useMenuApplication } from "../_components/workspace/menu-application";
import { menuCreationTime } from "./directory-display";
import { DirectoryField, useDirectoryColumns } from "./directory-tools";
import { Branch, Filter, SearchBox, State } from "./filters";
import { ListTools } from "./list-tools";
import type { LayoutNode } from "./menu-navigation";
import { toggle } from "./organization";
import { catalogOrder, groupOrder, sampleActions, workspaceMenuLocation } from "./organization-view";

type Item = {
  id: string;
  name: string;
  children: Item[];
  node?: LayoutNode;
  icon?: LucideIcon;
  location?: ReturnType<typeof workspaceMenuLocation>;
  enabled?: boolean;
  action?: string;
  order?: number;
  sample?: boolean;
};

const systemIcons: Partial<Record<BusinessView, LucideIcon>> = {
  users: UserRound,
  roles: UsersRound,
  menus: List,
  departments: Network,
};

// 工作台目录按业务入口分层。本站两层菜单方案有独立的排序与保存规则。
export function WorkspaceMenu({ nodes, refresh }: { nodes: LayoutNode[]; refresh?: () => void }) {
  const available = useMenuApplication()?.available ?? [];
  const [expanded, setExpanded] = useState<string[]>([]);
  const [name, setName] = useState("");
  const [status, setStatus] = useState("all");
  const [descending, setDescending] = useState(false);
  const { picker, shown } = useDirectoryColumns("工作台菜单", [
    "菜单名称",
    "图标",
    "排序",
    "权限标识",
    "组件路径",
    "状态",
    "创建时间",
  ]);
  const query = name.trim().toLowerCase();
  const filtering = Boolean(query) || status !== "all";
  const system: Item = { id: "system", name: "系统功能管理", icon: Settings, order: 0, children: [] };
  const production: Item = { id: "production", name: "生产管理", order: 1, children: [] };
  for (const entry of businessEntries) {
    if (entry.key === "home") continue;
    const component = `${entry.section}/${entry.key}`;
    const page = available.find((item) => item.id === entry.section || item.id === component);
    if (!page) continue;
    const root = entry.group === "系统管理" ? system : production;
    let parent = root;
    if (entry.group) {
      const group = root.children.find((item) => item.id === entry.group);
      parent = group ?? { id: entry.group, name: entry.group, order: groupOrder[entry.group], children: [] };
      if (!group) root.children.push(parent);
    }
    const node = nodes.find((item) => item.component === component || item.component === entry.key);
    const samples: Item[] = node
      ? (sampleActions[entry.key] ?? []).map((name, index) => ({
          id: `${entry.key}/sample/${index}`,
          name,
          order: index + 1,
          sample: true,
          children: [],
        }))
      : [];
    parent.children.push({
      id: entry.key,
      name: entry.title,
      node,
      order: catalogOrder(entry),
      icon: systemIcons[entry.key] ?? page.icon,
      location: workspaceMenuLocation(entry, node?.component),
      enabled: node?.enabled,
      children: [
        ...samples,
        ...Object.entries(node?.actions ?? {}).map(([action, label]) => ({
          id: `${entry.key}/${action}`,
          name: label,
          action,
          children: [],
        })),
      ],
    });
    if (entry.key === "inspection-plans") {
      parent.children.push({
        id: "inactive-plan",
        name: "巡检类方案",
        order: catalogOrder(entry),
        enabled: false,
        sample: true,
        children: [],
      });
    }
  }

  const branches: string[] = [];
  type Row = { item: Item; depth: number; context?: string };
  function visible(items: Item[], depth = 0, parentMatches = false): Row[] {
    const ordered = items.map((item) => ({ item, depth }));
    if (descending) ordered.sort((a, b) => (b.item.order ?? -1) - (a.item.order ?? -1));
    return ordered.flatMap((row) => {
      const { item } = row;
      if (item.children.length) branches.push(item.id);
      const ownName = item.name.toLowerCase().includes(query);
      const matches = parentMatches || ownName;
      const inState = status === "all" || item.enabled === (status === "enabled");
      const children = visible(item.children, depth + 1, matches);
      if (filtering) {
        if (!matches || !inState) return children.length ? [{ ...row, context: "上级路径" }, ...children] : [];
        return [ownName ? row : { ...row, context: "下级" }, ...children];
      }
      return expanded.includes(item.id) ? [row, ...children] : [row];
    });
  }
  const rows = visible([system, production].filter((root) => root.children.length));
  const all = branches.every((id) => expanded.includes(id));
  return (
    <section className="panel @container overflow-hidden">
      <ListTools
        label="工作台菜单列表"
        columns={picker}
        summary="工作台目录"
        refresh={refresh}
        filtering={filtering}
        reset={() => {
          setName("");
          setStatus("all");
        }}
        actions={
          <Button
            variant="outline"
            size="sm"
            disabled={filtering || !branches.length}
            onClick={() => setExpanded(all ? [] : branches)}
          >
            {all ? "全部收起" : "全部展开"}
          </Button>
        }
      >
        <div data-directory-fields="">
          <DirectoryField label="菜单名称">
            <SearchBox label="菜单名称" value={name} change={setName} />
          </DirectoryField>
          <DirectoryField label="菜单状态">
            <Filter label="全部菜单状态" value={status} change={setStatus} />
          </DirectoryField>
        </div>
      </ListTools>
      <p className="text-muted-foreground px-4 pb-3 text-xs leading-5">
        标有“示例”的配置只供查看，不授予权限，不产生操作入口。组件路径相对于应用目录，页面地址对应工作台入口。
        创建时间只取当前节点的建档记录，没有单项记录时显示横线。
        {filtering && "按节点自身状态筛选，保留上级路径。"}
      </p>
      <div className="max-h-[60dvh] overflow-auto">
        <table className="data-table" aria-label="工作台目录">
          <thead className="bg-background sticky top-0 z-10">
            <tr>
              <th>菜单名称</th>
              {shown("图标") && <th>图标</th>}
              {shown("排序") && (
                <th className="text-right" aria-sort={descending ? "descending" : "ascending"}>
                  <button type="button" aria-label="切换同级菜单排序" onClick={() => setDescending(!descending)}>
                    排序 {descending ? "↓" : "↑"}
                  </button>
                </th>
              )}
              {shown("权限标识") && <th>权限标识</th>}
              {shown("组件路径") && <th>组件路径</th>}
              {shown("状态") && <th>状态</th>}
              {shown("创建时间") && <th>创建时间</th>}
              <th className="text-right">操作</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ item, depth, context }) => {
              const Icon = item.icon ?? Folder;
              return (
                <tr key={item.id}>
                  <td>
                    <div className="flex min-w-[8em] items-center gap-1" style={{ paddingLeft: depth * 14 }}>
                      {item.children.length > 0 && !filtering ? (
                        <Branch
                          name={item.name}
                          open={expanded.includes(item.id)}
                          toggle={() => setExpanded(toggle(expanded, item.id))}
                        />
                      ) : (
                        <span className="size-6 shrink-0" />
                      )}
                      {item.name}
                      {context && <span className="text-muted-foreground text-xs">· {context}</span>}
                      {item.sample && <span className="text-muted-foreground text-xs">示例</span>}
                    </div>
                  </td>
                  {shown("图标") && (
                    <td>{item.action || item.sample ? "—" : <Icon className="size-4" aria-hidden />}</td>
                  )}
                  {shown("排序") && <td className="text-right">{item.order ?? "—"}</td>}
                  {shown("权限标识") && <td>{item.action ?? "—"}</td>}
                  {shown("组件路径") && (
                    <td>
                      {item.location ? (
                        <dl className="text-muted-foreground grid max-w-sm min-w-40 grid-cols-[auto_minmax(0,1fr)] gap-x-2 text-xs leading-5 wrap-anywhere whitespace-normal">
                          <dt className="sr-only">组件路径</dt>
                          <dd className="text-foreground col-span-2 font-mono">{item.location.componentPath}</dd>
                          <dt>组件标识</dt>
                          <dd className="font-mono">{item.location.componentId}</dd>
                          <dt>页面地址</dt>
                          <dd className="font-mono">{item.location.pageHref}</dd>
                        </dl>
                      ) : (
                        "—"
                      )}
                    </td>
                  )}
                  {shown("状态") && <td>{item.enabled === undefined ? "—" : <State enabled={item.enabled} />}</td>}
                  {shown("创建时间") && <td>{menuCreationTime(item.node)}</td>}
                  <td className="text-muted-foreground text-right">—</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {!rows.length && <Empty>暂无匹配的工作台菜单</Empty>}
    </section>
  );
}
