export const runStates = ["未登记", "在运", "停运", "检修"] as const;

export type Operating = {
  rated: string;
  quantity: number | null;
  runState: (typeof runStates)[number];
  stoppedOn?: string;
};

export const unrecorded: Operating = { rated: "", quantity: null, runState: "未登记" };

export function validStoppedOn(value?: string) {
  if (typeof value !== "string" || !/^(?!0000)\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const day = new Date(value);
  return Number.isFinite(day.getTime()) && day.toISOString().slice(0, 10) === value;
}

export function validOperating(value?: Operating) {
  return (
    value === undefined ||
    (!!value &&
      typeof value.rated === "string" &&
      value.rated.length <= 32 &&
      (value.quantity === null ||
        (Number.isSafeInteger(value.quantity) && value.quantity > 0 && value.quantity <= 999999999)) &&
      runStates.includes(value.runState) &&
      (value.stoppedOn === undefined || (value.runState === "停运" && validStoppedOn(value.stoppedOn))))
  );
}

export function sameOperating(previous?: Operating, current?: Operating) {
  return (
    previous?.rated === current?.rated &&
    previous?.quantity === current?.quantity &&
    previous?.runState === current?.runState &&
    previous?.stoppedOn === current?.stoppedOn
  );
}

// 仅改基础资料时省略整组，保留旧版未记录停运日的原状。
export function operatingRevision(initial: Operating, { stoppedOn, ...values }: Operating): Operating | undefined {
  const next = values.runState === "停运" && stoppedOn ? { ...values, stoppedOn } : values;
  return sameOperating(initial, next) ? undefined : next;
}

// 型号容量仅供展示，未登记时不写回档案或历史版本。
export function connectedOperating(row: { operating?: Operating } | undefined, modelRated: string) {
  const registered = row?.operating;
  const rated = registered?.rated ?? "";
  return {
    rated: rated || modelRated,
    fromModel: !rated && !!modelRated,
    quantity: registered?.quantity ?? null,
    runState: row ? (registered?.runState ?? unrecorded.runState) : "未提供",
  };
}

export function capacityText({
  rated,
  quantity,
  fromModel,
}: Pick<Operating, "rated" | "quantity"> & { fromModel?: boolean }) {
  return [rated && fromModel ? `${rated}（型号）` : rated, quantity ? `${quantity} 台` : ""]
    .filter(Boolean)
    .join(" / ");
}
