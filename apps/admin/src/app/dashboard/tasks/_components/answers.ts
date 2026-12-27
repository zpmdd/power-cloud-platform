import type { Answer, InspectionItem } from "@/lib/power";

export type Value = Answer["value"];

export function answerValues(answers: Answer[] = []) {
  return new Map(answers.map(({ itemId, value }) => [itemId, value]));
}

export function answerText(value?: Value) {
  return (Array.isArray(value) ? value.join("、") : value) || "未填报";
}

function problem(item: InspectionItem, value?: Value) {
  if (item.inputType === "multiChoice") {
    if (!Array.isArray(value) || !value.length) return "请至少选择一项";
    if (new Set(value).size !== value.length || value.some((option) => !item.options.includes(option)))
      return "请重新选择有效选项";
    return;
  }
  if (typeof value !== "string" || !value.trim()) return "此项必填";
  if (item.inputType === "choice" && !item.options.includes(value)) return "请从选项中选择";
  if (item.inputType === "number" && !/^-?\d{1,12}(?:\.\d{1,6})?$/.test(value))
    return "请输入十进制数，可带负号，整数最多 12 位，小数最多 6 位";
  if (item.inputType === "text" && Array.from(value).length > 300) return "请将内容缩短至 300 字以内";
}

type Row = { item: InspectionItem; position: number; value?: Value; error?: string };
type Group = { standard: InspectionItem; rows: Row[]; complete: number };

// Keep the dispatch order and opaque item IDs even when different standards use the same item name.
export function checkItems(items: InspectionItem[] = [], values: ReadonlyMap<string, Value>) {
  const groups = new Map<string, Group>();
  const answers: Answer[] = [];
  for (const [index, item] of items.entries()) {
    const key = JSON.stringify([item.standardId, item.standardVersion]);
    let group = groups.get(key);
    if (!group) {
      group = { standard: item, rows: [], complete: 0 };
      groups.set(key, group);
    }
    const raw = values.get(item.id);
    const value = typeof raw === "string" && item.inputType !== "choice" ? raw.trim() : raw;
    const error = problem(item, value);
    group.rows.push({ item, position: index + 1, value: raw, error });
    if (!error && value !== undefined) {
      answers.push({ itemId: item.id, value });
      group.complete++;
    }
  }
  return {
    groups: Array.from(groups.values()),
    answers,
    total: items.length,
    remaining: items.length - answers.length,
  };
}
