import { Fragment, useState } from "react";

import { Folder } from "lucide-react";

import { Button } from "@/components/ui/button";

import { Empty } from "../_components/state";
import { useMenuApplication } from "../_components/workspace/menu-application";
import { menuCreationTime } from "./directory-display";
import { DirectoryField, useDirectoryColumns } from "./directory-tools";
import { Branch, Filter, SearchBox, State } from "./filters";
import { ListTools } from "./list-tools";
import type { LayoutNode } from "./menu-navigation";
import { toggle } from "./organization";
import { workspaceCatalog } from "./organization-view";

type MenuPage = NonNullable<ReturnType<typeof workspaceCatalog>["home"]>;
type Row = { id: string; name: string; order: number; page?: MenuPage; nested?: boolean; detailMatch?: boolean };
const columns = ["菜单名称", "图标", "排序", "权限标识", "组件路径", "方案状态", "创建时间"];

function PageSources({ page }: { page: MenuPage }) {
  return (
    <div className="grid gap-4 px-2 py-1 text-sm wrap-anywhere whitespace-normal">
      {page.sources.map(
        ({ title, formerTitle, componentPath, componentId, pageHref, actions, examples, samplePlan, node }, index) => (
          <section key={pageHref} className="space-y-2">
            <h3 className="font-medium">
              {index ? "关联入口" : "当前入口"} · {title}
              {formerTitle && formerTitle !== title && (
                <span className="text-muted-foreground">（原名 {formerTitle}）</span>
              )}
            </h3>
            <dl className="[&_dt]:text-muted-foreground grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1">
              <dt>页面地址</dt>
              <dd className="font-mono">{pageHref}</dd>
              <dt>组件路径</dt>
              <dd className="font-mono">{componentPath}</dd>
              <dt>组件标识</dt>
              <dd className="font-mono">{componentId}</dd>
              {node && (
                <>
                  <dt>虚构方案</dt>
                  <dd>
                    {node.name} · <State enabled={node.enabled} /> · 创建时间 {menuCreationTime(node)}
                  </dd>
                </>
              )}
              {!!actions.length && (
                <>
                  <dt>操作权限</dt>
                  <dd>
                    <ul className="flex flex-wrap gap-x-5 gap-y-1">
                      {actions.map(([code, label]) => (
                        <li key={code}>
                          {label} <code className="text-muted-foreground">{code}</code>
                        </li>
                      ))}
                    </ul>
                  </dd>
                </>
              )}
              {!!examples.length && (
                <>
                  <dt>只读示例</dt>
                  <dd>{examples.join("、")}（不授予权限）</dd>
                </>
              )}
              {samplePlan && (
                <>
                  <dt>只读示例</dt>
                  <dd>巡检类方案 · 停用</dd>
                </>
              )}
            </dl>
          </section>
        ),
      )}
    </div>
  );
}

export function WorkspaceMenu({ nodes, refresh }: { nodes: LayoutNode[]; refresh?: () => void }) {
  const { home, groups } = workspaceCatalog(useMenuApplication()?.groups ?? [], nodes);
  const [details, setDetails] = useState<string[]>([]);
  const [expanded, setExpanded] = useState<string[]>([]);
  const [name, setName] = useState("");
  const [status, setStatus] = useState("all");
  const [descending, setDescending] = useState(false);
  const { picker, shown } = useDirectoryColumns("工作台菜单", columns);
  const query = name.trim().toLowerCase();
  const filtering = Boolean(query) || status !== "all";
  function pageRows(page: MenuPage, parent?: string): Row[] {
    const row = { id: page.id, name: page.name, order: page.order, page, nested: parent !== undefined };
    if (!filtering) return [row];
    const matches = (value?: string) => value?.toLowerCase().includes(query);
    const named = matches(parent) || matches(page.name);
    for (const source of page.sources) {
      if (status === "all" || source.node?.enabled === (status === "enabled")) {
        if (
          named ||
          [
            source.title,
            source.formerTitle,
            source.pageHref,
            source.componentId,
            source.componentPath,
            ...source.examples,
            ...source.actions.flat(),
          ].some(matches)
        ) {
          return [{ ...row, detailMatch: !named || source !== page.sources[0] }];
        }
      }
      if (source.samplePlan && status !== "enabled" && (named || matches("巡检类方案")))
        return [{ ...row, detailMatch: true }];
    }
    return [];
  }
  const branches = groups.map((group) => group.id);
  const all = branches.length > 0 && branches.every((id) => expanded.includes(id));
  const rows = home ? pageRows(home) : [];
  let count = rows.length;
  for (const group of descending ? groups.toReversed() : groups) {
    const pages = group.pages.flatMap((page) => pageRows(page, group.name));
    if (!pages.length) continue;
    count += pages.length;
    rows.push(group);
    if (filtering || expanded.includes(group.id)) {
      rows.push(...(descending ? pages.reverse() : pages));
    }
  }
  return (
    <section className="panel @container overflow-hidden">
      <ListTools
        label="工作台菜单列表"
        columns={picker}
        summary={`${filtering ? "匹配" : "可见"}入口 · ${count} 项`}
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
          <DirectoryField label="菜单或权限">
            <SearchBox label="搜索菜单、地址或权限" placeholder="名称、地址或权限" value={name} change={setName} />
          </DirectoryField>
          <DirectoryField label="方案状态">
            <Filter label="全部方案状态" value={status} change={setStatus} />
          </DirectoryField>
        </div>
      </ListTools>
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
              {shown("方案状态") && <th>方案状态</th>}
              {shown("创建时间") && <th>创建时间</th>}
              <th className="text-right">操作</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ id, name, order, page, nested, detailMatch }) => {
              const Icon = page?.icon ?? Folder;
              const primary = page?.sources[0];
              const node = primary?.node;
              const hasNode = page?.sources.some((source) => source.node);
              const actionCount = page?.sources.reduce((total, entry) => total + entry.actions.length, 0);
              // 检索命中旧地址、操作或示例时展开对应资料，清空检索后恢复原展开状态。
              const detailKey = detailMatch ? `match:${id}` : id;
              const open = detailMatch ? !details.includes(detailKey) : details.includes(detailKey);
              return (
                <Fragment key={id}>
                  <tr className={page ? undefined : "bg-muted/40 font-medium"}>
                    <td>
                      <div className={`flex min-w-[8em] items-center gap-1 ${nested ? "pl-4" : ""}`}>
                        {!page && !filtering ? (
                          <Branch
                            name={name}
                            open={expanded.includes(id)}
                            toggle={() => setExpanded(toggle(expanded, id))}
                          />
                        ) : (
                          <span className="size-6 shrink-0" />
                        )}
                        {name}
                      </div>
                    </td>
                    {shown("图标") && (
                      <td>
                        <Icon className="size-4" aria-hidden />
                      </td>
                    )}
                    {shown("排序") && <td className="text-right">{order}</td>}
                    {shown("权限标识") && <td>{hasNode ? `${actionCount} 项` : "—"}</td>}
                    {shown("组件路径") && (
                      <td className="max-w-64 font-mono wrap-anywhere">{primary?.componentPath ?? "—"}</td>
                    )}
                    {shown("方案状态") && <td>{node ? <State enabled={node.enabled} /> : "—"}</td>}
                    {shown("创建时间") && <td>{menuCreationTime(node)}</td>}
                    <td className="text-right">
                      {page ? (
                        <div data-row-actions="">
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            aria-label={`${open ? "收起" : "查看"}${name}详情`}
                            aria-expanded={open}
                            onClick={() => setDetails(toggle(details, detailKey))}
                          >
                            {open ? "收起" : "详情"}
                          </Button>
                        </div>
                      ) : (
                        "—"
                      )}
                    </td>
                  </tr>
                  {page && open && (
                    <tr className="bg-muted/20">
                      <td colSpan={columns.filter(shown).length + 1}>
                        <PageSources page={page} />
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      {!rows.length && <Empty>暂无匹配的工作台菜单</Empty>}
    </section>
  );
}
