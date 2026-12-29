import { Fragment, type ReactNode, useState } from "react";

import { Ban, ChevronRight } from "lucide-react";

import { Button } from "@/components/ui/button";

import { type RowAction, RowMore } from "../plans/row-more";
import {
  type Catalog,
  type CheckItem,
  canReference,
  FillKind,
  FillType,
  objectKey,
  objectLabel,
  projectName,
  referenceStatus,
  type Standard,
} from "./shared";
import type { ProjectFocus } from "./standard-editor";

type Summary = Catalog["items"][number];
export type StopTarget = { standard: Summary; trigger: HTMLButtonElement };

export function StopReferenceButton({
  standard,
  row,
  copy,
  stop,
}: {
  standard?: Summary;
  row?: boolean;
  copy?: (row: Summary) => void;
  stop?: (target: StopTarget) => void;
}) {
  const label = standard
    ? `停止新引用 · ${row ? "本行" : "所选"} · ${standard.name} · ${standard.id} · V${standard.version}`
    : "停止新引用";
  const title = standard ? label : "请先选择一条巡检标准";
  const disabled =
    !stop ||
    !standard?.id.trim() ||
    !standard.name.trim() ||
    standard.referenceStopped ||
    !Number.isSafeInteger(standard.version) ||
    standard.version < 1;
  if (row && standard) {
    const actions: RowAction[] = [];
    if (copy)
      actions.push({
        label: "复制标准",
        name: `复制标准 ${standard.name} 为草稿，保存前不写入`,
        hint: "仅打开复制草稿，保存前不写入",
        select: () => copy(standard),
      });
    actions.push({
      label: "停止新引用",
      name: label,
      disabled,
      hint: standard?.referenceStopped ? "已停止新引用" : undefined,
      select: (trigger) => standard && stop?.({ standard, trigger }),
    });
    return <RowMore row={`${standard.name} · ${standard.id} · V${standard.version}`} actions={actions} />;
  }
  return (
    <Button
      type="button"
      size="sm"
      variant="outline"
      aria-haspopup="dialog"
      aria-label={label}
      title={standard?.referenceStopped ? "已停止新引用" : title}
      disabled={disabled}
      onClick={(event) => standard && stop?.({ standard, trigger: event.currentTarget })}
    >
      <Ban />
      停止新引用
    </Button>
  );
}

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
  copy,
  stop,
}: {
  rows: Summary[];
  selected: string;
  filtered: boolean;
  select: (id: string) => void;
  edit?: (row: Summary) => void;
  copy?: (row: Summary) => void;
  stop?: (target: StopTarget) => void;
}) {
  const groups = grouped(rows, (row) => row.groupName ?? row.deviceType);
  const [expanded, setExpanded] = useState(() =>
    groups.filter(([, members]) => filtered || members.some((row) => row.id === selected)).map(([name]) => name),
  );

  return (
    <div className="@container max-h-72 overflow-auto @4xl:max-h-[62dvh]">
      <table className="data-table min-w-[22em] table-fixed [&_td]:px-2 [&_th]:px-2" aria-label="巡检标准目录">
        <thead>
          <tr>
            <th>名称</th>
            <th className="w-[max(6.75em,24%)] text-center">巡检类型</th>
            <th className={edit ? "w-[8em] text-right" : "w-[4.5em] text-right"}>操作</th>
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
                          className="grid w-full grid-cols-[auto_minmax(0,1fr)] items-center gap-x-2 py-1.5 pl-2 text-left @min-[640px]:grid-cols-[minmax(0,1fr)_18%_18%] @min-[640px]:text-right"
                          aria-label={`${row.sortOrder}. ${row.name} · ${row.deviceType} · ${row.itemCount} 项 · V${row.version} · ${referenceStatus(row)}`}
                          aria-pressed={selected === row.id}
                          onClick={() => select(row.id)}
                        >
                          <span className="col-span-full text-left font-medium @min-[640px]:col-auto">
                            {row.sortOrder}. {row.name}
                            {row.deviceType !== name && (
                              <span className="text-muted-foreground font-normal"> · {row.deviceType}</span>
                            )}
                          </span>
                          <span className="whitespace-nowrap">{row.itemCount} 项</span>
                          <span className="text-muted-foreground">V{row.version}</span>
                          {!canReference(row) && (
                            <span className="col-span-full text-left text-balance">{referenceStatus(row)}</span>
                          )}
                        </button>
                      </td>
                      <td className="text-center text-balance">{row.inspectionType}</td>
                      <td className="text-right">
                        {edit ? (
                          <div className="text-primary flex flex-wrap justify-end [&_button]:px-1.5">
                            {!row.referenceStopped && (
                              <Button
                                variant="ghost"
                                size="sm"
                                title="维护标准"
                                aria-label={`维护标准 ${row.name}`}
                                onClick={() => edit(row)}
                              >
                                维护
                              </Button>
                            )}
                            {row.referenceStopped && copy && (
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                title="仅打开复制草稿，保存前不写入"
                                aria-label={`复制标准 ${row.name} 为草稿，保存前不写入`}
                                onClick={() => copy(row)}
                              >
                                复制
                              </Button>
                            )}
                            {!row.referenceStopped && (
                              <StopReferenceButton row standard={row} copy={copy} stop={stop} />
                            )}
                          </div>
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

function FillCells({ item }: { item: CheckItem }) {
  const { inputType, displayType, options, example } = item;
  const paired =
    inputType === "choice" &&
    displayType === "dropdown" &&
    Array.isArray(options) &&
    options.length === 2 &&
    options.every((option) => typeof option === "string" && option.trim()) &&
    options[0].trim() !== options[1].trim();

  return (
    <>
      <td className="min-w-24">
        {paired || !Array.isArray(options) ? (
          <div className="font-medium">
            <FillKind item={item} />
          </div>
        ) : (
          <FillType item={item} />
        )}
      </td>
      <td>
        {paired ? (
          <>
            <div className="text-muted-foreground text-xs">可选值（单选）</div>
            {options.join("/")}
            {example && <div className="text-muted-foreground mt-1 text-xs">单项示例 · {example}</div>}
          </>
        ) : (
          example || "—"
        )}
      </td>
    </>
  );
}

// 只合并当前标准内的层级。保留整行，以原填报项编号关联结果、以原下标维护项目。
export function ProjectGrid<T extends { item: CheckItem & { id?: string } }>({
  label,
  rows,
  numberByTarget = false,
  result,
  action,
  empty,
}: {
  label: string;
  rows: T[];
  numberByTarget?: boolean;
  result?: (row: T) => ReactNode;
  action?: (row: T) => ReactNode;
  empty?: string;
}) {
  const showProject = !rows.length || rows.some(({ item }) => projectName(item));
  const hasObjects = !result && rows.some(({ item }) => item.inspectionObject);
  const targets = grouped(rows, ({ item }) => JSON.stringify([objectKey(item.inspectionObject), item.target]));
  return (
    <table
      className={action ? "data-table min-w-[40rem] table-fixed [&_td]:px-2 [&_th]:px-2" : "data-table"}
      aria-label={label}
    >
      <thead>
        <tr>
          <th className="w-[13%]">巡视对象</th>
          {showProject && <th className="w-[13%]">巡视项目</th>}
          <th>巡视标准</th>
          {result ? (
            <th>填报结果</th>
          ) : (
            <>
              <th className="w-[13%]">巡视方法</th>
              <th className="w-[14%]">填报类型</th>
              <th className="w-[13%]">填写示例</th>
            </>
          )}
          {action && <th className="w-25 text-right">操作</th>}
        </tr>
      </thead>
      <tbody className="[overflow-wrap:anywhere] whitespace-pre-wrap">
        {!rows.length && empty && (
          <tr>
            <td colSpan={7} className="text-muted-foreground h-32 text-center">
              {empty}
            </td>
          </tr>
        )}
        {targets.map(([targetKey, members]) => {
          let targetPosition = 0;
          return grouped(members, ({ item }) => projectName(item)).map(([project, entries], groupIndex) =>
            entries.map((row, position) => {
              const { item } = row;
              targetPosition += 1;
              return (
                <tr key={item.id ?? JSON.stringify([targetKey, item.name])}>
                  {groupIndex === 0 && position === 0 && (
                    <td rowSpan={members.length} className="min-w-24 font-medium">
                      {hasObjects && (
                        <div className="text-muted-foreground mb-1 text-xs">{objectLabel(item.inspectionObject)}</div>
                      )}
                      {item.target}
                    </td>
                  )}
                  {showProject && position === 0 && (
                    <td className="min-w-24" rowSpan={entries.length}>
                      {project || "—"}
                    </td>
                  )}
                  <td className="min-w-36">
                    {numberByTarget ? targetPosition : position + 1}. {item.standard}
                    {project !== item.name && (
                      <div className="text-muted-foreground mt-1 text-xs">填报项 · {item.name}</div>
                    )}
                  </td>
                  {result ? (
                    <td className="min-w-24">{result(row)}</td>
                  ) : (
                    <>
                      <td className="min-w-20">{item.method}</td>
                      <FillCells item={item} />
                    </>
                  )}
                  {action && <td className="text-right">{action(row)}</td>}
                </tr>
              );
            }),
          );
        })}
      </tbody>
    </table>
  );
}

export function ProjectTable({ standard, edit }: { standard?: Standard; edit?: (focus: ProjectFocus) => void }) {
  return (
    <div className="max-h-[62dvh] overflow-auto">
      <ProjectGrid
        label="巡检项目"
        rows={(standard?.items ?? []).map((item, index) => ({ item, index }))}
        numberByTarget
        empty={standard ? "此版仅有标准框架，未登记巡视项目。" : "暂无数据，请选择巡检标准。"}
        action={({ item, index }) =>
          edit && !standard?.referenceStopped ? (
            <div className="text-primary flex justify-end [&_button]:px-1.5">
              <Button
                variant="ghost"
                size="sm"
                title="编辑项目"
                aria-label={`编辑项目 ${item.target} ${item.name}${item.inspectionObject ? ` · ${objectLabel(item.inspectionObject)}` : ""}`}
                onClick={() => edit({ index })}
              >
                编辑
              </Button>
              <Button
                variant="ghost"
                size="sm"
                title="在维护窗中移除项目"
                aria-label={`在维护窗中移除项目 ${item.target} ${item.name}${item.inspectionObject ? ` · ${objectLabel(item.inspectionObject)}` : ""}`}
                onClick={() => edit({ index, remove: true })}
              >
                移除
              </Button>
            </div>
          ) : (
            <span className="text-muted-foreground text-xs">只读</span>
          )
        }
      />
    </div>
  );
}
