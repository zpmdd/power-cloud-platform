import { useRef, useState } from "react";

import { Plus } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

import {
  type CheckItem,
  type EditorActions,
  inputTypes,
  OrderButtons,
  Picker,
  SaveDialog,
  type Standard,
} from "./shared";

type DraftItem = { key: number; item: CheckItem };
export type StandardEdit = { mode: "new" } | { mode: "edit" | "copy"; source: Standard };

function blank(): CheckItem {
  return { target: "", name: "", standard: "", method: "", inputType: "choice", options: [], example: "" };
}

function invalidExample(item: CheckItem) {
  if (item.inputType !== "number" || !item.example) return false;
  const value = item.example.trim();
  return value !== "" && !/^-?[0-9]{1,12}(?:\.[0-9]{1,6})?$/.test(value);
}

function Fields({ row, update }: { row: DraftItem; update: (patch: Partial<CheckItem>) => void }) {
  const { item, key } = row;
  const prefix = `inspection-${key}-`;
  const multi = item.inputType === "multiChoice";
  const choice = item.inputType === "choice" || multi;
  const numeric = item.inputType === "number";
  const invalid = invalidExample(item);
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {(
        [
          ["target", "巡视对象"],
          ["name", "巡视项目"],
          ["standard", "巡视标准"],
          ["method", "检查方法"],
        ] as const
      ).map(([field, label]) => (
        <div className="space-y-1.5" key={field}>
          <Label htmlFor={prefix + field}>{label}</Label>
          <Input
            id={prefix + field}
            required
            maxLength={field === "target" || field === "name" ? 80 : 300}
            value={item[field]}
            onChange={(event) => update({ [field]: event.target.value })}
          />
        </div>
      ))}
      <div className="space-y-1.5">
        <span className="font-medium">填报类型</span>
        <Picker
          label="填报类型"
          value={item.inputType}
          options={inputTypes}
          change={(value) => {
            const keepOptions = value === "choice" || value === "multiChoice";
            update({
              inputType: value as CheckItem["inputType"],
              options: keepOptions ? item.options : [],
              example: "",
            });
          }}
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`${prefix}example`}>填写示例（可选）</Label>
        <Input
          id={`${prefix}example`}
          value={item.example}
          maxLength={numeric ? undefined : 160}
          aria-invalid={invalid}
          aria-describedby={numeric ? `${prefix}number-hint` : undefined}
          placeholder={multi ? "多个选项用顿号分隔" : "填写一条示例"}
          onChange={(event) => update({ example: event.target.value })}
        />
        {numeric && (
          <p
            id={`${prefix}number-hint`}
            className={invalid ? "text-destructive text-xs" : "text-muted-foreground text-xs"}
          >
            {invalid && "请重新填写或留空。"}可带负号，整数部分 1 至 12 位，可选小数部分 1 至 6 位，例如
            -12.5。不支持科学计数法。
          </p>
        )}
      </div>
      {choice && (
        <div className="space-y-1.5 sm:col-span-2">
          <Label htmlFor={`${prefix}options`}>填报选项</Label>
          <Textarea
            id={`${prefix}options`}
            required
            maxLength={395}
            className="max-h-44"
            value={item.options.join("\n")}
            onChange={(event) => update({ options: event.target.value.split("\n") })}
            placeholder={"一致\n不一致"}
          />
          <p className="text-muted-foreground text-xs">
            每行一个，填写 2 至 12 个不同选项。每项不超过 32 字，不含顿号。
          </p>
        </div>
      )}
    </div>
  );
}

export function StandardEditor({
  edit,
  deviceTypes,
  ...actions
}: EditorActions & { edit: StandardEdit; deviceTypes: string[] }) {
  const source = edit.mode === "new" ? undefined : edit.source;
  const current = edit.mode === "edit" ? edit.source : undefined;
  const title = { new: "新建标准", copy: "复制标准", edit: "维护标准" }[edit.mode];
  const [name, setName] = useState(
    edit.mode === "copy" ? `${edit.source.name.slice(0, 76)}（副本）` : (source?.name ?? ""),
  );
  const [inspectionType, setInspectionType] = useState(source?.inspectionType ?? "日常巡检");
  const [deviceType, setDeviceType] = useState(source?.deviceType ?? deviceTypes[0]);
  const [order, setOrder] = useState(String(source?.sortOrder ?? 10));
  const [rows, setRows] = useState<DraftItem[]>(() => source?.items.map((item, key) => ({ key, item })) ?? []);
  const nextKey = useRef(rows.length);
  const invalidIndex = rows.findIndex(({ item }) => invalidExample(item));
  const body = {
    name: name.trim(),
    inspectionType: inspectionType.trim(),
    deviceType,
    sortOrder: Number(order),
    items: rows.map(({ item }) => item),
    version: current?.version,
  };

  return (
    <SaveDialog
      {...actions}
      title={title}
      body={body}
      canSave={Boolean(deviceType) && invalidIndex === -1}
      path={current ? `standards/${current.id}` : "standards"}
      detail={
        <>
          {source
            ? `来源 V${source.version}，保存不会替换方案中的引用版本。`
            : "可先保存框架，再进入详情添加巡视项目。"}
          {invalidIndex >= 0 && (
            <button
              type="button"
              className="text-destructive underline underline-offset-2"
              onClick={() => document.getElementById(`inspection-${rows[invalidIndex].key}-example`)?.focus()}
            >
              第 {invalidIndex + 1} 项数值示例有误，请重新填写或留空。
            </button>
          )}
        </>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="standard-name">标准名称</Label>
          <Input
            id="standard-name"
            value={name}
            required
            maxLength={80}
            onChange={(event) => setName(event.target.value)}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="standard-order">排序号</Label>
          <Input
            id="standard-order"
            type="number"
            min={0}
            max={9999}
            step={1}
            required
            value={order}
            onChange={(event) => setOrder(event.target.value)}
          />
        </div>
        <div className="space-y-1.5">
          <span className="font-medium">适用设备类型</span>
          <Picker
            label="适用设备类型"
            value={deviceType}
            options={Object.fromEntries(deviceTypes.map((kind) => [kind, kind]))}
            change={setDeviceType}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="inspection-type">巡检类型</Label>
          <Input
            id="inspection-type"
            required
            value={inspectionType}
            maxLength={32}
            onChange={(event) => setInspectionType(event.target.value)}
          />
        </div>
      </div>
      <div className="space-y-2">
        <h3 className="font-medium">巡视项目 · {rows.length} / 30</h3>
        {rows.map((row, index) => (
          <fieldset key={row.key} className="space-y-3 rounded-lg border p-3">
            <div className="flex items-center justify-between">
              <span className="font-medium text-(--series-primary)">第 {index + 1} 项</span>
              <OrderButtons label={`第 ${index + 1} 项`} rows={rows} index={index} update={setRows} />
            </div>
            <Fields
              row={row}
              update={(patch) =>
                setRows(
                  rows.map((entry) =>
                    entry.key === row.key ? { ...entry, item: { ...entry.item, ...patch } } : entry,
                  ),
                )
              }
            />
          </fieldset>
        ))}
        <Button
          type="button"
          variant="outline"
          disabled={rows.length >= 30}
          onClick={() => {
            const key = nextKey.current++;
            setRows([...rows, { key, item: blank() }]);
            requestAnimationFrame(() => document.getElementById(`inspection-${key}-target`)?.focus());
          }}
        >
          <Plus />
          新增项目
        </Button>
      </div>
    </SaveDialog>
  );
}
