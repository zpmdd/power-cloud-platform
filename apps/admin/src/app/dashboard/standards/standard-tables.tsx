import { Fragment, useState } from "react";

import { ChevronRight, PencilLine, Trash2 } from "lucide-react";

import { Button } from "@/components/ui/button";

import { type Catalog, FillType, type Standard } from "./shared";
import type { ProjectFocus } from "./standard-editor";

type Summary = Catalog["items"][number];

function grouped<T>(rows: T[], name: (row: T) => string) {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const key = name(row);
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }
  return Array.from(groups);
}

export function StandardTree({
  rows,
  selected,
  filtered,
  select,
  edit,
}: {
  rows: Summary[];
  selected: string;
  filtered: boolean;
  select: (id: string) => void;
  edit?: (row: Summary) => void;
}) {
  const groups = grouped(rows, (row) => row.groupName ?? row.deviceType);
  const [expanded, setExpanded] = useState(() =>
    groups.filter(([, members]) => filtered || members.some((row) => row.id === selected)).map(([name]) => name),
  );

  return (
    <div className="max-h-72 overflow-auto @4xl:max-h-[62dvh]">
      <table className="data-table min-w-[17rem] table-fixed [&_td]:px-2 [&_th]:px-2" aria-label="巡检标准目录">
        <thead>
          <tr>
            <th>名称</th>
            <th className="w-18">巡检类型</th>
            <th className="w-13 text-center">操作</th>
          </tr>
        </thead>
        <tbody className="[overflow-wrap:anywhere] whitespace-normal">
          {groups.map(([name, members]) => {
            const open = expanded.includes(name);
            return (
              <Fragment key={name}>
                <tr>
                  <td colSpan={3} className="bg-muted/25 py-0">
                    <button
                      type="button"
                      className="flex w-full items-center gap-1.5 py-2.5 text-left font-medium"
                      aria-expanded={open}
                      onClick={() => setExpanded(open ? expanded.filter((key) => key !== name) : [...expanded, name])}
                    >
                      <ChevronRight className={open ? "size-4 shrink-0 rotate-90" : "size-4 shrink-0"} />
                      {name}
                      <span className="text-muted-foreground ml-auto shrink-0 text-xs">{members.length} 条</span>
                    </button>
                  </td>
                </tr>
                {open &&
                  members.map((row) => (
                    <tr key={row.id} className={selected === row.id ? "bg-muted text-(--series-primary)" : undefined}>
                      <td className="py-0">
                        <button
                          type="button"
                          className="block w-full py-2 pl-3 text-left"
                          aria-pressed={selected === row.id}
                          onClick={() => select(row.id)}
                        >
                          <span className="font-medium">
                            {row.sortOrder}. {row.name}
                          </span>
                          <span className="text-muted-foreground mt-0.5 block text-xs">
                            {row.deviceType} · {row.itemCount} 项 · V{row.version}
                          </span>
                        </button>
                      </td>
                      <td>{row.inspectionType}</td>
                      <td className="text-center">
                        {edit ? (
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            title="维护标准"
                            aria-label={`维护标准 ${row.name}`}
                            onClick={() => edit(row)}
                          >
                            <PencilLine />
                          </Button>
                        ) : (
                          <span className="text-muted-foreground text-xs">只读</span>
                        )}
                      </td>
                    </tr>
                  ))}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

// 仅在标准目录内合并同一对象和项目。编辑与派单仍按原数组下标定位。
export function ProjectTable({ standard, edit }: { standard?: Standard; edit?: (focus: ProjectFocus) => void }) {
  const items = standard?.items ?? [];
  const showProject = !items.length || items.some((item) => item.project ?? item.name);
  const targets = grouped(
    items.map((item, index) => ({ item, index })),
    ({ item }) => item.target,
  );
  return (
    <div className="max-h-[62dvh] overflow-auto">
      <table className="data-table min-w-[40rem] table-fixed [&_td]:px-2 [&_th]:px-2" aria-label="巡检项目">
        <thead>
          <tr>
            <th className="w-[13%]">巡视对象</th>
            {showProject && <th className="w-[13%]">巡视项目</th>}
            <th>巡视标准</th>
            <th className="w-[13%]">巡视方法</th>
            <th className="w-[14%]">填报类型</th>
            <th className="w-[13%]">填写示例</th>
            <th className="w-19 text-center">操作</th>
          </tr>
        </thead>
        <tbody className="[overflow-wrap:anywhere] whitespace-normal">
          {!items.length && (
            <tr>
              <td colSpan={7} className="text-muted-foreground h-32 text-center">
                {standard ? "当前版本只有标准框架，添加巡视项目后即可在方案中引用。" : "暂无数据，请选择巡检标准。"}
              </td>
            </tr>
          )}
          {targets.map(([target, members]) =>
            grouped(members, ({ item }) => item.project ?? item.name).map(([project, rows], groupIndex) =>
              rows.map(({ item, index }, position) => (
                <tr key={JSON.stringify([target, item.name])}>
                  {groupIndex === 0 && position === 0 && (
                    <td rowSpan={members.length} className="font-medium">
                      {target}
                    </td>
                  )}
                  {showProject && position === 0 && <td rowSpan={rows.length}>{project || "—"}</td>}
                  <td>
                    {position + 1}. {item.standard}
                    {project !== item.name && (
                      <div className="text-muted-foreground mt-1 text-xs">填报项 · {item.name}</div>
                    )}
                  </td>
                  <td>{item.method}</td>
                  <td>
                    <FillType item={item} />
                  </td>
                  <td>{item.example}</td>
                  <td className="text-center">
                    {edit ? (
                      <div className="flex justify-center gap-0.5">
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          title="编辑项目"
                          aria-label={`编辑项目 ${target} ${item.name}`}
                          onClick={() => edit({ index })}
                        >
                          <PencilLine />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          title="在维护窗中移除项目"
                          aria-label={`在维护窗中移除项目 ${target} ${item.name}`}
                          onClick={() => edit({ index, remove: true })}
                        >
                          <Trash2 />
                        </Button>
                      </div>
                    ) : (
                      <span className="text-muted-foreground text-xs">只读</span>
                    )}
                  </td>
                </tr>
              )),
            ),
          )}
        </tbody>
      </table>
    </div>
  );
}
